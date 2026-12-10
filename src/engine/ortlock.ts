// Repris d'Earshot (Robert Wittams, licence Apache-2.0), fichier src/ortlock.ts au commit
// 1fae56383b5d5eb9ac553cd78278004aaefd6445 de github.com/rjwittams/earshot. Modification pour Ouï-dire :
// commentaire adapté au moteur CPU seul ; le code est inchangé. Voir NOTICE à la racine du dépôt.

// One model call at a time. The speech model and the voice model are separate ONNX Runtime sessions in the same
// host; letting their run() calls overlap (a speaker label can be asked for while a chunk is transcribed)
// keeps the CPU busy twice over and delays both, so every model call goes through this queue.
let tail: Promise<unknown> = Promise.resolve();
export function exclusive<T>(fn: () => T | PromiseLike<T>): Promise<T> {
  const run = tail.then(fn, fn);
  tail = run.catch(() => {});
  return run;
}
