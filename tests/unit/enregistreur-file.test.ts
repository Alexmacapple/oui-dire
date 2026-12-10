// L'enregistreur (src/recorder.ts) quand la file du direct déborde (r1-z01-002) : le texte acquis et la position
// transcribedSeconds restent alignés sur l'audio, et le reste est de l'arriéré. Doublures : doublures-enregistreur.ts.
import assert from "node:assert/strict";
import { test } from "node:test";
import { feed, FakeEngine, SAMPLE_RATE, installDoubles, lives, settle, silence, storage, voice } from "./doublures-enregistreur.ts";
import { backlogSeconds } from "../../src/sessions.ts";
import type { Speech } from "../../src/transcription.ts";
import { MAX_QUEUED_SECONDS } from "../../src/engine/live.ts";

installDoubles();
const { LIVE_STOPPED, Recording } = await import("../../src/recorder.ts");

const within = (promise: Promise<unknown>, ms: number) =>
  Promise.race([promise.then(() => "resolved", () => "rejected"), new Promise((resolve) => setTimeout(() => resolve("pending"), ms))]);

test("r1-z01-002 : moteur figé en réunion : file bornée, texte acquis et transcribedSeconds alignés, arrêt sans attente", async () => {
  // Arrange : deux énoncés rendus, puis le moteur ne répond plus
  const engine = new FakeEngine();
  engine.commits = ["un.", "deux.", new Promise(() => {})];
  const recording = await Recording.start(engine as unknown as Speech, { language: "fr", onView: () => {} });
  const live = lives[lives.length - 1];
  feed(live, silence(1));

  // Act : 4 min de parole
  for (let s = 0; s < 240; s += 3) {
    feed(live, voice(2)); feed(live, silence(1));
    if (s < 9) await settle();
  }
  await settle();
  const failedFrom = live.failedFrom;
  const outcome = await within(recording.stop(), 2000);

  // Assert
  assert.ok(failedFrom !== null, "la file pleine pose failedFrom");
  assert.ok(live.debug().queuedSeconds <= MAX_QUEUED_SECONDS, "file bornée");
  assert.equal(outcome, "resolved", "l'arrêt n'attend pas l'appel figé : tout le reste est de l'arriéré");
  assert.equal(recording.view().failure, LIVE_STOPPED);
  const piece = storage.sessions.get(recording.session.id)!.pieces[0];
  assert.deepEqual(piece.segments.map((segment) => segment.text), ["un.", "deux."]);
  assert.equal(piece.transcribedSeconds, failedFrom / SAMPLE_RATE, "le rattrapage repart du premier énoncé non acquis");
  for (const segment of piece.segments) assert.ok(segment.end <= piece.transcribedSeconds, "aucun doublon avec le rattrapage");
  assert.ok(backlogSeconds(storage.sessions.get(recording.session.id)!) > 200);
});
