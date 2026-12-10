// Miroir local du modèle pour les tests : télécharge dans models/<id>/ les fichiers listés par
// app/assets/model.json et app/assets/voice-model.json, depuis Hugging Face à la révision épinglée, et vérifie taille et sha256.
// Un fichier déjà présent et conforme n'est pas retéléchargé. models/ n'est jamais versionné.
import { createHash } from "node:crypto";
import { createReadStream, createWriteStream, existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync } from "node:fs";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";

const root = new URL("../", import.meta.url);
// le modèle de parole, et le modèle de voix (identification des locuteurs)
const manifests = ["app/assets/model.json", "app/assets/voice-model.json"];

async function sha256(path) {
  const hash = createHash("sha256");
  await pipeline(createReadStream(path), hash);
  return hash.digest("hex");
}

async function conforms(path, { size, sha256: expected }) {
  return existsSync(path) && statSync(path).size === size && (await sha256(path)) === expected;
}

let failed = false;
for (const manifest of manifests) {
  const model = JSON.parse(readFileSync(new URL(manifest, root), "utf8"));
  const dir = new URL(`models/${model.id}/`, root);
  mkdirSync(dir, { recursive: true });
  for (const [name, meta] of Object.entries(model.files)) {
    const path = new URL(name, dir);
    if (await conforms(path, meta)) {
      console.log(`ok       ${name}`);
      continue;
    }
    const url = `https://huggingface.co/${model.repo}/resolve/${model.revision}/${name}`;
    console.log(`download ${name} (${(meta.size / 1e6).toFixed(1)} Mo)`);
    const res = await fetch(url);
    if (!res.ok || !res.body) {
      console.error(`échec    ${name} : ${res.status} ${res.statusText}`);
      failed = true;
      continue;
    }
    const tmp = new URL(`${name}.part`, dir);
    await pipeline(Readable.fromWeb(res.body), createWriteStream(tmp));
    if (await conforms(tmp, meta)) {
      renameSync(tmp, path);
      console.log(`ok       ${name}`);
    } else {
      rmSync(tmp, { force: true });
      console.error(`refusé   ${name} : taille ou sha256 différents du manifeste`);
      failed = true;
    }
  }
}
process.exit(failed ? 1 : 0);
