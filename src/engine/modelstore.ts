// Adapté d'Earshot (Robert Wittams, licence Apache-2.0), fichier src/modelstore.ts au commit
// 1fae56383b5d5eb9ac553cd78278004aaefd6445. Modifications pour Ouï-dire :
// - ajout du contrôle d'intégrité (taille et sha256 de chaque fichier téléchargé, contre le manifeste) ;
// - téléchargement dans un tampon unique, délai d'inactivité, reprise par en-tête Range après une coupure ;
// - purge des copies d'une révision précédente, abandon propre d'une écriture refusée ;
// - retrait du choix des fichiers selon WebGPU, de l'inventaire multi-modèles et du modèle de voix.
//
// Les fichiers du modèle sur cet appareil : où ils sont stockés, et comment ils sont récupérés.
// Pas d'ONNX Runtime ici, pour que la page puisse demander ce qui est stocké sans le charger.

export const CACHE_NAME = "cohere-transcribe-web-v1";

/** Octets téléchargés jusqu'ici, et au total (0 si inconnu). */
export type ProgressFn = (got: number, total: number) => void;
/** D'où vient un fichier du modèle. */
export type StoreSource = "opfs" | "cache" | "network";

/** Ce que le manifeste dit d'un fichier. */
export interface FileMeta { sha256: string; size: number }
/** Le manifeste du modèle : ses fichiers, avec leur taille et leur sha256. */
export interface Manifest { files: Record<string, FileMeta> }

/** Un fichier téléchargé ne correspond pas au manifeste : il est refusé et n'est pas stocké. */
export class IntegrityError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "IntegrityError";
  }
}

const hex = (buf: ArrayBuffer) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");

/** Refuse `buf` si sa taille ou son sha256 diffère du manifeste. */
export async function verify(buf: Uint8Array<ArrayBuffer>, meta: FileMeta, name: string): Promise<void> {
  if (buf.length !== meta.size) throw new IntegrityError(`${name} : taille ${buf.length} au lieu de ${meta.size}`);
  const got = hex(await crypto.subtle.digest("SHA-256", buf));
  if (got !== meta.sha256.toLowerCase()) throw new IntegrityError(`${name} : sha256 différent du manifeste`);
}

// Stockage du modèle : l'Origin Private File System d'abord (Safari y garde les gros fichiers de façon fiable),
// puis la Cache API. Un marqueur "<nom>.ok" contenant la longueur est écrit après les données : une écriture
// interrompue n'est jamais prise pour un fichier complet.
// Les copies stockées portent le sha256 du manifeste dans leur nom : un modèle republié est retéléchargé.
export const storePath = (url: string) => new URL(url, location.href).pathname.replace(/[^\w.-]+/g, "_");
export const storeName = (url: string, hash: string) => `${CACHE_NAME}_${hash.slice(0, 16)}_` + storePath(url);

/** Le dossier d'un modèle, toutes révisions confondues : sur Hugging Face, la révision épinglée est dans l'URL
 * (« …/resolve/<révision>/ »), et un modèle republié sous une autre révision doit remplacer l'ancienne copie. */
export const modelFamily = (dirUrl: string) => dirUrl.replace(/\/resolve\/[^/]+\/$/, "/resolve/");

/** Supprime les copies stockées du modèle de `dirUrl` (toutes révisions confondues), dans l'OPFS comme dans la
 * Cache API, que son manifeste actuel ne référence plus : `keep` liste les storeName à garder. */
export async function pruneStore(keep: Set<string>, dirUrl: string) {
  const prefix = storePath(modelFamily(dirUrl));
  const dir = await opfsDir();
  if (dir) {
    try {
      for await (const name of dir.keys()) {
        if (under(name, prefix) && !keep.has(name.replace(/\.ok$/, "")))
          await dir.removeEntry(name).catch(() => {});
      }
    } catch { /* keys() absent : on laisse */ }
  }
  try {
    const cache = await caches.open(CACHE_NAME);
    for (const request of await cache.keys()) {
      const url = new URL(request.url);
      const hash = url.searchParams.get("v");
      if (!hash) continue; // ancienne forme de clé : asr.ts la retire
      url.search = "";
      const name = storeName(url.href, hash);
      if (under(name, prefix) && !keep.has(name)) await cache.delete(request).catch(() => false);
    }
  } catch { /* pas de Cache API */ }
}

/** Si un fichier stocké (ou son marqueur .ok) est sous `prefix` (un storePath). */
export function under(name: string, prefix: string) {
  if (!name.startsWith(CACHE_NAME + "_")) return false;
  const rest = name.replace(/\.ok$/, "").slice(CACHE_NAME.length + 1);
  for (let k = 1; k <= 16 && k < rest.length; k++) if (rest[k] === "_" && rest.startsWith(prefix, k + 1)) return true;
  return false;
}

/** Les octets du modèle sous `dir` que cet appareil n'a pas encore (0 si tout est déjà stocké). */
export async function modelDownload(dir: string, manifest: Manifest): Promise<number> {
  const opfs = await opfsDir();
  let cache: Cache | null = null;
  try { cache = await caches.open(CACHE_NAME); } catch { /* pas de Cache API */ }
  let bytes = 0;
  for (const [f, { sha256, size }] of Object.entries(manifest.files)) {
    const url = `${dir}${f}`;
    let here = false;
    if (opfs) {
      try {
        const name = storeName(url, sha256);
        const ok = await (await (await opfs.getFileHandle(name + ".ok")).getFile()).text();
        here = ok === String(size) && (await (await opfs.getFileHandle(name)).getFile()).size === size;
      } catch { /* pas stocké */ }
    }
    if (!here && cache) here = !!(await cache.match(cacheKey(url, sha256)).catch(() => null));
    if (!here) bytes += size;
  }
  return bytes;
}

const cacheKey = (url: string, hash: string) => `${url}?v=${hash.slice(0, 16)}`;

async function opfsDir() {
  try { return await navigator.storage.getDirectory(); } catch { return null; }
}

/** Relit une copie de l'OPFS sur sa seule taille, sans sha256 : la copie a été vérifiée avant d'être écrite, et
 * re-hacher 308 Mo à chaque ouverture coûterait cher sur un téléphone. Un code de même origine qui la remplacerait
 * pourrait aussi bien remplacer les scripts de l'app dans le cache du service worker : seule une origine dédiée
 * fermerait ce risque. */
async function opfsRead(dir: FileSystemDirectoryHandle, name: string, size: number): Promise<Uint8Array<ArrayBuffer> | null> {
  try {
    const ok = await (await (await dir.getFileHandle(name + ".ok")).getFile()).text();
    const file = await (await dir.getFileHandle(name)).getFile();
    if (String(file.size) !== ok || file.size !== size) return null;
    return new Uint8Array(await file.arrayBuffer());
  } catch { return null; }
}

async function opfsWrite(dir: FileSystemDirectoryHandle, name: string, buf: Uint8Array<ArrayBuffer>): Promise<boolean> {
  try {
    const put = async (n: string, data: Uint8Array<ArrayBuffer> | string) => {
      const w = await (await dir.getFileHandle(n, { create: true })).createWritable();
      try {
        await w.write(data);
        await w.close();
      } catch (error) {
        await w.abort().catch(() => {}); // rendre le fichier d'échange et le verrou tout de suite
        throw error;
      }
    };
    await put(name, buf);
    await put(name + ".ok", String(buf.length));
    return true;
  } catch {
    // quota plein, par exemple : ne pas laisser un fichier partiel ou vide occuper la place sous un nom gardé
    await dir.removeEntry(name).catch(() => {});
    await dir.removeEntry(name + ".ok").catch(() => {});
    return false;
  }
}

/** Sans aucun octet reçu pendant ce délai (en-têtes compris), un téléchargement est tenu pour bloqué. */
export const STALL_MS = 60_000;
/** Reprises au plus par fichier, chacune après une tentative qui a reçu des octets. */
const MAX_RESUMES = 5;

/** Où en est le téléchargement d'un fichier : octets en place dans le tampon, et reçus à la tentative en cours. */
interface Download { got: number; fresh: number }
/** Le serveur, ou le navigateur, a refusé la reprise par en-tête Range : il faut repartir du début. */
class RangeRefused extends Error {
  constructor() { super("la reprise du téléchargement a été refusée"); }
}
/** La requête n'a pas abouti alors que l'appareil se dit hors connexion. */
class Offline extends Error {}

/** Attend le retour du réseau (événement « online »), au plus `ms` millisecondes. */
function backOnline(ms: number): Promise<void> {
  return new Promise((resolve) => {
    const done = () => { clearTimeout(timer); globalThis.removeEventListener?.("online", done); resolve(); };
    const timer = setTimeout(done, ms);
    globalThis.addEventListener?.("online", done);
  });
}

/**
 * Une tentative : demande le fichier à partir de `state.got` (en-tête Range si des octets sont déjà là et que la
 * reprise est permise), et écrit la suite dans `buf`. Lève si le flux est coupé, ou s'il ne livre plus rien
 * pendant `stallMs` ; ce qui a été reçu reste dans `buf`, compté par `state.got`.
 */
async function readInto(url: string, buf: Uint8Array<ArrayBuffer>, state: Download,
  { useRange, stallMs, host, file, onProgress }: { useRange: boolean; stallMs: number; host: string; file: string; onProgress?: ProgressFn }): Promise<void> {
  state.fresh = 0;
  const from = state.got;
  const ranged = useRange && from > 0;
  const controller = new AbortController();
  let stalled = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const arm = () => {
    clearTimeout(timer);
    timer = setTimeout(() => { stalled = true; controller.abort(); }, stallMs);
  };
  const stallError = () => new Error(`aucune donnée reçue de ${host} depuis ${Math.round(stallMs / 1000)} s ; la connexion semble bloquée`);
  arm();
  try {
    let res: Response;
    // une requête échouée dit seulement « Failed to fetch » (Chrome) ou « Load failed » (Safari) : préciser où elle allait
    try {
      res = await fetch(url, { signal: controller.signal, ...(ranged ? { headers: { Range: `bytes=${from}-` } } : {}) });
    } catch {
      if (stalled) throw stallError();
      if (navigator.onLine === false) throw new Offline(`${host} est injoignable : l'appareil est hors connexion`);
      if (ranged) throw new RangeRefused(); // un navigateur peut refuser l'en-tête Range vers un autre site
      // réseau présent : l'hôte ne répond pas, ou le navigateur a refusé la requête (CSP, par exemple) ; ne pas
      // prétendre alors que l'appareil est hors connexion
      throw new Error(`${host} est injoignable : le réseau ne répond pas, ou le navigateur a refusé la requête`);
    }
    if (ranged && res.status === 206) {
      // Content-Range n'est lisible que si le serveur l'expose ; sinon le sha256 final garde l'intégrité
      const range = res.headers.get("Content-Range")?.match(/^bytes (\d+)-\d+\/(\d+|\*)$/);
      if (range && (Number(range[1]) !== from || (range[2] !== "*" && Number(range[2]) !== buf.length))) {
        await res.body?.cancel().catch(() => {});
        throw new RangeRefused();
      }
    } else if (res.ok) {
      state.got = 0; // réponse complète (200), même à une demande de reprise : on réécrit depuis le début
    } else {
      throw new Error(`${host} a répondu ${res.status} ${res.statusText}`.trim());
    }
    const reader = res.body!.getReader();
    for (;;) {
      let chunk: ReadableStreamReadResult<Uint8Array<ArrayBuffer>>;
      try {
        chunk = await reader.read();
      } catch {
        throw stalled ? stallError() : new Error(`la connexion à ${host} a été coupée pendant le téléchargement`);
      }
      if (chunk.done) break;
      arm();
      const { value } = chunk;
      if (state.got + value.length > buf.length) {
        await reader.cancel().catch(() => {});
        throw new IntegrityError(`${file} : plus de ${buf.length} octets reçus`);
      }
      buf.set(value, state.got);
      state.got += value.length;
      state.fresh += value.length;
      onProgress?.(state.got, buf.length);
    }
    if (state.got !== buf.length) throw new IntegrityError(`${file} : taille ${state.got} au lieu de ${buf.length}`);
  } finally {
    clearTimeout(timer);
  }
}

/** Un fichier du modèle, depuis le stockage de l'appareil ou, à défaut, depuis le réseau (alors vérifié puis stocké). */
export async function fetchCached(url: string, meta: FileMeta, onProgress?: ProgressFn, stallMs = STALL_MS): Promise<{ buf: Uint8Array<ArrayBuffer>; source: StoreSource }> {
  const name = storeName(url, meta.sha256);
  const key = cacheKey(url, meta.sha256);
  const dir = await opfsDir();
  if (dir) {
    const buf = await opfsRead(dir, name, meta.size);
    if (buf) { onProgress?.(buf.length, buf.length); return { buf, source: "opfs" }; }
  }
  let cache: Cache | null = null;
  try {
    cache = await caches.open(CACHE_NAME);
    const hit = await cache.match(key);
    if (hit) {
      const buf = new Uint8Array(await hit.arrayBuffer());
      // sha256 contrôlé ici, une seule fois : la copie migre ensuite vers l'OPFS, où seule la taille est relue
      if (await verify(buf, meta, name).then(() => true, () => false)) {
        onProgress?.(buf.length, buf.length);
        if (dir && (await opfsWrite(dir, name, buf))) await cache.delete(key); // migration vers l'OPFS
        return { buf, source: "cache" };
      }
      await cache.delete(key); // copie tronquée ou altérée : on retélécharge
    }
  } catch {
    cache = null; // Cache API indisponible (contexte non sécurisé, par exemple)
  }
  const host = new URL(url, location.href).host;
  const file = url.slice(url.lastIndexOf("/") + 1);
  // La taille est connue : un seul tampon, rempli au fil du flux (pas de morceaux recopiés à la fin, donc pas de
  // double mémoire pendant le flux), et une réponse plus grosse que le manifeste est refusée dès le premier octet en
  // trop. Limite connue : crypto.subtle.digest copie le tampon, donc le pic double brièvement pendant le sha256 final ;
  // l'éviter demanderait un sha256 incrémental écrit à la main (WebCrypto n'en a pas).
  const buf = new Uint8Array(meta.size);
  const state: Download = { got: 0, fresh: 0 };
  let useRange = true;
  for (let attempt = 0; ; attempt++) {
    try {
      await readInto(url, buf, state, { useRange, stallMs, host, file, onProgress });
      break;
    } catch (error) {
      if (attempt >= MAX_RESUMES || error instanceof IntegrityError) throw error;
      if (error instanceof RangeRefused) { useRange = false; state.got = 0; continue; } // reprendre au début
      // réseau perdu après des octets reçus : attendre son retour, puis reprendre au même octet
      if (error instanceof Offline && state.got > 0) { await backOnline(stallMs); continue; }
      if (state.fresh === 0) throw error; // aucun octet reçu à cette tentative : inutile d'insister
      // coupure ou blocage après des octets reçus : la tentative suivante reprend là où le flux s'est arrêté
    }
  }
  await verify(buf, meta, file); // un fichier altéré est refusé avant d'être stocké ou utilisé
  if (!(dir && (await opfsWrite(dir, name, buf)))) {
    try { await cache?.put(key, new Response(buf)); } catch { /* quota : le fichier sert quand même, sans être gardé */ }
  }
  return { buf, source: "network" };
}
