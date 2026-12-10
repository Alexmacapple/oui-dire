// Le transcripteur (src/engine/asr.ts) et ses fichiers annexes, sans ONNX Runtime : ort.ts est remplacé par une
// doublure minimale, le temps de ces tests (r1-z01-005, r1-z01-012).
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { afterEach, test } from "node:test";

const ORT_STUB = `data:text/javascript,${encodeURIComponent(`
export class Tensor { constructor(type, data, dims) { this.type = type; this.data = data; this.dims = dims; } dispose() {} }
export const env = { wasm: {} };
export const ORT_DIR = "/vendor/ort/";
`)}`;
registerHooks({
  resolve(specifier, context, next) {
    const resolved = next(specifier, context);
    return /\/src\/engine\/ort\.ts$/.test(resolved.url) ? { url: ORT_STUB, shortCircuit: true } : resolved;
  },
});
const { Transcriber } = await import("../../src/engine/asr.ts");
const { Tokenizer } = await import("../../src/engine/tokenizer.ts");
const { CtcTokenizer } = await import("../../src/engine/align.ts");

const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
});

test("r1-z01-005 : un alignement des mots en échec ne fait pas échouer un texte décodé", async () => {
  // Arrange : un transcripteur dont l'alignement lève (tokenizer d'alignement absent)
  const t = Object.create(Transcriber.prototype) as InstanceType<typeof Transcriber>;
  t.tokenizer = { decode: () => "bonjour à tous", vocab: [], special: new Set() } as never;
  t.ctcTokenizer = null as never;
  let disposed = 0;
  const tensor = { dispose: () => disposed++ };

  // Act
  const result = await t.finish([1, 2, 3], { features: 0, encoder: 0, decoder: 0, tokens: 0 }, 0,
    { frames: 100, feats: tensor as never, enc: { h_ts: tensor, h_wb: tensor } as never, timestamps: true, language: "fr" });

  // Assert
  assert.equal(result.text, "bonjour à tous");
  assert.equal(result.words, undefined);
  assert.match(result.alignmentError ?? "", /alignement/);
  assert.equal(disposed, 2, "h_ts et h_wb sont libérés");
});

for (const [name, load] of [["tokenizer.json", (url: string) => Tokenizer.load(url)], ["ctc_tokenizer.json", (url: string) => CtcTokenizer.load(url)]] as const) {
  test(`r1-z01-012 : ${name} absent (404) donne une erreur qui nomme le fichier et le statut`, async () => {
    globalThis.fetch = async () => new Response("<html>introuvable</html>", { status: 404, statusText: "Not Found" });
    await assert.rejects(load(`/assets/${name}`), (e: Error) => e.message.includes(name) && e.message.includes("404"));
  });
}

test("r1-z02-010 : deux chargements simultanés du modèle de voix n'en créent qu'un", async () => {
  // Arrange : un VoiceModel.load lent, compté
  const { ModelHost } = await import("../../src/engine/host.ts");
  const { VoiceModel } = await import("../../src/engine/speaker.ts");
  const realLoad = VoiceModel.load;
  let loads = 0;
  VoiceModel.load = (async () => {
    loads++;
    await new Promise((resolve) => setTimeout(resolve, 10));
    return { source: "opfs", loadMs: 1, initMs: 1 };
  }) as never;
  try {
    const host = new ModelHost();
    const options = { dir: "/m/", manifest: { files: {} }, threads: 1 } as never;

    // Act
    await Promise.all([host.loadVoice(options), host.loadVoice(options)]);

    // Assert
    assert.equal(loads, 1);
  } finally {
    VoiceModel.load = realLoad;
  }
});

test("r1-z02-013 : un worker qui démarre sans jamais répondre ne bloque pas le chargement", async (context) => {
  // Arrange : un worker muet, ni réponse ni erreur
  const { openModels, WORKER_START_TIMEOUT_MS } = await import("../../src/engine/engine.ts");
  let terminated = false;
  class MuteWorker extends EventTarget {
    postMessage(): void {}
    terminate(): void { terminated = true; }
  }
  const realWorker = globalThis.Worker;
  Object.defineProperty(globalThis, "Worker", { value: MuteWorker, configurable: true, writable: true });
  context.mock.timers.enable({ apis: ["setTimeout"] });
  try {
    // Act
    let outcome = "pending";
    void openModels("worker").then(() => (outcome = "resolved"), (e: Error) => (outcome = `rejected: ${e.message}`));
    for (let i = 0; i < 20; i++) await Promise.resolve();
    context.mock.timers.tick((WORKER_START_TIMEOUT_MS ?? 0) + 1);
    for (let i = 0; i < 20; i++) await Promise.resolve();

    // Assert
    assert.match(outcome, /^rejected: .*n'a pas démarré/);
    assert.equal(terminated, true, "le worker muet est arrêté");
  } finally {
    context.mock.timers.reset();
    Object.defineProperty(globalThis, "Worker", { value: realWorker, configurable: true, writable: true });
  }
});
