// Le stockage des séances sur l'appareil, dans IndexedDB : une fiche par séance, et l'audio par tranches
// indépendantes de quelques secondes. Une tranche est validée par sa propre transaction, avec la fiche de la
// séance : une coupure ne perd que la tranche en cours d'accumulation, rien de ce qui est déjà écrit.
// L'audio est du PCM 16 bits mono à 16 kHz (32 ko par seconde).
import { dropAudio, migrate, NewerSchemaError } from "./sessions.ts";
import type { Piece, Session } from "./sessions.ts";

const DB_NAME = "oui-dire";
const DB_VERSION = 1;
const SESSIONS = "sessions";
const SLICES = "slices";

export { AUDIO_BYTES_PER_SECOND } from "./sessions.ts";

function settled<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

/**
 * La fin d'une transaction. Quand une requête échoue (le quota dépassé arrive ainsi), son événement « error »
 * remonte à la transaction alors que transaction.error vaut encore null : l'erreur est celle de la requête. Le
 * rejet garde donc son nom (QuotaExceededError). Une promesse ne se rejette qu'une fois : l'abandon qui suit
 * l'erreur ne change rien.
 */
export function committed(transaction: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    const failure = () => new Error("écriture abandonnée par le navigateur");
    transaction.oncomplete = () => resolve();
    transaction.onerror = (event) => reject((event?.target as IDBRequest | IDBTransaction | null)?.error ?? transaction.error ?? failure());
    transaction.onabort = () => reject(transaction.error ?? failure());
  });
}

let opened: Promise<IDBDatabase> | null = null;
let connection: IDBDatabase | null = null;

/** Oublie la connexion : la prochaine opération en ouvre une nouvelle. */
function forget(db: IDBDatabase | null = connection): void {
  if (db !== connection) return;
  connection = null;
  opened = null;
}

function database(): Promise<IDBDatabase> {
  opened ??= new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(SESSIONS)) db.createObjectStore(SESSIONS, { keyPath: "id" });
      // clé : [séance, morceau, rang de la tranche]
      if (!db.objectStoreNames.contains(SLICES)) db.createObjectStore(SLICES);
    };
    request.onsuccess = () => {
      const db = request.result;
      connection = db;
      // Safari peut fermer la connexion (page revenue de l'arrière-plan) : la suivante en rouvre une
      db.onclose = () => forget(db);
      db.onversionchange = () => {
        db.close();
        forget(db);
      };
      resolve(db);
    };
    request.onerror = () => {
      opened = null; // une ouverture ratée se retente à l'opération suivante
      reject(request.error);
    };
  });
  return opened;
}

/** Les erreurs d'une connexion fermée ou perdue (Safari : « Connection to Indexed Database server lost »). */
export const CONNECTION_LOST = new Set(["InvalidStateError", "UnknownError"]);

/** Fait l'opération ; si la connexion était perdue, la refait une fois sur une connexion neuve (elle est idempotente). */
async function reconnecting<T>(run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (error) {
    if (!CONNECTION_LOST.has((error as Error | null)?.name ?? "")) throw error;
    const lost = connection;
    forget();
    try {
      lost?.close();
    } catch {
      // déjà fermée
    }
    return run();
  }
}

/**
 * Toutes les séances, de la plus récente à la plus ancienne, amenées au format courant (et réécrites s'il a changé).
 * Une fiche qui ne migre pas est laissée telle quelle et comptée : `unreadable` si elle vient d'une version plus
 * récente de l'app, `damaged` sinon (fiche abîmée). Elle n'empêche pas d'afficher les autres.
 */
export async function listSessions(options: { persist?: boolean } = {}): Promise<{ sessions: Session[]; unreadable: number; damaged: number }> {
  const stored: { schema?: number }[] = await reconnecting(async () => settled((await database()).transaction(SESSIONS).objectStore(SESSIONS).getAll()));
  const sessions: Session[] = [];
  let unreadable = 0;
  let damaged = 0;
  for (const record of stored) {
    let migration: ReturnType<typeof migrate>;
    try {
      migration = migrate(record);
    } catch (error) {
      if (error instanceof NewerSchemaError) unreadable++;
      else damaged++;
      continue;
    }
    // une écriture refusée (quota, connexion) n'est pas une fiche abîmée : elle remonte comme avant
    // persist: false, pour une page qui ne fait que lire (diagnostic, #23) : la séance migrée n'est pas réécrite
    if (migration.migrated && options.persist !== false) await putSession(migration.session);
    sessions.push(migration.session);
  }
  sessions.sort((a, b) => b.createdAt - a.createdAt);
  return { sessions, unreadable, damaged };
}

export function getSession(id: string): Promise<Session | null> {
  return reconnecting(async () => {
    const db = await database();
    const stored: { schema?: number } | undefined = await settled(db.transaction(SESSIONS).objectStore(SESSIONS).get(id));
    return stored ? migrate(stored).session : null;
  });
}

export function putSession(session: Session): Promise<void> {
  return reconnecting(async () => {
    const db = await database();
    const transaction = db.transaction(SESSIONS, "readwrite");
    transaction.objectStore(SESSIONS).put(session);
    await committed(transaction);
  });
}

/**
 * Modifie la fiche stockée d'une séance dans une seule transaction : lue, changée, réécrite. C'est la fiche du
 * stockage qui est changée, pas une copie gardée en mémoire : une suppression faite entre-temps (audio, séance)
 * n'est pas défaite. Rend la fiche réécrite, ou null si la séance n'existe plus. Après une connexion perdue, tout
 * est refait sur une fiche relue : change ne doit modifier que la fiche qu'il reçoit.
 */
export function amendSession(id: string, change: (stored: Session) => void): Promise<Session | null> {
  return reconnecting(() => amendStored(id, change));
}

async function amendStored(id: string, change: (stored: Session) => void): Promise<Session | null> {
  const db = await database();
  const transaction = db.transaction(SESSIONS, "readwrite");
  const done = committed(transaction);
  const store = transaction.objectStore(SESSIONS);
  const stored: Session | undefined = await settled(store.get(id));
  if (stored) {
    change(stored);
    store.put(stored);
  }
  await done;
  return stored ?? null;
}

/**
 * La fiche à écrire pour celui qui écrit un morceau (l'enregistreur, l'import) : la fiche stockée, où seul ce
 * morceau est remplacé (ou ajouté). Le reste (noms et identification des locuteurs, autres morceaux) a pu être
 * changé par un autre onglet depuis que l'écrivain a copié la séance : cela n'est pas défait, ni ce qu'un autre a
 * avancé dans le morceau lui-même (voir mergedPiece). Sans fiche stockée (première écriture), la séance de
 * l'écrivain est écrite telle quelle ; pieceRecord dit si elle peut l'être.
 */
export function withPiece(stored: Session | null, mine: Session, pieceId: string): Session {
  const piece = mine.pieces.find((candidate) => candidate.id === pieceId);
  if (!stored || !piece) return mine;
  const at = stored.pieces.findIndex((candidate) => candidate.id === pieceId);
  if (at === -1) stored.pieces.push(piece);
  else stored.pieces[at] = mergedPiece(stored.pieces[at], piece);
  return stored;
}

/**
 * Le morceau de l'écrivain, sans défaire ce qu'un autre a avancé dans le stockage (#25). Une écriture tardive de
 * l'enregistreur (arrêt abandonné, stockage débloqué ensuite) porte un morceau « en cours » : si le stockage le dit
 * déjà clos (interrompu à la réouverture, fini), son état et son texte restent ceux du stockage, et le rattrapage
 * transcrira l'audio ajouté. Sur un morceau qu'un autre a clos, un texte stocké plus avancé (rattrapage) n'est pas
 * remplacé par un texte qui l'est moins. Sur un morceau « en cours », l'enregistreur est seul à écrire le texte (le
 * rattrapage saute ces morceaux) : son transcribedSeconds peut reculer (pré-roll d'un énoncé ouvert) et doit être
 * écrit tel quel, sinon le rattrapage repartirait trop loin. Un audio supprimé (deleteAudio) le reste : audioDeleted et slices restent ceux du stockage, et la tranche
 * n'est pas écrite (voir keepsAudio). Sinon, l'audio, son décompte (savedSeconds, slices), endedAt et le journal
 * d'essai sont ceux de l'écrivain.
 */
export function mergedPiece(stored: Piece, mine: Piece): Piece {
  const late = stored.state !== "recording" && mine.state === "recording";
  const merged = { ...mine };
  // Le secours écrit sa propre progression dans une transaction indépendante du direct.
  if (stored.backup && !stored.audioDeleted) merged.backup = stored.backup;
  else delete merged.backup;
  // Un rattrapage ou une écriture tardive ne peut pas rouvrir une copie déjà close.
  if (stored.backupState === "failed" || stored.backupState === "finalized") merged.backupState = stored.backupState;
  if (late) merged.state = stored.state;
  if (late || (stored.state !== "recording" && stored.transcribedSeconds > mine.transcribedSeconds)) {
    merged.segments = stored.segments;
    merged.transcribedSeconds = stored.transcribedSeconds;
  }
  if (stored.audioDeleted) {
    delete merged.backupState;
    merged.audioDeleted = true;
    merged.slices = stored.slices;
  }
  return merged;
}

/** La fiche à écrire garde-t-elle l'audio du morceau ? Sinon (audio supprimé), sa tranche n'est pas écrite (#25). */
export function keepsAudio(record: Session, pieceId: string): boolean {
  return !record.pieces.find((piece) => piece.id === pieceId)?.audioDeleted;
}

/** Pour l'écrivain d'un morceau : create, la séance peut être créée (écriture initiale d'un enregistrement ou d'un import). */
export type PieceWrite = { create?: boolean };

/**
 * Ce qu'une écriture de morceau a fait : tout écrit ; rien, la séance n'existant plus (et l'écriture ne la créant
 * pas) ; ou la fiche, sans tranche, l'audio du morceau ayant été supprimé (#25), même quand l'écriture n'en portait
 * pas (fiche seule, #26 : l'écrivain apprend que son audio n'existe plus).
 */
export type PieceSaved = "saved" | "session-gone" | "audio-deleted";

/**
 * La fiche à écrire (voir withPiece), ou null s'il n'y a rien à écrire : sans fiche stockée, seule une écriture qui
 * crée la séance l'écrit. Une écriture tardive ne recrée donc pas une séance supprimée entre-temps (#25).
 */
export function pieceRecord(stored: Session | null, mine: Session, pieceId: string, { create = false }: PieceWrite = {}): Session | null {
  if (!stored && !create) return null;
  return withPiece(stored, mine, pieceId);
}

/**
 * Écrit le morceau pieceId de la séance, et, si elle est donnée, une tranche de son audio, dans la même transaction.
 * Voir PieceSaved pour ce qu'elle rend, pieceRecord pour la création et keepsAudio pour la tranche.
 */
async function writePiece(session: Session, pieceId: string, write: PieceWrite, slice?: { index: number; pcm: Int16Array }): Promise<PieceSaved> {
  const db = await database();
  const transaction = db.transaction([SESSIONS, SLICES], "readwrite");
  const done = committed(transaction);
  const sessions = transaction.objectStore(SESSIONS);
  let stored: { schema?: number } | undefined;
  try {
    stored = await settled(sessions.get(session.id));
  } catch (error) {
    await done; // l'erreur de la transaction, si elle en a une, dit mieux ce qui s'est passé
    throw error;
  }
  // la fiche d'abord : si la migration lève (fiche d'une version plus récente), rien n'est écrit, pas même la tranche
  let record: Session | null;
  try {
    record = pieceRecord(stored ? migrate(stored).session : null, session, pieceId, write);
  } catch (error) {
    transaction.abort();
    await done.catch(() => {});
    throw error;
  }
  if (!record) {
    // séance supprimée : ni fiche ni tranche, la transaction se termine sans rien écrire
    await done;
    return "session-gone";
  }
  // la lecture d'abord, les écritures ensuite : un refus d'écriture (quota) arrive par la transaction, avec son nom
  const kept = keepsAudio(record, pieceId);
  if (slice && kept) {
    const { index, pcm } = slice;
    transaction.objectStore(SLICES).put(pcm.buffer.slice(pcm.byteOffset, pcm.byteOffset + pcm.byteLength), [session.id, pieceId, index]);
  }
  sessions.put(record);
  await done;
  return kept ? "saved" : "audio-deleted";
}

/**
 * Écrit une tranche d'audio et le morceau qui la compte, dans la même transaction (voir withPiece). Rend
 * "session-gone" si la séance n'existe pas et que write.create n'est pas donné (rien n'est écrit), "audio-deleted"
 * si l'audio du morceau a été supprimé (la fiche est écrite, pas la tranche).
 */
export function saveSlice(session: Session, pieceId: string, index: number, pcm: Int16Array, write: PieceWrite = {}): Promise<PieceSaved> {
  return reconnecting(() => writePiece(session, pieceId, write, { index, pcm }));
}

/**
 * Écrit le morceau pieceId de la séance sans toucher au reste de la fiche stockée (voir withPiece et saveSlice). Rend
 * "audio-deleted" si l'audio du morceau a été supprimé : la fiche est écrite quand même (#26).
 */
export function savePiece(session: Session, pieceId: string, write: PieceWrite = {}): Promise<PieceSaved> {
  return reconnecting(() => writePiece(session, pieceId, write));
}

const pieceRange = (sessionId: string, pieceId: string) => IDBKeyRange.bound([sessionId, pieceId, 0], [sessionId, pieceId, Infinity]);
// un tableau se range après toute chaîne : [séance, []] borne toutes les tranches de la séance
const sessionRange = (sessionId: string) => IDBKeyRange.bound([sessionId], [sessionId, []]);

/** L'audio sauvegardé d'un morceau, tranches mises bout à bout. */
export async function readPieceAudio(sessionId: string, pieceId: string): Promise<Int16Array> {
  const slices: ArrayBuffer[] = await reconnecting(async () => settled((await database()).transaction(SLICES).objectStore(SLICES).getAll(pieceRange(sessionId, pieceId))));
  const audio = new Int16Array(slices.reduce((total, slice) => total + slice.byteLength / 2, 0));
  let offset = 0;
  for (const slice of slices) {
    audio.set(new Int16Array(slice), offset);
    offset += slice.byteLength / 2;
  }
  return audio;
}

// Le rang numérique du PCM et la chaîne « backup » ne se recouvrent pas. sessionRange efface les deux.
// Chaque fragment dépend des précédents : ne jamais sauter de rang ni réécrire après une suppression.
export function saveBackup(sessionId: string, pieceId: string, index: number, type: string, bytes: ArrayBuffer): Promise<void> {
  return reconnecting(async () => {
    const db = await database();
    const tx = db.transaction([SESSIONS, SLICES], "readwrite");
    const done = committed(tx);
    try {
      const sessions = tx.objectStore(SESSIONS);
      const stored: Session | undefined = await settled(sessions.get(sessionId));
      const session = stored && migrate(stored).session;
      const piece = session?.pieces.find((candidate) => candidate.id === pieceId);
      if (!piece || piece.audioDeleted) throw new Error("Audio du secours supprimé");
      const count = piece.backup?.count ?? 0;
      if (index === count) {
        piece.backup = { type: piece.backup?.type || type, count: count + 1, bytes: (piece.backup?.bytes ?? 0) + bytes.byteLength };
        tx.objectStore(SLICES).put(bytes, [sessionId, pieceId, "backup", index]);
        sessions.put(session);
      } else if (index !== count - 1) throw new Error("Fragment de secours manquant");
    } catch (error) {
      try { tx.abort(); } catch { /* transaction déjà terminée */ }
      await done.catch(() => {});
      throw error;
    }
    await done;
  });
}

export async function readBackup(sessionId: string, piece: Piece): Promise<Blob> {
  const prefix = [sessionId, piece.id, "backup"];
  const range = IDBKeyRange.bound([...prefix, 0], [...prefix, Infinity]);
  const parts: ArrayBuffer[] = await reconnecting(async () => settled((await database()).transaction(SLICES).objectStore(SLICES).getAll(range)));
  if (!piece.backup || parts.length !== piece.backup.count) throw new Error("Copie de secours incomplète ou supprimée");
  return new Blob(parts, { type: piece.backup.type });
}

/** Supprime l'audio d'une séance (toutes ses tranches) en gardant sa fiche, donc son texte. Rend la fiche réécrite. */
export function deleteAudio(sessionId: string, allow?: (stored: Session) => boolean): Promise<Session | null> {
  return reconnecting(() => deleteStoredAudio(sessionId, allow));
}

async function deleteStoredAudio(sessionId: string, allow?: (stored: Session) => boolean): Promise<Session | null> {
  const db = await database();
  const transaction = db.transaction([SESSIONS, SLICES], "readwrite");
  const done = committed(transaction);
  const sessions = transaction.objectStore(SESSIONS);
  const stored: Session | undefined = await settled(sessions.get(sessionId));
  if (stored && (!allow || allow(stored))) {
    dropAudio(stored);
    sessions.put(stored);
    transaction.objectStore(SLICES).delete(sessionRange(sessionId));
  }
  await done;
  return stored ?? null;
}

/** Supprime une séance, fiche et audio. */
export function deleteSession(sessionId: string, allow?: (stored: Session) => boolean): Promise<void> {
  return reconnecting(async () => {
    const db = await database();
    const transaction = db.transaction([SESSIONS, SLICES], "readwrite");
    const done = committed(transaction);
    const sessions = transaction.objectStore(SESSIONS);
    const stored = allow && await settled(sessions.get(sessionId));
    if (!allow || (stored && allow(stored))) {
      transaction.objectStore(SLICES).delete(sessionRange(sessionId));
      sessions.delete(sessionId);
    }
    await done;
  });
}

/** Float32 [-1, 1] vers PCM 16 bits. */
export function toPcm16(audio: Float32Array): Int16Array {
  const pcm = new Int16Array(audio.length);
  for (let i = 0; i < audio.length; i++) pcm[i] = Math.max(-1, Math.min(1, audio[i])) * 0x7fff;
  return pcm;
}

/** PCM 16 bits vers Float32 [-1, 1], pour le moteur de transcription. */
export function toFloat32(pcm: Int16Array): Float32Array {
  const audio = new Float32Array(pcm.length);
  for (let i = 0; i < pcm.length; i++) audio[i] = pcm[i] / 0x7fff;
  return audio;
}

/** Un fichier WAV à partir de morceaux de PCM 16 bits mono, pour la réécoute. */
export function wavFile(parts: Int16Array[], sampleRate: number): Blob {
  const bytes = parts.reduce((total, part) => total + part.byteLength, 0);
  const header = new DataView(new ArrayBuffer(44));
  const ascii = (offset: number, text: string) => [...text].forEach((char, i) => header.setUint8(offset + i, char.charCodeAt(0)));
  ascii(0, "RIFF"); header.setUint32(4, 36 + bytes, true); ascii(8, "WAVE"); ascii(12, "fmt ");
  header.setUint32(16, 16, true); header.setUint16(20, 1, true); header.setUint16(22, 1, true);
  header.setUint32(24, sampleRate, true); header.setUint32(28, sampleRate * 2, true);
  header.setUint16(32, 2, true); header.setUint16(34, 16, true); ascii(36, "data"); header.setUint32(40, bytes, true);
  // copies : un Int16Array vu sur un tampon partagé ne peut pas entrer tel quel dans un Blob
  return new Blob([header.buffer, ...parts.map((part) => part.slice().buffer)], { type: "audio/wav" });
}
