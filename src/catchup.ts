// Après une coupure : reconnaître les séances interrompues, et transcrire l'audio qu'elles avaient sauvegardé
// sans avoir eu le temps de le transcrire (l'arriéré).
import { SAMPLE_RATE } from "./audio.ts";
import { recordingInProgress } from "./recorder.ts";
import { backlogSeconds, NEGLIGIBLE_BACKLOG_SECONDS, pieceBacklogSeconds } from "./sessions.ts";
import type { Session } from "./sessions.ts";
import { amendSession, putSession, readPieceAudio, toFloat32 } from "./store.ts";
import { transcribeFile } from "./transcription.ts";
import type { Speech } from "./transcription.ts";

/** Le verrou Web Locks tenu par l'onglet qui rattrape l'arriéré d'une séance. */
const catchUpLock = (sessionId: string) => `oui-dire:rattrapage:${sessionId}`;

/**
 * Marque « interrompus » les morceaux restés « en cours » alors que personne n'enregistre : l'onglet qui les
 * enregistrait a été fermé, rechargé ou tué. Tant que le verrou d'enregistrement est tenu (par cet onglet ou un
 * autre), rien n'est touché : le morceau « en cours » l'est vraiment. Rend les séances modifiées.
 */
export async function markInterrupted(sessions: Session[]): Promise<Session[]> {
  const stale = sessions.filter((session) => session.pieces.some((piece) => piece.state === "recording"));
  if (stale.length === 0 || (await recordingInProgress())) return [];
  for (const session of stale) {
    for (const piece of session.pieces) {
      if (piece.state === "recording") piece.state = "interrupted";
    }
    await putSession(session);
  }
  return stale;
}

export type CatchUpProgress = { doneSeconds: number; totalSeconds: number };

/**
 * Transcrit l'arriéré d'une séance, morceau par morceau, et valide le texte dans le stockage après chaque morceau.
 * Rend false si un autre onglet s'en occupe déjà. La séance passée en argument est mise à jour sur place.
 */
export async function catchUp(speech: Speech, session: Session, onProgress: (progress: CatchUpProgress) => void): Promise<boolean> {
  const totalSeconds = backlogSeconds(session);
  if (totalSeconds === 0) return true;
  const work = async (): Promise<void> => {
    let doneBefore = 0;
    onProgress({ doneSeconds: 0, totalSeconds });
    for (const piece of session.pieces) {
      const late = pieceBacklogSeconds(piece);
      if (late === 0) continue;
      const from = piece.transcribedSeconds;
      const stored = await readPieceAudio(session.id, piece.id);
      const audio = toFloat32(stored.subarray(Math.round(from * SAMPLE_RATE)));
      if (audio.length < NEGLIGIBLE_BACKLOG_SECONDS * SAMPLE_RATE) continue; // l'audio a été supprimé entre-temps
      const segments = await transcribeFile(speech, audio, {
        language: session.language,
        onProgress: (seconds) => onProgress({ doneSeconds: doneBefore + Math.min(late, seconds), totalSeconds }),
      });
      for (const segment of segments) {
        if (segment.text.trim()) piece.segments.push({ start: from + segment.start, end: from + segment.end, text: segment.text });
      }
      piece.transcribedSeconds = piece.savedSeconds;
      // le texte est reporté dans la fiche du stockage, pas réécrit par-dessus : si l'audio ou la séance ont été
      // supprimés pendant la transcription, la suppression tient
      const written = await amendSession(session.id, (stored) => {
        const target = stored.pieces.find((candidate) => candidate.id === piece.id);
        if (!target) return;
        target.segments = piece.segments;
        target.transcribedSeconds = piece.transcribedSeconds;
      });
      if (!written) return; // la séance a été supprimée
      const kept = written.pieces.find((candidate) => candidate.id === piece.id);
      if (kept) Object.assign(piece, { audioDeleted: kept.audioDeleted, slices: kept.slices });
      doneBefore += late;
      onProgress({ doneSeconds: doneBefore, totalSeconds });
    }
  };
  if (!("locks" in navigator)) {
    await work();
    return true;
  }
  return navigator.locks.request(catchUpLock(session.id), { ifAvailable: true }, async (lock) => {
    if (!lock) return false;
    await work();
    return true;
  });
}
