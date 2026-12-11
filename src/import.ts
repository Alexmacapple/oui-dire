// L'import d'un fichier audio ou vidéo : son audio devient celui d'une séance comme les autres, puis il est
// transcrit par le même chemin que l'audio sauvegardé d'une séance interrompue (src/catchup.ts). Une fermeture
// de l'app pendant la transcription ne perd rien : elle reprend à la réouverture là où elle en était.
import { decodeAudioFile, SAMPLE_RATE } from "./audio.ts";
import { importedSession } from "./sessions.ts";
import type { Session } from "./sessions.ts";
import { saveSlice, toPcm16 } from "./store.ts";

/** L'audio importé est écrit par tranches de cette durée : rien n'impose ici les 5 s de l'enregistrement. */
export const IMPORT_SLICE_SECONDS = 30;

/** La séance de l'import a été supprimée pendant son enregistrement (autre onglet) : l'import s'arrête. */
export const IMPORT_DELETED = "la séance a été supprimée pendant l'import, qui s'est arrêté ; importez de nouveau le fichier pour la recréer";

/** L'audio de la séance de l'import a été supprimé pendant son enregistrement (autre onglet) : l'import s'arrête (#26). */
export const IMPORT_AUDIO_DELETED = "l'audio de la séance a été supprimé pendant l'import, qui s'est arrêté ; importez de nouveau le fichier pour retrouver l'audio";

/** Les étapes d'un import, pour l'affichage. */
export type ImportStep = "reading" | "decoding" | "saving";

/**
 * Lit le fichier, en décode l'audio (16 kHz mono) et l'enregistre dans une séance neuve, pas encore transcrite.
 * Lève UnsupportedAudioError (src/audio.ts) si le navigateur ne sait pas décoder le fichier.
 */
export async function importFile(file: File, language: string, onStep: (step: ImportStep) => void): Promise<Session> {
  onStep("reading");
  const data = await file.arrayBuffer();
  onStep("decoding");
  const audio = await decodeAudioFile(data);
  onStep("saving");
  const id = crypto.randomUUID();
  const session = importedSession(id, `${id}-1`, language, Date.now(), file.name);
  const [piece] = session.pieces;
  const sliceSamples = IMPORT_SLICE_SECONDS * SAMPLE_RATE;
  for (let start = 0; start < audio.length; start += sliceSamples) {
    const slice = audio.subarray(start, start + sliceSamples);
    piece.savedSeconds += slice.length / SAMPLE_RATE;
    piece.slices++;
    // la première tranche crée la séance ; les suivantes ne recréent pas une séance supprimée pendant l'import (#25) :
    // l'import s'arrête et le dit, plutôt que d'ouvrir une séance qui n'existe plus ; de même si l'audio de la séance
    // a été supprimé (#26) : les tranches seraient jetées, et la transcription annoncée n'aurait pas lieu
    const saved = await saveSlice(session, piece.id, piece.slices - 1, toPcm16(slice), { create: piece.slices === 1 });
    if (saved === "session-gone") throw new Error(IMPORT_DELETED);
    if (saved === "audio-deleted") throw new Error(IMPORT_AUDIO_DELETED);
  }
  return session;
}
