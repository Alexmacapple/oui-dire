// Adapté d'Earshot (Robert Wittams, licence Apache-2.0), fichier src/modelstore.ts au commit
// 1fae56383b5d5eb9ac553cd78278004aaefd6445. Modifications pour Ouï-dire :
// - ajout du contrôle d'intégrité (taille et sha256 de chaque fichier téléchargé, contre le manifeste) ;
// - retrait du choix des fichiers selon WebGPU, de l'inventaire multi-modèles et du modèle de voix.
//
// Les fichiers du modèle sur cet appareil : où ils sont stockés, et comment ils sont récupérés.
// Pas d'ONNX Runtime ici, pour que la page puisse demander ce qui est stocké sans le charger.

export const LANGUAGES = ["ar", "de", "el", "en", "es", "fr", "it", "ja", "ko", "nl", "pl", "pt", "vi", "zh"];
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

/** Supprime les fichiers stockés du modèle sous `dirUrl` que son manifeste actuel ne référence plus. */
export async function pruneStore(keep: Set<string>, dirUrl: string) {
  const dir = await opfsDir();
  if (!dir) return;
  const prefix = storePath(dirUrl);
  try {
    for await (const name of dir.keys()) {
      if (under(name, prefix) && !keep.has(name.replace(/\.ok$/, "")))
        await dir.removeEntry(name).catch(() => {});
    }
  } catch { /* keys() absent : on laisse */ }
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

/** Supprime tous les fichiers stockés sous `dirUrl` : ils seront retéléchargés au prochain usage. */
export async function deleteStoredModel(dirUrl: string): Promise<void> {
  const dir = await opfsDir();
  if (!dir) return;
  const prefix = storePath(dirUrl);
  for await (const name of dir.keys()) if (under(name, prefix)) await dir.removeEntry(name).catch(() => {});
}

const cacheKey = (url: string, hash: string) => `${url}?v=${hash.slice(0, 16)}`;

async function opfsDir() {
  try { return await navigator.storage.getDirectory(); } catch { return null; }
}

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
      await w.write(data);
      await w.close();
    };
    await put(name, buf);
    await put(name + ".ok", String(buf.length));
    return true;
  } catch { return false; }
}

/** Un fichier du modèle, depuis le stockage de l'appareil ou, à défaut, depuis le réseau (alors vérifié puis stocké). */
export async function fetchCached(url: string, meta: FileMeta, onProgress?: ProgressFn): Promise<{ buf: Uint8Array<ArrayBuffer>; source: StoreSource }> {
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
      if (buf.length === meta.size) {
        onProgress?.(buf.length, buf.length);
        if (dir && (await opfsWrite(dir, name, buf))) await cache.delete(key); // migration vers l'OPFS
        return { buf, source: "cache" };
      }
      await cache.delete(key); // copie tronquée : on retélécharge
    }
  } catch {
    cache = null; // Cache API indisponible (contexte non sécurisé, par exemple)
  }
  const host = new URL(url, location.href).host;
  const file = url.slice(url.lastIndexOf("/") + 1);
  let res: Response;
  // une requête échouée dit seulement « Failed to fetch » (Chrome) ou « Load failed » (Safari) : préciser où elle allait
  try { res = await fetch(url); } catch { throw new Error(`${host} est injoignable ; l'appareil est peut-être hors connexion`); }
  if (!res.ok) throw new Error(`${host} a répondu ${res.status} ${res.statusText}`.trim());
  const reader = res.body!.getReader();
  const parts: Uint8Array<ArrayBuffer>[] = [];
  let got = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    parts.push(value);
    got += value.length;
    onProgress?.(got, meta.size);
  }
  const buf = new Uint8Array(got);
  let o = 0;
  for (const p of parts) { buf.set(p, o); o += p.length; }
  await verify(buf, meta, file); // un fichier altéré est refusé avant d'être stocké ou utilisé
  if (!(dir && (await opfsWrite(dir, name, buf)))) {
    try { await cache?.put(key, new Response(buf)); } catch { /* quota : le fichier sert quand même, sans être gardé */ }
  }
  return { buf, source: "network" };
}
