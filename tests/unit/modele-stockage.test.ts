// Le téléchargement et le stockage des fichiers du modèle (src/engine/modelstore.ts), sans navigateur : le réseau,
// l'OPFS et la Cache API sont des doublures en mémoire.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { afterEach, beforeEach, test } from "node:test";
import { fetchCached, IntegrityError, pruneStore, storeName } from "../../src/engine/modelstore.ts";
import type { FileMeta } from "../../src/engine/modelstore.ts";

const REPO = "https://huggingface.co/rjwittams/cohere-transcribe-2-nano-onnx-q4/resolve/";
const DIR = `${REPO}nouvelle/`;
const URL_A = `${DIR}encoder.onnx`;

const bytes = (n: number) => Uint8Array.from({ length: n }, (_, i) => (i * 7) % 251);
const metaOf = (data: Uint8Array): FileMeta => ({ size: data.length, sha256: createHash("sha256").update(data).digest("hex") });

type Reply = (request: { range: string | null; signal: AbortSignal }) => Response;

/** Un flux qui livre `data` par morceaux de `chunk` octets, puis se coupe après `cutAfter` octets (ou se bloque). */
function body(data: Uint8Array, signal: AbortSignal, { chunk = 100, cutAfter = Infinity, stall = false, pulled = { n: 0 } } = {}) {
  let at = 0;
  return new ReadableStream<Uint8Array>({
    start(controller) {
      signal.addEventListener("abort", () => controller.error(new DOMException("abandonné", "AbortError")));
    },
    pull(controller) {
      if (at >= cutAfter) {
        if (stall) return new Promise(() => {}); // plus rien ne vient, sans erreur
        controller.error(new TypeError("Load failed"));
        return;
      }
      if (at >= data.length) { controller.close(); return; }
      const part = data.slice(at, Math.min(at + chunk, data.length, cutAfter));
      at += part.length;
      pulled.n += part.length;
      controller.enqueue(part);
    },
  }, { highWaterMark: 0 });
}

const saved: Record<string, PropertyDescriptor | undefined> = {};
let requests: (string | null)[] = [];

function serve(replies: Reply[]) {
  let i = 0;
  globalThis.fetch = (async (_url: string, init?: RequestInit) => {
    const range = new Headers(init?.headers).get("Range");
    requests.push(range);
    const reply = replies[Math.min(i++, replies.length - 1)];
    return reply({ range, signal: init?.signal ?? new AbortController().signal }); // sans signal : le code d'avant ce correctif
  }) as typeof fetch;
}

/** Une OPFS en mémoire : ses fichiers, et les abandons d'écriture. */
function fakeOpfs(names: string[] = [], { refuseWrites = false } = {}) {
  const files = new Map<string, Uint8Array | string>(names.map((n) => [n, ""]));
  const log = { aborted: 0 };
  const dir = {
    async *keys() { for (const n of [...files.keys()]) yield n; },
    async removeEntry(n: string) {
      if (!files.delete(n)) throw new DOMException("absent", "NotFoundError");
    },
    async getFileHandle(n: string, options?: { create?: boolean }) {
      if (!files.has(n)) {
        if (!options?.create) throw new DOMException("absent", "NotFoundError");
        files.set(n, new Uint8Array(0));
      }
      return {
        getFile: async () => new Blob([files.get(n) as BlobPart]),
        createWritable: async () => ({
          write: async (data: Uint8Array | string) => {
            if (refuseWrites) throw new DOMException("plus de place", "QuotaExceededError");
            files.set(n, data);
          },
          close: async () => {},
          abort: async () => { log.aborted++; },
        }),
      };
    },
  };
  Object.defineProperty(navigator, "storage", { configurable: true, value: { getDirectory: async () => dir } });
  return { files, log };
}

/** Une Cache API en mémoire, réduite à ce que modelstore.ts utilise. */
function fakeCaches(urls: string[] = []) {
  const entries = new Map<string, Response>(urls.map((u) => [u, new Response("x")]));
  const cache = {
    keys: async () => [...entries.keys()].map((u) => new Request(u)),
    match: async (key: string) => entries.get(key),
    delete: async (key: string | Request) => entries.delete(typeof key === "string" ? key : key.url),
    put: async (key: string, res: Response) => { entries.set(key, res); },
  };
  Object.defineProperty(globalThis, "caches", { configurable: true, value: { open: async () => cache } });
  return entries;
}

beforeEach(() => {
  for (const key of ["fetch", "location", "caches"]) saved[key] = Object.getOwnPropertyDescriptor(globalThis, key);
  saved.storage = Object.getOwnPropertyDescriptor(navigator, "storage");
  Object.defineProperty(globalThis, "location", { configurable: true, value: { href: "http://127.0.0.1:8792/oui-dire/" } });
  Object.defineProperty(navigator, "storage", { configurable: true, value: undefined }); // pas d'OPFS par défaut
  Object.defineProperty(globalThis, "caches", { configurable: true, value: undefined }); // ni de Cache API
  requests = [];
});

afterEach(() => {
  for (const key of ["fetch", "location", "caches"]) {
    if (saved[key]) Object.defineProperty(globalThis, key, saved[key]!);
    else delete (globalThis as Record<string, unknown>)[key];
  }
  if (saved.storage) Object.defineProperty(navigator, "storage", saved.storage);
  else delete (navigator as unknown as Record<string, unknown>).storage;
});

test("r1-z02-003 : un flux qui ne livre plus rien échoue après le délai d'inactivité, avec un message clair", { timeout: 5000 }, async () => {
  // Arrange : 300 octets, puis plus rien, sans erreur ; la reprise ne livre rien non plus
  const data = bytes(1000);
  serve([
    ({ signal }) => new Response(body(data, signal, { cutAfter: 300, stall: true })),
    ({ signal }) => new Response(body(data, signal, { cutAfter: 0, stall: true }), { status: 206 }),
  ]);

  // Act et Assert
  await assert.rejects(fetchCached(URL_A, metaOf(data), undefined, 50), /aucune donnée reçue de huggingface\.co depuis 0 s/);
  assert.deepEqual(requests, [null, "bytes=300-"], "un blocage après des octets reçus donne une seule reprise, puis l'erreur");
});

test("r1-z02-002 : un fichier coupé en cours de route reprend où il s'est arrêté (Range), et le sha256 est contrôlé", async () => {
  // Arrange : coupure à 600 octets sur 1000, puis le serveur accepte la reprise
  const data = bytes(1000);
  serve([
    ({ signal }) => new Response(body(data, signal, { cutAfter: 600 })),
    ({ range, signal }) => {
      const from = Number(range!.match(/^bytes=(\d+)-$/)![1]);
      return new Response(body(data.slice(from), signal), { status: 206, headers: { "Content-Range": `bytes ${from}-999/1000` } });
    },
  ]);
  const progress: number[] = [];

  // Act
  const { buf, source } = await fetchCached(URL_A, metaOf(data), (got) => progress.push(got));

  // Assert
  assert.equal(source, "network");
  assert.deepEqual(requests, [null, "bytes=600-"]);
  assert.deepEqual(buf, data);
  assert.ok(progress.indexOf(600) < progress.indexOf(700), "la progression continue après 600 octets, sans repartir de zéro");
  assert.ok(!progress.slice(progress.indexOf(600)).some((got) => got < 600));
});

test("r1-z02-002 : une reprise mal placée (Content-Range) repart du début ; un serveur qui ignore Range aussi", async () => {
  // Arrange : première reprise répondue à partir d'un autre octet, seconde coupure, puis un 200 complet
  const data = bytes(1000);
  serve([
    ({ signal }) => new Response(body(data, signal, { cutAfter: 400 })),
    ({ signal }) => new Response(body(data.slice(100), signal), { status: 206, headers: { "Content-Range": "bytes 100-999/1000" } }),
    ({ signal }) => new Response(body(data, signal)),
  ]);

  // Act
  const { buf } = await fetchCached(URL_A, metaOf(data));

  // Assert
  assert.deepEqual(requests, [null, "bytes=400-", null]);
  assert.deepEqual(buf, data);
});

test("r1-z02-002 : une coupure avant tout octet n'est pas relancée, et une fausse reprise est refusée par le sha256", async () => {
  // Arrange : un serveur qui répond 206 sans Content-Range lisible avec de mauvais octets
  const data = bytes(1000);
  serve([
    ({ signal }) => new Response(body(data, signal, { cutAfter: 500 })),
    ({ signal }) => new Response(body(new Uint8Array(500), signal), { status: 206 }),
  ]);

  // Act et Assert : le fichier altéré n'est jamais rendu
  await assert.rejects(fetchCached(URL_A, metaOf(data)), IntegrityError);

  // Arrange : un réseau coupé dès la requête
  requests = [];
  serve([() => { throw new TypeError("Failed to fetch"); }]);
  await assert.rejects(fetchCached(URL_A, metaOf(data)), /huggingface\.co est injoignable/);
  assert.deepEqual(requests, [null], "aucune relance sans octet reçu");
});

test("r1-z02-008 : une réponse plus grosse que le manifeste est refusée dès l'octet en trop, sans tout lire", async () => {
  // Arrange : 50 000 octets servis pour un manifeste de 1000
  const pulled = { n: 0 };
  const big = bytes(50_000);
  serve([({ signal }) => new Response(body(big, signal, { chunk: 500, pulled }))]);

  // Act et Assert
  await assert.rejects(fetchCached(URL_A, metaOf(big.slice(0, 1000))), (error: Error) => error instanceof IntegrityError && /plus de 1000 octets/.test(error.message));
  assert.ok(pulled.n <= 1500, `octets lus avant le refus : ${pulled.n}`);
});

test("r1-z02-015 : une écriture OPFS refusée est abandonnée et ne laisse aucun fichier partiel ; le fichier sert quand même", async () => {
  // Arrange : une OPFS pleine
  const data = bytes(1000);
  const { files, log } = fakeOpfs([], { refuseWrites: true });
  serve([({ signal }) => new Response(body(data, signal))]);

  // Act
  const { buf, source } = await fetchCached(URL_A, metaOf(data));

  // Assert
  assert.equal(source, "network");
  assert.deepEqual(buf, data);
  assert.equal(log.aborted, 1, "le flux d'écriture est abandonné");
  assert.deepEqual([...files.keys()], [], "ni fichier vide ni marqueur laissé sous un nom gardé");
});

test("r1-z02-005 : après un changement de révision, les copies de l'ancienne sont supprimées (OPFS et Cache API), pas celles d'un autre modèle", async () => {
  // Arrange : l'ancienne révision, la nouvelle, et le modèle de voix, stockés
  const oldUrl = `${REPO}9cc0018099d977756fb517f2f03c118a7661b661/encoder.onnx`;
  const voiceUrl = "https://huggingface.co/Wespeaker/wespeaker-voxceleb-resnet34-LM/resolve/f0c48c2/voxceleb_resnet34_LM.onnx";
  const current = storeName(URL_A, "b".repeat(64));
  const old = storeName(oldUrl, "a".repeat(64));
  const voice = storeName(voiceUrl, "c".repeat(64));
  const { files } = fakeOpfs([old, `${old}.ok`, current, `${current}.ok`, voice, `${voice}.ok`]);
  const entries = fakeCaches([`${oldUrl}?v=${"a".repeat(16)}`, `${URL_A}?v=${"b".repeat(16)}`, `${voiceUrl}?v=${"c".repeat(16)}`]);

  // Act
  await pruneStore(new Set([current]), DIR);

  // Assert
  assert.deepEqual([...files.keys()].sort(), [current, `${current}.ok`, voice, `${voice}.ok`].sort());
  assert.deepEqual([...entries.keys()].sort(), [`${URL_A}?v=${"b".repeat(16)}`, `${voiceUrl}?v=${"c".repeat(16)}`].sort());
});

test("BP-04 : une copie de la Cache API altérée (même taille) est refusée par le sha256 avant la migration, puis retéléchargée", async () => {
  // Arrange : la Cache API garde une copie de la bonne taille mais aux mauvais octets ; l'OPFS est vide
  const data = bytes(1000);
  const meta = metaOf(data);
  const { files } = fakeOpfs();
  const entries = fakeCaches();
  entries.set(`${URL_A}?v=${meta.sha256.slice(0, 16)}`, new Response(new Uint8Array(1000)));
  serve([({ signal }) => new Response(body(data, signal))]);

  // Act
  const { buf, source } = await fetchCached(URL_A, meta);

  // Assert : le réseau a rendu les bons octets, la copie altérée n'a été ni rendue ni migrée
  assert.equal(source, "network");
  assert.deepEqual(buf, data);
  assert.deepEqual(requests, [null]);
  assert.deepEqual(files.get(storeName(URL_A, meta.sha256)), data, "l'OPFS reçoit la copie vérifiée");
  assert.equal(entries.has(`${URL_A}?v=${meta.sha256.slice(0, 16)}`), false, "la copie altérée est retirée du cache");
});

test("BP-04 : une copie intacte de la Cache API sert sans réseau et migre vers l'OPFS", async () => {
  // Arrange
  const data = bytes(1000);
  const meta = metaOf(data);
  const { files } = fakeOpfs();
  const entries = fakeCaches();
  entries.set(`${URL_A}?v=${meta.sha256.slice(0, 16)}`, new Response(data));
  serve([() => { throw new TypeError("Failed to fetch"); }]);

  // Act
  const { buf, source } = await fetchCached(URL_A, meta);

  // Assert
  assert.equal(source, "cache");
  assert.deepEqual(buf, data);
  assert.deepEqual(requests, [], "aucune requête réseau");
  assert.deepEqual(files.get(storeName(URL_A, meta.sha256)), data);
});

test("P-04 : un échec de requête avec le réseau présent (CSP, hôte refusé) ne prétend pas que l'appareil est hors connexion", async () => {
  const data = bytes(1000);
  const saved = Object.getOwnPropertyDescriptor(navigator, "onLine");
  serve([() => { throw new TypeError("Failed to fetch"); }]);
  try {
    // réseau présent : la requête a été refusée ou l'hôte ne répond pas
    Object.defineProperty(navigator, "onLine", { configurable: true, value: true });
    await assert.rejects(fetchCached(URL_A, metaOf(data)), (error: Error) => /huggingface\.co est injoignable/.test(error.message) && !/hors connexion/.test(error.message));
    // réseau absent : le message le dit
    Object.defineProperty(navigator, "onLine", { configurable: true, value: false });
    await assert.rejects(fetchCached(URL_A, metaOf(data)), /huggingface\.co est injoignable : l'appareil est hors connexion/);
  } finally {
    if (saved) Object.defineProperty(navigator, "onLine", saved);
    else delete (navigator as unknown as Record<string, unknown>).onLine;
  }
});

test("r1-z02-002 : une reprise tentée hors connexion n'efface pas la progression ; elle reprend au retour du réseau", async () => {
  // Arrange : coupure à 900 octets sur 1000 ; la reprise échoue hors connexion ; le réseau revient, la reprise passe
  const data = bytes(1000);
  const saved = Object.getOwnPropertyDescriptor(navigator, "onLine");
  const online = (value: boolean) => Object.defineProperty(navigator, "onLine", { configurable: true, value });
  online(true);
  serve([
    ({ signal }) => new Response(body(data, signal, { cutAfter: 900 })),
    () => { online(false); throw new TypeError("Load failed"); },
    ({ range, signal }) => {
      online(true);
      const from = Number(range!.match(/^bytes=(\d+)-$/)![1]);
      return new Response(body(data.slice(from), signal), { status: 206, headers: { "Content-Range": `bytes ${from}-999/1000` } });
    },
  ]);
  const progress: number[] = [];

  try {
    // Act (délai court : l'attente du réseau est bornée par le délai d'inactivité)
    const { buf } = await fetchCached(URL_A, metaOf(data), (got) => progress.push(got), 50);

    // Assert
    assert.deepEqual(requests, [null, "bytes=900-", "bytes=900-"], "la reprise garde l'en-tête Range après la coupure du réseau");
    assert.deepEqual(buf, data);
    assert.ok(!progress.slice(progress.indexOf(900)).some((got) => got < 900), "la progression ne repart pas de zéro");
  } finally {
    if (saved) Object.defineProperty(navigator, "onLine", saved);
    else delete (navigator as unknown as Record<string, unknown>).onLine;
  }
});
