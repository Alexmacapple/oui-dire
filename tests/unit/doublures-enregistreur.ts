// Doublures pour tester l'enregistreur (src/recorder.ts) sous Node : un stockage en mémoire à la place
// d'IndexedDB, et le vrai moteur en direct (src/engine/live.ts) branché sur un faux moteur de transcription, sans
// micro. installDoubles() détourne les imports de src/store.ts et src/transcription.ts faits depuis src/ vers ce
// fichier ; les autres imports, y compris ceux de ce fichier (dont pieceRecord de src/store.ts), restent les vrais
// modules.
import { registerHooks } from "node:module";
import { LiveSession } from "../../src/engine/live.ts";
import type { LiveOptions } from "../../src/engine/live.ts";
import type { ChunkResult, ChunkTranscriber, TranscribeOptions } from "../../src/engine/types.ts";
import { migrate } from "../../src/sessions.ts";
import type { Session } from "../../src/sessions.ts";
import { keepsAudio, pieceRecord } from "../../src/store.ts";
import type { PieceSaved, PieceWrite } from "../../src/store.ts";

export const SAMPLE_RATE = 16_000;

/** L'état du faux stockage, que les tests lisent et pilotent. */
export const storage = {
  sessions: new Map<string, Session>(),
  /** clé : séance/morceau/rang ; valeur : nombre d'échantillons */
  slices: new Map<string, number>(),
  /** erreurs à lever, dans l'ordre, par les prochaines écritures de tranche (undefined : écriture normale) */
  sliceFailures: [] as unknown[],
  /** erreur à lever par la prochaine écriture de fiche sans tranche */
  pieceFailure: undefined as unknown,
  /** si donnée, chaque écriture de tranche attend cette promesse avant d'écrire (transaction IndexedDB bloquée) */
  sliceHold: null as Promise<void> | null,
  /** si donnée, chaque écriture de fiche sans tranche attend cette promesse avant d'écrire */
  pieceHold: null as Promise<void> | null,
  sliceCalls: 0,
  /** les écritures de fiche sans tranche commencées, retenues ou non */
  pieceCalls: 0,
  reset(): void {
    this.sessions.clear();
    this.slices.clear();
    this.sliceFailures = [];
    this.pieceFailure = undefined;
    this.sliceHold = null;
    this.pieceHold = null;
    this.sliceCalls = 0;
    this.pieceCalls = 0;
  },
};

const copy = <T>(value: T): T => structuredClone(value);

/**
 * Écrit ce que le vrai writePiece écrirait : la fiche de pieceRecord (src/store.ts, appelé et non recopié : la fusion
 * du morceau et la règle de création sont celles du code livré) et, si elle est donnée et que la fiche garde l'audio
 * du morceau (keepsAudio), la tranche, avant la fiche (les tests voient la fiche écrite comme la fin de la
 * transaction). Rend ce que rend le vrai writePiece (PieceSaved).
 */
function writeRecord(session: Session, pieceId: string, write: PieceWrite, slice?: { index: number; pcm: Int16Array }): PieceSaved {
  const record = pieceRecord(copy(storage.sessions.get(session.id) ?? null), copy(session), pieceId, write);
  if (!record) return "session-gone";
  const kept = keepsAudio(record, pieceId);
  if (slice && kept) storage.slices.set(`${session.id}/${pieceId}/${slice.index}`, slice.pcm.length);
  storage.sessions.set(session.id, record);
  return kept ? "saved" : "audio-deleted";
}

// --- le faux src/store.ts (mêmes noms d'export que le vrai, anciens compris) ---

export async function getSession(id: string): Promise<Session | null> {
  const stored = storage.sessions.get(id);
  return stored ? migrate(copy(stored)).session : null;
}

function pieceFailure(): void {
  if (storage.pieceFailure === undefined) return;
  const error = storage.pieceFailure;
  storage.pieceFailure = undefined;
  throw error;
}

/** L'ancienne écriture de l'enregistreur (fiche entière), gardée pour rejouer les tests sur l'ancien code. */
export async function putSession(session: Session): Promise<void> {
  pieceFailure();
  storage.sessions.set(session.id, copy(session));
}

export async function saveBackup(): Promise<never> { throw new Error("Secours inattendu dans le faux stockage"); }

export async function savePiece(session: Session, pieceId: string, write: PieceWrite = {}): Promise<PieceSaved> {
  storage.pieceCalls++;
  if (storage.pieceHold) await storage.pieceHold;
  pieceFailure();
  return writeRecord(session, pieceId, write);
}

export async function saveSlice(session: Session, pieceId: string, index: number, pcm: Int16Array, write: PieceWrite = {}): Promise<PieceSaved> {
  storage.sliceCalls++;
  if (storage.sliceHold) await storage.sliceHold;
  if (storage.sliceFailures.length) {
    const error = storage.sliceFailures.shift();
    if (error !== undefined) throw error;
  }
  return writeRecord(session, pieceId, write, { index, pcm });
}

export function toPcm16(audio: Float32Array): Int16Array {
  return new Int16Array(audio.length);
}

// --- le faux src/transcription.ts ---

/** Une piste de micro dont le test déclenche les événements (ended, mute, unmute). */
export class FakeTrack extends EventTarget {}

/** Le faux moteur : la transcription définitive (timestamps) passe par commits, que le test peut faire échouer ou retenir. */
export class FakeEngine implements ChunkTranscriber {
  /** pour chaque transcription définitive : rendre ce texte, lever cette erreur, ou attendre cette promesse */
  commits: (string | Error | Promise<ChunkResult>)[] = [];
  committed = 0;
  async transcribeChunk(_audio: Float32Array, options?: TranscribeOptions): Promise<ChunkResult> {
    if (!options?.timestamps) return { text: "" }; // relecture provisoire
    this.committed++;
    const next = this.commits.shift() ?? "bonjour";
    if (next instanceof Error) throw next;
    if (typeof next !== "string") return next;
    return { text: next, words: [] };
  }
}

/** Les moteurs en direct créés par l'enregistreur, le dernier en fin de liste. */
export const lives: LiveSession[] = [];
export const track = new FakeTrack();

export function transcribeStream(speech: ChunkTranscriber, options: Omit<LiveOptions, "language"> & { language?: string }): LiveSession {
  const live = new LiveSession(speech, { ...options, language: options.language ?? "fr" });
  live.start = async () => {
    live.running = true; // pas de micro : le test donne l'audio par live.ingest
    live.stream = { getAudioTracks: () => [track], getTracks: () => [] } as unknown as MediaStream;
  };
  lives.push(live);
  return live;
}

// --- le navigateur ---

/** Les verrous Web Locks tenus en ce moment. */
export const heldLocks = new Set<string>();

function installNavigator(): void {
  const locks = {
    request(name: string, _options: unknown, callback: (lock: unknown) => unknown): Promise<unknown> {
      if (heldLocks.has(name)) return Promise.resolve(callback(null));
      heldLocks.add(name);
      return Promise.resolve(callback({ name })).finally(() => heldLocks.delete(name));
    },
    async query() {
      return { held: [...heldLocks].map((name) => ({ name })) };
    },
  };
  Object.defineProperty(globalThis, "navigator", { value: { locks }, configurable: true });
  Object.defineProperty(globalThis, "document", {
    value: { visibilityState: "visible", addEventListener() {}, removeEventListener() {} },
    configurable: true,
  });
}

/** Détourne store.ts et transcription.ts pour les modules de src/, et installe le faux navigateur. */
export function installDoubles(): void {
  const self = import.meta.url;
  registerHooks({
    resolve(specifier, context, next) {
      const resolved = next(specifier, context);
      if (context.parentURL?.includes("/src/") && /\/src\/(store|transcription)\.ts$/.test(resolved.url)) return { ...resolved, url: self };
      return resolved;
    },
  });
  installNavigator();
}

/** De l'audio : une voix (sinusoïde) ou du silence, en secondes. */
export const voice = (seconds: number): Float32Array => Float32Array.from({ length: Math.round(seconds * SAMPLE_RATE) }, (_, i) => 0.3 * Math.sin((2 * Math.PI * 220 * i) / SAMPLE_RATE));
export const silence = (seconds: number): Float32Array => new Float32Array(Math.round(seconds * SAMPLE_RATE));

/** Donne l'audio au moteur en direct par paquets de 2048 échantillons, comme le worklet du micro. */
export function feed(live: LiveSession, audio: Float32Array): void {
  for (let offset = 0; offset < audio.length; offset += 2048) live.ingest(audio.subarray(offset, offset + 2048));
}

/** Laisse passer les promesses et les minuteries en attente. */
export const settle = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 20));
