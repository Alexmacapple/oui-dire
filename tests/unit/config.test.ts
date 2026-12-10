// Les réglages lus dans l'adresse (src/config.ts) : ?threads=N est borné par le nombre de cœurs.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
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

/** Les sources de connect-src de la CSP (balise meta) d'une page de app/. */
function connectSources(page: string): string[] {
  const html = readFileSync(new URL(`../../app/${page}`, import.meta.url), "utf8");
  const csp = html.match(/http-equiv="Content-Security-Policy" content="([^"]*)"/)![1];
  return csp.split(";").map((d) => d.trim().split(/\s+/)).find(([name]) => name === "connect-src")!.slice(1);
}

test("BP-01 : la CSP n'autorise de Hugging Face que les dossiers des deux modèles épinglés, plus son CDN", async () => {
  // le dossier de chaque modèle tel que l'app le demande sur le site publié
  const { modelDir } = await configAt("https://example.org/oui-dire/");
  const dirs = ["model.json", "voice-model.json"].map((f) => modelDir(JSON.parse(readFileSync(new URL(`../../app/assets/${f}`, import.meta.url), "utf8"))));
  for (const page of ["index.html", "diagnostic.html"]) {
    const sources = connectSources(page);
    // un chemin terminé par « / » couvre tout ce qui est dessous (CSP niveau 3)
    for (const dir of dirs) assert.ok(sources.some((s) => s.endsWith("/") && dir.startsWith(s)), `${page} : ${dir} non couvert par ${sources.join(" ")}`);
    assert.ok(!sources.includes("https://huggingface.co"), `${page} : tout huggingface.co reste autorisé`);
    assert.ok(sources.includes("https://*.hf.co"), `${page} : le CDN de redirection (us.aws.cdn.hf.co) doit rester autorisé`);
  }
});

test("BP-03 : affichée dans le cadre d'un autre site, l'app ne démarre pas et propose de s'ouvrir directement", async () => {
  // Arrange : une page dans une iframe (window.top différent de window.self), et un document réduit au minimum
  type Node = { tag: string; children: unknown[]; href?: string; target?: string; rel?: string; textContent?: string; append(...c: unknown[]): void; replaceChildren(...c: unknown[]): void };
  const make = (tag: string): Node => ({ tag, children: [], append(...c) { this.children.push(...c); }, replaceChildren(...c) { this.children = c; } });
  const body = make("body");
  body.children.push("l'app");
  const g = globalThis as Record<string, unknown>;
  g.window = { top: {}, self: {} };
  g.document = { body, createElement: make };
  try {
    // Act et Assert : le module refuse de se charger, ce qui arrête main.ts et diagnostic.ts qui l'importent
    await assert.rejects(configAt("https://example.org/oui-dire/?cadre"), { name: "FramedError" });
    const link = JSON.stringify(body.children);
    assert.ok(!link.includes("l'app"), "le contenu de l'app est retiré");
    assert.match(link, /"href":"https:\/\/example\.org\/oui-dire\/\?cadre"/);
    assert.match(link, /"target":"_blank"/);
  } finally {
    delete g.window;
    delete g.document;
  }
});

test("BP-03 : hors d'un cadre (window.top === window.self), l'app se charge", async () => {
  const g = globalThis as Record<string, unknown>;
  const self = {};
  g.window = { top: self, self };
  try {
    assert.equal((await configAt("https://example.org/oui-dire/?sans-cadre")).devHost, false);
  } finally {
    delete g.window;
  }
});
