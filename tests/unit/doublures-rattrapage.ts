// Doublures pour tester le rattrapage (src/catchup.ts) sous Node : un stockage en mémoire à la place d'IndexedDB,
// un faux moteur qui note l'audio reçu, et un verrou d'enregistrement piloté. installCatchUpDoubles() détourne les
// imports de src/store.ts, src/transcription.ts et src/recorder.ts faits depuis src/catchup.ts vers ce fichier.
import { registerHooks } from "node:module";
import { migrate } from "../../src/sessions.ts";
import type { Session } from "../../src/sessions.ts";

type Segment = { start: number; end: number; text: string; words?: { text: string; start: number; end: number }[] };
/** comme le vrai moteur, qui attend la promesse rendue avant de transcrire la suite (src/engine/asr.ts, onSegment) */
type Progress = (doneSeconds: number, text: string, segments: Segment[]) => void | Promise<unknown>;

export const fake = {
  sessions: new Map<string, Session>(),
  /** l'audio sauvegardé de chaque morceau, clé séance/morceau */
  audio: new Map<string, Int16Array>(),
  /** la longueur, en échantillons, de chaque audio passé au moteur */
  transcribed: [] as number[],
  /** vrai : un autre contexte tient le verrou d'enregistrement */
  recording: false,
  /** appelé entre la lecture de la copie et le test du verrou, pour simuler un autre onglet */
  beforeLockCheck: undefined as (() => void) | undefined,
  putCalls: 0,
  /** remplace le faux moteur : un moteur figé, ou des mots horodatés */
  engine: undefined as ((audio: Float32Array, onProgress: Progress) => Promise<Segment[]>) | undefined,
  reset(): void {
    this.sessions.clear();
    this.audio.clear();
    this.transcribed = [];
    this.recording = false;
    this.beforeLockCheck = undefined;
    this.putCalls = 0;
    this.engine = undefined;
  },
};

// --- le faux src/recorder.ts ---

export async function recordingInProgress(): Promise<boolean> {
  fake.beforeLockCheck?.();
  return fake.recording;
}

// --- le faux src/store.ts ---

export async function getSession(id: string): Promise<Session | null> {
  const stored = fake.sessions.get(id);
  return stored ? migrate(structuredClone(stored)).session : null;
}

export async function putSession(session: Session): Promise<void> {
  fake.putCalls++;
  fake.sessions.set(session.id, structuredClone(session));
}

export async function amendSession(id: string, change: (stored: Session) => void): Promise<Session | null> {
  const stored = fake.sessions.get(id);
  if (!stored) return null;
  const copy = structuredClone(stored);
  change(copy);
  fake.sessions.set(id, copy);
  return structuredClone(copy);
}

export async function readPieceAudio(sessionId: string, pieceId: string): Promise<Int16Array> {
  return fake.audio.get(`${sessionId}/${pieceId}`) ?? new Int16Array(0);
}

export function toFloat32(pcm: Int16Array): Float32Array {
  return Float32Array.from(pcm, (sample) => sample / 0x7fff);
}

// --- le faux src/transcription.ts : un segment par tranche de 10 s, texte « mot » ---

export async function transcribeFile(
  _speech: unknown,
  audio: Float32Array,
  options: { onProgress?: Progress } = {},
): Promise<Segment[]> {
  fake.transcribed.push(audio.length);
  if (fake.engine) return fake.engine(audio, (...args) => options.onProgress?.(...args));
  const seconds = audio.length / 16_000;
  const segments: Segment[] = [];
  for (let start = 0; start < seconds; start += 10) {
    segments.push({ start, end: Math.min(seconds, start + 10), text: "mot" });
    options.onProgress?.(segments[segments.length - 1].end, "", [...segments]);
  }
  return segments;
}

export function installCatchUpDoubles(): void {
  const self = import.meta.url;
  registerHooks({
    resolve(specifier, context, next) {
      const resolved = next(specifier, context);
      if (context.parentURL?.endsWith("/src/catchup.ts") && /\/src\/(store|transcription|recorder)\.ts$/.test(resolved.url)) return { ...resolved, url: self };
      return resolved;
    },
  });
}
