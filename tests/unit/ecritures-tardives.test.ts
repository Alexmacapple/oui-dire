// Les écritures tardives de l'enregistreur (src/recorder.ts) : à l'arrêt, si le stockage ne répond plus pendant
// WRITES_TIMEOUT_MS, l'arrêt est abandonné et le verrou rendu, mais les écritures en file (this.writes) restent en
// route. Quand le stockage se débloque, elles aboutissent : l'audio doit être sauvé, sans recréer une séance
// supprimée ni défaire une modification du morceau faite entre-temps.
//
// Doublure : le stockage en mémoire de doublures-enregistreur.ts. Il ne modélise pas l'ordre d'IndexedDB ; le test
// le reproduit : dans IndexedDB, une transaction readwrite créée pendant que la tranche bloquée (T1) est ouverte,
// sur les mêmes magasins (suppression, amendSession), est servie après T1 et avant la transaction de l'écriture
// suivante de la file (T2), que la chaîne this.writes ne crée qu'une fois T1 terminée. afterFirstWrite() applique
// donc l'opération concurrente juste après l'écriture de T1, avant T2.
import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { feed, FakeEngine, heldLocks, installDoubles, lives, settle, silence, storage, voice } from "./doublures-enregistreur.ts";
import { dropAudio, newSession } from "../../src/sessions.ts";
import type { Session } from "../../src/sessions.ts";
import type { Speech } from "../../src/transcription.ts";

installDoubles();
const { AUDIO_DELETED, MICROPHONE_CUT, Recording, RECORDING_LOCK, SESSION_DELETED, STOP_TIMEOUT_MS, stopOutcome, TEXT_LOST, WRITES_TIMEOUT_MS } = await import("../../src/recorder.ts");

const noView = () => {};
/** L'identifiant de la séance enregistrée (le seul du stockage). */
let id = "";
/** L'enregistreur du dernier arrêt abandonné. */
let abandoned: { view(): { failure: string | null } } | null = null;
/** Les rangs des tranches stockées de la séance, dans l'ordre. */
const lastSlices = (): string[] => [...storage.slices.keys()].filter((key) => key.startsWith(`${id}/`)).map((key) => key.split("/")[2]).sort();

const drainMicrotasks = async (): Promise<void> => {
  for (let i = 0; i < 100; i++) await Promise.resolve();
};

beforeEach(() => {
  storage.reset();
  heldLocks.clear();
});

/** Après la prochaine écriture de fiche (T1 validée), fait l'opération concurrente, avant toute autre écriture. */
function afterFirstWrite(concurrent: () => void): void {
  const sessions = storage.sessions;
  const set = sessions.set.bind(sessions);
  sessions.set = (key: string, value: Session) => {
    set(key, value);
    sessions.set = set;
    concurrent();
    return sessions;
  };
}

/**
 * Un enregistrement de 6 s dont la première tranche (T1, 5 s) reste bloquée ; l'arrêt met la dernière seconde en
 * file (T2) puis est abandonné au bout de WRITES_TIMEOUT_MS. Rend la fonction qui débloque le stockage.
 */
async function abandonedStop(context: { mock: { timers: { enable(options: { apis: "setTimeout"[] }): void; tick(ms: number): void; reset(): void } } }): Promise<() => Promise<void>> {
  let unblock: () => void = () => {};
  const recording = await Recording.start(new FakeEngine() as unknown as Speech, { language: "fr", onView: noView });
  abandoned = recording;
  id = [...storage.sessions.keys()][0];
  storage.sliceHold = new Promise((resolve) => (unblock = resolve));
  feed(lives[lives.length - 1], silence(6));
  await settle();

  context.mock.timers.enable({ apis: ["setTimeout"] });
  const outcome = recording.stop().then(() => "resolved", (error: Error) => `rejected: ${error.message}`);
  await drainMicrotasks();
  context.mock.timers.tick(WRITES_TIMEOUT_MS + 1);
  await drainMicrotasks();
  context.mock.timers.reset();

  assert.match(await outcome, /^rejected: La sauvegarde ne répond plus/);
  assert.equal(heldLocks.has(RECORDING_LOCK), false, "le verrou est rendu à l'abandon");
  assert.equal(storage.sliceCalls, 1, "seule T1 est commencée : T2 attend dans la file");
  return async () => {
    storage.sliceHold = null;
    unblock();
    await settle();
  };
}

test("S1 : une séance supprimée après l'arrêt abandonné n'est pas recréée par une écriture tardive", async (context) => {
  // Arrange
  const release = await abandonedStop(context);
  afterFirstWrite(() => {
    // deleteSession, demandée pendant que T1 était ouverte : servie juste après elle
    storage.sessions.delete(id);
    for (const key of [...storage.slices.keys()]) if (key.startsWith(`${id}/`)) storage.slices.delete(key);
  });

  // Act : le stockage se débloque
  await release();

  // Assert : la suppression tient, fiche et audio
  assert.equal(storage.sliceCalls, 2, "T2 a bien été tentée après la suppression");
  assert.equal(storage.sessions.has(id), false, "la séance supprimée a été recréée par l'écriture tardive");
  assert.deepEqual(lastSlices(), [], "de l'audio d'une séance supprimée a été réécrit");
  // l'enregistreur est clos : son message reste celui de l'abandon (main.ts afficherait tout nouveau message)
  assert.match(abandoned!.view().failure ?? "", /^La sauvegarde ne répond plus/);
});

test("S2 : le passage « interrompu » fait à la réouverture n'est pas défait par une écriture tardive, et l'audio est sauvé", async (context) => {
  // Arrange
  const release = await abandonedStop(context);
  afterFirstWrite(() => {
    // markInterrupted (amendSession), le verrou étant rendu : servie juste après T1
    const stored = storage.sessions.get(id)!;
    stored.pieces[0].state = "interrupted";
  });

  // Act
  await release();

  // Assert
  const piece = storage.sessions.get(id)!.pieces[0];
  assert.deepEqual(lastSlices(), ["0", "1"], "l'audio tardif doit être sauvé");
  assert.equal(piece.state, "interrupted", "l'écriture tardive a remis le morceau « en cours »");
});

test("S2 : le texte rattrapé entre-temps n'est pas effacé par une écriture tardive, et l'audio est sauvé", async (context) => {
  // Arrange
  const release = await abandonedStop(context);
  afterFirstWrite(() => {
    // le rattrapage (amendSession) écrit son texte sur le morceau interrompu
    const piece = storage.sessions.get(id)!.pieces[0];
    Object.assign(piece, { state: "interrupted", segments: [{ start: 0, end: 5, text: "texte rattrapé" }], transcribedSeconds: 5 });
  });

  // Act
  await release();

  // Assert
  const piece = storage.sessions.get(id)!.pieces[0];
  assert.deepEqual(lastSlices(), ["0", "1"], "l'audio tardif doit être sauvé");
  assert.deepEqual(piece.segments.map((segment) => segment.text), ["texte rattrapé"], "le texte rattrapé a été effacé par l'écriture tardive");
});

test("S2 (contrôle) : un renommage et un nouveau morceau faits entre-temps survivent à l'écriture tardive", async (context) => {
  // Arrange
  let first = "";
  const release = await abandonedStop(context);
  afterFirstWrite(() => {
    const stored = storage.sessions.get(id)!;
    first = stored.pieces[0].id;
    stored.speakerNames = { "1": "Marie" }; // renameSpeaker (amendSession)
    stored.pieces.push({ ...structuredClone(stored.pieces[0]), id: "p2", state: "done", segments: [] }); // reprise (savePiece de p2)
  });

  // Act
  await release();

  // Assert : withPiece ne remplace que p1
  const stored = storage.sessions.get(id)!;
  assert.deepEqual(stored.speakerNames, { "1": "Marie" });
  assert.deepEqual(stored.pieces.map((piece) => piece.id), [first, "p2"]);
  assert.deepEqual(lastSlices(), ["0", "1"]);
});

// mutation : l'écriture initiale d'une reprise crée la séance (create: true) au lieu de ne créer que la séance neuve
test("Reprise : une séance supprimée entre sa relecture et l'écriture initiale de la reprise n'est pas recréée", async () => {
  // Arrange : une séance interrompue, reprenable ; l'écriture initiale de la reprise est retenue
  const stored = newSession("s", "p1", "fr", Date.UTC(2026, 11, 10, 9, 0));
  stored.pieces[0].state = "interrupted";
  storage.sessions.set("s", structuredClone(stored));
  let unblock: () => void = () => {};
  storage.pieceHold = new Promise((resolve) => (unblock = resolve));
  const start = Recording.start(new FakeEngine() as unknown as Speech, { session: stored, language: "fr", onView: noView });
  const outcome = start.then(() => "started", (error: Error) => error.name);
  await settle();
  assert.equal(storage.pieceCalls, 1, "la reprise a relu la séance et commencé son écriture initiale");

  // Act : la séance est supprimée (autre onglet), puis le stockage répond
  storage.sessions.delete("s");
  storage.pieceHold = null;
  unblock();

  // Assert : la reprise est refusée, rien n'est recréé, le verrou et le micro sont rendus
  assert.equal(await outcome, "StaleSessionError");
  await settle();
  assert.equal(storage.sessions.has("s"), false, "la reprise a recréé une séance supprimée");
  assert.equal(heldLocks.has(RECORDING_LOCK), false);
  assert.equal(lives[lives.length - 1].running, false);
});

// relecture de #26 ; mutation : toute fiche dont un morceau a perdu son audio rend "audio-deleted" (la reprise s'arrête)
test("#26 (contrôle) : la reprise d'une séance dont l'audio a été supprimé enregistre et s'arrête normalement", async () => {
  // Arrange : une séance interrompue dont l'audio a été supprimé
  const stored = newSession("s", "p1", "fr", Date.UTC(2026, 11, 10, 9, 0));
  stored.pieces[0].state = "interrupted";
  dropAudio(stored);
  storage.sessions.set("s", structuredClone(stored));

  // Act : reprise, 6 s, arrêt
  const recording = await Recording.start(new FakeEngine() as unknown as Speech, { session: stored, language: "fr", onView: noView });
  id = "s";
  const live = lives[lives.length - 1];
  feed(live, silence(6));
  await settle();
  await recording.stop();

  // Assert : rien n'est dit supprimé, le morceau neuf garde son audio et finit « terminé »
  assert.deepEqual([recording.view().deleted, recording.view().failure], [null, null]);
  const [p1, p2] = storage.sessions.get("s")!.pieces;
  assert.deepEqual([p1.audioDeleted, p2.audioDeleted, p2.state, p2.slices], [true, false, "done", 2]);
  assert.equal(lastSlices().length, 2);
});

test("S3 : l'audio supprimé après l'arrêt abandonné n'est pas réécrit par une écriture tardive, et la fiche est écrite", async (context) => {
  // Arrange
  const release = await abandonedStop(context);
  afterFirstWrite(() => {
    // markInterrupted puis deleteAudio, servies juste après T1
    const stored = storage.sessions.get(id)!;
    stored.pieces[0].state = "interrupted";
    dropAudio(stored);
    for (const key of [...storage.slices.keys()]) if (key.startsWith(`${id}/`)) storage.slices.delete(key);
  });

  // Act
  await release();

  // Assert
  assert.equal(storage.sliceCalls, 2, "T2 a bien été tentée après la suppression de l'audio");
  assert.deepEqual(lastSlices(), [], "de l'audio supprimé a été réécrit par l'écriture tardive");
  const piece = storage.sessions.get(id)!.pieces[0];
  assert.deepEqual([piece.audioDeleted, piece.slices, piece.state], [true, 0, "interrupted"]);
  assert.equal(piece.savedSeconds, 6, "la fiche de l'écriture tardive doit passer");
  // relecture de #26 : après la clôture, les écritures tardives (tranche et fiche « audio-deleted ») restent silencieuses
  assert.match(abandoned!.view().failure ?? "", /^La sauvegarde ne répond plus/, "une écriture tardive a changé le message");
});

// mutation : une écriture qui rend false pendant le direct est ignorée
test("Direct : une séance supprimée ailleurs pendant l'enregistrement l'arrête proprement et le dit", async () => {
  // Arrange : un enregistrement en cours, puis la séance supprimée (autre onglet)
  const views: { failure: string | null; interrupted: boolean }[] = [];
  const recording = await Recording.start(new FakeEngine() as unknown as Speech, { language: "fr", onView: (view) => views.push(view) });
  id = [...storage.sessions.keys()][0];
  storage.sessions.delete(id);

  // Act : 6 s d'audio, la première tranche est écrite à 5 s
  feed(lives[lives.length - 1], silence(6));
  await settle();
  await settle();

  // Assert : l'enregistrement se clôt de lui-même (verrou et micro rendus), le message le dit, rien n'est recréé
  assert.equal(recording.view().interrupted, true, "l'enregistrement continue sur une séance supprimée");
  assert.equal(recording.view().failure, SESSION_DELETED);
  assert.equal(recording.view().savedAt, null, "une tranche non écrite est annoncée sauvegardée");
  assert.deepEqual([recording.piece.savedSeconds, recording.piece.slices], [0, 0], "le morceau compte une tranche non écrite");
  assert.equal(heldLocks.has(RECORDING_LOCK), false, "le verrou est encore tenu");
  assert.equal(lives[lives.length - 1].running, false, "le micro est encore ouvert");
  await recording.stop();
  await settle();
  assert.equal(storage.sessions.has(id), false);
  assert.deepEqual(lastSlices(), []);
  assert.equal(recording.view().failure, SESSION_DELETED, "le message a été remplacé");
});

// mutation : gone() ne marque pas interrompu un arrêt déjà demandé (main.ts dirait « Séance terminée et sauvegardée »)
test("Direct : une séance supprimée pendant l'arrêt demandé n'est pas dite terminée, et rien n'est recréé", async () => {
  // Arrange : aucun audio, donc aucune tranche : seule la fiche finale de l'arrêt s'écrit ; la séance est supprimée
  const recording = await Recording.start(new FakeEngine() as unknown as Speech, { language: "fr", onView: noView });
  id = [...storage.sessions.keys()][0];
  storage.sessions.delete(id);

  // Act
  await recording.stop();
  await settle();

  // Assert
  const view = recording.view();
  assert.deepEqual([view.interrupted, view.failure], [true, SESSION_DELETED], "l'arrêt d'une séance supprimée est dit réussi");
  assert.equal(view.screenHeld, false);
  assert.equal(storage.sliceCalls, 0, "le test doit passer par l'écriture de fiche seule");
  assert.equal(view.savedAt, null, "une fiche non écrite est annoncée sauvegardée");
  assert.equal(storage.sessions.has(id), false);
  assert.deepEqual(lastSlices(), []);
  assert.equal(heldLocks.has(RECORDING_LOCK), false);
});

// relecture de #25 (sonde P1) ; mutation : la fusion garde le texte stocké plus avancé d'un morceau encore « en cours »
test("Ordinaire : le recul de transcribedSeconds dû au pré-roll d'un énoncé ouvert est bien stocké", async () => {
  // Arrange : une première tranche de silence (rien en attente : tout l'audio sauvegardé compte comme transcrit)
  const recording = await Recording.start(new FakeEngine() as unknown as Speech, { language: "fr", onView: noView });
  id = recording.session.id;
  const live = lives[lives.length - 1];
  feed(live, silence(5));
  await settle();
  const first = storage.sessions.get(id)!.pieces[0].transcribedSeconds;

  // Act : de la voix ; l'énoncé ouvert commence avant 5 s (pré-roll), la deuxième tranche est écrite
  feed(live, voice(5));
  await settle();

  // Assert : le stockage suit l'enregistreur, seul écrivain du texte d'un morceau « en cours »
  const kept = recording.session.pieces[0].transcribedSeconds;
  assert.ok(kept < first, `la sonde suppose un recul (${first} puis ${kept})`);
  assert.equal(storage.sessions.get(id)!.pieces[0].transcribedSeconds, kept, "le stockage a gardé un texte acquis trop loin : le rattrapage couperait le début de l'énoncé");
  await recording.stop();
});

const quota = () => Object.assign(new Error("quota"), { name: "QuotaExceededError" });

// seconde relecture (sonde Q1) ; mutations : l'arrêt rejette malgré la suppression ; le message est recomposé
test("Direct : après un refus de tranche, une séance supprimée ailleurs garde son message exact et l'arrêt renvoie à l'accueil", async () => {
  // Arrange : une tranche refusée (quota) pose un échec de sauvegarde, puis la séance est supprimée ailleurs
  const recording = await Recording.start(new FakeEngine() as unknown as Speech, { language: "fr", onView: noView });
  id = recording.session.id;
  storage.sliceFailures = [quota()];
  feed(lives[lives.length - 1], silence(5));
  await settle();
  assert.match(recording.view().failure ?? "", /Plus de place/, "la sonde suppose un échec de sauvegarde antérieur");
  storage.sessions.delete(id);

  // Act : la tranche suivante ne trouve plus la séance
  feed(lives[lives.length - 1], silence(5));
  await settle();
  const outcome = await recording.stop().then(() => undefined, (error: unknown) => error ?? new Error("rejet"));

  // Assert : ce que main.ts lit
  assert.equal(outcome, undefined, "l'arrêt rejette : main.ts enroberait le message dans « La fin de la séance a échoué »");
  const view = recording.view();
  assert.deepEqual([view.deleted, view.failure, view.interrupted], ["session", SESSION_DELETED, true]);
  assert.deepEqual(stopOutcome(view, id, outcome), { failure: SESSION_DELETED, route: "#", finished: false });
  assert.equal(storage.sessions.has(id), false);
});

// seconde relecture ; mutation : le moteur muet à l'arrêt remplace le message de la suppression
test("Direct : un moteur muet après la suppression de la séance ne remplace pas son message", async (context) => {
  // Arrange : la transcription d'un énoncé ne revient jamais ; la séance est supprimée ailleurs
  const engine = new FakeEngine();
  engine.commits = [new Promise(() => {})];
  const recording = await Recording.start(engine as unknown as Speech, { language: "fr", onView: noView });
  id = recording.session.id;
  const live = lives[lives.length - 1];
  feed(live, silence(1));
  feed(live, voice(1));
  feed(live, silence(1));
  await settle();
  storage.sessions.delete(id);

  // Act : la tranche de 5 s ne trouve plus la séance, la clôture attend le moteur jusqu'au délai de garde
  context.mock.timers.enable({ apis: ["setTimeout"] });
  feed(live, silence(2));
  await drainMicrotasks();
  context.mock.timers.tick(STOP_TIMEOUT_MS + 1);
  await drainMicrotasks();
  context.mock.timers.reset();
  const outcome = await recording.stop().then(() => undefined, (error: unknown) => error ?? new Error("rejet"));

  // Assert
  assert.equal(outcome, undefined, "l'arrêt rejette");
  assert.deepEqual([recording.view().deleted, recording.view().failure], ["session", SESSION_DELETED]);
  assert.equal(heldLocks.has(RECORDING_LOCK), false);
});

// seconde relecture (sonde Q3) ; mutations : saveSlice ne distingue pas l'audio supprimé ; l'enregistreur l'ignore
test("Direct : l'audio supprimé ailleurs pendant l'enregistrement l'arrête proprement et le dit, sans réécrire d'audio", async () => {
  // Arrange : une première tranche écrite, puis « Supprimer l'audio » dans un autre onglet (navigateur sans Web Locks)
  const views: { deleted: string | null; savedAt: number | null }[] = [];
  const recording = await Recording.start(new FakeEngine() as unknown as Speech, { language: "fr", onView: (view) => views.push(view) });
  id = recording.session.id;
  const live = lives[lives.length - 1];
  feed(live, silence(5));
  await settle();
  const savedAt = recording.view().savedAt;
  dropAudio(storage.sessions.get(id)!);
  for (const key of [...storage.slices.keys()]) if (key.startsWith(`${id}/`)) storage.slices.delete(key);

  // Act : la tranche suivante
  feed(live, silence(5));
  await settle();
  await settle();

  // Assert : clos de lui-même, message propre, verrou et micro rendus, aucun audio réécrit, la séance reste
  const view = recording.view();
  assert.deepEqual([view.deleted, view.failure, view.interrupted], ["audio", AUDIO_DELETED, true], "l'audio est jeté sans rien dire");
  // la fiche finale de la clôture est réellement écrite ensuite : c'est la vue qui annonce la suppression qui compte
  assert.equal(views.find((shown) => shown.deleted === "audio")?.savedAt, savedAt, "une tranche jetée est annoncée sauvegardée");
  assert.equal(heldLocks.has(RECORDING_LOCK), false);
  assert.equal(live.running, false);
  await recording.stop();
  await settle();
  assert.deepEqual(lastSlices(), []);
  const piece = storage.sessions.get(id)!.pieces[0];
  assert.deepEqual([piece.audioDeleted, piece.slices, piece.state], [true, 0, "interrupted"]);
  assert.deepEqual(stopOutcome(recording.view(), id), { failure: AUDIO_DELETED, route: `#seance/${id}`, finished: false });
});

// #26 ; mutation : la vue ne dit pas le texte perdu quand le moteur muet suit la suppression de l'audio
test("#26 : un moteur muet après la suppression de l'audio : le message de la suppression dit aussi le texte perdu", async (context) => {
  // Arrange : la transcription d'un énoncé ne revient jamais ; l'audio est supprimé ailleurs avant la première tranche
  const engine = new FakeEngine();
  engine.commits = [new Promise(() => {})];
  const recording = await Recording.start(engine as unknown as Speech, { language: "fr", onView: noView });
  id = recording.session.id;
  const live = lives[lives.length - 1];
  feed(live, silence(1));
  feed(live, voice(1));
  feed(live, silence(1));
  await settle();
  dropAudio(storage.sessions.get(id)!);

  // Act : la tranche de 5 s est jetée (audio supprimé), la clôture attend le moteur jusqu'au délai de garde
  context.mock.timers.enable({ apis: ["setTimeout"] });
  feed(live, silence(2));
  await drainMicrotasks();
  context.mock.timers.tick(STOP_TIMEOUT_MS + 1);
  await drainMicrotasks();
  context.mock.timers.reset();
  await recording.stop();

  // Assert : le texte non rendu ne sera jamais rattrapé (plus d'audio), le message le dit sans perdre la suppression
  const view = recording.view();
  assert.ok(view.lagSeconds > 0, "aucun audio n'attendait plus sa transcription à la clôture");
  assert.equal(view.text, "", "l'énoncé a été transcrit");
  const piece = storage.sessions.get(id)!.pieces[0];
  assert.deepEqual([piece.audioDeleted, lastSlices()], [true, []]);
  assert.deepEqual([view.deleted, view.failure], ["audio", `${AUDIO_DELETED} ${TEXT_LOST}`]);
  assert.equal(stopOutcome(view, id).failure, `${AUDIO_DELETED} ${TEXT_LOST}`);
});

// #26 ; mutation : seul le moteur muet fait dire le texte perdu, pas le direct arrêté (LIVE_STOPPED)
test("#26 : un direct arrêté (énoncé en échec) puis l'audio supprimé : le message dit aussi le texte perdu", async () => {
  // Arrange : la transcription définitive du premier énoncé échoue deux fois ; son texte attendait le rattrapage
  const engine = new FakeEngine();
  engine.commits = [new Error("moteur en panne"), new Error("moteur en panne")];
  const recording = await Recording.start(engine as unknown as Speech, { language: "fr", onView: noView });
  id = recording.session.id;
  const live = lives[lives.length - 1];
  feed(live, silence(1));
  feed(live, voice(1));
  feed(live, silence(1));
  await settle();
  dropAudio(storage.sessions.get(id)!);

  // Act
  feed(live, silence(2));
  await settle();
  await recording.stop();

  // Assert
  assert.notEqual(live.failedFrom, null, "le direct ne s'est pas arrêté");
  assert.deepEqual([recording.view().deleted, recording.view().failure], ["audio", `${AUDIO_DELETED} ${TEXT_LOST}`]);
});

// relecture de #26 (sonde d) ; mutations : savePiece ne signale pas l'audio supprimé ; l'enregistreur traite une
// fiche « audio-deleted » comme la séance supprimée, ou l'ignore
test("#26 : moteur muet à l'arrêt, audio supprimé après la dernière tranche : ni « audio sauvegardé » ni « rattrapé »", async (context) => {
  // Arrange : la transcription d'un énoncé ne revient jamais
  const engine = new FakeEngine();
  engine.commits = [new Promise(() => {})];
  const recording = await Recording.start(engine as unknown as Speech, { language: "fr", onView: noView });
  id = recording.session.id;
  const live = lives[lives.length - 1];
  feed(live, silence(1));
  feed(live, voice(1));
  feed(live, silence(1));
  await settle();

  // Act : l'arrêt écrit sa dernière tranche, puis l'audio est supprimé ailleurs pendant l'attente du moteur
  context.mock.timers.enable({ apis: ["setTimeout"] });
  const stopping = recording.stop().then(() => undefined, (error: unknown) => error ?? new Error("rejet"));
  await drainMicrotasks();
  assert.deepEqual(lastSlices(), ["0"], "la dernière tranche de l'arrêt n'est pas écrite avant la suppression");
  dropAudio(storage.sessions.get(id)!);
  for (const key of [...storage.slices.keys()]) if (key.startsWith(`${id}/`)) storage.slices.delete(key);
  context.mock.timers.tick(STOP_TIMEOUT_MS + 1);
  await drainMicrotasks();
  context.mock.timers.reset();
  const outcome = await stopping;

  // Assert : la suppression de l'audio et le texte perdu sont dits ; la fiche finale est écrite, l'audio reste supprimé
  assert.equal(outcome, undefined, "l'arrêt rejette");
  const view = recording.view();
  assert.deepEqual([view.deleted, view.failure, view.interrupted], ["audio", `${AUDIO_DELETED} ${TEXT_LOST}`, true]);
  assert.deepEqual(stopOutcome(view, id, outcome), { failure: `${AUDIO_DELETED} ${TEXT_LOST}`, route: `#seance/${id}`, finished: false });
  const piece = storage.sessions.get(id)!.pieces[0];
  assert.deepEqual([piece.state, piece.audioDeleted, piece.slices, lastSlices()], ["done", true, 0, []]);
  assert.equal(heldLocks.has(RECORDING_LOCK), false);
});

/**
 * Un enregistrement de 5 s (une tranche écrite, silence seul : aucun texte en retard) sur une page dont le test
 * déclenche la visibilité et un faux Wake Lock ; deleteAudio, s'il est vrai, supprime l'audio dans le stockage, puis
 * la page passe à l'arrière-plan sans nouvelle tranche. Rend l'enregistreur, ce qu'ont fait les écritures du départ et
 * le nombre de libérations de l'écran ; restaure la page et le Wake Lock.
 */
async function departure(deleteAudio: boolean) {
  const page = Object.assign(new EventTarget(), { visibilityState: "visible" });
  const previous = globalThis.document;
  Object.defineProperty(globalThis, "document", { value: page, configurable: true });
  let released = 0;
  const nav = navigator as unknown as { wakeLock?: unknown };
  nav.wakeLock = { request: async () => ({ release: async () => void released++, addEventListener() {} }) };
  try {
    const recording = await Recording.start(new FakeEngine() as unknown as Speech, { language: "fr", onView: noView });
    id = recording.session.id;
    const live = lives[lives.length - 1];
    feed(live, silence(5));
    await settle();
    assert.deepEqual(lastSlices(), ["0"]);
    if (deleteAudio) {
      dropAudio(storage.sessions.get(id)!);
      for (const key of [...storage.slices.keys()]) if (key.startsWith(`${id}/`)) storage.slices.delete(key);
    }
    const [sliceCalls, pieceCalls] = [storage.sliceCalls, storage.pieceCalls];
    page.visibilityState = "hidden";
    page.dispatchEvent(new Event("visibilitychange"));
    await settle();
    await settle();
    return { recording, live, slicesDuring: storage.sliceCalls - sliceCalls, piecesDuring: storage.pieceCalls - pieceCalls, released: () => released };
  } finally {
    Object.defineProperty(globalThis, "document", { value: previous, configurable: true });
    delete nav.wakeLock;
  }
}

// cinquième relecture de #26 ; mutations : l'écriture du départ n'arrête pas l'enregistrement sur "audio-deleted" ;
// la doublure rend "saved" pour une fiche seule
test("#26 : l'audio supprimé découvert par l'écriture du départ en arrière-plan arrête l'enregistrement et le dit", async () => {
  // Arrange et Act : audio supprimé ailleurs, puis départ à l'arrière-plan, sans tranche entre les deux
  const { recording, live, slicesDuring, piecesDuring, released } = await departure(true);

  // Assert : c'est bien la fiche du départ qui l'a découvert ; clos « interrompu », tout est rendu, rien n'est réécrit
  assert.equal(slicesDuring, 0, "une tranche a été écrite après la suppression : ce n'est pas le départ qui l'a découverte");
  assert.ok(piecesDuring >= 1, "l'écriture du départ n'a pas été tentée");
  const view = recording.view();
  assert.deepEqual([view.deleted, view.failure, view.interrupted], ["audio", AUDIO_DELETED, true], "l'audio supprimé n'arrête pas l'enregistrement au départ");
  assert.equal(heldLocks.has(RECORDING_LOCK), false, "le verrou est gardé");
  assert.equal(live.running, false, "le micro est gardé");
  assert.equal(released(), 1, "l'écran est gardé allumé");
  const piece = storage.sessions.get(id)!.pieces[0];
  assert.deepEqual([piece.state, piece.audioDeleted, piece.slices, lastSlices()], ["interrupted", true, 0, []]);
  await recording.stop();
  assert.deepEqual(stopOutcome(recording.view(), id), { failure: AUDIO_DELETED, route: `#seance/${id}`, finished: false });
});

// cinquième relecture de #26 ; mutation : l'écriture du départ arrête l'enregistrement quel que soit son résultat
test("#26 (contrôle) : un départ à l'arrière-plan ordinaire n'arrête pas l'enregistrement", async () => {
  // Arrange et Act : audio intact, départ à l'arrière-plan
  const { recording, live, slicesDuring, piecesDuring, released } = await departure(false);

  // Assert : la fiche du départ est écrite, l'enregistrement continue
  assert.deepEqual([slicesDuring, piecesDuring >= 1], [0, true]);
  assert.deepEqual([recording.view().deleted, recording.view().failure, recording.view().interrupted], [null, null, false]);
  assert.deepEqual([heldLocks.has(RECORDING_LOCK), live.running, released()], [true, true, 0]);
  assert.equal(storage.sessions.get(id)!.pieces[0].state, "recording");
  feed(live, silence(5));
  await settle();
  assert.deepEqual(lastSlices(), ["0", "1"], "la tranche suivante n'est pas écrite");
  await recording.stop();
});

// relecture de #26 ; mutation : le texte perdu est dit dès que de l'audio attend sa transcription (lagSeconds > 0)
test("#26 (contrôle) : audio supprimé pendant que le moteur transcrit encore sa file : pas de texte perdu annoncé", async () => {
  // Arrange : la transcription du premier énoncé est retenue, puis rendue
  const engine = new FakeEngine();
  let answer: (result: { text: string; words: [] }) => void = () => {};
  engine.commits = [new Promise((resolve) => (answer = resolve))];
  const recording = await Recording.start(engine as unknown as Speech, { language: "fr", onView: noView });
  id = recording.session.id;
  const live = lives[lives.length - 1];
  feed(live, silence(1));
  feed(live, voice(1));
  feed(live, silence(1));
  await settle();
  dropAudio(storage.sessions.get(id)!);

  // Act : la tranche de 5 s est jetée ; la clôture attend le moteur, qui travaille encore
  feed(live, silence(2));
  await settle();
  const during = recording.view();
  answer({ text: "bonjour", words: [] });
  await recording.stop();

  // Assert : pendant l'attente, de l'audio est en file mais transcriptible : seul le message de la suppression
  assert.ok(during.lagSeconds > 0, "rien n'attendait le moteur");
  assert.deepEqual([during.deleted, during.failure], ["audio", AUDIO_DELETED]);
  assert.deepEqual([recording.view().failure, recording.view().text], [AUDIO_DELETED, "bonjour"]);
});

// #26 (contrôle) ; mutation : le texte perdu est dit à chaque suppression de l'audio, moteur muet ou non
test("#26 (contrôle) : l'audio supprimé, moteur qui répond : le message de la suppression seul", async () => {
  // Arrange
  const recording = await Recording.start(new FakeEngine() as unknown as Speech, { language: "fr", onView: noView });
  id = recording.session.id;
  const live = lives[lives.length - 1];
  feed(live, silence(1));
  feed(live, voice(1));
  feed(live, silence(1));
  await settle();
  dropAudio(storage.sessions.get(id)!);

  // Act
  feed(live, silence(2));
  await settle();
  await recording.stop();

  // Assert
  assert.deepEqual([recording.view().deleted, recording.view().failure], ["audio", AUDIO_DELETED]);
});

// la décision de main.ts à l'arrêt (stopRecording), sans le DOM
test("stopOutcome : la fin de l'arrêt selon la vue de l'enregistreur", () => {
  const view = { deleted: null, failure: null, interrupted: false } as Parameters<typeof stopOutcome>[0];
  // ordinaire : terminée, retour à la séance
  assert.deepEqual(stopOutcome(view, "s"), { failure: null, route: "#seance/s", finished: true });
  // micro coupé : interrompue, le message de l'enregistreur ou celui de la coupure
  assert.deepEqual(stopOutcome({ ...view, interrupted: true }, "s"), { failure: MICROPHONE_CUT, route: "#seance/s", finished: false });
  // échec de l'arrêt : le message est enrobé
  assert.deepEqual(stopOutcome(view, "s", new Error("plus de place.")), { failure: "La fin de la séance a échoué : plus de place. Ce qui était déjà sauvegardé est conservé.", route: "#seance/s", finished: false });
  // séance supprimée, même avec un rejet : message exact, accueil
  assert.deepEqual(stopOutcome({ ...view, deleted: "session", failure: SESSION_DELETED, interrupted: true }, "s", new Error("autre")), { failure: SESSION_DELETED, route: "#", finished: false });
  // l'identifiant est encodé dans l'adresse
  assert.equal(stopOutcome(view, "a b").route, "#seance/a%20b");
});
