// Le choix de la langue (src/languages.ts) et la lecture des descriptions du modèle (src/transcription.ts).
import assert from "node:assert/strict";
import { afterEach, test } from "node:test";

Object.defineProperty(globalThis, "location", { value: new URL("https://exemple.test/oui-dire/"), configurable: true });
let stored: string | null = null;
Object.defineProperty(globalThis, "localStorage", {
  value: { getItem: () => stored, setItem: (_key: string, value: string) => (stored = value) },
  configurable: true,
});
const { chooseLanguage, chosenLanguage, languageName } = await import("../../src/languages.ts");
const { loadVoiceModel, modelStatus } = await import("../../src/transcription.ts");

const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
  stored = null;
});

test("r1-z03-010 : une clé du prototype (constructor, toString) n'est pas une langue", () => {
  for (const key of ["constructor", "toString", "__proto__"]) {
    stored = key;
    assert.equal(chosenLanguage(), "fr", `${key} stocké : on reste au français`);
    assert.throws(() => chooseLanguage(key), /langue inconnue/);
    assert.equal(languageName(key), key);
  }
  stored = "de";
  assert.equal(chosenLanguage(), "de");
});

test("r1-z04-011 : model.json et voice-model.json en erreur HTTP donnent une erreur qui nomme le fichier", async () => {
  globalThis.fetch = async () => new Response("<html>portail captif</html>", { status: 503 });
  await assert.rejects(modelStatus(), (e: Error) => e.message.includes("model.json") && e.message.includes("503"));
  await assert.rejects(loadVoiceModel(null as never), (e: Error) => e.message.includes("voice-model.json") && e.message.includes("503"));
});
