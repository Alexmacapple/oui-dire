// Assemble le site statique dans site/ : la page et ses ressources (app/), le TypeScript compilé (site/js/)
// et la variante WebAssembly seule d'ONNX Runtime Web, copiée de node_modules. Rien de site/ n'est versionné.
// Les fichiers du modèle n'y sont pas : hors développement, l'app les télécharge depuis Hugging Face.
import { execFileSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, rmSync } from "node:fs";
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
console.log("site/ est prêt");
