// Le taux d'erreur sur les mots (WER) qui juge les transcriptions : témoins positifs et négatifs.
import assert from "node:assert/strict";
import { test } from "node:test";
import { wer, words } from "../support/wer.ts";

test("deux textes identiques ont un WER nul", () => {
  assert.equal(wer("le chat dort", "le chat dort"), 0);
});

test("la casse, la ponctuation et la forme des apostrophes ne comptent pas", () => {
  assert.equal(wer("L’archipel, aujourd'hui !", "l'archipel aujourd’hui"), 0);
});

test("l'apostrophe et le trait d'union séparent les mots", () => {
  assert.deepEqual(words("L'après-midi"), ["l", "après", "midi"]);
});

test("un mot remplacé sur quatre donne 25 %", () => {
  assert.equal(wer("le chat dort bien", "le chien dort bien"), 0.25);
});

test("un mot oublié et un mot ajouté comptent chacun pour une erreur", () => {
  assert.equal(wer("un deux trois quatre", "un trois quatre"), 0.25);
  assert.equal(wer("un deux trois quatre", "un deux deux trois quatre"), 0.25);
});

test("une transcription vide vaut 100 % d'erreur", () => {
  assert.equal(wer("le chat dort", ""), 1);
});

test("une référence vide est refusée plutôt que de donner un WER trompeur", () => {
  assert.throws(() => wer("", "le chat"), /référence vide/);
});
