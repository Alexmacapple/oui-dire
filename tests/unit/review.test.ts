import assert from "node:assert/strict";
import { test } from "node:test";
import { reviewRanges } from "../../src/review.ts";
import type { TraceKind, TraceMark } from "../../src/trace.ts";

const mark = (kind: TraceKind, seconds: number, heard = seconds): TraceMark =>
  ({ kind, t: 10000 + seconds * 1000, heard, segments: 0, muted: 0 });
const review = (...trace: TraceMark[]) => reviewRanges({
  startedAt: 8000, segments: [], trace: [{ ...mark("start", 0), version: 3 }, ...trace],
});

test("après un gel, les repères distinguent la position du direct et le temps écoulé", () => {
  const ranges = review(mark("hidden", 2), { ...mark("stalled", 10, 4), since: 14000 },
    mark("visible", 22, 4), mark("flow", 23, 4), mark("silence", 32, 13), mark("signal", 35, 16));
  assert.deepEqual(ranges, [
    { reason: "gap", from: 4, to: 23, direct: 4 },
    { reason: "silence", from: 27, to: 35, direct: 8 },
  ]);
});

test("le dernier silence finit à l’arrêt ou reste ouvert en cas de journal interrompu", () => {
  assert.deepEqual(review(mark("silence", 5), mark("stop", 8)), [{ reason: "silence", from: 0, to: 8, direct: 0 }]);
  assert.deepEqual(review(mark("silence", 9)), [{ reason: "silence", from: 4, to: null, direct: 4 }]);
});

test("un retour sans perte ne crée pas de repère, une absence sans mesures précises reste à vérifier", () => {
  assert.deepEqual(review(mark("hidden", 3), mark("visible", 7)), []);
  assert.deepEqual(review(mark("hidden", 3), mark("visible", 19, 5), mark("hidden", 21, 7)), [
    { reason: "away", from: 3, to: 19, direct: 3 },
    { reason: "away", from: 21, to: null, direct: 7 },
  ]);
  assert.deepEqual(reviewRanges({ startedAt: 0, segments: [] }), []);
});

test("une piste muette qui livre des zéros ne crée qu’un seul passage à vérifier", () => {
  assert.deepEqual(review(mark("mute", 3), mark("silence", 8), mark("unmute", 11), mark("signal", 12)),
    [{ reason: "mute", from: 3, to: 12, direct: 3 }]);
});

test("le repère de silence remonte au début de la plage muette dans le fichier sauvegardé", () => {
  const ranges = review({ ...mark("silence", 26), since: 28000 }, mark("signal", 49));
  assert.deepEqual(ranges, [{ reason: "silence", from: 18, to: 49, direct: 18 }]);
});

test("un gel au retour ne masque pas les trente secondes perdues avant ce retour", () => {
  const ranges = review(mark("hidden", 15), mark("visible", 45, 15),
    { ...mark("stalled", 49, 15), since: 55000 }, mark("flow", 50, 15));
  assert.equal(ranges[0].from, 15);
  assert.equal(ranges[0].direct, 15);
  assert.equal(ranges.at(-1)?.to, 50);
});

test("un court incident connu ne masque pas une perte plus longue dans la même absence", () => {
  const ranges = review(mark("hidden", 10), { ...mark("stalled", 18, 14), since: 24000 },
    mark("flow", 19, 14), mark("visible", 40, 20));
  assert.equal(ranges[0].from, 10);
  assert.equal(ranges[0].to, 40);
});
