// Mesure l'espace que prendrait une heure d'audio dans chaque format candidat pour le stockage des séances
// (ticket #10, docs/adr/0001-format-audio.md). Lancer : node scripts/measure-audio-formats.mjs
// Le fichier de référence (une minute de parole française, deux voix) est joué en temps réel dans Chromium et
// dans WebKit ; chaque format est mesuré sur des tranches de 5 secondes, comme l'app les écrit.
import { createServer } from "node:http";
import { readFileSync } from "node:fs";
import { chromium, webkit } from "@playwright/test";
import { wavSamples } from "../tests/support/wav.ts";

const FIXTURE = new URL("../tests/fixtures/audio/fr-deux-voix.wav", import.meta.url);
const PORT = 8795;
const wav = readFileSync(FIXTURE);
// les étiquettes « 16 kHz, mono » et le calcul de la loi µ supposent ce format : le vérifier (lève sinon)
wavSamples(wav);
const server = createServer((request, response) => {
  if (request.url === "/audio.wav") response.writeHead(200, { "content-type": "audio/wav" }).end(wav);
  else response.writeHead(200, { "content-type": "text/html" }).end("<!doctype html><title>mesure</title>");
}).listen(PORT, "127.0.0.1");

/** Exécuté dans la page. */
async function measure() {
  const SLICE_SECONDS = 5;
  const bytes = await (await fetch("/audio.wav")).arrayBuffer();
  const context = new AudioContext();
  const buffer = await context.decodeAudioData(bytes.slice(0));
  const seconds = buffer.duration;
  const perHour = (size) => Math.round((size / seconds) * 3600 / 1e5) / 10; // Mo par heure, une décimale
  const results = [];

  // PCM 16 bits mono 16 kHz : le fichier de référence lui-même, sans son en-tête
  // les données suivent le bloc « data », qui n'est pas forcément à l'octet 36 (un bloc LIST peut le précéder)
  const head = new Uint8Array(bytes);
  // un bloc de taille impaire est suivi d'un octet de bourrage (RIFF) ; sans bloc « data », s'arrêter en fin de fichier
  const view = new DataView(bytes);
  let at = 12;
  while (at + 8 <= bytes.byteLength && String.fromCharCode(...head.subarray(at, at + 4)) !== "data") {
    const size = view.getUint32(at + 4, true);
    at += 8 + size + (size & 1);
  }
  if (at + 8 > bytes.byteLength) throw new Error("bloc « data » absent du fichier de référence");
  const pcm = new Int16Array(bytes.slice(at + 8, at + 8 + new DataView(bytes).getUint32(at + 4, true)));
  results.push({ format: "PCM 16 bits, 16 kHz, mono", megabytesPerHour: perHour(pcm.byteLength), independentSlices: "oui", lossless: "oui" });

  // le même PCM, chaque tranche compressée sans perte (deflate)
  if (typeof CompressionStream === "function") {
    let total = 0;
    for (let start = 0; start < pcm.length; start += SLICE_SECONDS * 16000) {
      const slice = pcm.subarray(start, start + SLICE_SECONDS * 16000);
      const stream = new Blob([slice]).stream().pipeThrough(new CompressionStream("deflate-raw"));
      total += (await new Response(stream).arrayBuffer()).byteLength;
    }
    results.push({ format: "PCM 16 bits compressé sans perte (deflate), par tranche", megabytesPerHour: perHour(total), independentSlices: "oui", lossless: "oui" });
  } else results.push({ format: "PCM compressé (deflate)", megabytesPerHour: null, note: "CompressionStream absent" });

  // loi µ, 8 bits par échantillon : la téléphonie
  results.push({ format: "Loi µ 8 bits, 16 kHz, mono (calculé)", megabytesPerHour: perHour(pcm.length), independentSlices: "oui", lossless: "non" });

  // l'encodeur du navigateur (MediaRecorder), par tranches de 5 s, au format qu'il choisit puis à 32 kbit/s
  for (const options of [{}, { audioBitsPerSecond: 32000 }]) {
    if (typeof MediaRecorder !== "function") {
      results.push({ format: "MediaRecorder", megabytesPerHour: null, note: "MediaRecorder absent" });
      break;
    }
    const source = context.createBufferSource();
    source.buffer = buffer;
    const destination = context.createMediaStreamDestination();
    source.connect(destination);
    const recorder = new MediaRecorder(destination.stream, options);
    const chunks = [];
    recorder.ondataavailable = (event) => chunks.push(event.data);
    const stopped = new Promise((resolve) => (recorder.onstop = resolve));
    recorder.start(SLICE_SECONDS * 1000);
    source.start();
    await new Promise((resolve) => (source.onended = resolve));
    recorder.stop();
    await stopped;
    const total = chunks.reduce((sum, chunk) => sum + chunk.size, 0);
    // une tranche prise seule (la deuxième) se décode-t-elle ? C'est ce qu'exige la sauvegarde au fil de l'eau :
    // après une coupure, chaque tranche écrite doit rester lisible sans les autres.
    const decodes = async (blob) => {
      try {
        return (await context.decodeAudioData(await blob.arrayBuffer())).duration > 1;
      } catch {
        return false;
      }
    };
    results.push({
      format: `MediaRecorder ${recorder.mimeType}${options.audioBitsPerSecond ? ", 32 kbit/s demandés" : ", débit par défaut"}`,
      megabytesPerHour: perHour(total),
      independentSlices: chunks.length > 1 && (await decodes(chunks[1])) ? "oui" : "non",
      wholeDecodes: (await decodes(new Blob(chunks, { type: recorder.mimeType }))) ? "oui" : "non",
      lossless: "non",
      chunks: chunks.length,
    });
  }
  return { seconds: Math.round(seconds * 10) / 10, results };
}

// une erreur (lancement du navigateur, page.evaluate) ne doit pas laisser le serveur ouvert et le processus en vie
try {
  for (const [name, type] of [["Chromium", chromium], ["WebKit", webkit]]) {
    const browser = await type.launch(name === "Chromium" ? { args: ["--autoplay-policy=no-user-gesture-required"] } : {});
    try {
      const page = await browser.newPage();
      await page.goto(`http://127.0.0.1:${PORT}/`);
      const { seconds, results } = await page.evaluate(measure);
      console.log(`\n${name} ${browser.version()} — fichier de ${seconds} s`);
      for (const result of results) console.log(JSON.stringify(result));
    } finally {
      await browser.close();
    }
  }
} finally {
  server.close();
}
