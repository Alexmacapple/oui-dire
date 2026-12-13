// L'isolation par le service worker (src/isolation.ts) : combien de temps la page attend qu'il la contrôle.
import assert from "node:assert/strict";
import { test } from "node:test";
import type { TestContext } from "node:test";

let reloads = 0;
const location = Object.assign(new URL("https://exemple.test/oui-dire/"), { reload: () => reloads++ });
Object.defineProperty(globalThis, "location", { value: location, configurable: true });
Object.defineProperty(globalThis, "crossOriginIsolated", { value: false, configurable: true });
const marks = new Map<string, string>();
Object.defineProperty(globalThis, "sessionStorage", {
  value: { getItem: (k: string) => marks.get(k) ?? null, setItem: (k: string, v: string) => marks.set(k, v), removeItem: (k: string) => marks.delete(k) },
  configurable: true,
});

/** Un navigateur dont le service worker est déjà actif, mais qui ne contrôle pas la page (rechargement forcé). */
function activeButUncontrolled(state: ServiceWorkerState): void {
  const active = Object.assign(new EventTarget(), { state });
  const serviceWorker = Object.assign(new EventTarget(), {
    controller: null,
    register: async () => ({ installing: null, waiting: null, active }),
  });
  Object.defineProperty(globalThis, "navigator", { value: { serviceWorker }, configurable: true });
}

const { ensureIsolation, offlineCacheReady } = await import("../../src/isolation.ts");

test("sans contrôleur ou si le canal échoue, aucune promesse de démarrage hors connexion", async () => {
  activeButUncontrolled("activated");
  assert.equal(await offlineCacheReady(), false);
  const controller = { postMessage() { throw new Error("canal indisponible"); } };
  Object.defineProperty(navigator.serviceWorker, "controller", { value: controller });
  assert.equal(await offlineCacheReady(), false);
});

test("un service worker silencieux ne bloque pas la prise au-delà de trois secondes", async (context) => {
  activeButUncontrolled("activated");
  context.mock.timers.enable({ apis: ["setTimeout"] });
  let queries = 0;
  const controller = {
    postMessage(_message: string, [reply]: MessagePort[]) {
      queries++;
      // Si le délai régresse, le canal ne doit pas garder le processus de test ouvert.
      context.after(() => reply.close());
    },
  };
  Object.defineProperty(navigator.serviceWorker, "controller", { value: controller });
  let ready: boolean | undefined;
  void offlineCacheReady().then((answer) => { ready = answer; });
  context.mock.timers.tick(3000);
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(ready, false);
  assert.equal(queries, 1);
});

test("la réponse doit venir du contrôleur courant et confirmer explicitement le cache", async () => {
  for (const [answer, change, expected] of [[true, false, true], [false, false, false], ["oui", false, false], [true, true, false]] as const) {
    activeButUncontrolled("activated");
    const worker = navigator.serviceWorker;
    const controller = {
      postMessage(message: string, [reply]: MessagePort[]) {
        assert.equal(message, "verify-offline-cache");
        if (change) Object.assign(worker, { controller: {} });
        reply.postMessage(answer);
        reply.close();
      },
    };
    Object.assign(worker, { controller });
    assert.equal(await offlineCacheReady(), expected);
  }
});

async function outcomeAfter(context: TestContext, ms: number): Promise<string> {
  context.mock.timers.enable({ apis: ["setTimeout"] });
  let outcome = "pending";
  void ensureIsolation().then((value) => (outcome = value));
  for (let i = 0; i < 20; i++) await Promise.resolve();
  context.mock.timers.tick(ms);
  for (let i = 0; i < 20; i++) await Promise.resolve();
  context.mock.timers.reset();
  return outcome;
}

test("r1-z02-009 : service worker actif qui ne contrôle pas la page : l'app démarre sans attendre 60 s", async (context) => {
  activeButUncontrolled("activated");
  assert.equal(await outcomeAfter(context, 3001), "single-thread");
  assert.equal(reloads, 0);
});

test("r1-z02-009 : service worker en cours d'activation : la page attend qu'il la prenne en main", async (context) => {
  activeButUncontrolled("activating");
  assert.equal(await outcomeAfter(context, 3001), "pending");
});
