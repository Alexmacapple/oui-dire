// Le décodage d'un fichier importé (src/audio.ts) : décodé directement à 16 kHz quand le navigateur l'accepte, pour
// ne jamais tenir l'audio à 48 kHz en mémoire ; repli sur 48 kHz et rééchantillonnage sinon. Faux OfflineAudioContext.
import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { decodeAudioFile } from "../../src/audio.ts";

const created: number[] = [];
let refused: number | null = null;
/** les canaux rendus par le dernier décodage */
let decodedChannels: Float32Array[] = [];

/** Un faux contexte : decodeAudioData rend une seconde de stéréo au taux du contexte (canal gauche 0,4, droit 0,2). */
class FakeOfflineAudioContext {
  sampleRate: number;
  constructor(_channels: number, _length: number, sampleRate: number) {
    if (sampleRate === refused) throw new DOMException("taux non pris en charge", "NotSupportedError");
    created.push(sampleRate);
    this.sampleRate = sampleRate;
  }
  async decodeAudioData(): Promise<unknown> {
    const length = this.sampleRate;
    const channels = [new Float32Array(length).fill(0.4), new Float32Array(length).fill(0.2)];
    decodedChannels = channels;
    return { length, sampleRate: this.sampleRate, numberOfChannels: 2, getChannelData: (channel: number) => channels[channel] };
  }
}
Object.assign(globalThis, { OfflineAudioContext: FakeOfflineAudioContext });

beforeEach(() => {
  created.length = 0;
  refused = null;
});

test("audio.ts : l'import est décodé directement à 16 kHz, mélangé en mono", async () => {
  const audio = await decodeAudioFile(new ArrayBuffer(8));
  assert.deepEqual(created, [16_000]);
  assert.equal(audio.length, 16_000);
  assert.ok(Math.abs(audio[100] - 0.3) < 1e-6);
});

test("audio.ts : si le navigateur refuse 16 kHz, repli sur 48 kHz puis rééchantillonnage", async () => {
  refused = 16_000;
  const audio = await decodeAudioFile(new ArrayBuffer(8));
  assert.deepEqual(created, [48_000]);
  assert.ok(Math.abs(audio.length - 16_000) <= 16, `longueur : ${audio.length}`);
});

test("r1-z04-009 : le mélange en mono se fait dans le canal décodé, sans second tableau de la taille du fichier", async () => {
  const audio = await decodeAudioFile(new ArrayBuffer(8));
  assert.equal(audio.buffer, decodedChannels[0].buffer, "le mono réutilise la mémoire du premier canal");
  assert.ok(Math.abs(audio[100] - 0.3) < 1e-6);
});
