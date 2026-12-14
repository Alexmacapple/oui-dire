// Exercer le gestionnaire réel du service worker, y compris si CacheStorage refuse l’accès.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { runInNewContext } from "node:vm";

function worker(unavailable = false, active = false) {
  const steps: string[] = [];
  const handlers = new Map<string, (event: unknown) => void>();
  const network: Request[] = [];
  const own = "https://exemple.test/app/";
  const removed: string[] = [];
  const source = readFileSync("app/sw.js", "utf8")
    .replace('"__INTEGRITY__"', JSON.stringify({ "index.html": "sha256-AAAA", "js/main.js": "sha256-BBBB" }));
  runInNewContext(source, {
    URL, Headers, Request, Response,
    self: {
      registration: { active: active ? {} : null },
      skipWaiting: async () => { steps.push("activation immédiate"); },
      location: new URL(own + "sw.js"), clients: { claim() {} },
      addEventListener(type: string, handler: (event: unknown) => void) { handlers.set(type, handler); },
    },
    caches: {
      async open(name: string) {
        if (unavailable) throw new Error("Cache indisponible");
        const base = name.endsWith("0001") ? own : "https://exemple.test/ailleurs/";
        return { addAll: async () => { steps.push("cache prêt"); }, match: async () => undefined, keys: async () => [new Request(base + "index.html")] };
      },
      keys: async () => [
        "oui-dire-app-%2Fapp%2F:__VERSION__", "oui-dire-app-%2Fapp%2F:ancienne",
        "oui-dire-app-%2Failleurs%2F:ancienne", "modele",
        "oui-dire-app-000000000001", "oui-dire-app-000000000002",
      ],
      delete: async (name: string) => removed.push(name),
    },
    fetch: async (request: Request) => { network.push(request); return new Response("en ligne"); },
  });
  return {
    network, removed, steps,
    install: () => new Promise<void>((resolve) => handlers.get("install")!({ waitUntil: resolve })),
    load: (path: string) => new Promise<Response>((resolve) => {
      handlers.get("fetch")!({ request: new Request(own + path), respondWith: resolve });
    }),
    activate: () => new Promise<void>((resolve) => handlers.get("activate")!({ waitUntil: resolve })),
  };
}

test("seule la première installation demande une activation immédiate après mise en cache", async () => {
  const first = worker();
  await first.install();
  assert.deepEqual(first.steps, ["cache prêt", "activation immédiate"]);
  const next = worker(false, true);
  await next.install();
  assert.deepEqual(next.steps, ["cache prêt"]);
});

test("un cache inaccessible conserve le chemin réseau et les en-têtes d’isolation", async () => {
  const app = worker(true);
  const response = await app.load("");
  assert.equal(await response.text(), "en ligne");
  assert.equal(response.headers.get("Cross-Origin-Opener-Policy"), "same-origin");
  assert.equal(app.network[0].integrity, "sha256-AAAA");
});

test("une ressource absente exige son empreinte en accès direct, même avec paramètres", async () => {
  const app = worker();
  await app.load("js/main.js?v=2");
  await app.load("autre");
  assert.deepEqual(app.network.map((request) => request.integrity), ["sha256-BBBB", ""]);
});

test("l’activation préserve les caches des autres installations et le modèle", async () => {
  const app = worker();
  await app.activate();
  assert.deepEqual(app.removed, ["oui-dire-app-%2Fapp%2F:ancienne", "oui-dire-app-000000000001"]);
});
