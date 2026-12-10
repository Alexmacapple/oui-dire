// Adapté d'Earshot (Robert Wittams, licence Apache-2.0), fichier src/host.ts au commit
// 1fae56383b5d5eb9ac553cd78278004aaefd6445. Modifications pour Ouï-dire : retrait de la détection WebGPU,
// du décodeur de comparaison et des mesures d'usage ; ajout du nombre de fils et de l'état d'isolation dans
// ce que le chargement rapporte ; modèle de voix (loadVoice, embed) sur le modèle d'Earshot, moteur CPU seul ; loadVoice partage un
// chargement en cours au lieu d'en lancer un second.
//
// Le modèle lui-même, exécuté là où ce module est chargé (le worker du modèle, ou la page à défaut de worker).
// engine.ts est le côté page ; chaque méthode prend et rend des données simples ou des fonctions de rappel,
// pour pouvoir être appelée par postMessage.
import { Transcriber } from "./asr.ts";
import type { ChunkOptions, LoadOptions, TimedSegment, TranscriberResult } from "./asr.ts";
import { VoiceModel } from "./speaker.ts";
import type { VoiceLoadOptions } from "./speaker.ts";
import type { Segment, TranscribeOptions } from "./types.ts";

/** Ce qui a été chargé, et comment. */
export interface SpeechInfo {
  /** le moteur : toujours WebAssembly (CPU) */
  device: "wasm";
  /** fils d'exécution d'ONNX Runtime */
  threads: number;
  /** si le contexte qui exécute le modèle est isolé (condition des fils multiples) */
  isolated: boolean;
  /** d'où viennent les fichiers du modèle : "network", "opfs", "cache", ou une combinaison */
  source: string;
  loadMs: number;
  initMs: number;
}

/** Les options de transcribe() telles qu'elles traversent : les segments arrivent un par un. */
export interface WireTranscribeOptions extends TranscribeOptions {
  onSegment?: (seg: TimedSegment, at: number) => void | Promise<unknown>;
  onToken?: (partial: Segment) => void;
}

/** Ce que le chargement du modèle de voix rapporte. */
export interface VoiceInfo {
  /** le moteur : toujours WebAssembly (CPU) */
  device: "wasm";
  threads: number;
  isolated: boolean;
  /** d'où vient le fichier : "network", "opfs" ou "cache" */
  source: string;
  loadMs: number;
  initMs: number;
}

export class ModelHost {
  speech?: Transcriber;
  voice?: VoiceModel;
  /** le chargement du modèle de voix en cours ou fait : deux appels simultanés partagent le même */
  voiceLoading?: Promise<VoiceModel>;

  /** Répond dès que ce module est chargé : la page sait alors que le worker a démarré. */
  ping(): boolean { return true; }

  async loadSpeech(o: LoadOptions): Promise<SpeechInfo> {
    const isolated = globalThis.crossOriginIsolated === true;
    const t = await Transcriber.load({ ...o, threads: isolated ? Math.max(1, o.threads) : 1 });
    this.speech = t;
    return { device: t.device, threads: t.threads, isolated, source: t.source, loadMs: t.loadMs, initMs: t.initMs };
  }

  /** Charge le modèle de voix (sans effet s'il l'est déjà : le premier chargement fait foi). */
  async loadVoice(o: VoiceLoadOptions): Promise<VoiceInfo> {
    const isolated = globalThis.crossOriginIsolated === true;
    const threads = isolated ? Math.max(1, o.threads) : 1;
    // affecté avant l'attente : un second appel simultané ne crée pas une seconde session ONNX (environ 27 Mo)
    this.voiceLoading ??= VoiceModel.load({ ...o, threads }).catch((e: unknown) => {
      this.voiceLoading = undefined; // un échec n'empêche pas un nouvel essai
      throw e;
    });
    const v = (this.voice = await this.voiceLoading);
    return { device: "wasm", threads, isolated, source: v.source, loadMs: v.loadMs, initMs: v.initMs };
  }

  /** Une empreinte vocale, et le temps du modèle pour la calculer. */
  async embed(audio: Float32Array): Promise<{ print: Float32Array; ms: number }> {
    const print = await this.voice!.embed(audio);
    return { print, ms: this.voice!.lastRunMs || 0 };
  }

  transcribe(audio: Float32Array, { onSegment, onToken, ...o }: WireTranscribeOptions): Promise<TimedSegment[]> {
    return this.speech!.transcribe(audio, {
      ...o,
      onSegment: onSegment && ((seg, segs) => onSegment(seg, segs.indexOf(seg))),
      onToken: onToken && ((_segs, partial) => onToken(partial)),
    });
  }

  transcribeChunk(audio: Float32Array, o?: ChunkOptions): Promise<TranscriberResult> { return this.speech!.transcribeChunk(audio, o); }
}
