// Issue #20 : le résumé du journal d'essai (src/trace.ts). Il doit dire si du texte a été transcrit et sauvegardé
// pendant l'absence, avec quel retard, et quel audio manque. Chaque entrée porte l'heure et l'audio reçu (heard).
// Mutations qui doivent faire échouer ces tests : voir chaque test.
import assert from "node:assert/strict";
import { test } from "node:test";
import { MAX_TRACE_EVENTS, summarizeTrace, traceReport } from "../../src/trace.ts";
import type { TraceEvent, TraceKind, TracedPiece } from "../../src/trace.ts";

const T0 = Date.UTC(2026, 11, 11, 9, 0);
const at = (seconds: number) => T0 + seconds * 1000;
const mark = (seconds: number, kind: TraceKind, heard: number, segments: number): TraceEvent => ({ t: at(seconds), kind, heard, segments });
const save = (seconds: number, heard: number, saved: number, transcribed: number, segments: number): TraceEvent =>
  ({ t: at(seconds), kind: "save", heard, saved, transcribed, segments });

const piece = (trace: TraceEvent[], ends: number[], state = "done"): TracedPiece => ({ startedAt: T0, state, segments: ends.map((end) => ({ end })), trace });

// mutation : ne plus compter les écritures faites entre « hidden » et « visible »
test("#20 : la transcription a continué en arrière-plan : écritures, énoncés et audio de l'absence, retard au retour", () => {
  // Arrange : capture continue (2 s d'ouverture du micro) ; à l'arrière-plan de 13 s à 25 s, deux énoncés transcrits
  const trace = [
    mark(2, "start", 0, 0), save(7, 5, 5, 5, 1), save(12, 10, 10, 10, 2),
    mark(13, "hidden", 11, 2),
    save(17, 15, 15, 15, 3), save(22, 20, 20, 20, 4),
    mark(25, "visible", 23, 4),
    save(27, 25, 25, 25, 5),
  ];

  // Act
  const [absence] = summarizeTrace(piece(trace, [4, 9, 14, 19, 24])).absences;

  // Assert : retard au retour = 23 s d'audio reçu - 20 s de texte sauvegardé
  assert.deepEqual(absence, { from: at(13), to: at(25), seconds: 12, missedAudio: 0, saves: 2, segmentsSaved: 2, audioSaved: 10, lagAtReturn: 3 });
});

// relecture du 11 décembre (bloquant) ; mutation : segmentsSaved compté depuis la dernière écriture avant le départ
test("#20 : un énoncé transcrit avant le départ mais écrit après ne compte pas comme transcrit pendant l'absence", () => {
  // Arrange : la capture continue, la transcription est gelée ; l'énoncé acquis à 6 s part avec la tranche de 10 s
  const trace = [
    mark(0, "start", 0, 0), save(5, 5, 5, 3, 0),
    mark(6, "hidden", 6, 1),
    save(10, 10, 10, 6, 1), save(15, 15, 15, 6, 1),
    mark(20, "visible", 20, 1),
  ];

  const [absence] = summarizeTrace(piece(trace, [5.5])).absences;

  assert.equal(absence.saves, 2);
  assert.equal(absence.audioSaved, 10);
  assert.equal(absence.segmentsSaved, 0, "capture sans transcription : aucun énoncé transcrit pendant l'absence");
  assert.equal(absence.lagAtReturn, 14);
});

// mutation : audio non capté ou retard au retour calculés à l'horloge depuis le début du morceau
test("#20 : capture suspendue pendant l'absence : l'audio non capté est compté à part du retard du texte", () => {
  const trace = [
    mark(0, "start", 0, 0), save(5, 5, 5, 5, 1),
    mark(6, "hidden", 6, 1),
    mark(40, "visible", 6, 1),
    save(41, 7, 7, 7, 1),
  ];

  const summary = summarizeTrace(piece(trace, [4]));
  const [absence] = summary.absences;

  assert.equal(absence.seconds, 34);
  assert.equal(absence.missedAudio, 34);
  assert.equal(absence.saves, 0);
  assert.equal(absence.segmentsSaved, 0);
  assert.equal(absence.lagAtReturn, 1, "seul le texte en retard sur l'audio reçu, pas l'audio perdu");
  assert.equal(summary.missedAudio, 34);
});

// mutations : délai compté depuis startedAt (avant l'ouverture du micro), ou tous les énoncés rangés au premier plan
test("#20 : délai parole -> texte sauvegardé daté par l'audio reçu, séparé entre premier plan et arrière-plan", () => {
  // le micro livre son premier audio 3 s après la création du morceau ; énoncés finis à 2 s et 6 s d'audio
  const trace = [
    mark(3, "start", 0, 0), save(8, 5, 5, 5, 1),
    mark(9, "hidden", 6, 1),
    save(14, 11, 11, 11, 2),
  ];

  const summary = summarizeTrace(piece(trace, [2, 6]));

  assert.deepEqual(summary.present, { count: 1, median: 3, p95: 3 }); // parole finie à 5 s, écrite à 8 s
  assert.deepEqual(summary.away, { count: 1, median: 5, p95: 5 }); // parole finie à 9 s, écrite à 14 s
});

// mutation : un énoncé sans écriture qui le couvre est ignoré en silence
test("#20 : les énoncés qu'aucune écriture ne couvre sont comptés « non datés » et dits dans le rapport", () => {
  const record = piece([mark(0, "start", 0, 0), save(5, 5, 5, 5, 1)], [2, 30], "recording");

  assert.equal(summarizeTrace(record).undated, 1);
  const report = traceReport(record).join("\n");
  assert.match(report, /Énoncés non datés : 1/);
  assert.match(report, /resté « en cours »/);
  assert.match(report, /\(1 énoncé\)/, "accord : 1 énoncé, pas 1 énoncés");
});

test("#20 : une absence sans retour avant la fin du journal dure jusqu'au dernier événement, sans retard au retour", () => {
  const trace = [mark(0, "start", 0, 0), save(5, 5, 5, 5, 1), mark(50, "hidden", 50, 1), mark(55, "cut", 55, 1)];

  const [absence] = summarizeTrace(piece(trace, [3], "interrupted")).absences;

  assert.equal(absence.to, null);
  assert.equal(absence.seconds, 5);
  assert.equal(absence.lagAtReturn, null);
});

// mutation : la troncature n'est pas signalée
test("#20 : un journal plein est signalé tronqué", () => {
  const full = Array.from({ length: MAX_TRACE_EVENTS }, (_, index) => save(index * 5, index * 5, index * 5, index * 5, 0));

  assert.match(traceReport(piece(full, [])).join("\n"), /Journal tronqué/);
  assert.doesNotMatch(traceReport(piece(full.slice(1), [])).join("\n"), /Journal tronqué/);
});

// mutation : le rapport recopie le texte des énoncés
test("#20 : le rapport ne contient ni texte ni audio, seulement des heures, des durées et des compteurs", () => {
  const withText = { ...piece([mark(0, "start", 0, 0), save(10, 10, 10, 8, 1)], []), segments: [{ end: 7, text: "phrase confidentielle de la réunion" }] };

  const report = traceReport(withText).join("\n");

  assert.doesNotMatch(report, /confidentielle/);
  assert.match(report, /Aucun passage à l'arrière-plan/);
  assert.match(report, /Données brutes : \{"startedAt":/);
});
