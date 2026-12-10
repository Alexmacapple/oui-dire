// Le moteur de transcription de Ouï-dire : l'enveloppe du code repris d'Earshot (src/engine/).
// Le reste de l'app ne connaît que ce module : charger le modèle, transcrire un flux.
import { APP_BASE, modelDir, requestedThreads } from "./config.ts";
import type { ModelDescription } from "./config.ts";
import { openModels, Speech } from "./engine/engine.ts";
import { LiveSession } from "./engine/live.ts";
import type { LiveOptions } from "./engine/live.ts";
import { modelDownload } from "./engine/modelstore.ts";
import type { ProgressFn } from "./engine/modelstore.ts";
import type { TimedSegment } from "./engine/asr.ts";

export type { SpeechInfo } from "./engine/engine.ts";
export type { TimedSegment } from "./engine/asr.ts";
export type { LiveUpdate } from "./engine/live.ts";
export { IntegrityError } from "./engine/modelstore.ts";
export { LiveSession, Speech };

/** La langue de transcription par défaut. */
export const DEFAULT_LANGUAGE = "fr";

/** Ce que cet appareil a du modèle : les octets qui restent à télécharger (0 si tout y est) et sa taille. */
export async function modelStatus(): Promise<{ missingBytes: number; totalBytes: number }> {
  const model: ModelDescription = await (await fetch(`${APP_BASE}assets/model.json`)).json();
  const totalBytes = Object.values(model.files).reduce((total, file) => total + file.size, 0);
  return { missingBytes: await modelDownload(modelDir(model), { files: model.files }), totalBytes };
}

/** Charge le modèle : depuis le stockage de l'appareil s'il y est, sinon par téléchargement vérifié. */
export async function loadModel(onProgress?: ProgressFn): Promise<Speech> {
  const model: ModelDescription = await (await fetch(`${APP_BASE}assets/model.json`)).json();
  const models = await openModels();
  return Speech.load(models, {
    base: APP_BASE,
    dir: modelDir(model),
    manifest: { files: model.files },
    threads: requestedThreads(),
    onProgress,
  });
}

/** Transcrit un audio entier (16 kHz mono, voir decodeAudioFile). onProgress reçoit les secondes déjà transcrites. */
export async function transcribeFile(
  speech: Speech,
  audio: Float32Array,
  options: { language?: string; onProgress?: (doneSeconds: number, text: string, segments: TimedSegment[]) => void } = {},
): Promise<TimedSegment[]> {
  return speech.transcribe(audio, {
    language: options.language ?? DEFAULT_LANGUAGE,
    onSegment: (segment, segments) => options.onProgress?.(segment.end, segments.map((s) => s.text).join(" "), segments),
  });
}

/** Prépare la transcription d'un flux (le micro). Appeler start() sur le résultat depuis un geste de l'utilisateur. */
export function transcribeStream(speech: Speech, options: Omit<LiveOptions, "language"> & { language?: string }): LiveSession {
  return new LiveSession(speech, { ...options, language: options.language ?? DEFAULT_LANGUAGE });
}
