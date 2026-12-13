// Issue #20 : le résumé du journal d'essai (src/trace.ts). Il doit dire si du texte a été transcrit et sauvegardé
// pendant l'absence, avec quel retard, et quel audio manque. Chaque entrée porte l'heure et l'audio reçu (heard).
// Mutations qui doivent faire échouer ces tests : voir chaque test.
import assert from "node:assert/strict";
import { test } from "node:test";
import { MAX_TRACE_EVENTS, piecesTraceReport, summarizeTrace, TRACE_VERSION, traceReport } from "../../src/trace.ts";
import type { TraceEvent, TraceKind, TracedPiece } from "../../src/trace.ts";

const T0 = Date.UTC(2026, 11, 11, 9, 0);
const at = (seconds: number) => T0 + seconds * 1000;
const mark = (seconds: number, kind: TraceKind, heard: number, segments: number): TraceEvent => ({ t: at(seconds), kind, heard, segments });
const save = (seconds: number, heard: number, saved: number, transcribed: number, segments: number): TraceEvent =>
  ({ t: at(seconds), kind: "save", heard, saved, transcribed, segments });

/** L'écriture de la fiche lancée au départ en arrière-plan : elle ne prouve pas que la capture a continué. */
const departure = (seconds: number, heard: number, saved: number, transcribed: number, segments: number): TraceEvent =>
  ({ t: at(seconds), kind: "save", heard, saved, transcribed, segments, departure: true });

/** Le début de capture d'un journal tenu par cette version (repère d'arrêt, écriture du départ marquée). */
const started = (seconds: number): TraceEvent => ({ t: at(seconds), kind: "start", heard: 0, segments: 0, version: TRACE_VERSION });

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
  assert.deepEqual(absence, { from: at(13), to: at(25), until: "return", seconds: 12, missedAudio: 0, departureSaved: false, saves: 2, segmentsSaved: 2, audioSaved: 10, lagAtReturn: 3, mutedAudio: null });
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

// relecture du 11 décembre ; mutation : une absence sans retour ni arrêt affichée avec une durée mesurée
test("#20 : une absence sans retour ni arrêt noté a une durée inconnue (au moins jusqu'au dernier événement)", () => {
  // l'app est partie à 50 s, une écriture à 52 s, puis plus rien : le système l'a probablement arrêtée
  const trace = [mark(0, "start", 0, 0), save(5, 5, 5, 5, 1), mark(50, "hidden", 50, 1), save(52, 52, 50, 50, 1)];
  const record = piece(trace, [3], "recording");

  const [absence] = summarizeTrace(record).absences;

  assert.equal(absence.to, null);
  assert.equal(absence.until, "none");
  assert.equal(absence.seconds, 2, "au moins 2 s : jusqu'à la dernière entrée");
  assert.equal(absence.missedAudio, null, "durée inconnue : audio non capté inconnu aussi");
  assert.equal(absence.lagAtReturn, null);
  assert.match(traceReport(record).join("\n"), /Absence 1 à [0-9:]+ : durée inconnue \(au moins 2 s\), audio non capté inconnu/);
});

// relecture du 11 décembre (I1) ; mutation : écritures faites après le repère « stop » comptées dans l'absence
test("#20 : le rattrapage de l'arrêt n'est jamais crédité au direct, même quand le micro est coupé avant le retour", () => {
  // Arrange : départ à 6 s, une tranche à 10 s sans nouvel énoncé, iOS coupe le micro à 12 s (ended, puis arrêt) ;
  // le rattrapage écrit deux énoncés à 20 s, la fiche finale à 21 s ; le retour (visible) arrive pendant le rattrapage
  const trace = [
    mark(0, "start", 0, 0), save(5, 5, 5, 5, 1),
    mark(6, "hidden", 6, 1),
    save(10, 10, 10, 6, 1),
    mark(12, "ended", 12, 1), mark(12, "stop", 12, 1),
    mark(15, "visible", 12, 1),
    save(20, 12, 12, 12, 3), save(21, 12, 12, 12, 3),
  ];

  // Act
  const summary = summarizeTrace(piece(trace, [4, 8, 11], "interrupted"));
  const [absence] = summary.absences;

  // Assert : l'absence s'arrête à l'arrêt ; les énoncés du rattrapage sont comptés à part, ni direct ni arrière-plan
  assert.deepEqual(absence, { from: at(6), to: at(12), until: "stop", seconds: 6, missedAudio: 0, departureSaved: false, saves: 1, segmentsSaved: 0, audioSaved: 5, lagAtReturn: null, mutedAudio: null });
  assert.equal(summary.away.count, 0, "aucun délai arrière-plan tiré du rattrapage");
  assert.equal(summary.atStop, 2);
  assert.equal(summary.missedAudio, 0, "l'audio non capté s'arrête à l'arrêt");
  assert.match(traceReport(piece(trace, [4, 8, 11], "interrupted")).join("\n"), /Énoncés transcrits au rattrapage de l'arrêt : 2/);
});

// relecture du 11 décembre (I2) ; mutation : audio non capté compté jusqu'à la dernière entrée, rattrapage compris
test("#20 : un témoin sans absence n'affiche aucun audio non capté, même avec un long rattrapage à l'arrêt", () => {
  const trace = [
    mark(0, "start", 0, 0), save(5, 5, 5, 5, 1), save(10, 10, 10, 8, 1),
    mark(12, "stop", 12, 1),
    save(20, 12, 12, 12, 3), save(30, 12, 12, 12, 4),
  ];

  const summary = summarizeTrace(piece(trace, [3, 9, 11, 11.5]));

  assert.equal(summary.missedAudio, 0);
  assert.equal(summary.atStop, 3);
  assert.deepEqual(summary.present, { count: 1, median: 2, p95: 2 }, "seul l'énoncé du direct a un délai");
});

// relecture du 11 décembre (I4) ; mutation : interpolation à travers une suspension ou un afflux d'audio
test("#20 : une parole entre deux entrées où l'horloge et l'audio divergent n'est pas datée", () => {
  // de 5 s à 40 s d'horloge, 5 s d'audio seulement (capture suspendue sans événement) ; de 40 à 45 s, 10 s d'audio
  // arrivées d'un coup au réveil
  const trace = [mark(0, "start", 0, 0), save(5, 5, 5, 5, 1), save(40, 10, 10, 10, 2), save(45, 20, 20, 20, 3)];

  const summary = summarizeTrace(piece(trace, [4, 8, 15]));

  assert.deepEqual(summary.present, { count: 1, median: 1, p95: 1 });
  assert.equal(summary.undated, 2);
});

// relecture du 11 décembre (I3) ; mutation : l'écriture lancée au départ comptée parmi les sauvegardes de l'absence
test("#20 : l'écriture lancée au départ est dite à part et ne compte pas comme sauvegarde pendant l'absence", () => {
  // la même milliseconde que le départ, puis une milliseconde après : aucune des deux ne prouve que la capture a continué
  for (const offset of [0, 0.001]) {
    const trace = [mark(0, "start", 0, 0), save(5, 5, 5, 5, 1), mark(6, "hidden", 6, 1), departure(6 + offset, 6, 5, 5, 1), mark(8, "visible", 8, 1)];

    const record = piece(trace, [4]);
    const [absence] = summarizeTrace(record).absences;

    assert.equal(absence.saves, 0, `départ à +${offset} s`);
    assert.equal(absence.departureSaved, true);
    assert.match(traceReport(record).join("\n"), /départ écrit, 0 sauvegarde/);
  }
  const [unsaved] = summarizeTrace(piece([mark(0, "start", 0, 0), mark(6, "hidden", 6, 0), mark(8, "visible", 8, 0)], [])).absences;
  assert.equal(unsaved.departureSaved, false);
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

// revue indépendante du correctif (1) ; mutation : un morceau clos à la réouverture décrit comme une coupure du micro
test("#20 : l'app arrêtée par le système puis rouverte est dite telle quelle, pas comme une coupure du micro", () => {
  // Arrange : journal de cette version, départ écrit, deux tranches, puis plus rien ; la réouverture a clos le morceau
  // « interrompu » (markInterrupted) sans que l'arrêt ait tourné : aucun repère d'arrêt
  const trace = [started(0), save(5, 5, 5, 5, 1), mark(6, "hidden", 6, 1), departure(6, 6, 5, 5, 1), save(10, 10, 10, 10, 2), save(15, 15, 15, 15, 3)];

  const report = traceReport(piece(trace, [4, 9, 14], "interrupted")).join("\n");

  assert.match(report, /clos à la réouverture : l'app a été arrêtée par le système/);
  assert.doesNotMatch(report, /micro coupé, plus d'audio/);
  assert.match(report, /durée inconnue \(au moins 9 s\), audio non capté inconnu/);
  // un arrêt qui a tourné (repère d'arrêt) garde la ligne de la coupure
  const ended = traceReport(piece([...trace, mark(16, "ended", 16, 3), mark(16, "stop", 16, 3)], [4, 9, 14], "interrupted")).join("\n");
  assert.match(ended, /Morceau interrompu sans arrêt demandé/);
});

// revue indépendante du correctif (5) ; mutation : un journal d'une version antérieure lu sans avertissement
test("#20 : un journal d'une version antérieure est signalé : ses chiffres ne distinguent ni rattrapage ni départ", () => {
  const old = [mark(0, "start", 0, 0), save(5, 5, 5, 5, 1)];

  assert.match(traceReport(piece(old, [4])).join("\n"), /version antérieure/);
  assert.doesNotMatch(traceReport(piece([started(0), save(5, 5, 5, 5, 1)], [4])).join("\n"), /version antérieure/);
});

// revue indépendante du correctif (2) ; mutation : un énoncé du direct écrit seulement à l'arrêt rangé au premier plan
test("#20 : un énoncé transcrit en direct mais écrit seulement à l'arrêt n'a pas de délai et compte dans l'absence", () => {
  // Arrange : un énoncé acquis à l'arrière-plan à 10,5 s ; iOS coupe le micro, l'arrêt commence à 11,5 s et l'écrit
  const trace = [
    started(0), save(5, 5, 5, 5, 1),
    mark(6, "hidden", 6, 1), departure(6, 6, 5, 5, 1),
    save(10, 10, 10, 10, 1),
    mark(11.5, "ended", 11.5, 2), mark(11.5, "stop", 11.5, 2),
    save(11.6, 11.5, 11.5, 11.5, 2), save(20, 11.5, 11.5, 11.5, 2),
  ];

  const summary = summarizeTrace(piece(trace, [4, 10], "interrupted"));

  assert.equal(summary.absences[0].until, "stop");
  assert.equal(summary.absences[0].segmentsSaved, 1, "transcrit en direct pendant l'absence, écrit à l'arrêt");
  assert.deepEqual([summary.present.count, summary.away.count, summary.savedAtStop, summary.atStop], [1, 0, 1, 0]);
  assert.match(traceReport(piece(trace, [4, 10], "interrupted")).join("\n"), /Énoncés transcrits en direct mais écrits seulement à l'arrêt : 1/);
});

// revue indépendante du correctif (3, M7) ; mutation : l'écriture du départ prise pour une preuve d'arrière-plan
test("#20 : un énoncé acquis avant le départ et écrit par l'écriture du départ compte au premier plan", () => {
  const trace = [started(0), save(5, 5, 5, 5, 0), mark(6, "hidden", 6, 1), departure(6.001, 6, 5, 5, 1), mark(8, "visible", 8, 1)];

  const summary = summarizeTrace(piece(trace, [5.5]));

  assert.deepEqual([summary.present.count, summary.away.count], [1, 0]);
});

// revue indépendante du correctif (3, M8) ; mutation : un départ pendant le rattrapage de l'arrêt compté en absence
test("#20 : un passage à l'arrière-plan pendant le rattrapage de l'arrêt ne crée pas d'absence", () => {
  const trace = [started(0), save(5, 5, 5, 5, 1), mark(10, "stop", 10, 1), mark(12, "hidden", 10, 1), mark(14, "visible", 10, 1), save(15, 10, 10, 10, 2)];

  assert.deepEqual(summarizeTrace(piece(trace, [4, 9])).absences, []);
});

// revue indépendante du correctif (4) ; mutation : l'écriture du départ cherchée seulement avant le retour
test("#20 : l'écriture du départ finie après un retour rapide est quand même dite écrite, pour cette absence seulement", () => {
  // sortie et retour en 1 s pendant une écriture en route : l'écriture du départ part après le retour
  const trace = [started(0), save(5, 5, 5, 5, 1), mark(6, "hidden", 6, 1), mark(7, "visible", 7, 1), departure(8, 8, 5, 5, 1), mark(10, "hidden", 10, 1), mark(12, "visible", 12, 1)];

  const [first, second] = summarizeTrace(piece(trace, [4])).absences;

  assert.equal(first.departureSaved, true);
  assert.equal(second.departureSaved, false);
});

// relecture du 11 décembre (« Morceau i sur N ») ; mutations : numéroter seulement les morceaux qui ont un journal, ou
// taire ceux qui n'en ont pas
test("#20 : chaque morceau garde son rang dans la séance, et un morceau sans journal est signalé", () => {
  const untraced: TracedPiece = { startedAt: T0, state: "done", segments: [] };
  const traced = piece([started(0), save(5, 5, 5, 5, 0)], []);

  const lines = piecesTraceReport([untraced, traced, { ...untraced, trace: [] }]);

  assert.deepEqual(lines.filter((line) => line.startsWith("Morceau ") && !line.startsWith("Morceau commencé")), [
    "Morceau 1 sur 3 : sans journal d'essai (enregistré par une version antérieure de l'app)",
    "Morceau 2 sur 3",
    "Morceau 3 sur 3 : sans journal d'essai (enregistré par une version antérieure de l'app)",
  ]);
  assert.match(lines[2], /^Morceau commencé à/, "le rapport du morceau suit son titre");
});

// #21 ; mutations : la troncature déduite de la seule longueur ; le repère « journal plein » ignoré ; un morceau
// interrompu au journal plein privé de la ligne « clos à la réouverture » alors que l'arrêt a une place réservée
test("#21 : la troncature est le repère « journal plein », pas la longueur du journal", () => {
  const before = [started(0), save(5, 5, 5, 5, 0)];
  const fullAt = (seconds: number): TraceEvent => ({ t: at(seconds), kind: "full", heard: seconds, segments: 0 });

  // Assert : un journal court qui a noté « plein » est tronqué ; le rapport dit à partir de quand, et que l'arrêt est noté
  const marked = summarizeTrace(piece([...before, fullAt(8), mark(9, "stop", 9, 0)], []));
  assert.equal(marked.truncated, true);
  const report = traceReport(piece([...before, fullAt(8), mark(9, "stop", 9, 0)], [])).join("\n");
  assert.match(report, /Journal plein à [\d:]+ : la suite des événements n'est pas notée ; les écritures en route et l'arrêt le sont/);
  assert.doesNotMatch(report, /Journal tronqué/);
  // un journal complet sous le plafond, sans repère « plein », ne l'est pas
  assert.equal(summarizeTrace(piece(Array.from({ length: MAX_TRACE_EVENTS - 1 }, (_, index) => save(index, index, index, index, 0)), [])).truncated, false);
  // journal plein puis app arrêtée par le système : l'arrêt avait sa place, son absence dit la réouverture
  assert.match(traceReport(piece([...before, fullAt(8)], [], "interrupted")).join("\n"), /clos à la réouverture/);
});

// #22 ; mutation : le délai parole -> texte sauvegardé compté jusqu'au départ de l'écriture, pas jusqu'à sa réussite
test("#22 : le délai d'un énoncé court jusqu'à la réussite de l'écriture quand elle est connue", () => {
  // une parole finie à 4 s, écrite par une écriture partie à 5 s et réussie à 9 s
  const slow: TraceEvent = { ...save(5, 5, 5, 5, 1), committed: at(9) } as TraceEvent;

  const summary = summarizeTrace(piece([started(0), slow], [4]));

  assert.equal(summary.present.median, 5);
});

// #22 ; mutations : un journal stocké qui n'est pas un tableau lu sans garde ; (relecture du 11 décembre, constat 6)
// dit « sans journal », comme un morceau d'une version antérieure
test("#22 : un journal stocké qui n'est pas un tableau est lu sans erreur et dit illisible, pas absent", () => {
  const damaged = { startedAt: T0, state: "done", segments: [], trace: { kind: "start" } as unknown as TraceEvent[] };

  assert.doesNotThrow(() => summarizeTrace(damaged));
  assert.equal(piecesTraceReport([damaged]).join("\n"), "Morceau 1 sur 1 : journal illisible (format inattendu)");
});

// #23 ; mutation : un morceau au journal illisible fait tomber le rapport de toute la séance
test("#23 : un journal illisible n'empêche pas de lire les autres morceaux", () => {
  const broken: TracedPiece = { startedAt: T0, state: "done", segments: [], trace: [started(0), null as unknown as TraceEvent] };

  const lines = piecesTraceReport([broken, piece([started(0), save(5, 5, 5, 5, 0)], [])]);

  assert.match(lines[0], /^Morceau 1 sur 2 : journal illisible \(.+\)$/);
  assert.equal(lines[1], "Morceau 2 sur 2");
});

// #23 ; mutation : un enregistrement en cours dans un autre onglet décrit comme une app arrêtée par le système
test("#23 : un morceau en cours pendant qu'un onglet enregistre est dit en cours ailleurs, pas arrêté", () => {
  const running = piece([started(0), save(5, 5, 5, 5, 0)], [], "recording");

  const elsewhere = piecesTraceReport([running], { recordingElsewhere: true }).join("\n");

  assert.match(elsewhere, /Morceau en cours d'enregistrement dans un autre onglet ou une autre fenêtre de l'app/);
  assert.doesNotMatch(elsewhere, /arrêtée par le système/);
  assert.match(piecesTraceReport([running]).join("\n"), /fermée ou arrêtée par le système/);
});

// #24 ; mutation : le journal lu dans l'ordre stocké, pas par heure (une écriture partie avant un repère finit après)
test("#24 : le journal est lu par heure, même stocké dans un autre ordre", () => {
  // l'écriture partie à 5 s finit après le départ à 6 s : elle est stockée après lui
  const stored = [started(0), mark(6, "hidden", 6, 1), mark(12, "visible", 12, 1), save(5, 5, 5, 5, 1)];

  const summary = summarizeTrace(piece(stored, [4]));

  assert.equal(summary.absences[0].saves, 0, "l'écriture partie avant le départ n'est pas de l'absence");
  assert.deepEqual([summary.present.count, summary.present.median], [1, 1]);
  // l'audio non capté se lit sur la dernière entrée par heure (le micro muet à 30 s, 20 s reçues), pas sur la dernière
  // stockée (une écriture partie à 25 s, finie après)
  const late = [started(0), save(10, 10, 10, 10, 0), mark(30, "mute", 20, 0), save(25, 20, 20, 20, 0)];
  assert.equal(summarizeTrace(piece(late, [])).missedAudio, 10);
});

// #24 ; mutation : le 95e centile calculé comme la médiane
test("#24 : le 95e centile du délai est le rang le plus proche, pas la médiane", () => {
  // vingt énoncés finis à 1, 2, … 20 s, chacun écrit par une écriture partie à sa fin + son rang : délais 1 à 20 s
  const trace = [started(0)];
  for (let rank = 1; rank <= 20; rank++) trace.push(save(2 * rank * 10, 2 * rank * 10, 2 * rank * 10, 2 * rank * 10, rank));
  const ends = Array.from({ length: 20 }, (_, index) => 2 * (index + 1) * 10 - (index + 1));

  const summary = summarizeTrace(piece(trace, ends));

  assert.deepEqual([summary.present.count, summary.present.median, summary.present.p95], [20, 10, 19]);
});

// #24 ; mutation : un second « hidden » sans retour ouvre une autre absence
test("#24 : un « hidden » répété sans retour prolonge la même absence", () => {
  const trace = [started(0), save(4, 4, 4, 4, 0), mark(5, "hidden", 5, 0), mark(8, "hidden", 8, 0), mark(12, "visible", 12, 0)];

  const { absences } = summarizeTrace(piece(trace, []));

  assert.equal(absences.length, 1);
  assert.deepEqual([absences[0].from, absences[0].seconds], [at(5), 7]);
});

// relecture du 11 décembre, constat 7 ; mutation : tout morceau « en cours » dit enregistré ailleurs, pas seulement le dernier
test("#23 : seul le dernier morceau de la séance peut être en cours ailleurs ; un morceau plus ancien resté en cours a été arrêté", () => {
  const dead = piece([started(0), save(5, 5, 5, 5, 0)], [], "recording");
  const running = piece([started(60), save(65, 5, 5, 5, 0)], [], "recording");

  const lines = piecesTraceReport([dead, running], { recordingElsewhere: true });
  const first = lines.slice(0, lines.indexOf("Morceau 2 sur 2")).join("\n");
  const second = lines.slice(lines.indexOf("Morceau 2 sur 2")).join("\n");

  assert.match(first, /fermée ou arrêtée par le système/);
  assert.doesNotMatch(first, /autre onglet/);
  assert.match(second, /dans un autre onglet ou une autre fenêtre de l'app/);
});

// #27 : Android rend le micro muet à l'arrière-plan en livrant du silence ; l'audio reçu avance, « audio non capté »
// reste à 0. L'enregistreur note l'audio cumulé en suites de zéros exacts (muted) sur chaque entrée.
/** Une entrée avec l'audio muet cumulé à son heure, en secondes. */
const muted = (event: TraceEvent, seconds: number): TraceEvent => ({ ...event, muted: seconds });

/** Essai B1 de #20 : départ à 19,5 s, retour à 49,2 s ; zéros exacts de 24,6 s à 49,4 s d'audio, 1 s avant le départ. */
const b1 = (): TraceEvent[] => [
  muted(started(0), 0), muted(save(5, 5, 5, 5, 1), 0), muted(save(10, 10, 10, 10, 2), 0), muted(save(15, 15, 15, 15, 3), 0),
  muted(mark(19.5, "hidden", 19.5, 3), 0), muted(departure(19.5, 19.5, 15, 15, 3), 0),
  muted(save(20, 20, 20, 20, 4), 0), muted(save(30, 30, 30, 25, 5), 5.4), muted(save(40, 40, 40, 25, 5), 15.4),
  muted(mark(49.2, "visible", 49.2, 5), 24.6),
  muted(save(50, 50, 50, 25, 5), 24.8), muted(mark(60, "stop", 60, 7), 24.8), muted(save(61, 60, 60, 60, 7), 24.8),
];

// mutations : muted ignoré dans le résumé de l'absence, ou rapport qui ne dit pas l'audio muet de l'absence
test("#27 : une absence dont l'audio est muet (zéros exacts) n'est plus présentée comme captée sans réserve", () => {
  const report = traceReport(piece(b1(), [4, 9, 14, 21, 25.6, 55, 58]));
  const summary = summarizeTrace(piece(b1(), [4, 9, 14, 21, 25.6, 55, 58]));
  const absence = report.find((line) => line.startsWith("Absence 1"))!;

  assert.equal(Math.round(summary.absences[0].mutedAudio! * 10) / 10, 24.6);
  assert.match(absence, /audio non capté 0 s, audio muet \(zéros exacts\) 24,6 s/);
  assert.match(absence, /capture non prouvée/);
  assert.match(report[0], /audio muet \(zéros exacts\) 24,8 s/, "le résumé du morceau dit l'audio muet");
  // mutation : premier plan pris pour l'audio muet du morceau entier, absence comprise
  assert.equal(Math.round(summary.foregroundMuted! * 10) / 10, 0.2, "le premier plan, hors absence");
  assert.ok(report.some((line) => line.startsWith("Premier plan : audio muet (zéros exacts) 0,2 s")));
});

// mutations : premier plan confondu avec l'absence, ou non dit
test("#27 : l'audio muet du premier plan est dit à part, comme un indice", () => {
  // Arrange : 11 s de zéros au premier plan (entrée numérique sans bruit) avant l'absence, rien pendant
  const trace = [
    muted(started(0), 0), muted(save(15, 15, 15, 15, 1), 11),
    muted(mark(16, "hidden", 16, 1), 11), muted(save(20, 20, 20, 20, 2), 11), muted(mark(25, "visible", 25, 2), 11),
    muted(mark(30, "stop", 30, 2), 14),
  ];

  const summary = summarizeTrace(piece(trace, []));
  const report = traceReport(piece(trace, []));

  assert.equal(summary.absences[0].mutedAudio, 0);
  assert.equal(summary.foregroundMuted, 14);
  assert.match(report.find((line) => line.startsWith("Absence 1"))!, /audio muet \(zéros exacts\) 0 s/);
  assert.doesNotMatch(report.find((line) => line.startsWith("Absence 1"))!, /capture non prouvée/);
  assert.ok(report.some((line) => /^Premier plan : audio muet \(zéros exacts\) 14 s/.test(line)), "le premier plan est dit à part");
});

// mutation : un journal tenu avant la mesure lu comme sans audio muet
test("#27 : un journal tenu avant la mesure de l'audio muet le dit, et ne donne aucun chiffre d'audio muet", () => {
  const v2 = { t: at(0), kind: "start" as const, heard: 0, segments: 0, version: 2 };
  for (const first of [v2, mark(0, "start", 0, 0)]) {
    const trace = [first, save(5, 5, 5, 5, 1), mark(6, "hidden", 6, 1), save(10, 10, 10, 10, 1), mark(20, "visible", 20, 1)];

    const summary = summarizeTrace(piece(trace, []));
    const report = traceReport(piece(trace, [])).join("\n");

    assert.equal(summary.mutedMeasured, false);
    assert.equal(summary.absences[0].mutedAudio, null);
    assert.match(report, /ne mesure pas l'audio muet/);
    assert.match(report, /audio muet non mesuré/);
  }
  assert.doesNotMatch(traceReport(piece(b1(), [])).join("\n"), /ne mesure pas l'audio muet/);
});

// mutation : le rapport recopie le texte des énoncés
test("#27 : avec l'audio muet, le rapport ne contient toujours ni texte ni audio", () => {
  const withText = { ...piece(b1(), []), segments: [{ end: 7, text: "phrase confidentielle de la réunion" }] };

  const report = traceReport(withText).join("\n");

  assert.doesNotMatch(report, /confidentielle/);
  assert.ok(b1().every((event) => Object.keys(event).every((key) => ["t", "kind", "heard", "segments", "version", "saved", "transcribed", "departure", "muted"].includes(key))));
});

test("le départ valide la tranche précédente sans gonfler les secondes de l’absence", () => {
  const trace = [started(0), save(5, 5, 5, 5, 0), mark(9, "hidden", 9, 0),
    departure(9.01, 9, 9, 9, 0), departure(9.02, 9, 9, 9, 0),
    save(14, 14, 14, 14, 1), mark(15, "visible", 15, 1)];
  const [absence] = summarizeTrace(piece(trace, [12])).absences;
  assert.equal(absence.audioSaved, 5);
  assert.equal(absence.saves, 1);
  assert.equal(absence.segmentsSaved, 1);
});

test("une écriture validée après le retour ne prouve ni texte ni son sauvegardés pendant l’absence", () => {
  const trace = [started(0), save(5, 5, 5, 5, 0), mark(9, "hidden", 9, 0),
    departure(9.01, 9, 9, 9, 0), { ...save(14, 14, 14, 14, 1), committed: at(17) },
    mark(15, "visible", 15, 1)];
  const summary = summarizeTrace(piece(trace, [12]));
  const [absence] = summary.absences;
  assert.equal(absence.segmentsSaved, 0);
  assert.equal(absence.audioSaved, 0);
  assert.equal(absence.saves, 0);
  assert.equal(absence.lagAtReturn, 6);
  assert.equal(summary.away.count, 0);
  assert.equal(summary.present.count, 1);
});

test("le journal distingue une copie incomplète, une ancienne copie et une écriture encore en cours", () => {
  const piece: TracedPiece = {
    startedAt: T0, segments: [], trace: [started(0)], state: "interrupted",
    backup: { count: 1, bytes: 42, type: "audio/mp4" },
  };
  const report = (changes: Partial<TracedPiece>) => traceReport({ ...piece, ...changes }, { compact: true }).join("\n");
  assert.match(report({}), /Ancienne copie/);
  assert.match(report({ backupState: "pending" }), /incomplète/);
  assert.match(report({ backupState: "failed" }), /incomplète/);
  assert.doesNotMatch(report({ backupState: "pending", state: "recording" }), /incomplète/);
  assert.doesNotMatch(report({ backupState: "finalized" }), /Ancienne|incomplète/);
});

test("un verrou illisible ne permet pas de déduire une fermeture de l’app", () => {
  const running = piece([started(0), save(5, 5, 5, 5, 0)], [], "recording");
  const report = piecesTraceReport([running], { recordingElsewhere: null }).join("\n");
  assert.match(report, /État de l’enregistrement inconnu/);
  assert.doesNotMatch(report, /arrêtée par le système|en cours d'enregistrement dans un autre onglet/);
});
