// Le texte brut d'une séance et ce que l'app propose à l'arrêt.
import assert from "node:assert/strict";
import { test } from "node:test";
import { newPiece, newSession } from "../../src/sessions.ts";
import { afterStop, plainText, SHORT_DICTATION_SECONDS, shareTitle } from "../../src/share.ts";

const START = new Date(2026, 11, 9, 14, 2).getTime();

test("le texte brut porte un repère entre crochets à chaque coupure, avec les heures", () => {
  const session = newSession("s", "a", "fr", START);
  Object.assign(session.pieces[0], { state: "interrupted", endedAt: new Date(2026, 11, 9, 14, 21).getTime(), segments: [{ start: 0, end: 2, text: "Avant la coupure." }] });
  session.pieces.push({ ...newPiece("b", new Date(2026, 11, 9, 14, 26).getTime()), state: "done", segments: [{ start: 0, end: 2, text: "Après la coupure." }] });
  assert.equal(plainText(session), "Avant la coupure.\n\n[Coupure de 14 h 21 à 14 h 26]\n\nAprès la coupure.");
});

test("le titre du partage dit le jour et l'heure de la séance", () => {
  assert.equal(shareTitle(newSession("s", "a", "fr", START)), "Séance du mercredi 9 décembre 2026, 14 h 02");
});

test("à l'arrêt d'une dictée courte, la copie est proposée", () => {
  assert.equal(afterStop(SHORT_DICTATION_SECONDS - 1, true, true)?.action, "copy");
  assert.match(afterStop(12, true, false)!.message, /^Dictée terminée/);
});

test("à l'arrêt d'une réunion, le partage est rappelé, plus fermement si le stockage n'est pas garanti", () => {
  const kept = afterStop(SHORT_DICTATION_SECONDS, true, true)!;
  const fragile = afterStop(3600, true, false)!;
  assert.equal(kept.action, "share");
  assert.equal(fragile.action, "share");
  assert.match(kept.message, /Penser à partager/);
  assert.match(fragile.message, /Partager le texte maintenant/);
  assert.match(fragile.message, /n'a pas garanti la conservation/);
});

test("sans texte, rien n'est proposé à l'arrêt", () => {
  assert.equal(afterStop(12, false, true), null);
  assert.equal(afterStop(3600, false, false), null);
});

test("le rappel de partage reste prudent après une réunion avec des passages à vérifier", () => {
  const reminder = afterStop(3600, true, false, true)!;
  assert.equal(reminder.action, "share");
  assert.match(reminder.message, /Vérifier les passages.*Partager.*pas garanti/);
  assert.doesNotMatch(afterStop(3600, true, true, true)!.message, /pas garanti/);
  assert.equal(afterStop(3600, false, true, true), null);
  assert.equal(afterStop(10, true, true, true), null);
});
