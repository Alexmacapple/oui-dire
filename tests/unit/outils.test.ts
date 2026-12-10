// Les outils de développement et de test : fetch-model.mjs (miroir local du modèle), serve.mjs (serveur de test)
// et la lecture des WAV de référence. Aucun réseau ni serveur réel : fetch-model est lancé sur une copie, dans un
// dossier temporaire, avec un faux fetch ; serve.mjs est importé sans écouter.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import { wavSamples } from "../support/wav.ts";

const repo = fileURLToPath(new URL("../../", import.meta.url));

/** Un WAV dont l'en-tête est décrit par `fmt`, précédé d'un bloc LIST de taille impaire qui contient « data ». */
function wav({ rate = 16000, channels = 1 } = {}) {
  const samples = Buffer.from([1, 0, 2, 0, 3, 0, 4, 0]);
  const fmt = Buffer.alloc(24);
  fmt.write("fmt ", 0, "latin1");
  fmt.writeUInt32LE(16, 4);
  fmt.writeUInt16LE(1, 8);
  fmt.writeUInt16LE(channels, 10);
  fmt.writeUInt32LE(rate, 12);
  fmt.writeUInt32LE(rate * 2 * channels, 16);
  fmt.writeUInt16LE(2 * channels, 20);
  fmt.writeUInt16LE(16, 22);
  const list = Buffer.concat([Buffer.from("LIST", "latin1"), Buffer.from([9, 0, 0, 0]), Buffer.from("INFOdata!", "latin1"), Buffer.from([0])]);
  const data = Buffer.concat([Buffer.from("data", "latin1"), Buffer.from([samples.length, 0, 0, 0]), samples]);
  const body = Buffer.concat([Buffer.from("WAVE", "latin1"), fmt, list, data]);
  const riff = Buffer.alloc(8);
  riff.write("RIFF", 0, "latin1");
  riff.writeUInt32LE(body.length, 4);
  return { file: Buffer.concat([riff, body]), samples };
}

test("r1-z05-009 : wavSamples trouve le vrai bloc « data » après un bloc LIST impair qui contient la chaîne", () => {
  // Arrange
  const { file, samples } = wav();

  // Act et Assert
  assert.deepEqual(wavSamples(file), samples);
});

test("r1-z05-009 : wavSamples refuse un WAV qui n'est pas en 16 kHz mono (l'en-tête réécrit le fausserait)", () => {
  assert.throws(() => wavSamples(wav({ rate: 44100 }).file), /16 kHz mono 16 bits/);
  assert.throws(() => wavSamples(wav({ channels: 2 }).file), /16 kHz mono 16 bits/);
});

test("r1-z05-003 : un fichier servi qui disparaît coupe cette réponse sans arrêter le serveur ; r1-z05-004 : types MIME", async () => {
  // Arrange : serve.mjs importé, il n'écoute pas
  const serve = await import("../../scripts/serve.mjs" as string);
  let uncaught: unknown = null;
  const onUncaught = (error: unknown) => { uncaught = error; };
  process.on("uncaughtException", onUncaught);
  const res = new PassThrough();

  // Act
  serve.streamFile(join(tmpdir(), "oui-dire-fichier-absent"), res);
  await new Promise((resolve) => res.on("close", resolve));
  process.off("uncaughtException", onUncaught);

  // Assert
  assert.equal(uncaught, null);
  assert.equal(res.destroyed, true, "la réponse est coupée");
  assert.equal(serve.contentType("assets/fonts/a.woff2"), "font/woff2");
  assert.equal(serve.contentType("assets/fonts/OFL.txt"), "text/plain; charset=utf-8");
});

/** Le faux fetch chargé avant fetch-model.mjs : a.bin se coupe, b.bin arrive, c.bin (modèle de voix) se bloque. */
const FAKE_FETCH = `
const data = Buffer.from("0123456789");
globalThis.fetch = async (url, init) => {
  const name = url.slice(url.lastIndexOf("/") + 1);
  const body = new ReadableStream({
    start(controller) {
      init?.signal?.addEventListener("abort", () => controller.error(new DOMException("abandonné", "AbortError")));
      if (name === "b.bin") { controller.enqueue(new Uint8Array(data)); controller.close(); }
      if (name === "a.bin") { controller.enqueue(new Uint8Array(data.subarray(0, 5))); setTimeout(() => controller.error(new Error("connexion coupée")), 10); }
    },
  });
  return new Response(body);
};
`;

test("r1-z05-001 et 002 : une coupure ou un blocage n'arrêtent pas fetch-model, qui tente tous les fichiers et ne laisse aucun .part", () => {
  // Arrange : une copie du script, deux manifestes et un faux fetch dans un dossier temporaire
  const tmp = mkdtempSync(join(tmpdir(), "oui-dire-fetch-model-"));
  try {
    mkdirSync(join(tmp, "scripts"));
    mkdirSync(join(tmp, "app", "assets"), { recursive: true });
    copyFileSync(join(repo, "scripts", "fetch-model.mjs"), join(tmp, "scripts", "fetch-model.mjs"));
    const meta = { size: 10, sha256: createHash("sha256").update("0123456789").digest("hex") };
    writeFileSync(join(tmp, "app", "assets", "model.json"), JSON.stringify({ id: "m1", repo: "r/m1", revision: "x", files: { "a.bin": meta, "b.bin": meta } }));
    writeFileSync(join(tmp, "app", "assets", "voice-model.json"), JSON.stringify({ id: "m2", repo: "r/m2", revision: "x", files: { "c.bin": meta } }));
    writeFileSync(join(tmp, "faux-fetch.mjs"), FAKE_FETCH);

    // Act
    const run = spawnSync(process.execPath, ["--import", join(tmp, "faux-fetch.mjs"), join(tmp, "scripts", "fetch-model.mjs")], {
      cwd: tmp, encoding: "utf8", timeout: 20_000, env: { ...process.env, OUI_DIRE_DELAI_INACTIVITE_MS: "200" },
    });

    // Assert
    assert.equal(run.status, 1, `sortie : ${run.stdout}\n${run.stderr}`);
    assert.match(run.stderr, /échec {4}a\.bin : connexion coupée/);
    assert.match(run.stdout, /ok {7}b\.bin/);
    assert.match(run.stderr, /échec {4}c\.bin : aucune donnée reçue depuis 0\.2 s/);
    assert.ok(existsSync(join(tmp, "models", "m1", "b.bin")));
    const left = [...readdirSync(join(tmp, "models", "m1")), ...readdirSync(join(tmp, "models", "m2"))];
    assert.deepEqual(left.filter((name) => name.endsWith(".part")), []);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});
