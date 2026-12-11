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
const { Recording, RECORDING_LOCK, SESSION_DELETED, WRITES_TIMEOUT_MS } = await import("../../src/recorder.ts");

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
