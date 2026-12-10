// Le rattrapage (src/catchup.ts) : marquage des séances interrompues sans écraser la fiche du stockage, et
// transcription de l'arriéré par blocs à partir de transcribedSeconds. Stockage et moteur : doublures-rattrapage.ts.
import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { fake, installCatchUpDoubles } from "./doublures-rattrapage.ts";
import { backlogSeconds, newPiece, newSession, sessionBlocks } from "../../src/sessions.ts";
import type { Session } from "../../src/sessions.ts";
import type { Speech } from "../../src/transcription.ts";

installCatchUpDoubles();
const { blockEnd, catchUp, CATCH_UP_BLOCK_SECONDS, CATCH_UP_SILENCE_MS, markInterrupted } = await import("../../src/catchup.ts");

const T0 = Date.UTC(2026, 11, 10, 9, 0);
const RATE = 16_000;
const speech = {} as Speech;

beforeEach(() => fake.reset());

/** Une séance interrompue d'un morceau : seconds d'audio sauvegardé, dont transcribed déjà transcrites. */
function lateSession(seconds: number, transcribed: number): Session {
  const session = newSession("s", "p1", "fr", T0);
  Object.assign(session.pieces[0], { state: "interrupted", savedSeconds: seconds, slices: Math.ceil(seconds / 5), transcribedSeconds: transcribed });
  fake.sessions.set(session.id, structuredClone(session));
  // un son constant, sauf un silence à 397 s : la fin du premier bloc (de 100 s à 400 s au plus) doit le trouver
  const audio = new Int16Array(seconds * RATE).fill(8000);
  audio.fill(0, 397 * RATE, Math.round(397.1 * RATE));
  fake.audio.set("s/p1", audio);
  return session;
}

test("m5 : markInterrupted ne défait pas ce qu'un autre onglet a écrit entre la lecture et le marquage", async () => {
  // Arrange : la copie lue montre deux morceaux « en cours » ; entre-temps, l'autre onglet a fini p2 et nommé un locuteur
  const copy = newSession("s", "p1", "fr", T0);
  copy.pieces.push(newPiece("p2", T0 + 1));
  fake.sessions.set("s", structuredClone(copy));
  fake.beforeLockCheck = () => {
    const stored = fake.sessions.get("s")!;
    Object.assign(stored.pieces[1], { state: "done", savedSeconds: 60, transcribedSeconds: 60 });
    stored.speakerNames = { "1": "Marie" };
  };

  // Act
  const changed = await markInterrupted([copy]);

  // Assert : seul le morceau resté « en cours » dans le stockage passe « interrompu »
  const stored = fake.sessions.get("s")!;
  assert.equal(changed.length, 1);
  assert.equal(fake.putCalls, 0);
  assert.equal(stored.pieces[0].state, "interrupted");
  assert.equal(stored.pieces[1].state, "done");
  assert.equal(stored.pieces[1].savedSeconds, 60);
  assert.deepEqual(stored.speakerNames, { "1": "Marie" });
});

test("m5 : markInterrupted ne touche à rien tant qu'un enregistrement tient le verrou", async () => {
  const copy = newSession("s", "p1", "fr", T0);
  fake.sessions.set("s", structuredClone(copy));
  fake.recording = true;
  assert.deepEqual(await markInterrupted([copy]), []);
  assert.equal(fake.sessions.get("s")!.pieces[0].state, "recording");
});

test("M5 : l'arriéré est transcrit par blocs, à partir de transcribedSeconds, avec des temps absolus", async () => {
  // Arrange : 700 s sauvegardées, 100 s déjà transcrites
  const session = lateSession(700, 100);
  const progress: number[] = [];

  // Act
  const mine = await catchUp(speech, session, ({ doneSeconds }) => progress.push(doneSeconds));

  // Assert : aucun bloc ne dépasse la limite, rien d'avant transcribedSeconds n'est repassé au moteur
  assert.equal(mine, true);
  assert.ok(fake.transcribed.length >= 2, `blocs : ${fake.transcribed.length}`);
  for (const length of fake.transcribed) assert.ok(length <= CATCH_UP_BLOCK_SECONDS * RATE, `bloc de ${length / RATE} s`);
  assert.equal(fake.transcribed.reduce((total, length) => total + length, 0), 600 * RATE);
  // le premier bloc part de 100 s et finit dans le silence de 397 s
  assert.ok(fake.transcribed[0] > 297 * RATE && fake.transcribed[0] < 297.1 * RATE, `premier bloc : ${fake.transcribed[0] / RATE} s`);
  const stored = fake.sessions.get("s")!;
  assert.equal(backlogSeconds(stored), 0);
  assert.equal(stored.pieces[0].segments[0].start, 100);
  const ends = stored.pieces[0].segments.map((segment) => segment.end);
  assert.equal(ends.at(-1), 700);
  assert.deepEqual(ends, [...ends].sort((a, b) => a - b));
  assert.equal(progress.at(-1), 600);
  assert.ok(progress.every((done) => done <= 600));
});

test("M5 : la fin d'un bloc tombe dans la fenêtre la plus calme de ses dernières secondes", () => {
  const audio = new Int16Array(400 * RATE).fill(8000);
  audio.fill(0, 297 * RATE, Math.round(297.1 * RATE));
  const end = blockEnd(audio, 0, audio.length);
  assert.ok(end > 297 * RATE && end < 297.1 * RATE, `fin : ${end / RATE} s`);
  assert.equal(blockEnd(audio, 200 * RATE, audio.length), audio.length); // il reste moins d'un bloc
});

test("z04-016 : le rattrapage laisse à l'enregistreur un morceau resté « en cours »", async () => {
  // Arrange : la copie lue est interrompue, mais la fiche du stockage dit le morceau repris ailleurs (« en cours »)
  const session = lateSession(20, 0);
  fake.sessions.get("s")!.pieces[0].state = "recording";

  // Act
  await catchUp(speech, session, () => {});

  // Assert : rien n'est passé au moteur, rien n'est écrit
  assert.deepEqual(fake.transcribed, []);
  assert.equal(fake.sessions.get("s")!.pieces[0].transcribedSeconds, 0);
});

test("T-05 : une fiche qui annonce plus d'audio que le stockage n'en a voit son arriéré clos, sans relance sans fin", async () => {
  // Arrange : 60 s annoncées, 20 s transcrites, mais seulement 20 s d'audio stocké : les 40 s manquantes n'existent pas
  const session = lateSession(60, 20);
  fake.audio.set("s/p1", new Int16Array(20 * RATE));

  // Act
  const mine = await catchUp(speech, session, () => {});

  // Assert : l'arriéré tombe à zéro (sinon chaque rendu relancerait un rattrapage qui ne fait rien), texte intact
  assert.equal(mine, true);
  assert.deepEqual(fake.transcribed, []);
  const stored = fake.sessions.get("s")!;
  assert.equal(backlogSeconds(stored), 0);
  assert.equal(stored.pieces[0].transcribedSeconds, 60);
  assert.equal(backlogSeconds(session), 0); // la copie affichée aussi : l'écran propose la reprise
});

test("T-05 : l'audio supprimé pendant le rattrapage est laissé supprimé, sans rien déclarer transcrit", async (t) => {
  // Arrange : la copie lue a encore son audio ; l'audio est supprimé au moment où le rattrapage le lit
  const session = lateSession(60, 20);
  t.mock.method(fake.audio, "get", () => {
    fake.sessions.get("s")!.pieces[0].audioDeleted = true;
    return undefined;
  });

  // Act, Assert
  assert.equal(await catchUp(speech, session, () => {}), true);
  const stored = fake.sessions.get("s")!.pieces[0];
  assert.equal(stored.audioDeleted, true);
  assert.equal(stored.transcribedSeconds, 20);
});

test("logic-104 : le texte rattrapé est coupé en paragraphes aux pauses de deux secondes, comme le texte en direct", async () => {
  // Arrange : un bloc de 30 s rendu en un seul segment, avec une pause de 3 s entre 10 s et 13 s
  const session = lateSession(30, 0);
  fake.engine = async () => [{
    start: 0, end: 30, text: "Bonjour à tous. On commence.",
    words: [
      { text: "Bonjour", start: 1, end: 2 }, { text: "à", start: 2.1, end: 2.3 }, { text: "tous.", start: 2.4, end: 10 },
      { text: "On", start: 13, end: 13.5 }, { text: "commence.", start: 13.6, end: 15 },
    ],
  }];

  // Act
  await catchUp(speech, session, () => {});

  // Assert : deux paragraphes, texte intact
  const blocks = sessionBlocks(fake.sessions.get("s")!).filter((block) => block.kind === "text").map((block) => block.kind === "text" && block.text);
  assert.deepEqual(blocks, ["Bonjour à tous.", "On commence."]);
});

test("L-01 : un rattrapage qui ne part pas de zéro stocke les temps de la séance, pas ceux du bloc", async () => {
  // Arrange : 100 s déjà transcrites en direct ; le bloc rattrapé (de 100 s à 130 s) a une pause de 3 s
  // (mutation : dans shift de src/catchup.ts, ne plus décaler les mots)
  const session = lateSession(130, 100);
  fake.engine = async () => [{
    start: 0, end: 30, text: "Bonjour à tous. On commence.",
    words: [
      { text: "Bonjour", start: 1, end: 2 }, { text: "à", start: 2.1, end: 2.3 }, { text: "tous.", start: 2.4, end: 10 },
      { text: "On", start: 13, end: 13.5 }, { text: "commence.", start: 13.6, end: 15 },
    ],
  }];

  // Act
  await catchUp(speech, session, () => {});

  // Assert : les deux paragraphes commencent à 101 s et 113 s de la séance
  const segments = fake.sessions.get("s")!.pieces[0].segments.map(({ start, text }) => ({ start, text }));
  assert.deepEqual(segments, [{ start: 101, text: "Bonjour à tous." }, { start: 113, text: "On commence." }]);
});

test("logic-104 : sans mots horodatés qui correspondent au texte, le segment est gardé entier", async () => {
  const session = lateSession(30, 0);
  fake.engine = async () => [{ start: 0, end: 30, text: "Bonjour à tous.", words: [{ text: "Bonjour", start: 1, end: 2 }, { text: "tous.", start: 9, end: 10 }] }];
  await catchUp(speech, session, () => {});
  assert.deepEqual(fake.sessions.get("s")!.pieces[0].segments, [{ start: 0, end: 30, text: "Bonjour à tous." }]);
});

/** Attend que les promesses en cours avancent (lecture du stockage, appel du moteur). */
const settle = () => new Promise<void>((resolve) => setImmediate(resolve));

/** Attend que ready() soit vrai, en un nombre borné de tours : un rattrapage qui n'appelle jamais le moteur (verrou
 * tenu par un test précédent resté pendant, par exemple) fait échouer le test au lieu de le figer. */
async function until(ready: () => boolean, what: string): Promise<void> {
  for (let turn = 0; turn < 200; turn++) {
    if (ready()) return;
    await settle();
  }
  assert.fail(`jamais atteint : ${what}`);
}

test("logic-101 : un moteur figé, sans erreur, fait échouer le rattrapage après le délai de garde, avec la sortie à prendre", async (t) => {
  // Arrange : le moteur ne rend jamais rien
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const session = lateSession(30, 0);
  let called = false;
  fake.engine = () => {
    called = true;
    return new Promise(() => {});
  };
  let outcome = "en attente" as unknown;
  void catchUp(speech, session, () => {}).then((value) => (outcome = value), (error: Error) => (outcome = error));
  await until(() => called, "le moteur est appelé");

  // Act, Assert : rien avant le délai, un échec qui dit de fermer et rouvrir l'app après
  t.mock.timers.tick(CATCH_UP_SILENCE_MS - 1);
  await settle();
  assert.equal(outcome, "en attente");
  t.mock.timers.tick(1);
  await settle();
  const failure = outcome as unknown; // assert.equal plus haut a restreint le type de outcome
  assert.ok(failure instanceof Error, `résultat : ${String(failure)}`);
  assert.match(failure.message, /fermez.*rouvrez/);
  assert.equal(backlogSeconds(fake.sessions.get("s")!), 30); // l'arriéré reste à rattraper
});

test("logic-101 : un moteur lent qui avance ne déclenche pas le délai de garde", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const session = lateSession(30, 0);
  let progress: ((seconds: number) => void) | undefined;
  let finish: (() => void) | undefined;
  fake.engine = (_audio, onProgress) => new Promise((resolve) => {
    progress = (seconds) => onProgress(seconds, "", [{ start: 0, end: seconds, text: "mot" }]);
    finish = () => resolve([{ start: 0, end: 30, text: "mot" }]);
  });
  let outcome = "en attente" as unknown;
  void catchUp(speech, session, () => {}).then((value) => (outcome = value), (error: Error) => (outcome = error));
  await until(() => progress !== undefined, "le moteur est appelé");

  // Act : un signe de vie toutes les 100 s, sur 300 s en tout
  for (const seconds of [10, 20, 30]) {
    t.mock.timers.tick(CATCH_UP_SILENCE_MS - 20_000);
    await settle();
    progress!(seconds);
  }
  finish!();
  for (let i = 0; i < 5 && outcome === "en attente"; i++) await settle();

  // Assert
  assert.equal(outcome, true);
  assert.equal(backlogSeconds(fake.sessions.get("s")!), 0);
});

test("r1-z03-002 : un enregistrement en cours met le rattrapage en pause, sans déclencher le délai de garde", async (t) => {
  // Arrange : un moteur qui rend un énoncé par appel et attend, comme le vrai, la promesse rendue par onProgress
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const session = lateSession(30, 0);
  let recordingNow = true;
  let release: (() => void) | undefined;
  const hold = () => (recordingNow ? new Promise<void>((resolve) => (release = resolve)) : undefined);
  const heard: number[] = [];
  fake.engine = async (_audio, onProgress) => {
    for (const end of [10, 20, 30]) {
      heard.push(end);
      await onProgress(end, "", [{ start: 0, end, text: "mot" }]);
    }
    return [{ start: 0, end: 30, text: "mot" }];
  };
  let outcome = "en attente" as unknown;
  void catchUp(speech, session, () => {}, hold).then((value) => (outcome = value), (error: Error) => (outcome = error));

  // Act, Assert : rien n'est passé au moteur tant que l'enregistrement dure, même au-delà du délai de garde
  for (let i = 0; i < 5; i++) await settle();
  assert.deepEqual(fake.transcribed, []);
  t.mock.timers.tick(CATCH_UP_SILENCE_MS * 5);
  await settle();
  assert.equal(outcome, "en attente");

  // l'enregistrement finit : le rattrapage reprend et va au bout
  recordingNow = false;
  release!();
  for (let i = 0; i < 10 && outcome === "en attente"; i++) await settle();
  assert.equal(outcome, true);
  assert.deepEqual(heard, [10, 20, 30]);
  assert.equal(backlogSeconds(fake.sessions.get("s")!), 0);
});

test("r1-z03-002 : un enregistrement démarré pendant un bloc suspend le moteur à l'énoncé suivant", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const session = lateSession(30, 0);
  let recordingNow = false;
  let release: (() => void) | undefined;
  const hold = () => (recordingNow ? new Promise<void>((resolve) => (release = resolve)) : undefined);
  const heard: number[] = [];
  fake.engine = async (_audio, onProgress) => {
    for (const end of [10, 20, 30]) {
      heard.push(end);
      if (end === 10) recordingNow = true; // l'enregistrement démarre pendant le premier énoncé
      await onProgress(end, "", [{ start: 0, end, text: "mot" }]);
    }
    return [{ start: 0, end: 30, text: "mot" }];
  };
  let outcome = "en attente" as unknown;
  void catchUp(speech, session, () => {}, hold).then((value) => (outcome = value), (error: Error) => (outcome = error));
  for (let i = 0; i < 5; i++) await settle();

  // Assert : le moteur s'est arrêté après le premier énoncé, et le délai de garde ne tue pas la pause
  assert.deepEqual(heard, [10]);
  t.mock.timers.tick(CATCH_UP_SILENCE_MS * 5);
  await settle();
  assert.equal(outcome, "en attente");
  recordingNow = false;
  release!();
  for (let i = 0; i < 10 && outcome === "en attente"; i++) await settle();
  assert.equal(outcome, true);
  assert.deepEqual(heard, [10, 20, 30]);
});
