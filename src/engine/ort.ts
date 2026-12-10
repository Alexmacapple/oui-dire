// Adapté d'Earshot (Robert Wittams, licence Apache-2.0), fichier src/ort.ts au commit
// 1fae56383b5d5eb9ac553cd78278004aaefd6445. Modifications pour Ouï-dire : la variante WebAssembly seule
// d'ONNX Runtime Web remplace la variante WebGPU, et elle est servie depuis le site au lieu d'un CDN.
// Importée par chemin relatif plutôt que par une import map, pour que le worker du modèle (qui n'a pas
// d'import map) charge le même fichier.
export * from "../../vendor/ort/ort.wasm.min.mjs";

/** Le dossier du site qui sert ort.wasm.min.mjs et son module WebAssembly. */
export const ORT_DIR = new URL("../../vendor/ort/", import.meta.url).href;
