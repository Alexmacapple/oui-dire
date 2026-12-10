// Après une coupure : reconnaître les séances interrompues, et transcrire l'audio qu'elles avaient sauvegardé
// sans avoir eu le temps de le transcrire (l'arriéré).
import { SAMPLE_RATE } from "./audio.ts";
import { recordingInProgress } from "./recorder.ts";
import { backlogSeconds, NEGLIGIBLE_BACKLOG_SECONDS, pieceBacklogSeconds } from "./sessions.ts";
import type { Session } from "./sessions.ts";
import { amendSession, getSession, readPieceAudio, toFloat32 } from "./store.ts";
import { transcribeFile } from "./transcription.ts";
import type { Speech, TimedSegment } from "./transcription.ts";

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
    // seuls les morceaux encore « en cours » dans la fiche du stockage changent : un autre onglet a pu finir son
    // morceau, renommer les locuteurs ou ajouter du texte depuis que cette copie a été lue
    const written = await amendSession(session.id, (stored) => {
      for (const piece of stored.pieces) {
        if (piece.state === "recording") piece.state = "interrupted";
      }
    });
    if (written) Object.assign(session, written);
  }
  return stale;
}

export type CatchUpProgress = { doneSeconds: number; totalSeconds: number };

/** L'arriéré est transcrit par blocs de cette durée au plus : seul un bloc est converti pour le moteur à la fois. */
export const CATCH_UP_BLOCK_SECONDS = 300;
/** La fin d'un bloc est cherchée dans ses dernières secondes, là où le son est le plus faible (entre deux mots). */
const BLOCK_SEARCH_SECONDS = 5;
const ENERGY_WINDOW = 1600; // 0,1 s

/** La fin du bloc qui commence à start : la fenêtre la plus calme des dernières secondes, ou end s'il reste peu. */
export function blockEnd(pcm: Int16Array, start: number, end: number): number {
  const limit = start + CATCH_UP_BLOCK_SECONDS * SAMPLE_RATE;
  if (limit >= end) return end;
  let best = Infinity;
  let split = limit;
  for (let at = limit - BLOCK_SEARCH_SECONDS * SAMPLE_RATE; at + ENERGY_WINDOW <= limit; at += ENERGY_WINDOW) {
    let energy = 0;
    for (let i = at; i < at + ENERGY_WINDOW; i++) energy += pcm[i] * pcm[i];
    if (energy < best) {
      best = energy;
      split = at + ENERGY_WINDOW / 2;
    }
  }
  return split;
}

/**
 * Transcrit l'arriéré d'une séance, morceau par morceau, et valide le texte dans le stockage à chaque énoncé :
 * si l'app est fermée en route, la transcription reprend à la réouverture là où elle en était.
 * Rend false si un autre onglet s'en occupe déjà. La séance passée en argument est mise à jour sur place.
 */
export async function catchUp(speech: Speech, session: Session, onProgress: (progress: CatchUpProgress) => void): Promise<boolean> {
  const totalSeconds = backlogSeconds(session);
  if (totalSeconds === 0) return true;
  const work = async (): Promise<void> => {
    // repartir de la fiche du stockage : un autre onglet a pu avancer depuis que celle-ci a été lue
    const fresh = await getSession(session.id);
    if (!fresh) return;
    Object.assign(session, fresh);
    let doneBefore = 0;
    onProgress({ doneSeconds: 0, totalSeconds });
    for (const piece of session.pieces) {
      // un morceau « en cours » appartient à l'enregistreur qui le tient : il le transcrit lui-même
      const late = piece.state === "recording" ? 0 : pieceBacklogSeconds(piece);
      if (late === 0) continue;
      const from = piece.transcribedSeconds;
      // TODO stockage : lire seulement les tranches qui suivent transcribedSeconds (voir readPieceAudio)
      const stored = await readPieceAudio(session.id, piece.id);
      const first = Math.round(from * SAMPLE_RATE);
      if (stored.length - first < NEGLIGIBLE_BACKLOG_SECONDS * SAMPLE_RATE) continue; // l'audio a été supprimé entre-temps
      const before = piece.segments;
      let found: TimedSegment[] = [];
      let gone = false;
      let writes = Promise.resolve();
      // le texte est reporté dans la fiche du stockage, pas réécrit par-dessus : si l'audio ou la séance ont été
      // supprimés pendant la transcription, la suppression tient
      const commit = (all: TimedSegment[], transcribedSeconds: number): void => {
        piece.segments = [...before, ...all.filter((segment) => segment.text.trim()).map(({ start, end, text }) => ({ start, end, text }))];
        piece.transcribedSeconds = transcribedSeconds;
        const { segments } = piece;
        writes = writes.then(async () => {
          const written = await amendSession(session.id, (stored) => {
            const target = stored.pieces.find((candidate) => candidate.id === piece.id);
            if (!target) return;
            target.segments = segments;
            target.transcribedSeconds = transcribedSeconds;
          });
          const kept = written?.pieces.find((candidate) => candidate.id === piece.id);
          if (kept) Object.assign(piece, { audioDeleted: kept.audioDeleted, slices: kept.slices });
          else gone = true;
        });
      };
      // un bloc à la fois : l'audio converti pour le moteur (4 octets par échantillon) ne dépasse jamais un bloc
      for (let start = first; start < stored.length && !gone; ) {
        const end = blockEnd(stored, start, stored.length);
        const offset = start / SAMPLE_RATE;
        const shift = (segments: TimedSegment[]) => segments.map((segment) => ({ ...segment, start: offset + segment.start, end: offset + segment.end }));
        const earlier = found;
        const segments = await transcribeFile(speech, toFloat32(stored.subarray(start, end)), {
          language: session.language,
          onProgress: (seconds, _text, partial) => {
            commit([...earlier, ...shift(partial)], Math.min(piece.savedSeconds, offset + seconds));
            onProgress({ doneSeconds: doneBefore + Math.min(late, offset - from + seconds), totalSeconds });
          },
        });
        found = [...earlier, ...shift(segments)];
        start = end;
        commit(found, start >= stored.length ? piece.savedSeconds : Math.min(piece.savedSeconds, start / SAMPLE_RATE));
        await writes;
      }
      if (gone) return; // la séance a été supprimée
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
