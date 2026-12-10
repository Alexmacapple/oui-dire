// Les réglages lus dans l'adresse (src/config.ts) : ?threads=N est borné par le nombre de cœurs.
import assert from "node:assert/strict";
import { test } from "node:test";

// config.ts lit l'adresse de la page dès son chargement : une adresse de production, sans paramètre
Object.assign(globalThis, { location: new URL("https://example.org/oui-dire/") });
const { devHost, requestedThreads } = await import("../../src/config.ts");

test("B-006 : sur le site publié, la poignée de mise au point (globalThis.ouiDire, src/main.ts) n'est pas exposée", () => {
  assert.equal(devHost, false);
});

test("B-005 : ?threads=N ne dépasse jamais le nombre de cœurs", () => {
  assert.equal(requestedThreads("?threads=512", 6), 6);
  assert.equal(requestedThreads("?threads=2", 6), 2);
});

test("B-005 : sans nombre de cœurs connu, ?threads=N est borné à 4", () => {
  assert.equal(requestedThreads("?threads=512", 0), 4);
});

test("B-005 : une valeur invalide ou nulle retombe sur le défaut (moitié des cœurs, 4 au plus)", () => {
  assert.equal(requestedThreads("?threads=0", 6), 3);
  assert.equal(requestedThreads("?threads=-3", 6), 3);
  assert.equal(requestedThreads("?threads=abc", 16), 4);
  assert.equal(requestedThreads("", 1), 1);
});

test("z04-006 : un stockage bloqué (SecurityError à l'accès) n'empêche pas config.ts de se charger", async () => {
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    get() {
      throw new DOMException("stockage bloqué", "SecurityError");
    },
  });
  try {
    const fresh: typeof import("../../src/config.ts") = await import(`../../src/config.ts?${"stockage-bloque"}`); // un module neuf
    assert.equal(fresh.speakersEnabled, false);
  } finally {
    delete (globalThis as { localStorage?: unknown }).localStorage;
  }
});

/** config.ts chargé de nouveau, comme ouvert à cette adresse. */
async function configAt(address: string): Promise<typeof import("../../src/config.ts")> {
  const saved = globalThis.location;
  Object.assign(globalThis, { location: new URL(address) });
  try {
    return await import(`../../src/config.ts?${encodeURIComponent(address)}`);
  } finally {
    Object.assign(globalThis, { location: saved });
  }
}

test("B-002 bis : ?models=local est ignoré sur le site publié ; le poste garde le miroir local par défaut", async () => {
  assert.equal((await configAt("https://example.org/oui-dire/?models=local")).localModels, false);
  assert.equal((await configAt("http://127.0.0.1:8791/oui-dire/")).localModels, true);
  assert.equal((await configAt("http://127.0.0.1:8791/oui-dire/?models=hub")).localModels, false);
});
