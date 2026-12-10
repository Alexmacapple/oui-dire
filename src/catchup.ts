// Après une coupure : reconnaître les séances interrompues, et transcrire l'audio qu'elles avaient sauvegardé
// sans avoir eu le temps de le transcrire (l'arriéré).
import { SAMPLE_RATE } from "./audio.ts";
import { recordingInProgress } from "./recorder.ts";
import { backlogSeconds, NEGLIGIBLE_BACKLOG_SECONDS, PARAGRAPH_PAUSE_SECONDS, pieceBacklogSeconds } from "./sessions.ts";
import type { Session, TextSegment } from "./sessions.ts";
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

/**
 * Un moteur qui ne rend plus rien pendant ce délai (worker figé sans erreur) fait échouer le rattrapage : même délai
 * que STOP_TIMEOUT_MS à l'arrêt. Le moteur rend un énoncé par 35 s d'audio au plus, bien plus vite que ce délai.
 */
export const CATCH_UP_SILENCE_MS = 120_000;
const ENGINE_SILENT = "la transcription ne répond plus depuis deux minutes ; fermez complètement l'app, puis rouvrez-la pour relancer le moteur";

/**
 * Rejette si work ne donne plus signe de vie (alive) pendant CATCH_UP_SILENCE_MS. Après ce délai, alive rend false :
 * un moteur qui se réveillerait trop tard n'écrit plus rien, le prochain rattrapage repartira de la fiche.
 * pause suspend le délai jusqu'au prochain alive : une pause voulue n'est pas un moteur figé.
 */
function watched<T>(work: (alive: () => boolean, pause: () => void) => Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let silent = false;
  return new Promise<T>((resolve, reject) => {
    const alive = (): boolean => {
      if (silent) return false;
      clearTimeout(timer);
      timer = setTimeout(() => {
        silent = true;
        reject(new Error(ENGINE_SILENT));
      }, CATCH_UP_SILENCE_MS);
      return true;
    };
    alive();
    work(alive, () => clearTimeout(timer)).then(resolve, reject);
  }).finally(() => clearTimeout(timer));
}

/**
 * Le moteur rend un segment par tranche de 35 s, sans pause entre eux : coupé aux silences d'au moins
 * PARAGRAPH_PAUSE_SECONDS entre ses mots horodatés, le texte rattrapé se lit en paragraphes comme le texte en direct.
 * Si les mots ne correspondent pas un à un au texte (langue sans espaces, alignement en échec), le segment reste entier.
 */
export function splitAtPauses({ start, end, text, words }: TimedSegment): TextSegment[] {
  const tokens = text.trim().split(/\s+/);
  if (!words?.length || tokens.length !== words.length) return [{ start, end, text }];
  const parts: TextSegment[] = [];
  words.forEach((word, i) => {
    if (i === 0 || word.start - words[i - 1].end >= PARAGRAPH_PAUSE_SECONDS) parts.push({ start: word.start, end: word.end, text: tokens[i] });
    else {
      const last = parts.at(-1)!;
      last.end = word.end;
      last.text += ` ${tokens[i]}`;
    }
  });
  return parts;
}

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
 * hold rend une promesse tant que le moteur doit servir autre chose (un enregistrement en direct) : le rattrapage
 * attend sa fin avant chaque bloc et après chaque énoncé, et laisse le moteur au direct (r1-z03-002).
 */
export async function catchUp(
  speech: Speech,
  session: Session,
  onProgress: (progress: CatchUpProgress) => void,
  hold: () => Promise<void> | undefined = () => undefined,
): Promise<boolean> {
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
      if (stored.length - first < NEGLIGIBLE_BACKLOG_SECONDS * SAMPLE_RATE) {
        // l'audio annoncé au-delà du stockage n'existe pas (supprimé entre-temps, ou fiche en avance sur ses tranches) :
        // rien à transcrire. Clore l'arriéré, sinon chaque rendu relancerait un rattrapage qui ne fait rien (T-05).
        // Un audio supprimé reste supprimé : la fiche qui le dit n'est pas touchée.
        const written = await amendSession(session.id, (stored) => {
          const target = stored.pieces.find((candidate) => candidate.id === piece.id);
          if (target && target.state !== "recording" && !target.audioDeleted && target.transcribedSeconds === from) target.transcribedSeconds = target.savedSeconds;
        });
        const kept = written?.pieces.find((candidate) => candidate.id === piece.id);
        if (kept) Object.assign(piece, kept);
        continue;
      }
      const before = piece.segments;
      let found: TimedSegment[] = [];
      let gone = false;
      let writes = Promise.resolve();
      // le texte est reporté dans la fiche du stockage, pas réécrit par-dessus : si l'audio ou la séance ont été
      // supprimés pendant la transcription, la suppression tient
      const commit = (all: TimedSegment[], transcribedSeconds: number): void => {
        piece.segments = [...before, ...all.filter((segment) => segment.text.trim()).flatMap(splitAtPauses)];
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
        // les mots aussi : splitAtPauses découpe le texte stocké d'après leurs temps
        const shift = (segments: TimedSegment[]) => segments.map((segment) => ({
          ...segment,
          start: offset + segment.start,
          end: offset + segment.end,
          ...(segment.words && { words: segment.words.map((word) => ({ ...word, start: offset + word.start, end: offset + word.end })) }),
        }));
        const earlier = found;
        await hold();
        // chaque énoncé rendu est un signe de vie ; un moteur figé sans erreur ne bloque pas le rattrapage sans fin
        const segments = await watched((alive, pause) => transcribeFile(speech, toFloat32(stored.subarray(start, end)), {
          language: session.language,
          onProgress: (seconds, _text, partial) => {
            if (!alive()) return;
            commit([...earlier, ...shift(partial)], Math.min(piece.savedSeconds, offset + seconds));
            onProgress({ doneSeconds: doneBefore + Math.min(late, offset - from + seconds), totalSeconds });
            // le moteur attend la promesse rendue ici avant l'énoncé suivant (src/engine/asr.ts, onSegment)
            const waiting = hold();
            if (!waiting) return;
            pause();
            return waiting.then(() => void alive());
          },
        }));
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
