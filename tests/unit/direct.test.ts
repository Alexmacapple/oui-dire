// Le moteur en direct (src/engine/live.ts) seul, sans micro ni enregistreur : la file des énoncés, le délai de
// garde du moteur, la mort du worker et la reprise d'une phrase coupée d'office.
import assert from "node:assert/strict";
import { test } from "node:test";
import { LiveSession, MAX_QUEUED_SECONDS } from "../../src/engine/live.ts";
import type { LiveUpdate } from "../../src/engine/live.ts";
import { connect } from "../../src/engine/rpc.ts";
import type { Endpoint } from "../../src/engine/rpc.ts";
import type { ChunkResult, ChunkTranscriber, TranscribeOptions } from "../../src/engine/types.ts";

const SAMPLE_RATE = 16_000;
const voice = (seconds: number): Float32Array => Float32Array.from({ length: Math.round(seconds * SAMPLE_RATE) }, (_, i) => 0.3 * Math.sin((2 * Math.PI * 220 * i) / SAMPLE_RATE));
const silence = (seconds: number): Float32Array => new Float32Array(Math.round(seconds * SAMPLE_RATE));
/** Une longue parole hachée de pauses courtes (0,3 s) : le seuil adaptatif la garde pour de la parole, sans la clore. */
const longSpeech = (seconds: number): Float32Array[] => Array.from({ length: 2 * Math.ceil(seconds / 0.8) }, (_, i) => (i % 2 ? silence(0.3) : voice(0.5)));

/** Un moteur dont chaque transcription définitive rend le texte donné, ou attend la promesse donnée ; une fois la
 * liste épuisée, il ne répond plus. Les relectures provisoires rendent un texte vide, sauf si partial est donné. */
class ScriptedEngine implements ChunkTranscriber {
  commits: (string | Promise<ChunkResult>)[] = [];
  committed = 0;
  partial: (() => Promise<ChunkResult>) | null = null;
  async transcribeChunk(_audio: Float32Array, options?: TranscribeOptions): Promise<ChunkResult> {
    if (!options?.timestamps) return this.partial ? this.partial() : { text: "" };
    this.committed++;
    const next = this.commits.shift();
    if (next === undefined) return new Promise<never>(() => {});
    return typeof next === "string" ? { text: next, words: [] } : next;
  }
}

function session(engine: ChunkTranscriber) {
  const updates: LiveUpdate[] = [];
  const live = new LiveSession(engine, { language: "fr", onUpdate: (u) => updates.push(u) });
  live.running = true; // pas de micro : le test donne l'audio par ingest
  return { live, updates };
}

/** Donne l'audio par paquets de 2048 échantillons, comme le worklet du micro. */
function feed(live: LiveSession, audio: Float32Array): void {
  for (let offset = 0; offset < audio.length; offset += 2048) live.ingest(audio.subarray(offset, offset + 2048));
}

const settle = (ms = 20): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));
const within = (promise: Promise<unknown>, ms: number) =>
  Promise.race([promise.then(() => "resolved", () => "rejected"), new Promise((resolve) => setTimeout(() => resolve("pending"), ms))]);

test("r1-z01-002 : un moteur figé ne fait pas grossir la file sans limite ; le reste devient de l'arriéré", async () => {
  const engine = new ScriptedEngine(); // ne répond jamais
  const { live, updates } = session(engine);
  feed(live, silence(1));
  feed(live, voice(2)); feed(live, silence(1));
  await settle();
  const firstStart = live.committing?.start; // le premier énoncé, en transcription sans fin
  for (let s = 3; s < 600; s += 3) { feed(live, voice(2)); feed(live, silence(1)); } // 10 min de parole

  const pending = live.debug().queuedSeconds;
  assert.ok(pending <= MAX_QUEUED_SECONDS + 20, `audio retenu : ${pending.toFixed(1)} s`);
  // l'énoncé en cours de transcription est le premier non acquis : l'arriéré part de son début
  assert.ok(firstStart !== undefined);
  assert.equal(live.failedFrom, firstStart);
  assert.equal(live.queue.length, 0);
  assert.ok(updates.some((u) => u.error), "le direct arrêté est signalé à l'enregistreur");
});

test("r1-z01-002 : file pleine après des énoncés acquis : le texte s'arrête où l'arriéré commence, sans trou ni doublon", async () => {
  const engine = new ScriptedEngine();
  let answerThird: (r: ChunkResult) => void = () => {};
  engine.commits = ["un.", "deux.", new Promise((resolve) => (answerThird = resolve))];
  const { live } = session(engine);
  for (let s = 0; s < 600; s += 3) {
    feed(live, voice(2)); feed(live, silence(1));
    if (s < 9) await settle(); // les deux premiers énoncés sont rendus avant que le moteur ne se fige
  }
  assert.ok(live.failedFrom !== null, "la file pleine pose failedFrom");
  const thirdStart = live.failedFrom;
  answerThird({ text: "trois, en retard.", words: [] }); // la réponse tardive ne doit rien valider après failedFrom
  await settle();

  assert.deepEqual(live.finals.map((f) => f.text), ["un.", "deux."]);
  for (const f of live.finals) assert.ok(f.end * SAMPLE_RATE <= thirdStart, "aucun texte acquis au-delà de failedFrom");
  assert.equal(live.debug().queuedSeconds, 0);
  assert.equal(await within(live.stop(), 500), "resolved");
});

test("r1-z01-003 : un appel au moteur sans réponse pendant le délai de garde arrête le direct et libère l'arrêt", async () => {
  const engine = new ScriptedEngine(); // ne répond jamais
  const { live, updates } = session(engine);
  live.engineTimeoutMs = 50;
  feed(live, silence(1)); feed(live, voice(1)); feed(live, silence(2));
  const start = live.queue[0]?.start ?? live.committing?.start;
  await settle(150);

  assert.equal(live.failedFrom, start);
  assert.equal(live.busy, false);
  assert.equal(engine.committed, 1, "pas de second essai derrière un appel figé");
  assert.ok(updates.some((u) => u.error));
  assert.equal(await within(live.stop(), 200), "resolved");
});

test("r1-z01-003 : une relecture provisoire figée arrête aussi le direct, depuis l'énoncé ouvert", async () => {
  const engine = new ScriptedEngine();
  engine.partial = () => new Promise<never>(() => {});
  const { live } = session(engine);
  live.engineTimeoutMs = 50;
  feed(live, silence(1)); feed(live, voice(1)); // énoncé ouvert : une relecture part
  const start = live.seg!.start;
  await settle(150);

  assert.equal(live.failedFrom, start);
  assert.equal(live.busy, false);
  assert.equal(await within(live.stop(), 200), "resolved");
});

/** Un worker qui meurt au premier message reçu. */
class DyingWorker implements Endpoint {
  sent = 0;
  private readonly events = new EventTarget();
  postMessage(): void {
    this.sent++;
    if (this.sent === 1) queueMicrotask(() => this.events.dispatchEvent(Object.assign(new Event("error"), { message: "out of memory" })));
  }
  addEventListener(type: "message" | "error" | "messageerror", fn: (e: MessageEvent) => void): void {
    this.events.addEventListener(type, fn as EventListener);
  }
}

test("r1-z01-001 : le worker meurt pendant une transcription définitive : failedFrom est posé et l'arrêt se résout", async () => {
  const worker = new DyingWorker();
  const host = connect<ChunkTranscriber>(worker);
  const { live, updates } = session(host);
  live.queue.push({ audio: new Float32Array(SAMPLE_RATE), start: 0, partial: "", forced: false });

  assert.equal(await within(live.stop(), 500), "resolved");
  assert.equal(live.failedFrom, 0);
  assert.equal(live.committing, null);
  assert.ok(updates.some((u) => u.error));
});

test("r1-z01-006 : la suite d'une phrase coupée d'office perd sa majuscule même mise en file pendant le commit", async () => {
  const engine = new ScriptedEngine();
  let answerFirst: (r: ChunkResult) => void = () => {};
  engine.commits = [new Promise((resolve) => (answerFirst = resolve)), "Suite de la phrase."];
  const { live } = session(engine);
  feed(live, silence(1));
  for (const part of longSpeech(21.5)) feed(live, part); // 21,6 s : coupe d'office, le premier morceau part en transcription
  await settle();
  assert.ok(live.committing?.forced, "le morceau coupé d'office est en transcription");
  feed(live, silence(1.5)); // la suite est close et mise en file pendant que le premier est en cours
  assert.equal(live.queue.length, 1, "la suite attend en file");
  answerFirst({ text: "Bonjour et", words: [] }); // phrase interrompue
  await settle();

  assert.deepEqual(live.finals.map((f) => f.text), ["Bonjour et", "suite de la phrase."]);
});
