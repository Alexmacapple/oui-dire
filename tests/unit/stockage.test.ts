// Le stockage (src/store.ts), sans IndexedDB : la fiche réécrite par un écrivain de morceau, et le rejet d'une
// transaction en échec.
import assert from "node:assert/strict";
import { test } from "node:test";
import { newPiece, newSession } from "../../src/sessions.ts";
import { committed, withPiece } from "../../src/store.ts";

const T0 = Date.UTC(2026, 11, 10, 9, 0);

test("logic-002 : l'écrivain d'un morceau ne défait pas un renommage, une identification ni les autres morceaux faits ailleurs", () => {
  // Arrange : l'enregistreur a copié la séance avant qu'un autre onglet nomme et identifie les locuteurs
  const mine = newSession("s", "p1", "fr", T0);
  mine.pieces[0].state = "done";
  mine.pieces.push({ ...newPiece("p2", T0 + 1), savedSeconds: 10, slices: 2 });
  const stored = structuredClone(mine);
  stored.pieces[1].savedSeconds = 5; // l'état précédent du morceau de l'enregistreur
  stored.speakers = true;
  stored.speakerNames = { "1": "Marie" };
  stored.pieces[0].segments = [{ start: 0, end: 1, text: "bonjour", speaker: 1 }];

  // Act
  const written = withPiece(structuredClone(stored), mine, "p2");

  // Assert : seul le morceau p2 vient de l'enregistreur
  assert.deepEqual(written.speakerNames, { "1": "Marie" });
  assert.equal(written.speakers, true);
  assert.deepEqual(written.pieces[0], stored.pieces[0]);
  assert.deepEqual(written.pieces[1], mine.pieces[1]);
});

test("logic-002 : sans fiche stockée, ou pour un morceau nouveau, la séance de l'écrivain entre telle quelle", () => {
  const mine = newSession("s", "p1", "fr", T0);
  assert.deepEqual(withPiece(null, mine, "p1"), mine);
  const stored = newSession("s", "p0", "fr", T0);
  assert.deepEqual(withPiece(structuredClone(stored), mine, "p1").pieces.map((piece) => piece.id), ["p0", "p1"]);
});

/** Une transaction factice : le test déclenche ses événements. */
function fakeTransaction(): IDBTransaction & { onerror: (event: unknown) => void; onabort: () => void } {
  return { error: null } as unknown as IDBTransaction & { onerror: (event: unknown) => void; onabort: () => void };
}

test("M3 : une requête refusée pour quota rejette avec son erreur, nom compris, alors que transaction.error vaut null", async () => {
  // Arrange
  const transaction = fakeTransaction();
  const quota = Object.assign(new Error("quota dépassé"), { name: "QuotaExceededError" });
  const done = committed(transaction);

  // Act : l'erreur de la requête remonte à la transaction, puis la transaction est abandonnée
  transaction.onerror({ target: { error: quota } });
  Object.assign(transaction, { error: quota });
  transaction.onabort();

  // Assert
  await assert.rejects(done, { name: "QuotaExceededError" });
});

test("M3 : sans erreur nulle part, le rejet porte quand même une erreur nommée", async () => {
  const transaction = fakeTransaction();
  const done = committed(transaction);
  transaction.onerror({ target: { error: null } });
  await assert.rejects(done, (error: unknown) => error instanceof Error && /abandonnée/.test(error.message));
});
