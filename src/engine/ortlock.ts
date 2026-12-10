// Repris d'Earshot (Robert Wittams, licence Apache-2.0), fichier src/ortlock.ts au commit
// 1fae56383b5d5eb9ac553cd78278004aaefd6445 de github.com/rjwittams/earshot. Copie non modifiée,
// hormis cet en-tête. Voir NOTICE à la racine du dépôt.

// One model call at a time. The speech model and the voice model are separate ONNX Runtime sessions on the same
// WebGPU device; letting their run() calls overlap (live mode labels speakers while it transcribes) can stall
// both, so every model call goes through this queue.
let tail: Promise<unknown> = Promise.resolve();
export function exclusive<T>(fn: () => T | PromiseLike<T>): Promise<T> {
  const run = tail.then(fn, fn);
  tail = run.catch(() => {});
  return run;
}
