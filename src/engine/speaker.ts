// Adapté d'Earshot (Robert Wittams, licence Apache-2.0), fichier src/speaker.ts au commit
// 1fae56383b5d5eb9ac553cd78278004aaefd6445. Modifications pour Ouï-dire :
// - moteur CPU (WebAssembly) imposé : retrait du choix du moteur et de la liste de fournisseurs ;
// - ONNX Runtime servi depuis le site, nombre de fils choisi par l'appelant ;
// - le fichier du modèle vient d'un manifeste épinglé (taille et sha256 contrôlés par modelstore.ts)
//   au lieu d'une clé de stockage fixe ;
// - commentaires traduits.
//
// Empreintes vocales : 256 nombres qui disent qui parle, calculés par le ResNet34 de WeSpeaker
// (CC BY 4.0, entraîné sur VoxCeleb pour la vérification du locuteur : les empreintes se comparent donc
// d'un enregistrement à l'autre comme au sein d'un même enregistrement).
import * as ort from "./ort.ts";
import { ORT_DIR } from "./ort.ts";
import { fbank, NMEL } from "./fbank.ts";
import { exclusive } from "./ortlock.ts";
import { fetchCached, pruneStore, storeName } from "./modelstore.ts";
import type { Manifest, ProgressFn, StoreSource } from "./modelstore.ts";
import type { VoiceEmbedder } from "./types.ts";

/** Ce qu'il faut pour charger le modèle de voix. */
export interface VoiceLoadOptions {
  /** l'URL du dossier du fichier du modèle */
  dir: string;
  /** le manifeste épinglé : le fichier téléchargé lui est comparé (taille, sha256) */
  manifest: Manifest;
  /** fils d'exécution d'ONNX Runtime ; plus de 1 exige une page isolée (crossOriginIsolated) */
  threads: number;
  onProgress?: ProgressFn;
}

export class VoiceModel implements VoiceEmbedder {
  session!: ort.InferenceSession;
  /** d'où vient le fichier du modèle : "opfs", "cache" ou "network" */
  source!: StoreSource;
  /** ms pour obtenir le fichier, puis pour créer la session */
  loadMs!: number;
  initMs!: number;
  /** ms de la dernière exécution du modèle (sans l'attente du verrou) */
  lastRunMs?: number;

  static async load({ dir, manifest, threads, onProgress }: VoiceLoadOptions): Promise<VoiceModel> {
    const m = new VoiceModel();
    const files = Object.keys(manifest.files);
    if (files.length !== 1) throw new Error("le manifeste du modèle de voix doit lister un seul fichier");
    const [file] = files;
    const meta = manifest.files[file];
    // à fixer avant la première session : ONNX Runtime les lit une fois, quand il charge son module WebAssembly
    ort.env.wasm.wasmPaths = ORT_DIR;
    ort.env.wasm.numThreads = threads;
    // récupérer d'abord, puis créer la session dans la file du modèle : le modèle de parole peut se charger en même temps
    let t0 = performance.now();
    const { buf, source } = await fetchCached(`${dir}${file}`, meta, onProgress); // gardé sur l'appareil, comme le modèle de parole
    pruneStore(new Set([storeName(`${dir}${file}`, meta.sha256)]), dir); // retire les versions précédentes
    m.source = source;
    m.loadMs = performance.now() - t0;
    t0 = performance.now();
    m.session = await exclusive(() => ort.InferenceSession.create(buf, { executionProviders: ["wasm"], logSeverityLevel: 3 }));
    m.initMs = performance.now() - t0;
    return m;
  }

  /** Une empreinte de norme 1 pour de l'audio 16 kHz (au moins 1 s environ pour qu'elle serve). */
  async embed(audio: Float32Array): Promise<Float32Array> {
    const { data, frames } = fbank(audio);
    const out = await exclusive(async () => {
      const t0 = performance.now();
      try { return await this.session.run({ feats: new ort.Tensor("float32", data, [1, frames, NMEL]) }); }
      finally { this.lastRunMs = performance.now() - t0; } // le temps du modèle, pas l'attente du verrou
    });
    const e = out.embs.data as Float32Array; // l'empreinte en float32
    let n = 0;
    for (const v of e) n += v * v;
    n = Math.sqrt(n) || 1;
    return Float32Array.from(e, (v) => v / n);
  }
}
