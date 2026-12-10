// Le regroupement des phrases en locuteurs, avec des empreintes synthétiques (le modèle de voix n'y est pas).
import assert from "node:assert/strict";
import { test } from "node:test";
import { fbank, NMEL } from "../../src/engine/fbank.ts";
import { cosine, labelSpeakers, phrases, Speakers } from "../../src/engine/speakers.ts";
import type { Embed, SpeakerSegment } from "../../src/engine/speakers.ts";

// Une empreinte est un vecteur de norme 1 à 256 nombres : une voix est une direction.
const unit = (v: number[]) => { const n = Math.hypot(...v); return Float32Array.from(v, (x) => x / n); };
const voice = (axis: number) => unit(Array.from({ length: 256 }, (_, k) => (k === axis ? 1 : 0)));
const A = voice(0), B = voice(5), C = voice(9);

/** Un bruit reproductible (suite congruentielle), pour que le test donne toujours le même résultat. */
function noisy(base: Float32Array, amount: number, seed: number): Float32Array {
  let s = seed;
  const rnd = () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 2 ** 32 - 0.5; };
  return unit(Array.from(base, (x) => x + amount * rnd()));
}

/** Un `embed` qui rend l'empreinte prévue pour l'instant du milieu de l'intervalle demandé, et compte ses appels. */
function embedder(plan: { until: number; print: Float32Array }[]) {
  const calls: [number, number][] = [];
  const embed: Embed = async (t0, t1) => {
    calls.push([t0, t1]);
    const mid = (t0 + t1) / 2;
    return plan.find((p) => mid < p.until)!.print;
  };
  return { embed, calls };
}

/** Un énoncé d'une phrase de `len` secondes à partir de `start` (les mots finissent par un point). */
const utterance = (start: number, len: number): SpeakerSegment => ({
  start, end: start + len,
  words: [{ text: "bonjour.", start, end: start + len }],
});

test("deux voix nettement distinctes donnent deux locuteurs", async () => {
  // arrange : A parle, puis B, puis A de nouveau
  const segs = [utterance(0, 2), utterance(3, 2), utterance(6, 2)];
  const { embed } = embedder([{ until: 2.5, print: A }, { until: 5.5, print: B }, { until: 99, print: A }]);
  // act
  const out = await labelSpeakers(segs, embed);
  // assert
  assert.deepEqual(out.map((o) => o.speaker), [1, 2, 1]);
});

test("une même voix, bruitée d'un énoncé à l'autre, ne donne qu'un locuteur", async () => {
  const segs = [0, 3, 6, 9].map((t) => utterance(t, 2));
  const prints = [1, 2, 3, 4].map((seed) => noisy(A, 0.2, seed));
  assert.ok(prints.every((p) => cosine(p, A) > 0.6 && cosine(p, A) < 0.999), "le bruit doit changer l'empreinte sans la dénaturer");
  const { embed } = embedder(prints.map((print, i) => ({ until: i * 3 + 2.5, print })));
  const out = await labelSpeakers(segs, embed);
  assert.deepEqual(out.map((o) => o.speaker), [1, 1, 1, 1]);
});

test("les numéros suivent l'ordre d'apparition, pas l'ordre des voix", async () => {
  const segs = [utterance(0, 2), utterance(3, 2), utterance(6, 2), utterance(9, 2)];
  const { embed } = embedder([{ until: 2.5, print: C }, { until: 5.5, print: A }, { until: 8.5, print: B }, { until: 99, print: C }]);
  const out = await labelSpeakers(segs, embed);
  assert.deepEqual(out.map((o) => o.speaker), [1, 2, 3, 1]);
});

test("les numéros restent stables d'un morceau au suivant tant qu'on repasse le même état", async () => {
  const speakers = new Speakers();
  const first = await labelSpeakers([utterance(0, 2), utterance(3, 2)], embedder([{ until: 2.5, print: A }, { until: 99, print: B }]).embed, speakers);
  // le morceau suivant reprend la voix B puis une voix nouvelle
  const second = await labelSpeakers([utterance(10, 2), utterance(13, 2)], embedder([{ until: 12.5, print: B }, { until: 99, print: C }]).embed, speakers);
  assert.deepEqual(first.map((o) => o.speaker), [1, 2]);
  assert.deepEqual(second.map((o) => o.speaker), [2, 3]);
});

test("l'état gardé par state() puis repris par from() prolonge la même numérotation", async () => {
  const before = new Speakers();
  await labelSpeakers([utterance(0, 2), utterance(3, 2)], embedder([{ until: 2.5, print: A }, { until: 99, print: B }]).embed, before);
  const kept = JSON.parse(JSON.stringify(before.state())); // comme IndexedDB le garde
  const after = Speakers.from(kept);
  const out = await labelSpeakers([utterance(10, 2)], embedder([{ until: 99, print: B }]).embed, after);
  assert.deepEqual(out.map((o) => o.speaker), [2]);
});

test("un énoncé trop court pour une empreinte hérite du locuteur de l'énoncé d'avant", async () => {
  // « Oui. » dure 0,3 s : sous le seuil de 0,6 s, aucune empreinte n'est demandée
  const segs = [utterance(0, 2), utterance(3, 2), utterance(6, 0.3)];
  const { embed, calls } = embedder([{ until: 2.5, print: A }, { until: 99, print: B }]);
  const out = await labelSpeakers(segs, embed);
  assert.deepEqual(out.map((o) => o.speaker), [1, 2, 2]);
  assert.equal(calls.length, 2, "seuls les deux énoncés assez longs ont une empreinte");
});

test("un énoncé court en tout début de séance prend le locuteur 1, que la première vraie voix reprend", async () => {
  const segs = [utterance(0, 0.3), utterance(1, 2), utterance(4, 2)];
  const { embed } = embedder([{ until: 2.5, print: B }, { until: 99, print: A }]);
  const out = await labelSpeakers(segs, embed);
  assert.deepEqual(out.map((o) => o.speaker), [1, 1, 2]);
});

test("une phrase de 0,6 à 1 s va au locuteur le plus proche sans changer son empreinte", async () => {
  const speakers = new Speakers();
  const segs = [utterance(0, 2), utterance(3, 2), utterance(6, 0.8)];
  const { embed } = embedder([{ until: 2.5, print: A }, { until: 5.5, print: B }, { until: 99, print: noisy(B, 0.4, 7) }]);
  const out = await labelSpeakers(segs, embed, speakers);
  assert.deepEqual(out.map((o) => o.speaker), [1, 2, 2]);
  assert.deepEqual(speakers.clusters.map((c) => c.n), [1, 1], "la phrase courte ne compte dans aucune empreinte");
});

test("un énoncé où deux voix se succèdent donne le détail par phrase et le locuteur de la plus longue", async () => {
  const seg: SpeakerSegment = {
    start: 0, end: 7,
    words: [
      { text: "Bonjour", start: 0, end: 2 },          // A, 2 s, puis une pause de 0,5 s
      { text: "Bonjour", start: 2.5, end: 4 },        // B, longue phrase
      { text: "à", start: 4.05, end: 5 },
      { text: "tous", start: 5.05, end: 6.9 },
    ],
  };
  const { embed } = embedder([{ until: 2.5, print: A }, { until: 99, print: B }]);
  const [res] = await labelSpeakers([seg], embed);
  assert.deepEqual(res.phrases.map((p) => p.speaker), [1, 2]);
  assert.equal(res.speaker, 2);
});

test("les phrases se coupent aux pauses d'au moins 0,4 s et après un point, pas ailleurs", () => {
  const w = (text: string, start: number, end: number) => ({ text, start, end });
  const out = phrases([
    w("Bonjour", 0, 1), w("à", 1.2, 1.5), w("tous.", 1.5, 2), // 0,2 s d'écart : même phrase
    w("Merci", 2.0, 2.5),                                      // après un point, sans pause : nouvelle phrase
    w("beaucoup", 3.0, 3.5),                                   // 0,5 s d'écart : nouvelle phrase
  ]);
  assert.deepEqual(out.map((p) => p.words.map((x) => x.text)), [["Bonjour", "à", "tous."], ["Merci"], ["beaucoup"]]);
});

test("un énoncé sans mots minutés compte comme une seule phrase", async () => {
  const { embed } = embedder([{ until: 99, print: A }]);
  const out = await labelSpeakers([{ start: 4, end: 7 }], embed);
  assert.deepEqual(out, [{ speaker: 1, phrases: [{ start: 4, end: 7, speaker: 1 }] }]);
});

test("l'empreinte est demandée sur la phrase élargie de 0,05 s, sans dépasser le début de la séance", async () => {
  const { embed, calls } = embedder([{ until: 99, print: A }]);
  await labelSpeakers([utterance(0, 2), utterance(3, 2)], embed);
  assert.deepEqual(calls, [[0, 2.05], [2.95, 5.05]]);
});

test("le banc de filtres rend 80 bandes par trame de 25 ms toutes les 10 ms, de moyenne nulle", () => {
  const audio = Float32Array.from({ length: 16000 }, (_, i) => 0.3 * Math.sin((2 * Math.PI * 440 * i) / 16000) + 0.05 * Math.sin(i * 0.37));
  const { data, frames } = fbank(audio);
  assert.equal(frames, 98); // 1 + (16000 - 400) / 160, arrondi
  assert.equal(data.length, frames * NMEL);
  assert.ok(data.every(Number.isFinite));
  for (let m = 0; m < NMEL; m++) {
    let s = 0;
    for (let f = 0; f < frames; f++) s += data[f * NMEL + m];
    assert.ok(Math.abs(s / frames) < 1e-3, `bande ${m} de moyenne non nulle`);
  }
  assert.equal(fbank(new Float32Array(399)).frames, 0, "moins d'une fenêtre : aucune trame");
});
