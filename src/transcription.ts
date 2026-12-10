// Le moteur de transcription de Ouï-dire : l'enveloppe du code repris d'Earshot (src/engine/).
// Le reste de l'app ne connaît que ce module : charger le modèle, transcrire un flux.
import { APP_BASE, modelDir, requestedThreads } from "./config.ts";
import type { ModelDescription } from "./config.ts";
import { openModels, Speech, Voice } from "./engine/engine.ts";
import { LiveSession } from "./engine/live.ts";
import type { LiveOptions } from "./engine/live.ts";
import { modelDownload } from "./engine/modelstore.ts";
import type { ProgressFn } from "./engine/modelstore.ts";
import type { TimedSegment } from "./engine/asr.ts";

export type { SpeechInfo, VoiceInfo } from "./engine/engine.ts";
export { Speakers, labelSpeakers } from "./engine/speakers.ts";
export type { Embed, SegmentSpeakers, SpeakerSegment, SpeakerState } from "./engine/speakers.ts";
export type { TimedSegment } from "./engine/asr.ts";
export type { LiveUpdate } from "./engine/live.ts";
export { IntegrityError } from "./engine/modelstore.ts";
export { LiveSession, Speech, Voice };

/** Lit une description du modèle ; une réponse d'erreur (404, portail captif) est une erreur qui nomme le fichier. */
async function fetchDescription(name: string): Promise<ModelDescription> {
  const res = await fetch(`${APP_BASE}assets/${name}`);
  if (!res.ok) throw new Error(`description du modèle illisible : ${name} (HTTP ${res.status})`);
  return res.json();
}

/** La langue de transcription par défaut. */
export const DEFAULT_LANGUAGE = "fr";

/** Ce que cet appareil a du modèle : les octets qui restent à télécharger (0 si tout y est) et sa taille. */
export async function modelStatus(): Promise<{ missingBytes: number; totalBytes: number }> {
  const model = await fetchDescription("model.json");
  const totalBytes = Object.values(model.files).reduce((total, file) => total + file.size, 0);
  return { missingBytes: await modelDownload(modelDir(model), { files: model.files }), totalBytes };
}

/** Charge le modèle : depuis le stockage de l'appareil s'il y est, sinon par téléchargement vérifié. */
export async function loadModel(onProgress?: ProgressFn): Promise<Speech> {
  const model = await fetchDescription("model.json");
  const models = await openModels();
  return Speech.load(models, {
    base: APP_BASE,
    dir: modelDir(model),
    manifest: { files: model.files },
    threads: requestedThreads(),
    onProgress,
  });
}

/** Charge le modèle de voix (empreintes des locuteurs, environ 27 Mo), là où tourne déjà le modèle de parole :
 * depuis le stockage de l'appareil s'il y est, sinon par téléchargement vérifié (taille et sha256). */
export async function loadVoiceModel(speech: Speech, onProgress?: ProgressFn): Promise<Voice> {
  const model = await fetchDescription("voice-model.json");
  return Voice.load(speech, {
    dir: modelDir(model),
    manifest: { files: model.files },
    threads: requestedThreads(),
    onProgress,
  });
}

/**
 * Transcrit un audio entier (16 kHz mono, voir decodeAudioFile). onProgress reçoit les secondes déjà transcrites.
 * Si onProgress rend une promesse, le moteur l'attend avant l'énoncé suivant (src/engine/asr.ts, onSegment) : c'est
 * ainsi que le rattrapage se met en pause. Ce que rend onProgress doit donc être transmis tel quel au moteur.
 */
export async function transcribeFile(
  speech: Speech,
  audio: Float32Array,
  options: { language?: string; onProgress?: (doneSeconds: number, text: string, segments: TimedSegment[]) => void | Promise<unknown> } = {},
): Promise<TimedSegment[]> {
  return speech.transcribe(audio, {
    language: options.language ?? DEFAULT_LANGUAGE,
    // rend ce que rend onProgress : une promesse suspend le moteur jusqu'à sa fin
    onSegment: (segment, segments) => options.onProgress?.(segment.end, segments.map((s) => s.text).join(" "), segments),
  });
}

/** Prépare la transcription d'un flux (le micro). Appeler start() sur le résultat depuis un geste de l'utilisateur. */
export function transcribeStream(speech: Speech, options: Omit<LiveOptions, "language"> & { language?: string }): LiveSession {
  return new LiveSession(speech, { ...options, language: options.language ?? DEFAULT_LANGUAGE });
}
