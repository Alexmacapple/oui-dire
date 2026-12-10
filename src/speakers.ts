// L'identification des locuteurs d'une séance, à la demande et après coup : chaque énoncé déjà transcrit reçoit
// le numéro de la voix qui le dit, d'après l'audio gardé sur l'appareil. Le regroupement des voix est dans
// engine/speakers.ts ; ici, le lien avec les séances stockées.
import { SAMPLE_RATE } from "./audio.ts";
import { amendSession, getSession, readPieceAudio, toFloat32 } from "./store.ts";
import type { Session } from "./sessions.ts";
import { loadVoiceModel, Speakers } from "./transcription.ts";
import type { Speech } from "./transcription.ts";

export type SpeakersStep = { kind: "model"; got: number; total: number } | { kind: "voices"; done: number; total: number };

/**
 * Distingue les voix d'une séance et l'inscrit dans sa fiche. Le modèle de voix est téléchargé au premier usage.
 * Un énoncé est attribué en entier à une voix : si deux personnes parlent dans le même énoncé, la plus longue l'emporte.
 * Rend la séance mise à jour, ou null si elle a disparu entre-temps.
 */
export async function identifySpeakers(sessionId: string, speech: Speech, onStep: (step: SpeakersStep) => void): Promise<Session | null> {
  const voice = await loadVoiceModel(speech, (got, total) => onStep({ kind: "model", got, total }));
  const session = await getSession(sessionId);
  if (!session) return null;
  const speakers = new Speakers(); // un seul état pour toute la séance : les numéros tiennent d'un morceau à l'autre
  const total = session.pieces.reduce((count, piece) => count + piece.segments.length, 0);
  let done = 0;
  onStep({ kind: "voices", done, total });
  const found = new Map<string, { start: number; speaker: number }[]>();
  for (const piece of session.pieces) {
    if (piece.audioDeleted || piece.slices === 0 || piece.segments.length === 0) continue;
    const audio = toFloat32(await readPieceAudio(session.id, piece.id));
    const seconds = audio.length / SAMPLE_RATE;
    const labels: { start: number; speaker: number }[] = [];
    for (const segment of piece.segments) {
      // un énoncé à la fois, borné à l'audio réellement gardé : un énoncé sans audio prend la voix du précédent
      const end = Math.min(segment.end, seconds);
      const start = Math.min(segment.start, end);
      const [label] = await speakers.label([{ start, end }], (from, to) =>
        voice.embed(audio.slice(Math.floor(from * SAMPLE_RATE), Math.min(audio.length, Math.ceil(to * SAMPLE_RATE)))),
      );
      labels.push({ start: segment.start, speaker: label.speaker });
      onStep({ kind: "voices", done: ++done, total });
    }
    found.set(piece.id, labels);
  }
  return amendSession(sessionId, (stored) => {
    stored.speakers = true;
    for (const piece of stored.pieces) {
      const labels = found.get(piece.id);
      // la fiche a pu changer pendant le calcul : un numéro ne va qu'à l'énoncé pour lequel il a été trouvé
      piece.segments.forEach((segment, index) => {
        if (labels?.[index]?.start === segment.start) segment.speaker = labels[index].speaker;
      });
    }
  });
}

/** Ne plus afficher les locuteurs d'une séance. Les numéros trouvés restent dans la fiche, sans effet. */
export function hideSpeakers(sessionId: string): Promise<Session | null> {
  return amendSession(sessionId, (stored) => {
    stored.speakers = false;
  });
}

/** Donne un nom à un locuteur ; un nom vide rend « Locuteur N ». */
export function renameSpeaker(sessionId: string, speaker: number, name: string): Promise<Session | null> {
  return amendSession(sessionId, (stored) => {
    if (name.trim()) stored.speakerNames[speaker] = name.trim();
    else delete stored.speakerNames[speaker];
  });
}
