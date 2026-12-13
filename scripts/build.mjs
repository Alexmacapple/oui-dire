// Assemble le site statique dans site/ : la page et ses ressources (app/), le TypeScript compilé (site/js/)
// et la variante WebAssembly seule d'ONNX Runtime Web, copiée de node_modules. Rien de site/ n'est versionné.
// Les fichiers du modèle n'y sont pas : hors développement, l'app les télécharge depuis Hugging Face.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const at = (path) => `${root}${path}`;

// Les trois seuls fichiers d'ONNX Runtime Web servis par le site. Les variantes jsep, asyncify et jspi
// portent WebGPU ou WebNN : elles ne sont jamais copiées.
const ORT_FILES = ["ort.wasm.min.mjs", "ort-wasm-simd-threaded.mjs", "ort-wasm-simd-threaded.wasm"];

rmSync(at("site"), { recursive: true, force: true });
mkdirSync(at("site/vendor/ort"), { recursive: true });
cpSync(at("app"), at("site"), { recursive: true });
execFileSync(at("node_modules/.bin/tsc"), ["-p", at("tsconfig.json")], { stdio: "inherit", cwd: root });
for (const file of ORT_FILES) {
  const source = at(`node_modules/onnxruntime-web/dist/${file}`);
  if (!existsSync(source)) throw new Error(`${file} est absent d'onnxruntime-web : lancer npm ci`);
  cpSync(source, at(`site/vendor/ort/${file}`));
}
cpSync(at("LICENSE"), at("site/LICENSE"));
cpSync(at("NOTICE"), at("site/NOTICE"));

// Le service worker reçoit la liste de tout ce que le site contient, et une version tirée du contenu : le
// moindre octet changé donne une nouvelle version, donc un nouveau cache chez l'utilisateur.
const assets = readdirSync(at("site"), { recursive: true, withFileTypes: true })
  .filter((entry) => entry.isFile())
  .map((entry) => `${entry.parentPath}/${entry.name}`.slice(at("site/").length))
  .filter((path) => path !== "sw.js")
  .sort();
const digest = createHash("sha256");
const integrity = {};
// chemin et longueur avant chaque contenu : deux sites différents ne peuvent pas donner le même flux d'octets
for (const path of [...assets, "sw.js"]) {
  const content = readFileSync(at(`site/${path}`));
  if (path !== "sw.js") integrity[path] = "sha256-" + createHash("sha256").update(content).digest("base64");
  digest.update(`${path}\0${content.length}\0`).update(content);
}
const version = digest.digest("hex").slice(0, 12);
const worker = readFileSync(at("site/sw.js"), "utf8");
if (!worker.includes('"__VERSION__"') || !worker.includes('"__INTEGRITY__"')) throw new Error("app/sw.js : repères de version ou de liste absents");
writeFileSync(at("site/sw.js"), worker.replace('"__VERSION__"', JSON.stringify(version)).replace('"__INTEGRITY__"', JSON.stringify(integrity)));
console.log(`site/ est prêt : version ${version}, ${assets.length} fichiers gardés hors connexion`);
