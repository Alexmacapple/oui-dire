// Les locuteurs d'une séance, côté données : ce qui est écouté, ce qui est inscrit, ce que la section montre.
import assert from "node:assert/strict";
import { test } from "node:test";
import { applySpeakers, newPiece, newSession, speakersControls, speakersMissing, speakerWork } from "../../src/sessions.ts";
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
