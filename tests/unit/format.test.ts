// L'écriture française des durées, des heures et des dates.
import assert from "node:assert/strict";
import { test } from "node:test";
import { clock, dateParts, duration, hour, megabytes, space, spokenDuration } from "../../src/format.ts";

test("une durée s'écrit en minutes et secondes, avec les heures seulement s'il y en a", () => {
  assert.equal(duration(41), "00:41");
  assert.equal(duration(58 * 60 + 12), "58:12");
  assert.equal(duration(3600 + 4 * 60 + 37), "1:04:37");
  assert.equal(duration(12.9), "00:12");
});

test("le minuteur garde toujours huit caractères", () => {
  assert.equal(clock(0), "00:00:00");
  assert.equal(clock(42 * 60 + 17), "00:42:17");
  assert.equal(clock(3600 + 61), "01:01:01");
});

test("une durée se dit en mots, au singulier comme au pluriel", () => {
  assert.equal(spokenDuration(3600 + 4 * 60 + 37), "1 heure 4 minutes 37 secondes");
  assert.equal(spokenDuration(61), "1 minute 1 seconde");
  assert.equal(spokenDuration(0), "0 seconde");
});

test("l'heure s'écrit à la française", () => {
  assert.equal(hour(new Date(2026, 11, 9, 9, 30).getTime()), "9 h 30");
  assert.equal(hour(new Date(2026, 11, 9, 14, 2).getTime()), "14 h 02");
});

test("une date donne les morceaux du bloc-date", () => {
  const parts = dateParts(new Date(2026, 11, 9, 14, 2).getTime());
  assert.deepEqual(parts, { weekday: "Mercredi", day: "09", month: "décembre 2026", shortMonth: "déc.", iso: "2026-12-09" });
});

test("une taille s'écrit en mégaoctets, avec une décimale sous 10 Mo", () => {
  assert.equal(megabytes(71_200_000), "71 Mo");
  assert.equal(megabytes(400_000), "0,4 Mo");
});

test("l'espace occupé ne s'affiche jamais « 0 Mo »", () => {
  assert.equal(space(1_200), "moins de 0,1 Mo");
  assert.equal(space(190_000), "0,2 Mo");
  assert.equal(space(115_200_000), "115 Mo");
});
