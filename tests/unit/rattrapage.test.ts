// Le rattrapage (src/catchup.ts) : marquage des séances interrompues sans écraser la fiche du stockage, et
// transcription de l'arriéré par blocs à partir de transcribedSeconds. Stockage et moteur : doublures-rattrapage.ts.
import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { fake, installCatchUpDoubles } from "./doublures-rattrapage.ts";
import { backlogSeconds, newPiece, newSession } from "../../src/sessions.ts";
import type { Session } from "../../src/sessions.ts";
import type { Speech } from "../../src/transcription.ts";

installCatchUpDoubles();
const { blockEnd, catchUp, CATCH_UP_BLOCK_SECONDS, markInterrupted } = await import("../../src/catchup.ts");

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
