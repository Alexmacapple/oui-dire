// Les appels vers le worker du modèle (src/engine/rpc.ts) quand le worker meurt ou que l'envoi échoue.
import assert from "node:assert/strict";
import { test } from "node:test";
import { connect } from "../../src/engine/rpc.ts";
import type { Endpoint } from "../../src/engine/rpc.ts";

/** Une extrémité qui ne répond jamais ; le test déclenche ses événements. */
class SilentWorker implements Endpoint {
  sent: unknown[] = [];
  failPost: Error | null = null;
  private readonly events = new EventTarget();
  postMessage(message: unknown): void {
    if (this.failPost) throw this.failPost;
    this.sent.push(message);
  }
  addEventListener(type: "message" | "error" | "messageerror", fn: (e: MessageEvent) => void): void {
    this.events.addEventListener(type, fn as EventListener);
  }
  dispatchEvent(event: Event): void {
    this.events.dispatchEvent(event);
  }
}

type Host = { transcribeChunk(audio: Float32Array): { text: string } };

/** Attend une promesse au plus ce délai ; rend "pending" si elle ne s'est pas réglée. */
const within = (promise: Promise<unknown>, milliseconds: number) =>
  Promise.race([promise.then(() => "resolved", () => "rejected"), new Promise((resolve) => setTimeout(() => resolve("pending"), milliseconds))]);

test("G : un worker qui meurt rejette les appels en attente", async () => {
  const worker = new SilentWorker();
  const host = connect<Host>(worker);
  const call = host.transcribeChunk(new Float32Array(4));

  worker.dispatchEvent(Object.assign(new Event("error"), { message: "out of memory" }));

  assert.equal(await within(call, 200), "rejected");
  await assert.rejects(call, /le moteur de transcription ne répond plus : out of memory/);
});

test("G : une réponse illisible (messageerror) rejette les appels en attente", async () => {
  const worker = new SilentWorker();
  const call = connect<Host>(worker).transcribeChunk(new Float32Array(4));

  worker.dispatchEvent(new Event("messageerror"));

  assert.equal(await within(call, 200), "rejected");
});

test("r1-z02-010 : un envoi qui échoue rejette l'appel sans le laisser en attente", async () => {
  const worker = new SilentWorker();
  worker.failPost = Object.assign(new Error("could not be cloned"), { name: "DataCloneError" });
  const host = connect<Host>(worker);

  await assert.rejects(host.transcribeChunk(new Float32Array(4)), { name: "DataCloneError" });

  // l'appel suivant ne reçoit pas un rejet destiné au précédent, et l'erreur du worker ne vise que lui
  worker.failPost = null;
  const next = host.transcribeChunk(new Float32Array(4));
  worker.dispatchEvent(new Event("error"));
  await assert.rejects(next, /ne répond plus/);
});

test("logic-101 : un appel fait sur un worker mort est rejeté aussitôt, avec l'erreur de la mort", async () => {
  const worker = new SilentWorker();
  const host = connect<Host>(worker);
  const pending = host.transcribeChunk(new Float32Array(4));
  worker.dispatchEvent(Object.assign(new Event("error"), { message: "out of memory" }));
  const death = await pending.then(() => null, (e: Error) => e);
  assert.ok(death instanceof Error);

  // le second essai du moteur ou le rattrapage : plus rien ne répondra, l'appel doit échouer sans attendre
  const sentBefore = worker.sent.length;
  const later = host.transcribeChunk(new Float32Array(4));
  assert.equal(await within(later, 200), "rejected");
  await assert.rejects(later, (e) => e === death);
  assert.equal(worker.sent.length, sentBefore, "rien n'est envoyé à un worker mort");
});
