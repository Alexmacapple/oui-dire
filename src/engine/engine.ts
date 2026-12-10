// Adapté d'Earshot (Robert Wittams, licence Apache-2.0), fichier src/engine.ts au commit
// 1fae56383b5d5eb9ac553cd78278004aaefd6445. Modifications pour Ouï-dire : le worker n'est plus choisi selon
// WebGPU (il sert dès qu'il démarre) ; retrait du décodeur de comparaison ; modèle de voix (classe Voice) en moteur CPU seul, chargé avec un manifeste épinglé ; délai de démarrage du worker.
//
// Le chemin de la page vers le modèle. Il tourne dans un worker, pour que la transcription ne retienne jamais
// la page (affichage, défilement), sinon sur la page elle-même. Dans les deux cas la page voit le même objet Speech.
import { connect, own } from "./rpc.ts";
import type { Remote } from "./rpc.ts";
import type { ModelHost, SpeechInfo, VoiceInfo } from "./host.ts";
import type { VoiceLoadOptions } from "./speaker.ts";
import type { ChunkOptions, LoadOptions, TimedSegment, TranscribeAllOptions, TranscriberResult } from "./asr.ts";
import type { ChunkTranscriber, VoiceEmbedder } from "./types.ts";

export type { SpeechInfo, VoiceInfo } from "./host.ts";
/** Où tourne le modèle. */
export type Where = "worker" | "page";

/**
 * Délai pour que le worker réponde à son premier appel (son module et ONNX Runtime chargés). Un worker muet, sans
 * erreur, laisserait sinon l'app sur « Chargement du modèle… » ; passé ce délai, le modèle tourne sur la page.
 */
export const WORKER_START_TIMEOUT_MS = 60_000;

/** Où est le modèle, une fois choisi. */
export interface Models { host: Remote<ModelHost>; where: Where }

async function pageHost(): Promise<Models> {
  const { ModelHost } = await import("./host.ts"); // charge ONNX Runtime sur la page
  return { host: new ModelHost() as unknown as Remote<ModelHost>, where: "page" };
}

/** Démarre l'hôte du modèle : un worker s'il démarre, la page sinon (ou si `want` le demande). */
export async function openModels(want: Where | null = null): Promise<Models> {
  if (want === "page" || !globalThis.Worker) return pageHost();
  let worker: Worker | null = null;
  try {
    worker = new Worker(new URL("./engine_worker.js", import.meta.url), { type: "module" });
    const started = worker;
    const failed = new Promise<never>((_, rej) => started.addEventListener("error", (e) => rej(new Error(e.message || "le worker du modèle n'a pas démarré")), { once: true }));
    const host = connect<ModelHost>(worker);
    let timer: ReturnType<typeof setTimeout> | undefined;
    const mute = new Promise<never>((_, rej) => (timer = setTimeout(() => rej(new Error(`le worker du modèle n'a pas démarré en ${WORKER_START_TIMEOUT_MS / 1000} s`)), WORKER_START_TIMEOUT_MS)));
    // une réponse prouve que le module du worker (et ONNX Runtime avec lui) s'est chargé
    await Promise.race([host.ping(), failed, mute]).finally(() => clearTimeout(timer));
    return { host, where: "worker" };
  } catch (e) {
    worker?.terminate(); // un worker muet ou en erreur ne doit pas rester chargé
    if (want === "worker") throw e;
    console.info("le modèle tourne sur la page :", (e as Error).message);
    return pageHost();
  }
}

/** Le modèle de transcription. */
export class Speech implements ChunkTranscriber {
  host: Remote<ModelHost>;
  info: SpeechInfo;
  where: Where;
  constructor(m: Models, info: SpeechInfo) { this.host = m.host; this.where = m.where; this.info = info; }

  static async load(m: Models, o: LoadOptions): Promise<Speech> {
    return new Speech(m, await m.host.loadSpeech(o));
  }

  /** Transcrit un audio de n'importe quelle longueur (voir Transcriber.transcribe). */
  async transcribe(audio: Float32Array, { onSegment, onToken, ...o }: TranscribeAllOptions = {}): Promise<TimedSegment[]> {
    const segs: TimedSegment[] = []; // les segments jusqu'ici, tenus ici à partir de ce qui traverse
    const result = await this.host.transcribe(own(audio), {
      ...o,
      onSegment: (seg, at) => { segs.splice(at, 0, seg); return onSegment?.(seg, segs); },
      onToken: onToken && ((partial) => onToken(segs, partial)),
    });
    return segs.length === result.length ? segs : result;
  }

  transcribeChunk(audio: Float32Array, o?: ChunkOptions): Promise<TranscriberResult> { return this.host.transcribeChunk(own(audio), o); }
}

/** Le modèle de voix : des empreintes vocales pour distinguer les locuteurs. */
export class Voice implements VoiceEmbedder {
  host: Remote<ModelHost>;
  info: VoiceInfo;
  lastRunMs?: number;
  constructor(m: Models, info: VoiceInfo) { this.host = m.host; this.info = info; }

  /** Charge le modèle de voix là où tourne déjà le modèle de parole (m peut être un Speech). */
  static async load(m: Models, o: VoiceLoadOptions): Promise<Voice> {
    return new Voice(m, await m.host.loadVoice(o));
  }

  async embed(audio: Float32Array): Promise<Float32Array> {
    const { print, ms } = await this.host.embed(own(audio));
    this.lastRunMs = ms;
    return print;
  }
}
