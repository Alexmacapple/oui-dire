// L'identification des locuteurs d'une séance, à la demande et après coup : chaque énoncé déjà transcrit reçoit
// le numéro de la voix qui le dit, d'après l'audio gardé sur l'appareil. Le regroupement des voix est dans
// engine/speakers.ts ; ici, le lien avec les séances stockées.
import { SAMPLE_RATE } from "./audio.ts";
import { amendSession, getSession, readPieceAudio, toFloat32 } from "./store.ts";
import { applySpeakers, speakerPieces, speakerWork } from "./sessions.ts";
import type { FoundSpeakers, Session } from "./sessions.ts";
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
  const total = speakerWork(session); // seuls les morceaux qui gardent leur audio sont écoutés
  let done = 0;
  onStep({ kind: "voices", done, total });
  const found: FoundSpeakers = new Map();
  for (const piece of speakerPieces(session)) {
    // l'audio du morceau reste en PCM 16 bits (115 Mo pour une heure) : seul l'extrait d'une phrase passe en Float32
    const pcm = await readPieceAudio(session.id, piece.id);
    const seconds = pcm.length / SAMPLE_RATE;
    const labels: { start: number; speaker: number }[] = [];
    for (const segment of piece.segments) {
      // un énoncé à la fois, borné à l'audio réellement gardé : un énoncé sans audio prend la voix du précédent
      const end = Math.min(segment.end, seconds);
      const start = Math.min(segment.start, end);
      const [label] = await speakers.label([{ start, end }], (from, to) =>
        voice.embed(toFloat32(pcm.subarray(Math.floor(from * SAMPLE_RATE), Math.min(pcm.length, Math.ceil(to * SAMPLE_RATE))))),
      );
      labels.push({ start: segment.start, speaker: label.speaker });
      onStep({ kind: "voices", done: ++done, total });
    }
    found.set(piece.id, labels);
  }
  return amendSession(sessionId, (stored) => applySpeakers(stored, found));
}

/** Ne plus afficher les locuteurs d'une séance. Les numéros trouvés restent dans la fiche, sans effet. */
export function hideSpeakers(sessionId: string): Promise<Session | null> {
  return amendSession(sessionId, (stored) => {
    stored.speakers = false;
  });
}

/** Réaffiche les locuteurs masqués d'une séance, sans réécouter les voix : les numéros et les noms sont restés dans la fiche. */
export function showSpeakers(sessionId: string): Promise<Session | null> {
  return amendSession(sessionId, (stored) => {
    stored.speakers = true;
  });
}

/** Donne un nom à un locuteur ; un nom vide rend « Locuteur N ». */
export function renameSpeaker(sessionId: string, speaker: number, name: string): Promise<Session | null> {
  return amendSession(sessionId, (stored) => {
    if (name.trim()) stored.speakerNames[speaker] = name.trim();
    else delete stored.speakerNames[speaker];
  });
}
