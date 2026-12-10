// Adapté d'Earshot (Robert Wittams, licence Apache-2.0), fichier src/speakers.ts au commit
// 1fae56383b5d5eb9ac553cd78278004aaefd6445. Modifications pour Ouï-dire :
// - gardé : le découpage en phrases (phrases()), le regroupement par similarité cosinus (assign, nearest,
//   closest), la règle des phrases courtes, l'état sérialisable (state, restore) ;
// - retiré : les voix nommées et leur stockage dans localStorage (saved, rename, remember, recognise,
//   movePrint, renameSaved, forget), les devinettes en direct (guess, annotate), les voix d'amorçage (seed) ;
// - ajouté : labelSpeakers(), fonction d'entrée qui rend les numéros au lieu d'écrire dans les mots
//   (rien n'est modifié dans les segments reçus), et une phrase sans mots minutés pour un énoncé sans mots ;
// - les numéros rendus partent de 1 (Earshot compte à partir de 0) ;
// - le modèle de voix n'est plus tenu par la classe : l'appelant fournit une fonction embed ;
// - commentaires traduits.
//
// SIGNATURE POUR L'INTERFACE
//
//   labelSpeakers(segments, embed, speakers?) : Promise<SegmentSpeakers[]>
//
//   - segments : les énoncés d'un morceau, avec temps en secondes depuis le début de la séance (les mêmes
//     que ceux de l'audio que embed sait découper). Chaque énoncé porte start, end et, de préférence, words
//     (texte, start, end) : les phrases sont alors coupées aux pauses.
//   - embed(start, end) : rend l'empreinte (Float32Array de norme 1, 256 nombres) de l'audio entre ces deux
//     instants, en secondes. À brancher sur Voice.embed (src/engine/engine.ts) avec la tranche d'audio voulue.
//   - speakers : l'état des locuteurs de la séance. À créer une fois par séance (new Speakers()) et à repasser
//     à chaque morceau : c'est lui qui rend les numéros stables d'un morceau à l'autre. Omis, un état neuf est
//     créé (utile pour un seul morceau). Son état se garde avec state() et se reprend avec Speakers.from().
//   - résultat : un élément par énoncé, dans l'ordre ; speaker est le numéro du locuteur (1, 2…, dans l'ordre
//     d'apparition dans la séance) de la phrase la plus longue de l'énoncé, et phrases donne le détail quand
//     plusieurs voix se succèdent dans un même énoncé. Aucun énoncé n'est laissé sans locuteur.
//
// Comment ça marche. Chaque énoncé est coupé en phrases aux pauses et aux fins de phrase ; chaque phrase d'1 s
// ou plus reçoit une empreinte et rejoint le locuteur le plus proche entendu jusqu'ici, ou en ouvre un nouveau.
// Les phrases plus courtes (0,6 à 1 s, souvent une réponse brève comme « Oui ») vont au locuteur le plus
// proche déjà entendu sans modifier l'empreinte de personne ; plus courtes encore, elles prennent le locuteur
// de la phrase d'avant (sinon d'après, sinon le premier locuteur).
//
// Les seuils sont des similarités cosinus mesurées par Earshot sur VoxConverse (73 enregistrements,
// 305 locuteurs) : deux locuteurs différents du même enregistrement dépassent 0,42 dans environ 0,6 % des cas.
// Ils n'ont pas été remesurés pour Ouï-dire (français, téléphone posé sur une table).

import type { Word } from "./types.ts";

/** Les empreintes ont 256 nombres. */
const DIM = 256;
const JOIN = 0.42, MIN_PHRASE_S = 1.0, SHORT_PHRASE_S = 0.6, PAUSE_S = 0.4;

/** L'empreinte de l'audio entre deux instants (s) de la séance. */
export type Embed = (start: number, end: number) => Promise<Float32Array>;

/** Ce que labelSpeakers() lit d'un énoncé. */
export interface SpeakerSegment {
  start: number;
  end: number;
  /** les mots minutés : les phrases sont coupées aux pauses ; sans eux, l'énoncé entier est une phrase */
  words?: Pick<Word, "text" | "start" | "end">[];
}

/** Un locuteur d'une séance. */
export interface Cluster {
  /** somme des empreintes des phrases jointes (unit(sum) est l'empreinte du locuteur) */
  sum: Float32Array;
  /** phrases jointes (0 : une place réservée) */
  n: number;
}

/** Qui est qui dans une séance, sous une forme que JSON et IndexedDB gardent. */
export interface SpeakerState { clusters: { sum: number[]; n: number }[]; lastSpeaker: number | null }

/** Des mots entre deux pauses, et qui les a dits une fois connu (indice de locuteur à partir de 0). */
export interface Phrase { words: Pick<Word, "text" | "start" | "end">[]; start: number; end: number; speaker?: number | null }

/** Le locuteur d'une phrase : numéro à partir de 1. */
export interface PhraseSpeaker { start: number; end: number; speaker: number }

/** Le résultat pour un énoncé. */
export interface SegmentSpeakers {
  /** numéro (à partir de 1) du locuteur de la phrase la plus longue de l'énoncé */
  speaker: number;
  phrases: PhraseSpeaker[];
}

/** Similarité cosinus de deux empreintes de norme 1. */
export const cosine = (a: ArrayLike<number>, b: ArrayLike<number>) => { let s = 0; for (let i = 0; i < a.length; i++) s += a[i] * b[i]; return s; };

/** Les locuteurs d'une séance, dans l'ordre où ils ont été entendus. */
export class Speakers {
  clusters: Cluster[] = [];
  lastSpeaker: number | null = null;

  /** Qui est qui maintenant, à garder avec la séance. */
  state(): SpeakerState { return { clusters: this.clusters.map((c) => ({ sum: Array.from(c.sum), n: c.n })), lastSpeaker: this.lastSpeaker }; }

  /** Reprend un état pris par state(). */
  static from(st: SpeakerState): Speakers {
    const s = new Speakers();
    s.clusters = st.clusters.map((c) => ({ sum: Float32Array.from(c.sum), n: c.n }));
    s.lastSpeaker = st.lastSpeaker;
    return s;
  }

  /** Attribue un locuteur à chaque phrase des énoncés, dans l'ordre, en mettant l'état à jour. */
  async label(segments: readonly SpeakerSegment[], embed: Embed): Promise<SegmentSpeakers[]> {
    const out: SegmentSpeakers[] = [];
    for (const s of segments) {
      const ps = phrases(s.words?.length ? s.words : [{ text: "", start: s.start, end: s.end }]);
      for (const p of ps) {
        if (p.end - p.start < MIN_PHRASE_S) continue;
        p.speaker = this.assign(await embed(Math.max(0, p.start - 0.05), p.end + 0.05));
      }
      for (const p of ps) { // phrases courtes : le locuteur le plus proche entendu jusqu'ici, s'il y en a un
        if (p.speaker != null || p.end - p.start < SHORT_PHRASE_S || !this.clusters.some((c) => c.n > 0)) continue;
        p.speaker = this.closest(await embed(Math.max(0, p.start - 0.05), p.end + 0.05));
      }
      // phrases très courtes : le locuteur d'avant, sinon d'après, sinon le premier
      let last = this.lastSpeaker;
      for (const p of ps) { if (p.speaker == null) p.speaker = last; else last = p.speaker; }
      const firstKnown = ps.find((p) => p.speaker != null)?.speaker;
      for (const p of ps) if (p.speaker == null) p.speaker = firstKnown ?? 0;
      this.lastSpeaker = ps[ps.length - 1].speaker ?? null; // chaque phrase a un locuteur à ce stade
      if (this.clusters.length === 0) this.clusters.push({ sum: new Float32Array(DIM), n: 0 }); // rien d'assez long : une place réservée
      const time = new Map<number, number>();
      for (const p of ps) time.set(p.speaker!, (time.get(p.speaker!) ?? 0) + p.end - p.start);
      let top = ps[0].speaker!;
      for (const [id, t] of time) if (t > time.get(top)!) top = id;
      out.push({ speaker: top + 1, phrases: ps.map((p) => ({ start: p.start, end: p.end, speaker: p.speaker! + 1 })) });
    }
    return out;
  }

  closest(print: Float32Array) { return this.nearest(print)[0]; }
  nearest(print: Float32Array): [id: number, similarity: number] {
    let best = 0, bestSim = -2;
    this.clusters.forEach((c, i) => { if (c.n > 0) { const sim = cosine(print, unit(c.sum)); if (sim > bestSim) { bestSim = sim; best = i; } } });
    return [best, bestSim];
  }

  /** Joint la phrase au locuteur le plus proche si elle lui ressemble assez (JOIN), sinon ouvre un locuteur. */
  assign(print: Float32Array) {
    let best = -1, bestSim = -1;
    this.clusters.forEach((c, i) => { const sim = cosine(print, unit(c.sum)); if (sim > bestSim) { bestSim = sim; best = i; } });
    const empty = this.clusters.findIndex((c) => c.n === 0); // une place réservée par un énoncé trop court pour en juger
    if (empty >= 0) {
      Object.assign(this.clusters[empty], { sum: Float32Array.from(print), n: 1 });
      best = empty;
    } else if (best < 0 || bestSim < JOIN) {
      this.clusters.push({ sum: Float32Array.from(print), n: 1 });
      best = this.clusters.length - 1;
    } else {
      const c = this.clusters[best];
      for (let i = 0; i < print.length; i++) c.sum[i] += print[i];
      c.n++;
    }
    return best;
  }
}

/**
 * Attribue un numéro de locuteur (1, 2…) à chaque énoncé d'un morceau. `speakers` porte l'état de la séance
 * (voir l'en-tête du fichier) ; omis, un état neuf est créé.
 */
export function labelSpeakers(segments: readonly SpeakerSegment[], embed: Embed, speakers: Speakers = new Speakers()): Promise<SegmentSpeakers[]> {
  return speakers.label(segments, embed);
}

/** Les mots coupés aux pauses d'au moins PAUSE_S et après les fins de phrase. */
export function phrases(words: Phrase["words"]): Phrase[] {
  const out: Phrase[] = [];
  let cur: Phrase | null = null;
  words.forEach((w, i) => {
    const prev = words[i - 1];
    if (!cur || w.start - prev.end >= PAUSE_S || /[.?!。？！]$/.test(prev.text)) {
      cur = { words: [], start: w.start, end: w.end };
      out.push(cur);
    }
    cur.words.push(w);
    cur.end = w.end;
  });
  return out;
}

function unit(v: Float32Array | number[]) {
  let n = 0;
  for (const x of v) n += x * x;
  n = Math.sqrt(n) || 1;
  return Float32Array.from(v, (x) => x / n);
}
