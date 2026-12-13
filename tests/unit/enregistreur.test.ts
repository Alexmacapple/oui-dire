// L'enregistreur (src/recorder.ts) face aux pannes : vue périmée à la reprise, démarrage raté, tranche refusée,
// moteur en échec, micro coupé. Stockage en mémoire et faux moteur : voir doublures-enregistreur.ts.
import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { feed, FakeEngine, SAMPLE_RATE, heldLocks, installDoubles, lives, settle, silence, storage, track, voice } from "./doublures-enregistreur.ts";
import { backlogSeconds, newPiece, newSession, sessionState } from "../../src/sessions.ts";
import type { Session } from "../../src/sessions.ts";
import type { Speech } from "../../src/transcription.ts";
import { MAX_TRACE_EVENTS, summarizeTrace, TRACE_VERSION } from "../../src/trace.ts";

installDoubles();
const { LIVE_STOPPED, MAX_UNSAVED_SECONDS, MICROPHONE_CUT, Recording, RECORDING_LOCK, ScreenHold, STOP_TIMEOUT_MS, WRITES_TIMEOUT_MS } = await import("../../src/recorder.ts");

const T0 = Date.UTC(2026, 11, 10, 9, 0);
const asSpeech = (engine: FakeEngine) => engine as unknown as Speech;
const lastLive = () => lives[lives.length - 1];
const noView = () => {};

/** Une séance interrompue, sans arriéré, d'un seul morceau. */
function interrupted(): Session {
  const session = newSession("s", "p1", "fr", T0);
  Object.assign(session.pieces[0], { state: "interrupted", savedSeconds: 5, slices: 1, transcribedSeconds: 5 });
  return session;
}

/** Attend une promesse au plus ce délai ; rend "pending" si elle ne s'est pas réglée. */
async function within<T>(promise: Promise<T>, milliseconds: number): Promise<"resolved" | "rejected" | "pending"> {
  const timeout = new Promise<"pending">((resolve) => setTimeout(() => resolve("pending"), milliseconds));
  return Promise.race([promise.then(() => "resolved" as const, () => "rejected" as const), timeout]);
}

beforeEach(() => {
  storage.reset();
  heldLocks.clear();
});

test("logic-001 : une vue périmée ne reprend pas une séance terminée ailleurs, et la fiche stockée reste intacte", async () => {
  // Arrange : l'onglet B garde la séance interrompue ; dans le stockage, A l'a reprise puis terminée (morceau p2)
  const stale = interrupted();
  const finished = interrupted();
  finished.pieces.push({ ...newPiece("p2", T0 + 60_000), state: "done", savedSeconds: 10, slices: 2, transcribedSeconds: 10, segments: [{ start: 0, end: 2, text: "texte de A" }] });
  storage.sessions.set("s", structuredClone(finished));

  // Act
  const start = Recording.start(asSpeech(new FakeEngine()), { session: stale, language: "fr", onView: noView });

  // Assert : refus, fiche inchangée, verrou rendu, micro arrêté
  await assert.rejects(start, { name: "StaleSessionError" });
  await settle();
  assert.deepEqual(storage.sessions.get("s"), finished);
  assert.equal(sessionState(storage.sessions.get("s")!), "done");
  assert.equal(heldLocks.has(RECORDING_LOCK), false);
  assert.equal(lastLive().running, false);
});

test("logic-001 : la reprise part de la fiche relue, pas de la copie de l'appelant", async () => {
  // Arrange : un locuteur renommé ailleurs après que la vue a été lue
  const stale = interrupted();
  const stored = interrupted();
  stored.speakerNames = { "1": "Marie" };
  storage.sessions.set("s", structuredClone(stored));

  // Act
  const recording = await Recording.start(asSpeech(new FakeEngine()), { session: stale, language: "fr", onView: noView });
  await recording.stop();

  // Assert : le nom n'est pas défait, la séance a deux morceaux et se termine
  const after = storage.sessions.get("s")!;
  assert.deepEqual(after.speakerNames, { "1": "Marie" });
  assert.deepEqual(after.pieces.map((piece) => piece.state), ["interrupted", "done"]);
});

test("z02-001 : un démarrage dont la première écriture échoue rend le verrou et le micro, et n'écrit plus rien", async () => {
  // Arrange
  storage.pieceFailure = Object.assign(new Error("plus de place"), { name: "QuotaExceededError" });

  // Act
  await assert.rejects(Recording.start(asSpeech(new FakeEngine()), { language: "fr", onView: noView }), { name: "QuotaExceededError" });
  await settle();
  const live = lastLive();
  live.running = true; // même si le micro livrait encore de l'audio…
  feed(live, silence(6));
  await settle();

  // Assert : le verrou est libre (un nouvel essai n'aura pas BusyError), le micro arrêté, aucune tranche écrite
  assert.equal(heldLocks.has(RECORDING_LOCK), false);
  assert.equal(storage.sliceCalls, 0);
});

test("logic-003 : une tranche refusée n'est pas comptée ; le morceau ne compte que l'audio écrit, sans arriéré fantôme", async () => {
  // Arrange : la première écriture de tranche est refusée
  storage.sliceFailures = [new Error("écriture abandonnée")];
  const views: (string | null)[] = [];
  const recording = await Recording.start(asSpeech(new FakeEngine()), { language: "fr", onView: (view) => views.push(view.failure) });

  // Act : 15 s de silence, donc trois tranches, puis l'arrêt
  feed(lastLive(), silence(15));
  await settle();

  // Assert : le refus a été dit, puis l'audio refusé a été réécrit avec la tranche suivante : l'alerte disparaît
  // et l'arrêt réussit (T-01 : ce test exigeait auparavant un arrêt en échec alors que tout l'audio était écrit)
  assert.ok(views.includes("La sauvegarde a échoué : écriture abandonnée"), `messages vus : ${JSON.stringify([...new Set(views)])}`);
  assert.equal(recording.view().failure, null);
  assert.equal(await within(recording.stop(), 2000), "resolved");

  // la fiche compte exactement l'audio stocké, en tranches de rangs contigus, et rien à rattraper
  const [piece] = storage.sessions.get(recording.session.id)!.pieces;
  const written = [...storage.slices.keys()].map((key) => Number(key.split("/")[2])).sort();
  const storedSeconds = [...storage.slices.values()].reduce((total, samples) => total + samples, 0) / SAMPLE_RATE;
  assert.equal(storedSeconds, 15, "l'audio stocké doit égaler l'audio écouté");
  assert.equal(piece.state, "done");
  assert.deepEqual(written, [0, 1]);
  assert.equal(piece.slices, 2);
  assert.ok(Math.abs(piece.savedSeconds - storedSeconds) < 1e-9, `fiche : ${piece.savedSeconds} s, stockage : ${storedSeconds} s`);
  assert.equal(piece.transcribedSeconds, piece.savedSeconds);
  assert.equal(backlogSeconds(storage.sessions.get(recording.session.id)!), 0);
});

test("M3 : une écriture rejetée avec null donne un message lisible, et la tranche suivante est tentée", async () => {
  // Arrange : IndexedDB peut rejeter avec transaction.error, qui vaut null pendant l'événement error
  storage.sliceFailures = [null];
  const views: (string | null)[] = [];
  const recording = await Recording.start(asSpeech(new FakeEngine()), { language: "fr", onView: (view) => views.push(view.failure) });

  // Act
  feed(lastLive(), silence(11));
  await settle();

  // Assert
  assert.equal(storage.sliceCalls, 2, "la deuxième tranche doit être tentée");
  assert.equal(storage.slices.size, 1);
  assert.ok(views.includes("La sauvegarde a échoué : null"), `messages vus : ${JSON.stringify([...new Set(views)])}`);
  // la deuxième tranche a réécrit l'audio refusé : l'alerte disparaît et l'arrêt réussit (T-01)
  assert.equal(views.at(-1), null);
  assert.equal(await within(recording.stop(), 2000), "resolved");
  assert.equal(storedSeconds(), 11, "l'audio stocké doit égaler l'audio écouté");
});

test("M3 : une erreur de quota garde son message « plus de place » tant que l'audio n'est pas réécrit", async () => {
  storage.sliceFailures = [Object.assign(new Error("quota"), { name: "QuotaExceededError" })];
  const views: (string | null)[] = [];
  const recording = await Recording.start(asSpeech(new FakeEngine()), { language: "fr", onView: (view) => views.push(view.failure) });

  feed(lastLive(), silence(5));
  await settle();

  assert.match(recording.view().failure ?? "", /^Plus de place sur ce téléphone/);
  // l'arrêt réessaie l'audio refusé ; l'écriture passe : rien n'est perdu, l'arrêt réussit (T-01)
  assert.equal(await within(recording.stop(), 2000), "resolved");
  assert.equal(views.at(-1), null);
  assert.equal(storedSeconds(), 5);
});

test("T-01 : un refus persistant (toutes les écritures refusées) garde l'alerte et fait échouer l'arrêt", async () => {
  storage.sliceFailures = Array.from({ length: 50 }, () => new Error("écriture abandonnée"));
  const views: (string | null)[] = [];
  const recording = await Recording.start(asSpeech(new FakeEngine()), { language: "fr", onView: (view) => views.push(view.failure) });

  feed(lastLive(), silence(12));
  await settle();

  assert.equal(recording.view().failure, "La sauvegarde a échoué : écriture abandonnée");
  await assert.rejects(recording.stop(), /^Error: La sauvegarde a échoué : écriture abandonnée$/);
  assert.equal(views.at(-1), "La sauvegarde a échoué : écriture abandonnée");
  assert.equal(storedSeconds(), 0);
  assert.equal(heldLocks.has(RECORDING_LOCK), false);
});

test("T-01 : une coupure du micro après un refus passager réécrit ensuite redevient le message de coupure seul", async () => {
  storage.sliceFailures = [Object.assign(new Error("quota"), { name: "QuotaExceededError" })];
  const views: (string | null)[] = [];
  const recording = await Recording.start(asSpeech(new FakeEngine()), { language: "fr", onView: (view) => views.push(view.failure) });
  feed(lastLive(), silence(6)); // la tranche de 5 s est refusée, 1 s attend
  await settle();
  assert.match(recording.view().failure ?? "", /^Plus de place/);

  track.dispatchEvent(new Event("ended")); // la fin réécrit l'audio refusé avec la dernière seconde : elle passe
  await settle();

  assert.equal(views.at(-1), MICROPHONE_CUT);
  assert.equal(await within(recording.stop(), 2000), "resolved");
  assert.equal(sessionState(storage.sessions.get(recording.session.id)!), "interrupted");
  assert.equal(storedSeconds(), 6);
});

test("T-01 : un refus passager réécrit puis un moteur muet à l'arrêt : seul le message du moteur reste", async (context) => {
  storage.sliceFailures = [new Error("écriture abandonnée")];
  const engine = new FakeEngine();
  engine.commits = [new Promise(() => {})];
  const recording = await Recording.start(asSpeech(engine), { language: "fr", onView: noView });
  const live = lastLive();
  feed(live, silence(1)); feed(live, voice(1)); feed(live, silence(4)); // la tranche de 5 s est refusée
  await settle();
  assert.equal(recording.view().failure, "La sauvegarde a échoué : écriture abandonnée");

  context.mock.timers.enable({ apis: ["setTimeout"] });
  const stopped = recording.stop(); // la fin réécrit l'audio refusé, puis le moteur ne rend rien
  for (let i = 0; i < 50; i++) await Promise.resolve();
  context.mock.timers.tick(STOP_TIMEOUT_MS + 1);
  context.mock.timers.reset();

  await assert.rejects(stopped, /^Error: La transcription ne répond plus/);
  assert.equal(recording.view().failure?.includes("sauvegarde a échoué"), false);
  assert.equal(storedSeconds(), 6);
});

test("logic-004 : pendant l'enregistrement, un énoncé dont la transcription échoue reste de l'arriéré", async () => {
  // Arrange : la transcription définitive du premier énoncé échoue deux fois (essai et nouvel essai)
  const engine = new FakeEngine();
  engine.commits = [new Error("moteur en panne"), new Error("moteur en panne")];
  const views: (string | null)[] = [];
  const recording = await Recording.start(asSpeech(engine), { language: "fr", onView: (view) => views.push(view.failure) });
  const live = lastLive();

  // Act : silence, énoncé 1 (à 1 s), silence, énoncé 2, silence ; plus de 10 s en tout, deux tranches
  feed(live, silence(1));
  feed(live, voice(1));
  feed(live, silence(2));
  await settle();
  feed(live, voice(1));
  feed(live, silence(6));
  await settle();

  // Assert : la fiche ne dit pas transcrit ce qui ne l'est pas
  const piece = storage.sessions.get(recording.session.id)!.pieces[0];
  assert.ok(piece.savedSeconds >= 10, `audio sauvegardé : ${piece.savedSeconds} s`);
  assert.ok(piece.transcribedSeconds <= 1, `transcrit jusqu'à ${piece.transcribedSeconds} s, alors que l'énoncé de 0,5 s a échoué`);
  assert.equal(piece.segments.length, 0);

  // l'écran dit que l'audio continue d'être sauvegardé ; l'arrêt se termine sans échec (rien n'est perdu), la fiche
  // est terminée avec l'arriéré, que l'écran de la séance rattrape
  assert.ok(views.includes(LIVE_STOPPED), `messages vus : ${JSON.stringify([...new Set(views)])}`);
  assert.equal(await within(recording.stop(), 2000), "resolved");
  const after = storage.sessions.get(recording.session.id)!.pieces[0];
  assert.equal(after.state, "done");
  assert.ok(after.savedSeconds - after.transcribedSeconds > 9, `arriéré : ${after.savedSeconds - after.transcribedSeconds} s`);
  assert.equal(heldLocks.has(RECORDING_LOCK), false);
});

test("logic-004 : un échec du moteur pendant l'arrêt ne bloque pas l'arrêt ni le verrou", async () => {
  // Arrange : la transcription du premier énoncé est retenue, puis échouera pendant l'arrêt ; un second attend
  const engine = new FakeEngine();
  let fail: (error: Error) => void = () => {};
  engine.commits = [new Promise((_, reject) => (fail = reject)), new Error("moteur en panne")];
  const recording = await Recording.start(asSpeech(engine), { language: "fr", onView: noView });
  const live = lastLive();
  feed(live, silence(1));
  feed(live, voice(1));
  feed(live, silence(1.5));
  feed(live, voice(1));
  feed(live, silence(1.5));
  await settle();
  assert.ok(live.queue.length >= 1, "un énoncé attend derrière celui qui est retenu");

  // Act
  const stopped = recording.stop();
  await settle();
  fail(new Error("moteur en panne"));

  // Assert
  assert.equal(await within(stopped, 2000), "resolved");
  assert.equal(heldLocks.has(RECORDING_LOCK), false);
  const piece = storage.sessions.get(recording.session.id)!.pieces[0];
  assert.equal(piece.state, "done");
  assert.ok(piece.transcribedSeconds <= 1, `transcrit jusqu'à ${piece.transcribedSeconds} s`);
});

test("nominal : sans panne, l'arrêt termine le morceau, tout transcrit, verrou rendu", async () => {
  const recording = await Recording.start(asSpeech(new FakeEngine()), { language: "fr", onView: noView });
  const live = lastLive();
  feed(live, silence(1));
  feed(live, voice(1));
  feed(live, silence(4));
  await settle();

  const session = await recording.stop();

  const [piece] = storage.sessions.get(session.id)!.pieces;
  assert.equal(piece.state, "done");
  assert.equal(piece.savedSeconds, 6);
  assert.equal(piece.transcribedSeconds, 6);
  assert.deepEqual(piece.segments.map((segment) => segment.text), ["bonjour"]);
  assert.equal(heldLocks.has(RECORDING_LOCK), false);
});

test("M1 micro coupé : la fin de la piste clôt le morceau « interrompu », sauvegarde l'audio et rend le verrou", async () => {
  // Arrange
  const views: (string | null)[] = [];
  const recording = await Recording.start(asSpeech(new FakeEngine()), { language: "fr", onView: (view) => views.push(view.failure) });
  feed(lastLive(), silence(7)); // une tranche écrite, 2 s en attente

  // Act : le système coupe le micro (appel entrant)
  track.dispatchEvent(new Event("ended"));
  await settle();

  // Assert
  const stored = storage.sessions.get(recording.session.id)!;
  assert.equal(sessionState(stored), "interrupted");
  assert.equal(stored.pieces[0].savedSeconds, 7);
  assert.equal(heldLocks.has(RECORDING_LOCK), false);
  assert.ok(views.includes(MICROPHONE_CUT));
  // l'arrêt demandé ensuite par l'interface rend la même fin, sans échec
  assert.equal((await recording.stop()).id, recording.session.id);
  assert.equal(sessionState(storage.sessions.get(recording.session.id)!), "interrupted");
});

test("M1 micro muet : l'enregistrement continue, l'écran le signale, et la voix qui suit le retour du micro est sauvegardée", async () => {
  // Arrange
  const views: boolean[] = [];
  const recording = await Recording.start(asSpeech(new FakeEngine()), { language: "fr", onView: (view) => views.push(view.microphoneMuted) });
  const live = lastLive();
  feed(live, silence(6));

  // Act : muet 4 s (appel, Siri), puis le micro revient et quelqu'un parle
  track.dispatchEvent(new Event("mute"));
  await settle();
  assert.equal(views.at(-1), true, "l'écran doit signaler le micro muet");
  feed(live, silence(4));
  track.dispatchEvent(new Event("unmute"));
  await settle();
  assert.equal(views.at(-1), false, "l'alerte disparaît au retour du micro");
  feed(live, voice(10));
  await settle();

  // Assert : toujours en cours, verrou tenu, tout l'audio sauvegardé dans l'ordre
  const piece = storage.sessions.get(recording.session.id)!.pieces[0];
  assert.equal(piece.state, "recording");
  assert.equal(live.running, true);
  assert.equal(heldLocks.has(RECORDING_LOCK), true);
  await recording.stop();
  assert.equal(storage.sessions.get(recording.session.id)!.pieces[0].savedSeconds, 20);
});

/** L'audio réellement stocké pour un morceau, en secondes (toutes ses tranches). */
/** Attend qu'une condition soit vraie (écritures asynchrones), au plus 2 s : pas de délai fixe à deviner (#24). */
async function until(condition: () => boolean, what: string): Promise<void> {
  const deadline = performance.now() + 2000;
  while (!condition()) {
    if (performance.now() > deadline) throw new Error(`attente dépassée : ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 2));
  }
}

const storedSeconds = (): number => [...storage.slices.values()].reduce((total, samples) => total + samples, 0) / SAMPLE_RATE;

test("logic-005 : une tranche refusée puis un énoncé en échec : l'audio non transcrit reste de l'arriéré", async () => {
  // Arrange : la deuxième tranche est refusée une fois, puis le moteur échoue sur le deuxième énoncé (vers 12 s)
  storage.sliceFailures = [undefined, new Error("écriture abandonnée")];
  const engine = new FakeEngine();
  engine.commits = ["bonjour", new Error("moteur en panne"), new Error("moteur en panne")];
  const recording = await Recording.start(asSpeech(engine), { language: "fr", onView: noView });
  const live = lastLive();

  // Act
  feed(live, silence(1)); feed(live, voice(1)); feed(live, silence(2)); await settle();
  feed(live, silence(8)); await settle();
  feed(live, voice(1)); feed(live, silence(3)); await settle();
  // l'audio refusé a été réécrit et l'énoncé en échec reste de l'arriéré : rien n'est perdu, l'arrêt réussit (T-04)
  assert.equal(await within(recording.stop(), 2000), "resolved");
  assert.equal(recording.view().failure, LIVE_STOPPED);

  // Assert : tout l'audio écouté est stocké, et l'énoncé en échec reste à rattraper
  const session = storage.sessions.get(recording.session.id)!;
  const [piece] = session.pieces;
  assert.equal(storedSeconds(), 16, "tout l'audio écouté (16 s) doit être stocké");
  assert.ok(Math.abs(piece.savedSeconds - storedSeconds()) < 1e-9);
  assert.ok(piece.transcribedSeconds <= live.failedFrom! / SAMPLE_RATE + 1e-9, `transcrit jusqu'à ${piece.transcribedSeconds} s`);
  assert.ok(backlogSeconds(session) > 0, "l'énoncé en échec n'est pas transcrit : il doit rester de l'arriéré");
});

test("logic-005 : une tranche refusée ne décale pas les temps du texte par rapport à l'audio stocké", async () => {
  storage.sliceFailures = [undefined, new Error("écriture abandonnée")];
  const recording = await Recording.start(asSpeech(new FakeEngine()), { language: "fr", onView: noView });
  const live = lastLive();

  feed(live, silence(12)); feed(live, voice(1)); feed(live, silence(3)); await settle();
  assert.equal(await within(recording.stop(), 2000), "resolved"); // l'audio refusé est réécrit : rien n'est perdu (T-04)
  assert.equal(recording.view().failure, null);

  const [piece] = storage.sessions.get(recording.session.id)!.pieces;
  assert.equal(piece.segments.length, 1);
  assert.ok(piece.segments.every((segment) => segment.end <= piece.savedSeconds + 1e-9), `segments ${JSON.stringify(piece.segments)}, audio stocké ${piece.savedSeconds} s`);
  assert.equal(storedSeconds(), 16, "tout l'audio écouté (16 s) doit être stocké");
});

test("logic-005 : au-delà du plafond d'audio en attente d'écriture, le morceau est clos « interrompu » avec le message de quota", async () => {
  // Arrange : toutes les écritures de tranche sont refusées (plus de place)
  const quota = Object.assign(new Error("quota"), { name: "QuotaExceededError" });
  storage.sliceFailures = Array.from({ length: 200 }, () => quota);
  const views: { failure: string | null; interrupted: boolean }[] = [];
  const recording = await Recording.start(asSpeech(new FakeEngine()), { language: "fr", onView: (view) => views.push({ failure: view.failure, interrupted: view.interrupted }) });

  // Act : plus que le plafond, en silence
  feed(lastLive(), silence(MAX_UNSAVED_SECONDS + 2 * 5));
  await settle();

  // Assert : arrêt propre, fiche « interrompue », verrou rendu, le message dit la cause
  const stored = storage.sessions.get(recording.session.id)!;
  assert.equal(sessionState(stored), "interrupted");
  assert.equal(heldLocks.has(RECORDING_LOCK), false);
  assert.ok(views.at(-1)!.interrupted);
  assert.match(views.at(-1)!.failure ?? "", /^Plus de place/);
  await assert.rejects(recording.stop(), /Plus de place/);
});

test("code-001 : après un échec de sauvegarde, la coupure du micro ne cache pas la cause et n'affirme pas que tout est sauvegardé", async () => {
  // refus persistant : l'audio n'est jamais réécrit (un refus passager réécrit ensuite : test T-01 de la coupure)
  storage.sliceFailures = Array.from({ length: 5 }, () => Object.assign(new Error("quota"), { name: "QuotaExceededError" }));
  const views: { failure: string | null; interrupted: boolean }[] = [];
  const recording = await Recording.start(asSpeech(new FakeEngine()), { language: "fr", onView: (view) => views.push({ failure: view.failure, interrupted: view.interrupted }) });
  feed(lastLive(), silence(6));
  await settle();

  track.dispatchEvent(new Event("ended"));
  await settle();

  const last = views.at(-1)!;
  assert.match(last.failure ?? "", /^Plus de place/);
  assert.match(last.failure ?? "", /le micro a été coupé/i);
  assert.ok(views.every((view) => !view.failure?.includes("ce qui a été capté est sauvegardé")), `messages vus : ${JSON.stringify([...new Set(views.map((view) => view.failure))])}`);
  assert.ok(last.interrupted);
  await assert.rejects(recording.stop(), /^Error: Plus de place.*le micro a été coupé/s);
});

test("risk-07 : l'arrêt demandé après une coupure du micro suit la progression du rattrapage", async () => {
  // Arrange : la transcription d'un énoncé est retenue, le micro est coupé pendant qu'elle attend
  const engine = new FakeEngine();
  let release: (text: { text: string; words: [] }) => void = () => {};
  engine.commits = [new Promise((resolve) => (release = resolve))];
  const recording = await Recording.start(asSpeech(engine), { language: "fr", onView: noView });
  feed(lastLive(), silence(1)); feed(lastLive(), voice(1)); feed(lastLive(), silence(2));
  await settle();
  track.dispatchEvent(new Event("ended"));
  await settle();

  // Act
  const progress: number[] = [];
  const stopped = recording.stop((step) => progress.push(step.remainingSeconds));
  release({ text: "bonjour", words: [] });
  await stopped;

  // Assert
  assert.ok(progress.length > 0, "aucune progression transmise à l'arrêt demandé après la coupure");
  assert.equal(progress.at(-1), 0);
});

test("risk-08 : un micro déjà coupé au démarrage clôt le morceau « interrompu »", async () => {
  Object.assign(track, { readyState: "ended" });
  try {
    const recording = await Recording.start(asSpeech(new FakeEngine()), { language: "fr", onView: noView });
    await settle();
    assert.equal(sessionState(storage.sessions.get(recording.session.id)!), "interrupted");
    assert.equal(heldLocks.has(RECORDING_LOCK), false);
  } finally {
    Object.assign(track, { readyState: undefined });
  }
});

test("risk-08 : un micro déjà muet au démarrage est signalé, sans clore le morceau", async () => {
  Object.assign(track, { muted: true });
  try {
    const views: boolean[] = [];
    const recording = await Recording.start(asSpeech(new FakeEngine()), { language: "fr", onView: (view) => views.push(view.microphoneMuted) });
    await settle();
    assert.equal(views.at(-1), true);
    assert.equal(sessionState(storage.sessions.get(recording.session.id)!), "recording");
    await recording.stop();
  } finally {
    Object.assign(track, { muted: undefined });
  }
});

test("M3 : un échec passager de la transcription définitive est réessayé, le direct continue", async () => {
  const engine = new FakeEngine();
  engine.commits = [new Error("mémoire"), "bonjour", "au revoir"];
  const views: (string | null)[] = [];
  const recording = await Recording.start(asSpeech(engine), { language: "fr", onView: (view) => views.push(view.failure) });
  const live = lastLive();

  feed(live, silence(1)); feed(live, voice(1)); feed(live, silence(2)); await settle();
  feed(live, voice(1)); feed(live, silence(2)); await settle();
  const session = await recording.stop();

  const [piece] = storage.sessions.get(session.id)!.pieces;
  assert.equal(live.failedFrom, null);
  assert.deepEqual(piece.segments.map((segment) => segment.text), ["bonjour", "au revoir"]);
  assert.equal(piece.transcribedSeconds, piece.savedSeconds);
  assert.ok(views.every((failure) => failure === null));
});

test("M2 (S1) : l'arrêt en pleine phrase se termine même si la relecture provisoire en vol échoue", async () => {
  // Arrange : la relecture provisoire de l'énoncé ouvert est retenue ; les transcriptions définitives réussissent
  let failPartial: (error: Error) => void = () => {};
  const engine = {
    async transcribeChunk(_audio: Float32Array, options?: { timestamps?: boolean }) {
      if (!options?.timestamps) return new Promise<never>((_, reject) => (failPartial = reject));
      return { text: "bonjour", words: [] };
    },
  };
  const recording = await Recording.start(engine as unknown as Speech, { language: "fr", onView: noView });
  const live = lastLive();
  feed(live, silence(1));
  feed(live, voice(2));
  await settle();

  // Act : arrêt en pleine phrase, puis la relecture en vol échoue
  const stopped = recording.stop();
  await settle();
  failPartial(new Error("moteur en panne"));

  // Assert
  assert.equal(await within(stopped, 2000), "resolved");
  assert.equal(heldLocks.has(RECORDING_LOCK), false);
  const [piece] = storage.sessions.get(recording.session.id)!.pieces;
  assert.equal(piece.state, "done");
  assert.deepEqual(piece.segments.map((segment) => segment.text), ["bonjour"]);
});

test("M2 : un moteur muet à l'arrêt ne garde pas le verrou ; le reste devient de l'arriéré", async (context) => {
  // Arrange : la transcription définitive ne rend jamais rien
  const engine = new FakeEngine();
  engine.commits = [new Promise(() => {})];
  const recording = await Recording.start(asSpeech(engine), { language: "fr", onView: noView });
  const live = lastLive();
  feed(live, silence(1)); feed(live, voice(1)); feed(live, silence(4));
  await settle();

  // Act
  context.mock.timers.enable({ apis: ["setTimeout"] });
  const stopped = recording.stop();
  for (let i = 0; i < 50; i++) await Promise.resolve();
  context.mock.timers.tick(STOP_TIMEOUT_MS + 1);
  context.mock.timers.reset();

  // Assert
  assert.equal(await within(stopped, 2000), "rejected");
  await assert.rejects(stopped, /La transcription ne répond plus/);
  assert.equal(heldLocks.has(RECORDING_LOCK), false);
  const session = storage.sessions.get(recording.session.id)!;
  assert.equal(session.pieces[0].state, "done");
  assert.equal(session.pieces[0].savedSeconds, 6);
  assert.ok(backlogSeconds(session) >= 5, `arriéré : ${backlogSeconds(session)} s`);
});

/** Laisse passer les promesses en attente, sans minuterie (utilisable sous minuteries simulées). */
const drainMicrotasks = async (): Promise<void> => {
  for (let i = 0; i < 100; i++) await Promise.resolve();
};

test("P-01 : un moteur lent qui rend un énoncé toutes les 60 s pendant 5 min d'arriéré termine l'arrêt sans échec", async (context) => {
  // Arrange : cinq énoncés en file à l'arrêt, dont le moteur rend chacun 60 s après le précédent (5 min en tout)
  const engine = new FakeEngine();
  const answers: ((result: { text: string; words: [] }) => void)[] = [];
  engine.commits = [0, 1, 2, 3, 4].map(() => new Promise((resolve) => answers.push(resolve as never)));
  const recording = await Recording.start(asSpeech(engine), { language: "fr", onView: noView });
  const live = lastLive();
  for (let i = 0; i < 5; i++) { feed(live, silence(1)); feed(live, voice(1)); feed(live, silence(2)); }
  await settle();

  // Act
  context.mock.timers.enable({ apis: ["setTimeout"] });
  const outcome = recording.stop().then(() => "resolved", (error: Error) => `rejected: ${error.message}`);
  await drainMicrotasks();
  for (const [i, answer] of answers.entries()) {
    context.mock.timers.tick(60_000);
    answer({ text: `énoncé ${i + 1}`, words: [] });
    await drainMicrotasks();
  }
  context.mock.timers.reset();

  // Assert : arrêt réussi, tout transcrit, verrou rendu
  assert.equal(await outcome, "resolved");
  const session = storage.sessions.get(recording.session.id)!;
  assert.deepEqual(session.pieces[0].segments.map((segment) => segment.text), ["énoncé 1", "énoncé 2", "énoncé 3", "énoncé 4", "énoncé 5"]);
  assert.equal(backlogSeconds(session), 0);
  assert.equal(heldLocks.has(RECORDING_LOCK), false);
});

test("P-01 : un moteur qui a progressé puis ne rend plus rien pendant le délai est déclaré muet", async (context) => {
  const engine = new FakeEngine();
  let answer: (result: { text: string; words: [] }) => void = () => {};
  engine.commits = [new Promise((resolve) => (answer = resolve as never)), new Promise(() => {})];
  const recording = await Recording.start(asSpeech(engine), { language: "fr", onView: noView });
  const live = lastLive();
  for (let i = 0; i < 2; i++) { feed(live, silence(1)); feed(live, voice(1)); feed(live, silence(2)); }
  await settle();

  context.mock.timers.enable({ apis: ["setTimeout"] });
  let settledWith: string | null = null;
  const outcome = recording.stop().then(() => "resolved", (error: Error) => `rejected: ${error.message}`);
  void outcome.then((result) => (settledWith = result));
  await drainMicrotasks();
  context.mock.timers.tick(100_000);
  answer({ text: "un", words: [] }); // progrès : le délai repart d'ici
  await drainMicrotasks();
  context.mock.timers.tick(STOP_TIMEOUT_MS - 1);
  await drainMicrotasks();
  const before = settledWith;
  context.mock.timers.tick(2);
  await drainMicrotasks();
  context.mock.timers.reset();

  assert.equal(before, null, "le délai doit repartir du dernier progrès");
  assert.match(await outcome, /^rejected: La transcription ne répond plus/);
  assert.equal(heldLocks.has(RECORDING_LOCK), false);
});

test("risk-101 : une écriture bloquée à l'arrêt ne garde pas l'arrêt ni le verrou sans fin", async (context) => {
  // Arrange : la transaction de la tranche ne se termine jamais
  const recording = await Recording.start(asSpeech(new FakeEngine()), { language: "fr", onView: noView });
  storage.sliceHold = new Promise(() => {});
  feed(lastLive(), silence(6));
  await settle();

  // Act
  context.mock.timers.enable({ apis: ["setTimeout"] });
  const outcome = recording.stop().then(() => "resolved", (error: Error) => `rejected: ${error.message}`);
  await drainMicrotasks();
  context.mock.timers.tick(WRITES_TIMEOUT_MS + 1);
  await drainMicrotasks();
  context.mock.timers.reset();

  // Assert : l'arrêt rejette avec un message clair, le verrou est rendu, l'écran le dit
  assert.notEqual(await within(outcome, 1000), "pending", "l'arrêt attend encore l'écriture bloquée");
  assert.match(await outcome, /^rejected: La sauvegarde ne répond plus/);
  assert.equal(heldLocks.has(RECORDING_LOCK), false);
  assert.match(recording.view().failure ?? "", /^La sauvegarde ne répond plus/);
});

const STORAGE_UNRESPONSIVE = "La sauvegarde a échoué : le stockage du téléphone ne répond plus. Arrêtez l'enregistrement, puis fermez et rouvrez l'app.";

test("L-03 : une écriture bloquée pendant l'enregistrement est signalée au-delà de 30 s non sauvegardées, et l'alerte s'efface quand elle aboutit", async () => {
  // Arrange : la transaction de la première tranche reste ouverte
  const views: (string | null)[] = [];
  const recording = await Recording.start(asSpeech(new FakeEngine()), { language: "fr", onView: (view) => views.push(view.failure) });
  let unblock: () => void = () => {};
  storage.sliceHold = new Promise((resolve) => (unblock = resolve));

  // Act 1 : 30 s écoutées, rien de sauvegardé : pas encore d'alerte
  for (let s = 0; s < 30; s += 5) { feed(lastLive(), silence(5)); await settle(); }
  assert.equal(recording.view().failure, null, "30 s de retard ne suffisent pas");

  // Act 2 : 35 s écoutées, toujours rien de sauvegardé
  feed(lastLive(), silence(5));
  await settle();
  assert.equal(recording.view().failure, STORAGE_UNRESPONSIVE);
  assert.equal(views.at(-1), STORAGE_UNRESPONSIVE, "l'écran reçoit l'alerte");

  // Act 3 : la transaction finit par aboutir
  storage.sliceHold = null;
  unblock();
  await settle();

  // Assert : tout est écrit, l'alerte n'est plus vraie, l'arrêt aboutit
  assert.equal(storedSeconds(), 35);
  assert.equal(recording.view().failure, null);
  assert.equal(views.at(-1), null);
  assert.equal(await within(recording.stop(), 2000), "resolved");
});

test("L-03 : un refus d'écriture de plus de 30 s garde son propre message (quota), sans l'alerte du stockage bloqué", async () => {
  // Arrange : toutes les écritures de tranche refusées faute de place
  storage.sliceFailures = Array.from({ length: 50 }, () => Object.assign(new Error("quota"), { name: "QuotaExceededError" }));
  const views: (string | null)[] = [];
  const recording = await Recording.start(asSpeech(new FakeEngine()), { language: "fr", onView: (view) => views.push(view.failure) });

  // Act : 40 s écoutées, rien d'écrit
  for (let s = 0; s < 40; s += 5) { feed(lastLive(), silence(5)); await settle(); }

  // Assert : à aucun moment l'écran n'a remplacé la cause par l'alerte du stockage bloqué
  assert.equal(views.includes(STORAGE_UNRESPONSIVE), false);
  assert.match(recording.view().failure ?? "", /^Plus de place sur ce téléphone/);
  await assert.rejects(recording.stop(), /Plus de place sur ce téléphone/);
});

test("L-03 : à l'arrêt, une écriture bloquée depuis 10 min fait dire la durée non sauvegardée, pas « les dernières secondes »", async (context) => {
  // Arrange : la première tranche ne s'écrit jamais, 10 min d'enregistrement
  const recording = await Recording.start(asSpeech(new FakeEngine()), { language: "fr", onView: noView });
  storage.sliceHold = new Promise(() => {});
  for (let minute = 0; minute < 10; minute++) { feed(lastLive(), silence(60)); await settle(); }

  // Act
  context.mock.timers.enable({ apis: ["setTimeout"] });
  const outcome = recording.stop().then(() => "resolved", (error: Error) => `rejected: ${error.message}`);
  await drainMicrotasks();
  context.mock.timers.tick(WRITES_TIMEOUT_MS + 1);
  await drainMicrotasks();
  context.mock.timers.reset();

  // Assert : l'arrêt aboutit (rejet), avec la durée réelle
  assert.notEqual(await within(outcome, 1000), "pending");
  const message = await outcome;
  assert.match(message, /^rejected: La sauvegarde ne répond plus : environ 10 minutes ne sont pas sauvegardées\./);
  assert.doesNotMatch(message, /dernières secondes/);
  assert.equal(recording.view().failure, message.replace(/^rejected: /, ""));
  assert.equal(heldLocks.has(RECORDING_LOCK), false);
});

test("r1-z04-003 : un micro déjà coupé au démarrage ne laisse pas tourner le chien de garde, et la vue interrompue arrive après le démarrage", async (context) => {
  Object.assign(track, { readyState: "ended" });
  try {
    context.mock.timers.enable({ apis: ["setInterval", "Date"], now: T0 });
    const views: boolean[] = [];
    let started = false;
    const recording = await Recording.start(asSpeech(new FakeEngine()), { language: "fr", onView: (view) => started && views.push(view.interrupted) });
    started = true; // l'appelant a reçu l'enregistreur : les vues suivantes le trouvent
    await settle();
    assert.deepEqual(views, [true], "une vue « interrompue » doit arriver une fois l'enregistreur rendu à l'appelant");
    for (let i = 0; i < 10; i++) context.mock.timers.tick(1000);
    assert.deepEqual(views, [true], "le chien de garde ne doit plus tourner après la fin du morceau");
    context.mock.timers.reset();
    assert.equal(sessionState(storage.sessions.get(recording.session.id)!), "interrupted");
  } finally {
    Object.assign(track, { readyState: undefined });
  }
});

test("r1-z04-012 : la coupure du micro après l'arrêt du direct garde la promesse du rattrapage du texte", async () => {
  const engine = new FakeEngine();
  engine.commits = [new Error("moteur en panne"), new Error("moteur en panne")];
  const views: (string | null)[] = [];
  const recording = await Recording.start(asSpeech(engine), { language: "fr", onView: (view) => views.push(view.failure) });
  const live = lastLive();
  feed(live, silence(1)); feed(live, voice(1)); feed(live, silence(2));
  await settle();
  assert.equal(views.at(-1), LIVE_STOPPED);

  track.dispatchEvent(new Event("ended"));
  await settle();

  assert.ok(views.at(-1)?.startsWith(MICROPHONE_CUT), `message : ${views.at(-1)}`);
  assert.match(views.at(-1) ?? "", /texte manquant sera rattrapé/);
  assert.equal(await within(recording.stop(), 2000), "resolved");
});

test("D : un échec d'écriture pendant la fin engagée par la coupure n'est pas préfixé deux fois", async () => {
  const views: (string | null)[] = [];
  const recording = await Recording.start(asSpeech(new FakeEngine()), { language: "fr", onView: (view) => views.push(view.failure) });
  feed(lastLive(), silence(3));
  storage.sliceFailures = [new Error("écriture abandonnée"), new Error("écriture abandonnée")];

  track.dispatchEvent(new Event("ended"));
  await settle();

  assert.equal(views.at(-1), "La sauvegarde a échoué : écriture abandonnée");
  await assert.rejects(recording.stop(), /^Error: La sauvegarde a échoué : écriture abandonnée$/);
});

test("F : sans audio ni événement de piste, l'écran le signale après 3 s et le morceau est clos « interrompu » après 15 s", async (context) => {
  // Arrange
  const views: { muted: boolean; failure: string | null; interrupted: boolean }[] = [];
  context.mock.timers.enable({ apis: ["setInterval", "Date"], now: T0 });
  const recording = await Recording.start(asSpeech(new FakeEngine()), { language: "fr", onView: (view) => views.push({ muted: view.microphoneMuted, failure: view.failure, interrupted: view.interrupted }) });
  feed(lastLive(), silence(1));

  // Act : 4 s sans audio
  for (let i = 0; i < 4; i++) context.mock.timers.tick(1000);
  assert.equal(views.at(-1)!.muted, true, "après 3 s sans audio, l'écran doit le signaler");
  // l'audio revient : l'alerte disparaît
  feed(lastLive(), silence(0.2));
  assert.equal(views.at(-1)!.muted, false);
  // puis plus rien pendant 16 s
  for (let i = 0; i < 16; i++) context.mock.timers.tick(1000);
  context.mock.timers.reset();
  await settle();

  // Assert
  assert.equal(views.at(-1)!.failure, MICROPHONE_CUT);
  assert.equal(views.at(-1)!.interrupted, true);
  assert.equal(sessionState(storage.sessions.get(recording.session.id)!), "interrupted");
  assert.equal(heldLocks.has(RECORDING_LOCK), false);
  // #24 : le journal d'essai note l'audio arrêté puis la clôture (mutation : plus de repère « stalled » ou « cut »)
  const kinds = (storage.sessions.get(recording.session.id)!.pieces[0].trace ?? []).map((event) => event.kind);
  assert.deepEqual(kinds.filter((kind) => ["stalled", "cut", "stop"].includes(kind)), ["stalled", "stalled", "cut", "stop"]);
});

test("F : un micro signalé muet (appel en cours) n'est pas clos par le chien de garde", async (context) => {
  context.mock.timers.enable({ apis: ["setInterval", "Date"], now: T0 });
  const recording = await Recording.start(asSpeech(new FakeEngine()), { language: "fr", onView: noView });
  track.dispatchEvent(new Event("mute"));
  for (let i = 0; i < 30; i++) context.mock.timers.tick(1000);
  context.mock.timers.reset();
  track.dispatchEvent(new Event("unmute"));
  await settle();
  assert.equal(sessionState(storage.sessions.get(recording.session.id)!), "recording");
  await recording.stop();
});

test("F : une page gelée (minuteries suspendues) ne clôt pas le morceau à son réveil", async (context) => {
  context.mock.timers.enable({ apis: ["setInterval", "Date"], now: T0 });
  const recording = await Recording.start(asSpeech(new FakeEngine()), { language: "fr", onView: noView });
  context.mock.timers.setTime(T0 + 60_000); // une minute gelée sans tic
  context.mock.timers.tick(1000);
  assert.equal(recording.view().directStalled, false);
  for (let i = 0; i < 4; i++) context.mock.timers.tick(1000);
  await settle();
  assert.equal(sessionState(storage.sessions.get(recording.session.id)!), "recording");
  await recording.stop();
  const piece = storage.sessions.get(recording.session.id)!.pieces[0];
  const stall = piece.trace?.find((event) => event.kind === "stalled");
  assert.equal(stall?.kind === "stalled" && stall.since, T0, "la surveillance reprend sans inventer un paquet au réveil");
});

test("r1-z04-010 : une demande de verrou rejetée rend le micro et rejette le démarrage avec sa cause", async () => {
  const locks = (navigator as unknown as { locks: { request: unknown } }).locks;
  const request = locks.request;
  locks.request = () => Promise.reject(Object.assign(new Error("contexte opaque"), { name: "SecurityError" }));
  try {
    await assert.rejects(Recording.start(asSpeech(new FakeEngine()), { language: "fr", onView: noView }), { name: "SecurityError" });
    assert.equal(lastLive().running, false, "le micro doit être rendu");
  } finally {
    locks.request = request;
  }
});

test("r1-z04-011 : sous quota, le texte transcrit est quand même écrit dans la fiche, sans faire croire l'audio sauvegardé", async () => {
  const quota = () => Object.assign(new Error("quota"), { name: "QuotaExceededError" });
  storage.sliceFailures = [undefined, quota(), quota(), quota()];
  const saved: (number | null)[] = [];
  const recording = await Recording.start(asSpeech(new FakeEngine()), { language: "fr", onView: (view) => saved.push(view.savedAt) });
  const live = lastLive();
  feed(live, silence(5.5)); await settle();
  const savedAtBefore = recording.view().savedAt;
  assert.notEqual(savedAtBefore, null);
  feed(live, voice(1)); feed(live, silence(4)); await settle(); // tranche refusée ; « bonjour » validé ensuite
  feed(live, silence(5)); await settle(); // tranche suivante refusée : le texte part sans l'audio

  const [piece] = storage.sessions.get(recording.session.id)!.pieces;
  assert.deepEqual(piece.segments.map((segment) => segment.text), ["bonjour"]);
  assert.ok(piece.savedSeconds < 6, `audio compté : ${piece.savedSeconds} s`);
  assert.equal(recording.view().savedAt, savedAtBefore, "« sauvegardé il y a » ne doit pas avancer sans audio écrit");
  assert.match(recording.view().failure ?? "", /^Plus de place/);
  // à l'arrêt, le dernier essai écrit l'audio gardé : tout l'audio écouté est stocké, l'arrêt réussit (T-04)
  assert.equal(await within(recording.stop(), 2000), "resolved");
  assert.equal(storedSeconds(), 15.5, "l'audio stocké doit égaler l'audio écouté");
  assert.equal(recording.view().failure, null);
});

test("H (m2) : l'écran reste maintenu allumé jusqu'à la fin de la transcription d'arrêt", async () => {
  // Arrange : un faux Wake Lock ; la transcription définitive est retenue
  let released = 0;
  const nav = navigator as unknown as { wakeLock?: unknown };
  nav.wakeLock = { request: async () => ({ release: async () => void released++, addEventListener() {} }) };
  try {
    const engine = new FakeEngine();
    let finish: (result: { text: string; words: [] }) => void = () => {};
    engine.commits = [new Promise((resolve) => (finish = resolve))];
    const recording = await Recording.start(asSpeech(engine), { language: "fr", onView: noView });
    feed(lastLive(), silence(1)); feed(lastLive(), voice(1)); feed(lastLive(), silence(2));
    await settle();

    // Act
    const stopped = recording.stop();
    await settle();
    const releasedDuringCatchUp = released;
    finish({ text: "bonjour", words: [] });
    await stopped;

    // Assert
    assert.equal(releasedDuringCatchUp, 0, "l'écran a été rendu avant la fin de la transcription");
    assert.equal(released, 1);
  } finally {
    delete nav.wakeLock;
  }
});

test("r1-z04-005 : deux demandes de Wake Lock concurrentes ne laissent pas fuir un verrou d'écran", async () => {
  const sentinels: { released: boolean }[] = [];
  let answer: () => void = () => {};
  const nav = navigator as unknown as { wakeLock?: unknown };
  nav.wakeLock = {
    request: () => new Promise((resolve) => {
      const sentinel = { released: false, release: async () => void (sentinel.released = true), addEventListener() {} };
      sentinels.push(sentinel);
      const previous = answer;
      answer = () => { previous(); resolve(sentinel); };
    }),
  };
  const doc = document as unknown as { addEventListener: (type: string, fn: () => void) => void };
  const add = doc.addEventListener;
  let onVisible: () => void = () => {};
  doc.addEventListener = (_type, fn) => (onVisible = fn);
  try {
    const hold = new ScreenHold(() => {});
    hold.start();
    onVisible(); // retour au premier plan pendant la première demande
    answer();
    await settle();
    await hold.stop();
    assert.equal(sentinels.length, 2);
    assert.ok(sentinels.every((sentinel) => sentinel.released), "un verrou d'écran n'a pas été rendu");
  } finally {
    doc.addEventListener = add;
    delete nav.wakeLock;
  }
});

// Issue #20 : le journal d'essai. Mutations qui doivent faire échouer ce test : plus d'écoute de visibilitychange,
// plus d'écriture au départ en arrière-plan (ni de marque « départ » sur elle), plus d'entrée « save » pour une tranche ou
// pour la fiche écrite à l'arrêt, plus de repère « stop » avant les écritures de l'arrêt,
// ou des entrées notées après l'arrêt (retrait des écoutes et garde closed ôtés ensemble : chacun suffit seul).
test("#20 : le journal d'essai note l'arrière-plan (écriture tentée au départ), les écritures faites pendant, le micro, et l'arrêt", async () => {
  // Arrange : une page dont le test déclenche la visibilité
  const page = Object.assign(new EventTarget(), { visibilityState: "visible" });
  const previous = globalThis.document;
  Object.defineProperty(globalThis, "document", { value: page, configurable: true });
  const turn = (state: "visible" | "hidden") => {
    page.visibilityState = state;
    page.dispatchEvent(new Event("visibilitychange"));
  };
  let recording: Awaited<ReturnType<typeof Recording.start>> | undefined;
  try {
    recording = await Recording.start(asSpeech(new FakeEngine()), { language: "fr", onView: noView });
    const live = lastLive();
    const stored = () => storage.sessions.get(recording!.session.id)!.pieces[0].trace ?? [];
    const savesStored = () => stored().filter((event) => event.kind === "save").length;

    // Act : 5 s au premier plan, départ en arrière-plan
    feed(live, silence(5));
    await until(() => savesStored() === 1, "la première tranche");
    turn("hidden");
    await until(() => savesStored() === 2, "l'écriture du départ");

    // Assert : le départ est déjà dans le stockage, sans attendre la tranche suivante
    assert.deepEqual(stored().map((event) => event.kind), ["start", "silence", "save", "hidden", "save"]);

    // Act : 10 s à l'arrière-plan (deux tranches : feed coupe en paquets de 2048), retour, micro muet un instant, arrêt
    feed(live, silence(5));
    feed(live, silence(5));
    await until(() => savesStored() === 4, "les deux tranches de l'absence");
    turn("visible");
    track.dispatchEvent(new Event("mute"));
    track.dispatchEvent(new Event("unmute"));
    await recording.stop();
    turn("hidden"); // après l'arrêt : plus rien n'est noté

    // Assert : les événements dans l'ordre, l'audio reçu à chacun, et les écritures (tranches et fiche finale)
    const trace = stored();
    const marks = trace.filter((event) => event.kind !== "save");
    // le moteur en direct compte l'audio par blocs : 4,98 s pour 5 s données
    assert.deepEqual(marks.map((event) => [event.kind, Math.round(event.heard)]), [["start", 0], ["silence", 5], ["hidden", 5], ["visible", 15], ["mute", 15], ["unmute", 15], ["stop", 15]]);
    // #24 : toutes les écritures, sans en masquer une en trop, avec l'audio reçu à chacune (mutation : heard à 0)
    const saves = trace.filter((event) => event.kind === "save") as { saved: number; heard: number; departure?: boolean }[];
    assert.deepEqual(saves.map((event) => [event.saved, Math.round(event.heard), event.departure ?? false]), [[5, 5, false], [5, 5, true], [10, 15, false], [15, 15, false], [15, 15, false]], "tranche, départ (marqué), deux tranches pendant l'absence, fiche de l'arrêt");
    // heard : l'audio reçu au départ de l'écriture ; les deux tranches de l'absence sont données d'un coup, d'où 15 s dès la première
    // relecture du 11 décembre (I1, I2) ; mutation : plus de repère « stop » à l'entrée de l'arrêt
    assert.equal((trace[0] as { version?: number }).version, TRACE_VERSION, "le journal dit sa version");
    const stop = trace.findIndex((event) => event.kind === "stop");
    assert.ok(stop > 0 && trace.slice(stop + 1).some((event) => event.kind === "save"), "le repère d'arrêt précède les écritures de l'arrêt");
    assert.equal(trace.at(-1)?.kind, "save", "la fiche écrite à l'arrêt est notée dans le journal stocké");
    assert.equal(recording.piece.trace?.length, trace.length);
  } finally {
    await recording?.stop().catch(() => {}); // un échec plus haut ne laisse ni enregistrement ni verrou
    Object.defineProperty(globalThis, "document", { value: previous, configurable: true });
  }
});


// #21 (relecture du 11 décembre, puis recette de f34368a) : au plafond, le journal dépassait d'abord 5 000 entrées (5001
// mesurées), puis effaçait du stockage l'entrée d'une écriture réussie et refusait le repère d'arrêt. Mutations qui
// doivent faire échouer ce test : plus de places réservées (repères
// ordinaires admis jusqu'au plafond) ; plus de repère « journal plein » ; repère d'arrêt soumis à la limite ordinaire.
test("#21 : au plafond, le journal garde les écritures réussies et le repère d'arrêt, dit qu'il est plein, et reste sous 5 000 entrées", async () => {
  // Arrange : le journal en mémoire juste sous la limite des repères ordinaires (entrées synthétiques, plus rapide que
  // 5 000 événements), puis une tranche retenue par le stockage
  const recording = await Recording.start(asSpeech(new FakeEngine()), { language: "fr", onView: noView });
  const memory = () => recording.piece.trace ?? [];
  const stored = () => storage.sessions.get(recording.session.id)!.pieces[0].trace ?? [];
  let unblock: () => void = () => {};
  try {
    const filler = memory()[0];
    while (memory().length < MAX_TRACE_EVENTS - 4) memory().push({ ...filler, kind: "mute" });
    storage.sliceHold = new Promise((resolve) => (unblock = resolve));

    // Act : une tranche part, quatre repères arrivent pendant qu'elle s'écrit, elle aboutit ; puis l'arrêt
    feed(lastLive(), silence(5));
    await until(() => storage.sliceCalls === 1, "le départ de la tranche");
    for (const kind of ["mute", "unmute", "mute", "unmute"]) track.dispatchEvent(new Event(kind));
    storage.sliceHold = null;
    unblock();
    await until(() => memory().some((event) => event.kind === "save" && (event as { saved: number }).saved === 5), "la réussite de la tranche");
    const savedAfterSlice = stored().filter((event) => event.kind === "save").length;
    await recording.stop();

    // Assert : rien d'écrit n'est effacé, la troncature et l'arrêt sont notés, le plafond tient, mémoire = stockage
    const saves = stored().filter((event) => event.kind === "save") as { saved: number }[];
    assert.ok(saves.length >= savedAfterSlice, "une entrée déjà stockée a été effacée");
    assert.ok(saves.some((save) => save.saved === 5), "l'écriture réussie de la tranche n'est pas dans le journal stocké");
    assert.equal(stored().filter((event) => event.kind === "full").length, 1, "le journal ne dit pas qu'il est plein");
    assert.ok(stored().some((event) => event.kind === "stop"), "le repère d'arrêt manque");
    assert.ok(stored().length <= MAX_TRACE_EVENTS);
    assert.deepEqual(stored(), memory());
  } finally {
    storage.sliceHold = null;
    unblock();
    await recording.stop().catch(() => {});
  }
});

// --- #22 : chaque écriture réussie notée, datée et complète ---

const storedTrace = (recording: { session: Session }) => storage.sessions.get(recording.session.id)!.pieces.at(-1)!.trace ?? [];

// mutation : le repère de début noté après l'écriture initiale
// relecture du 11 décembre, constat 1 ; mutation : « plein » noté seulement en mémoire quand la dernière écriture est refusée
test("#21 : quand la dernière écriture de l'arrêt n'a plus de place, le journal stocké dit qu'il est plein", async () => {
  const recording = await Recording.start(asSpeech(new FakeEngine()), { language: "fr", onView: noView });
  try {
    // Arrange : le journal à la limite des repères ordinaires, sans audio en attente
    const memory = () => recording.piece.trace ?? [];
    const filler = memory()[0];
    while (memory().length < MAX_TRACE_EVENTS - 3) memory().push({ ...filler, kind: "mute" });

    // Act : l'arrêt prend sa place réservée ; sa dernière écriture n'en a plus pour son entrée
    await recording.stop();

    // Assert : la troncature est un fait stocké, pas seulement en mémoire
    const piece = storage.sessions.get(recording.session.id)!.pieces[0];
    const stored = piece.trace ?? [];
    assert.ok(stored.some((event) => event.kind === "stop"), "le repère d'arrêt est stocké");
    assert.ok(stored.some((event) => event.kind === "full"), "le repère « journal plein » est stocké");
    assert.ok(stored.length <= MAX_TRACE_EVENTS);
    assert.equal(summarizeTrace(piece).truncated, true);
    assert.deepEqual(stored.map((event) => event.kind), memory().map((event) => event.kind), "le stockage et la mémoire disent la même chose");
  } finally {
    await recording.stop().catch(() => {});
  }
});

// relecture du 11 décembre, constat 2 ; mutation : la garde de place de stamp portée au plafond (> TRACE_NOTE_LIMIT
// remplacé par >= MAX_TRACE_EVENTS) laisse les tranches prendre la place de l'arrêt
test("#21 : des tranches écrites journal plein ne prennent pas la place du repère d'arrêt", async () => {
  const recording = await Recording.start(asSpeech(new FakeEngine()), { language: "fr", onView: noView });
  const memory = () => recording.piece.trace ?? [];
  const stored = () => storage.sessions.get(recording.session.id)!.pieces[0].trace ?? [];
  try {
    // Arrange : des repères jusqu'à « journal plein »
    const filler = memory()[0];
    while (memory().length < MAX_TRACE_EVENTS - 4) memory().push({ ...filler, kind: "mute" });
    track.dispatchEvent(new Event("mute"));
    track.dispatchEvent(new Event("unmute"));
    assert.ok(memory().some((event) => event.kind === "full"));

    // Act : trois tranches, puis l'arrêt
    for (let slice = 1; slice <= 3; slice++) {
      feed(lastLive(), silence(5));
      await until(() => storedSeconds() === 5 * slice, `la tranche ${slice}`);
    }
    await recording.stop();

    // Assert
    assert.ok(stored().some((event) => event.kind === "stop"), "le repère d'arrêt est stocké");
    assert.ok(stored().length <= MAX_TRACE_EVENTS && memory().length <= MAX_TRACE_EVENTS);
  } finally {
    await recording.stop().catch(() => {});
  }
});

test("#22 : le repère de début est dans le stockage dès l'écriture initiale", async () => {
  const recording = await Recording.start(asSpeech(new FakeEngine()), { language: "fr", onView: noView });
  try {
    assert.deepEqual(storedTrace(recording).map((event) => event.kind), ["start"]);
  } finally {
    await recording.stop();
  }
});

// mutation : stamp ou stamped refusent une écriture parce que le morceau est clos
// mutations : écoutes du micro ou de la page non retirées à la clôture (la seule garde depuis le retrait de « closed » dans note)
test("#22 : les écritures qui réussissent après une clôture sur stockage bloqué sont notées, sans repère après la clôture", async (context) => {
  // Arrange : une page dont le test déclenche les événements, deux tranches retenues par le stockage
  const page = Object.assign(new EventTarget(), { visibilityState: "visible" });
  const previous = globalThis.document;
  Object.defineProperty(globalThis, "document", { value: page, configurable: true });
  const recording = await Recording.start(asSpeech(new FakeEngine()), { language: "fr", onView: noView });
  let unblock: () => void = () => {};
  storage.sliceHold = new Promise((resolve) => (unblock = resolve));
  try {
    feed(lastLive(), silence(5));
    feed(lastLive(), silence(5));
    await until(() => storage.sliceCalls === 1, "la première tranche retenue");

    // Act : l'arrêt abandonne l'attente et clôt le morceau, un repère arrive, puis le stockage se débloque
    context.mock.timers.enable({ apis: ["setTimeout"] });
    const outcome = recording.stop().then(() => "resolved", () => "rejected");
    await drainMicrotasks();
    context.mock.timers.tick(WRITES_TIMEOUT_MS + 1);
    await drainMicrotasks();
    context.mock.timers.reset();
    assert.equal(await outcome, "rejected");
    track.dispatchEvent(new Event("mute"));
    page.visibilityState = "hidden";
    page.dispatchEvent(new Event("visibilitychange"));
    page.dispatchEvent(new Event("freeze"));
    storage.sliceHold = null;
    unblock();
    await until(() => storedSeconds() === 10, "les deux tranches débloquées");

    // Assert : la dernière écriture notée couvre tout l'audio stocké ; rien n'est noté après la clôture
    const saves = storedTrace(recording).filter((event) => event.kind === "save") as { saved: number }[];
    assert.equal(storedSeconds(), 10);
    assert.deepEqual(saves.map((save) => save.saved), [5, 10]);
    const after = storedTrace(recording).filter((event) => ["mute", "hidden", "freeze"].includes(event.kind));
    assert.deepEqual(after, [], "aucun repère du micro ni de la page après la clôture");
  } finally {
    storage.sliceHold = null;
    unblock();
    Object.defineProperty(globalThis, "document", { value: previous, configurable: true });
  }
});

// mutation : l'entrée d'une écriture n'est pas complétée par son heure de réussite
test("#22 : une écriture réussie est datée à son départ et à sa réussite", async (context) => {
  context.mock.timers.enable({ apis: ["Date"], now: T0 });
  const recording = await Recording.start(asSpeech(new FakeEngine()), { language: "fr", onView: noView });
  let unblock: () => void = () => {};
  storage.sliceHold = new Promise((resolve) => (unblock = resolve));
  try {
    // Act : une tranche part, le stockage met 3 s à l'écrire
    feed(lastLive(), silence(5));
    await until(() => storage.sliceCalls === 1, "le départ de la tranche");
    context.mock.timers.tick(3000);
    storage.sliceHold = null;
    unblock();
    await until(() => (recording.piece.trace ?? []).some((event) => event.kind === "save"), "la réussite de la tranche");

    // Assert
    const save = (recording.piece.trace ?? []).find((event) => event.kind === "save") as { t: number; committed?: number };
    assert.equal(save.committed! - save.t, 3000);
  } finally {
    storage.sliceHold = null;
    unblock();
    await recording.stop();
  }
});

// mutations : l'écriture du départ sans le texte acquis ; un repère noté pendant la dernière écriture de l'arrêt
test("#22 : l'écriture du départ contient le texte acquis, et l'arrêt ne note plus rien après sa dernière écriture", async () => {
  // Arrange : une page dont le test déclenche la visibilité, et une parole transcrite avant la première tranche
  const page = Object.assign(new EventTarget(), { visibilityState: "visible" });
  const previous = globalThis.document;
  Object.defineProperty(globalThis, "document", { value: page, configurable: true });
  const recording = await Recording.start(asSpeech(new FakeEngine()), { language: "fr", onView: noView });
  let unblock: () => void = () => {};
  try {
    feed(lastLive(), silence(0.5));
    feed(lastLive(), voice(1));
    feed(lastLive(), silence(2));
    await until(() => lastLive().finals.length > 0, "l'énoncé du faux moteur");
    assert.ok(lastLive().finals.length > 0, "le faux moteur doit avoir rendu un énoncé");

    // Act 1 : départ à l'arrière-plan
    const departureCalls = storage.pieceCalls;
    page.visibilityState = "hidden";
    page.dispatchEvent(new Event("visibilitychange"));
    await until(() => storage.pieceCalls > departureCalls, "l'écriture du départ");

    // Assert 1 : la fiche écrite au départ a le texte
    assert.ok(storage.sessions.get(recording.session.id)!.pieces[0].segments.length > 0, "le texte acquis n'est pas écrit au départ");

    // Act 2 : retour, arrêt dont la dernière écriture reste en route, repère pendant ce temps
    page.visibilityState = "visible";
    page.dispatchEvent(new Event("visibilitychange"));
    storage.pieceHold = new Promise((resolve) => (unblock = resolve));
    const finalCalls = storage.pieceCalls;
    const stopping = recording.stop();
    await until(() => storage.pieceCalls > finalCalls, "la dernière écriture de l'arrêt");
    track.dispatchEvent(new Event("mute"));
    storage.pieceHold = null;
    unblock();
    await stopping;

    // Assert 2 : le journal en mémoire est celui du stockage, à l'heure de réussite près (celle de la dernière
    // écriture n'est stockée par aucune écriture suivante)
    const events = (trace: object[] = []) => trace.map((event) => ({ ...event, committed: undefined }));
    assert.deepEqual(events(storedTrace(recording)), events(recording.piece.trace));
  } finally {
    storage.pieceHold = null;
    unblock();
    Object.defineProperty(globalThis, "document", { value: previous, configurable: true });
  }
});

// mutation : les écoutes de la piste du micro ne sont pas retirées à la fin
test("#22 : les écoutes de la piste du micro sont retirées à la fin du morceau", async () => {
  const signals: (AbortSignal | undefined)[] = [];
  const listen = track.addEventListener.bind(track);
  track.addEventListener = (type: string, listener: EventListenerOrEventListenerObject | null, options?: AddEventListenerOptions | boolean) => {
    signals.push(typeof options === "object" ? options.signal : undefined);
    listen(type, listener, options);
  };
  try {
    const recording = await Recording.start(asSpeech(new FakeEngine()), { language: "fr", onView: noView });
    await recording.stop();

    assert.equal(signals.length, 3, "ended, mute, unmute");
    assert.ok(signals.every((signal) => signal?.aborted), "une écoute reste en place après la fin");
  } finally {
    track.addEventListener = listen;
  }
});

// #24 ; mutations : plus de repère « freeze », « resume » ou « ended » au journal d'essai
test("#24 : le journal d'essai note la page gelée puis relancée, et le micro coupé suivi de la clôture", async () => {
  // Arrange : une page dont le test déclenche le gel
  const page = Object.assign(new EventTarget(), { visibilityState: "visible" });
  const previous = globalThis.document;
  Object.defineProperty(globalThis, "document", { value: page, configurable: true });
  let recording: Awaited<ReturnType<typeof Recording.start>> | undefined;
  try {
    recording = await Recording.start(asSpeech(new FakeEngine()), { language: "fr", onView: noView });

    // Act
    page.dispatchEvent(new Event("freeze"));
    page.dispatchEvent(new Event("resume"));
    track.dispatchEvent(new Event("ended"));
    await recording.stop().catch(() => {});

    // Assert
    const kinds = (storage.sessions.get(recording.session.id)!.pieces[0].trace ?? []).map((event) => event.kind).filter((kind) => kind !== "save");
    assert.deepEqual(kinds, ["start", "freeze", "resume", "ended", "cut", "stop"]);
  } finally {
    await recording?.stop().catch(() => {});
    Object.defineProperty(globalThis, "document", { value: previous, configurable: true });
  }
});

// #27 : l'enregistreur compte l'audio en suites de zéros exacts d'au moins MUTED_RUN_SECONDS, cumulé sur chaque entrée
// du journal (muted). Mutations : compteur remis à zéro à chaque paquet du micro, seuil ôté (toute suite comptée), bruit
// faible pris pour des zéros (seuil d'amplitude au lieu de zéros exacts), muted absent des entrées.
test("#27 : le journal note l'audio en longues suites de zéros exacts, pas les pauses courtes ni le bruit faible", async () => {
  const mutedAt = async (audio: Float32Array[]) => {
    const recording = await Recording.start(asSpeech(new FakeEngine()), { language: "fr", onView: noView });
    try {
      for (const part of audio) feed(lastLive(), part);
      await recording.stop();
      const trace = storage.sessions.get(recording.session.id)!.pieces[0].trace ?? [];
      return trace.map((event) => (event as { muted?: number }).muted);
    } finally {
      await recording.stop().catch(() => {});
    }
  };
  // un bruit de fond faible, avec un zéro exact tous les 7 échantillons
  const hum = (seconds: number) => Float32Array.from({ length: Math.round(seconds * SAMPLE_RATE) }, (_, i) => ((i % 7) - 3) * 1e-5);

  // micro muet : 10 s de zéros exacts entre deux paroles, livrés par paquets de 2048 échantillons
  const mute = await mutedAt([voice(2), silence(10), voice(2)]);
  // pauses de 1,8 s et 2,9 s entre les phrases
  const pauses = await mutedAt([voice(2), silence(1.8), voice(2), silence(2.9), voice(2), silence(1.8), voice(2)]);
  const noise = await mutedAt([voice(2), hum(12), voice(2)]);

  assert.ok(mute.every((value) => typeof value === "number"), "chaque entrée porte l'audio muet");
  // voice() commence par un échantillon nul (sin 0) : un de plus que les 10 s de silence
  assert.equal(Math.round(mute.at(-1)! * 100) / 100, 10, "les 10 s de zéros exacts, seuil compris");
  assert.equal(mute[0], 0, "rien au début");
  assert.equal(pauses.at(-1), 0, "une pause naturelle ne suffit pas");
  assert.equal(noise.at(-1), 0, "un bruit faible non nul n'est jamais muet");
});

test("cinq secondes de zéros déclenchent une seule alerte et le signal la lève sans arrêter la prise", async () => {
  const recording = await Recording.start(asSpeech(new FakeEngine()), { language: "fr", onView: noView });
  try {
    feed(lastLive(), silence(4.9));
    assert.equal(recording.view().silent, false);
    feed(lastLive(), silence(0.1));
    assert.equal(recording.view().silent, true);
    feed(lastLive(), silence(1));
    feed(lastLive(), voice(1));
    assert.equal(recording.view().silent, false);
    assert.equal(recording.view().risk, true);
    await recording.stop();
    const piece = storage.sessions.get(recording.session.id)!.pieces[0];
    assert.equal(piece.savedSeconds, 7);
    assert.deepEqual(piece.trace?.filter((e) => ["silence", "signal"].includes(e.kind)).map((e) => e.kind), ["silence", "signal"]);
  } finally {
    await recording.stop().catch(() => {});
  }
});

test("le repère de réécoute inclut le résidu inaudible avant les zéros exacts, sans fausse alerte", async () => {
  const recording = await Recording.start(asSpeech(new FakeEngine()), { language: "fr", onView: noView });
  try {
    feed(lastLive(), new Float32Array(SAMPLE_RATE).fill(0.00004));
    feed(lastLive(), new Float32Array(6 * SAMPLE_RATE).fill(0.00001));
    assert.equal(recording.view().silent, false);
    feed(lastLive(), silence(5));
    assert.equal(recording.view().silent, true);
    await recording.stop();
    const event = storage.sessions.get(recording.session.id)!.pieces[0].trace!.find((e) => e.kind === "silence");
    assert.ok(event && event.kind === "silence");
    assert.equal(event.t - event.since!, 11000);
    assert.equal(event.muted, 5);
  } finally {
    await recording.stop().catch(() => {});
  }
});

test("la reconnexion ne boucle pas, attend le retour à l’écran et préserve le délai de clôture si elle échoue", async (context) => {
  context.mock.timers.enable({ apis: ["setInterval", "Date"], now: T0 });
  const recording = await Recording.start(asSpeech(new FakeEngine()), { language: "fr", onView: noView });
  const live = lastLive();
  let attempts = 0;
  live.ctx = { state: "running", close: async () => {} } as AudioContext;
  live.reconnectInput = () => {
    attempts++;
    throw new Error("Circuit audio indisponible");
  };
  const advance = (seconds: number) => {
    for (let i = 0; i < seconds; i++) context.mock.timers.tick(1000);
  };
  try {
    Object.assign(document, { visibilityState: "hidden" });
    advance(5);
    assert.equal(attempts, 0);
    Object.assign(document, { visibilityState: "visible" });
    advance(4);
    assert.equal(attempts, 1);
    assert.equal(recording.view().directStalled, true);
    feed(live, voice(1));
    assert.equal(recording.view().directStalled, false);
    advance(16);
    assert.equal(attempts, 2);
    await settle();
    assert.equal(sessionState(storage.sessions.get(recording.session.id)!), "interrupted");
  } finally {
    Object.assign(document, { visibilityState: "visible" });
    context.mock.timers.reset();
    await recording.stop().catch(() => {});
  }
});

test("le seuil de silence franchi au milieu du dernier paquet laisse un repère même si le signal revient", async () => {
  const recording = await Recording.start(asSpeech(new FakeEngine()), { language: "fr", onView: noView });
  try {
    const pcm = new Float32Array(SAMPLE_RATE * 6).fill(0.1);
    pcm.fill(0, 0, Math.round(5.01 * SAMPLE_RATE));
    feed(lastLive(), pcm);
    assert.equal(recording.view().silent, false);
    assert.equal(recording.view().risk, true);
    await recording.stop();
    const events = storage.sessions.get(recording.session.id)!.pieces[0].trace!;
    assert.deepEqual(events.filter((e) => ["silence", "signal"].includes(e.kind)).map((e) => e.kind), ["silence", "signal"]);
  } finally {
    await recording.stop().catch(() => {});
  }
});
