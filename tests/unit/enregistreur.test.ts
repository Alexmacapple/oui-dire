// L'enregistreur (src/recorder.ts) face aux pannes : vue périmée à la reprise, démarrage raté, tranche refusée,
// moteur en échec, micro coupé. Stockage en mémoire et faux moteur : voir doublures-enregistreur.ts.
import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { feed, FakeEngine, SAMPLE_RATE, heldLocks, installDoubles, lives, settle, silence, storage, track, voice } from "./doublures-enregistreur.ts";
import { backlogSeconds, newPiece, newSession, sessionState } from "../../src/sessions.ts";
import type { Session } from "../../src/sessions.ts";
import type { Speech } from "../../src/transcription.ts";

installDoubles();
const { MICROPHONE_CUT, Recording, RECORDING_LOCK } = await import("../../src/recorder.ts");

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
  const recording = await Recording.start(asSpeech(new FakeEngine()), { language: "fr", onView: noView });

  // Act : 15 s de silence, donc trois tranches, puis l'arrêt
  feed(lastLive(), silence(15));
  await settle();
  await assert.rejects(recording.stop(), /La sauvegarde a échoué : écriture abandonnée/);

  // Assert : la fiche compte exactement l'audio stocké, en tranches de rangs contigus, et rien à rattraper
  const [piece] = storage.sessions.get(recording.session.id)!.pieces;
  const written = [...storage.slices.keys()].map((key) => Number(key.split("/")[2])).sort();
  const storedSeconds = [...storage.slices.values()].reduce((total, samples) => total + samples, 0) / SAMPLE_RATE;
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
  await assert.rejects(recording.stop(), /La sauvegarde a échoué : null/);
});

test("M3 : une erreur de quota garde son message « plus de place »", async () => {
  storage.sliceFailures = [Object.assign(new Error("quota"), { name: "QuotaExceededError" })];
  const views: (string | null)[] = [];
  const recording = await Recording.start(asSpeech(new FakeEngine()), { language: "fr", onView: (view) => views.push(view.failure) });

  feed(lastLive(), silence(5));
  await settle();

  assert.ok(views.some((failure) => failure?.startsWith("Plus de place sur ce téléphone")));
  await assert.rejects(recording.stop(), /Plus de place/);
});

test("logic-004 : pendant l'enregistrement, un énoncé dont la transcription échoue reste de l'arriéré", async () => {
  // Arrange : la transcription définitive du premier énoncé échoue, les suivantes réussiraient
  const engine = new FakeEngine();
  engine.commits = [new Error("moteur en panne")];
  const recording = await Recording.start(asSpeech(engine), { language: "fr", onView: noView });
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

  // l'arrêt se termine (rejeté : l'échec est signalé), la fiche est terminée avec l'arriéré à rattraper
  assert.equal(await within(recording.stop(), 2000), "rejected");
  const after = storage.sessions.get(recording.session.id)!.pieces[0];
  assert.equal(after.state, "done");
  assert.ok(after.savedSeconds - after.transcribedSeconds > 9, `arriéré : ${after.savedSeconds - after.transcribedSeconds} s`);
  assert.equal(heldLocks.has(RECORDING_LOCK), false);
});

test("logic-004 : un échec du moteur pendant l'arrêt ne bloque pas l'arrêt ni le verrou", async () => {
  // Arrange : la transcription du premier énoncé est retenue, puis échouera pendant l'arrêt ; un second attend
  const engine = new FakeEngine();
  let fail: (error: Error) => void = () => {};
  engine.commits = [new Promise((_, reject) => (fail = reject))];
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
  assert.equal(await within(stopped, 2000), "rejected");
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

test("M1 micro coupé : un micro muet plus de 3 s est tenu pour coupé, un muet bref ne l'est pas", async (context) => {
  context.mock.timers.enable({ apis: ["setTimeout"] });
  const recording = await Recording.start(asSpeech(new FakeEngine()), { language: "fr", onView: noView });

  track.dispatchEvent(new Event("mute"));
  context.mock.timers.tick(2000);
  track.dispatchEvent(new Event("unmute"));
  context.mock.timers.tick(5000);
  assert.equal(heldLocks.has(RECORDING_LOCK), true, "un muet de 2 s ne coupe pas");

  track.dispatchEvent(new Event("mute"));
  context.mock.timers.tick(3001);
  context.mock.timers.reset();
  await settle();
  assert.equal(heldLocks.has(RECORDING_LOCK), false);
  assert.equal(sessionState(storage.sessions.get(recording.session.id)!), "interrupted");
});
