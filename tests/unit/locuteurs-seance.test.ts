// Les locuteurs d'une séance, côté données : ce qui est écouté, ce qui est inscrit, ce que la section montre.
import assert from "node:assert/strict";
import { test } from "node:test";
import { applySpeakers, newPiece, newSession, speakersControls, speakerSamples, speakerSampleText, speakersMissing, speakerWork } from "../../src/sessions.ts";
import type { FoundSpeakers, Piece, Session, TextSegment } from "../../src/sessions.ts";

const T0 = Date.UTC(2026, 11, 9, 13, 2);

const said = (start: number, text: string, speaker?: number): TextSegment => ({ start, end: start + 2, text, ...(speaker === undefined ? {} : { speaker }) });

/** Un morceau terminé, transcrit en entier, qui garde son audio sauf mention contraire. */
function piece(id: string, segments: TextSegment[], overrides: Partial<Piece> = {}): Piece {
  return { ...newPiece(id, T0), state: "done", savedSeconds: 60, slices: 12, transcribedSeconds: 60, segments, ...overrides };
}

function session(pieces: Piece[], overrides: Partial<Session> = {}): Session {
  return { ...newSession("s", "m", "fr", T0), pieces, ...overrides };
}

/** Une séance étiquetée, puis reprise : le second morceau n'a pas encore de locuteur. */
const resumed = () => session(
  [piece("a", [said(0, "Bonjour.", 1), said(3, "Salut.", 2)]), piece("b", [said(0, "On reprend."), said(3, "  ")])],
  { speakers: true },
);

test("la progression ne compte que les énoncés des morceaux qui gardent leur audio", () => {
  const mixed = session([
    piece("a", [said(0, "Un."), said(3, "Deux.")], { audioDeleted: true, slices: 0 }),
    piece("b", [said(0, "Trois.")]),
    piece("c", [said(0, "Quatre.")], { slices: 0 }),
  ]);
  assert.equal(speakerWork(mixed), 1);
});

test("une séance étiquetée puis reprise a des énoncés sans locuteur, et propose de nouveau l'identification", () => {
  assert.equal(speakersMissing(resumed()), true);
  const controls = speakersControls(resumed(), true, null);
  assert.equal(controls.identify, "enabled");
  assert.match(controls.hint, /n'a pas de locuteur/);
  assert.equal(controls.names, true, "les noms déjà donnés restent modifiables");
});

test("une séance entièrement étiquetée ne propose pas l'identification ; un énoncé vide ou sans audio n'y change rien", () => {
  const labelled = session([
    piece("a", [said(0, "Bonjour.", 1), said(3, " ")]),
    piece("b", [said(0, "Texte sans audio.")], { audioDeleted: true, slices: 0 }),
  ], { speakers: true });
  assert.equal(speakersMissing(labelled), false);
  assert.equal(speakersControls(labelled, true, null).identify, "hidden");
  assert.equal(speakersMissing({ ...resumed(), speakers: false }), false, "locuteurs non affichés : rien ne manque");
});

test("une nouvelle identification efface tous les anciens numéros des morceaux traités, sans toucher aux autres", () => {
  const stored = session([
    piece("a", [said(0, "Bonjour.", 1), said(3, "Salut.", 2), said(6, "Arrivé pendant le calcul.", 2)]),
    piece("z", [said(0, "Sans audio.", 3)], { audioDeleted: true, slices: 0 }),
  ], { speakers: true });
  // le calcul n'a vu que les deux premiers énoncés du morceau a
  const found: FoundSpeakers = new Map([["a", [{ start: 0, speaker: 2 }, { start: 3, speaker: 1 }]]]);
  applySpeakers(stored, found);
  assert.deepEqual(stored.pieces[0].segments.map((segment) => segment.speaker), [2, 1, undefined]);
  assert.equal(stored.pieces[1].segments[0].speaker, 3, "un morceau non traité garde ses numéros");
  assert.equal(stored.speakers, true);
});

test("un numéro ne va qu'à l'énoncé pour lequel il a été trouvé, même si la fiche a changé pendant le calcul", () => {
  const stored = session([piece("a", [said(0, "Bonjour.", 1), said(4, "Remplacé.", 1)])]);
  applySpeakers(stored, new Map([["a", [{ start: 0, speaker: 1 }, { start: 3, speaker: 2 }]]]));
  assert.deepEqual(stored.pieces[0].segments.map((segment) => segment.speaker), [1, undefined]);
});

test("pendant l'enregistrement de la séance, ni renommage ni « Ne plus afficher », et pas d'identification", () => {
  const live = session([piece("a", [said(0, "Bonjour.", 1)]), piece("b", [], { state: "recording" })], { speakers: true });
  const controls = speakersControls(live, true, null);
  assert.equal(controls.names, false);
  assert.notEqual(controls.identify, "enabled");
  assert.match(controls.hint, /en cours d'enregistrement/);
});

test("pendant l'identification de cette séance : barre visible, bouton désactivé", () => {
  const plain = session([piece("a", [said(0, "Bonjour.")])]);
  const controls = speakersControls(plain, true, plain.id);
  assert.equal(controls.working, true);
  assert.equal(controls.identify, "disabled");
  const again = speakersControls(resumed(), true, resumed().id);
  assert.equal(again.identify, "disabled", "une nouvelle identification en cours garde le bouton visible et désactivé");
});

test("l'identification d'une autre séance ne montre ni sa barre ni un bouton désactivé ici", () => {
  const plain = session([piece("a", [said(0, "Bonjour.")])]);
  const controls = speakersControls(plain, true, "une-autre-seance");
  assert.equal(controls.working, false);
  assert.equal(controls.identify, "enabled");
});

// Audit UX du ticket #14, SE-1 : des locuteurs masqués se réaffichent, même quand l'audio a été supprimé.
test("locuteurs masqués, audio supprimé : « Afficher les locuteurs » est proposé, l'identification non", () => {
  const masked = session([piece("a", [said(0, "Bonjour.", 1), said(3, "Salut.", 2)], { audioDeleted: true, slices: 0 })], { speakers: false });
  const controls = speakersControls(masked, true, null);
  assert.equal(controls.show, true);
  assert.equal(controls.names, false);
  assert.equal(controls.identify, "disabled");
  assert.match(controls.hint, /peuvent être réaffichées/);
});

test("« Afficher les locuteurs » n'est proposé que pour des voix trouvées puis masquées, hors enregistrement", () => {
  const never = session([piece("a", [said(0, "Bonjour.")])]);
  assert.equal(speakersControls(never, true, null).show, false, "aucune voix trouvée : rien à réafficher");
  const visible = session([piece("a", [said(0, "Bonjour.", 1)])], { speakers: true });
  assert.equal(speakersControls(visible, true, null).show, false, "déjà affichés");
  const live = session([piece("a", [said(0, "Bonjour.", 1)]), piece("b", [], { state: "recording" })]);
  assert.equal(speakersControls(live, true, null).show, false, "pendant l'enregistrement de la séance");
  const masked = session([piece("a", [said(0, "Bonjour.", 1)])]);
  assert.equal(speakersControls(masked, true, masked.id).show, false, "pendant une nouvelle identification");
  assert.equal(speakersControls(masked, true, null).show, true, "audio gardé : réafficher reste possible sans réécouter");
});

// SE-3 : sous chaque nom à donner, ce que dit cette voix.
test("l'extrait d'une voix est le début de son premier paragraphe, avec le nombre de ses paragraphes", () => {
  const long = "Premier point de l'ordre du jour : le calendrier des livraisons pour le trimestre qui vient et ses risques.";
  const talk = session([
    piece("a", [said(0, long, 1), said(3, "D'accord.", 2), said(6, "Deuxième point.", 1)]),
    piece("b", [said(0, "  ", 3), said(3, "Je reprends.", 2)]),
  ], { speakers: true });
  const samples = speakerSamples(talk);
  assert.deepEqual(samples.map(({ speaker, paragraphs }) => [speaker, paragraphs]), [[1, 2], [2, 2]], "un énoncé vide ne fait pas une voix");
  assert.ok(samples[0].excerpt.length <= 81, samples[0].excerpt);
  assert.ok(long.startsWith(samples[0].excerpt.slice(0, -1)) && samples[0].excerpt.endsWith("…"), samples[0].excerpt);
  assert.equal(samples[1].excerpt, "D'accord.");
  assert.equal(speakerSampleText(samples[1]), "2 paragraphes, dont\u00a0: «\u00a0D'accord.\u00a0»");
  assert.equal(speakerSampleText({ speaker: 3, excerpt: "Oui.", paragraphs: 1 }), "1 paragraphe\u00a0: «\u00a0Oui.\u00a0»");
});
