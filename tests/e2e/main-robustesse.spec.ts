// Alertes et rattrapage de l'écran principal : un échec reste lisible, sans être réannoncé en boucle,
// et une séance laissée par un autre onglet se rattrape dès qu'on la rouvre.
import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import { expectReady, confirmStop, ISOLATED, openReady, putStoredSession, putStoredSlice, startRecording, storedSessions, useFakeMic } from "../support/app.ts";

/** Un enregistrement en cours dont la sauvegarde échoue faute de place : l'alerte est affichée. */
async function recordingOutOfSpace(page: Page): Promise<void> {
  await openReady(page, ISOLATED);
  await useFakeMic(page, "fr-une-voix.wav");
  await startRecording(page);
  await page.evaluate(() => {
    Object.assign(window, { realPut: IDBObjectStore.prototype.put });
    IDBObjectStore.prototype.put = () => {
      throw new DOMException("The quota has been exceeded.", "QuotaExceededError");
    };
  });
  await expect(page.getByRole("alert")).toContainText("Plus de place sur ce téléphone", { timeout: 15_000 });
}

test("pendant l'enregistrement, l'alerte d'échec n'est pas réécrite à chaque rafraîchissement", async ({ page }) => {
  // Arrange
  await recordingOutOfSpace(page);

  // Act : compter les réécritures de l'alerte pendant deux secondes d'enregistrement (rafraîchi toutes les 250 ms)
  await page.evaluate(() => {
    const failure = document.getElementById("failure")!;
    const counted = { rewrites: 0 };
    Object.assign(window, { counted });
    new MutationObserver((records) => (counted.rewrites += records.filter((record) => record.type === "childList").length))
      .observe(failure, { childList: true });
  });
  await page.waitForTimeout(2000);

  // Assert : un lecteur d'écran ne doit pas répéter le message en boucle
  await expect(page.locator("#recording-band")).toBeVisible();
  expect(await page.evaluate(() => (window as unknown as { counted: { rewrites: number } }).counted.rewrites)).toBe(0);
});

test("un refus passager des écritures, rattrapé, retire l'alerte pendant l'enregistrement, et l'arrêt réussit", async ({ page }) => {
  // Arrange : seules les tranches d'audio sont refusées, faute de place ; l'alerte « Arrêtez l'enregistrement » s'affiche
  await openReady(page, ISOLATED);
  await useFakeMic(page, "fr-une-voix.wav");
  await startRecording(page);
  await page.evaluate(() => {
    const realPut = IDBObjectStore.prototype.put;
    Object.assign(window, { realPut });
    IDBObjectStore.prototype.put = function (this: IDBObjectStore, ...args: Parameters<IDBObjectStore["put"]>) {
      if (this.name === "slices") throw new DOMException("The quota has been exceeded.", "QuotaExceededError");
      return realPut.apply(this, args);
    };
  });
  await expect(page.getByRole("alert")).toContainText("Arrêtez l'enregistrement", { timeout: 15_000 });

  // Act : la place revient ; la tranche suivante réécrit l'audio refusé
  await page.evaluate(() => {
    IDBObjectStore.prototype.put = (window as unknown as { realPut: typeof IDBObjectStore.prototype.put }).realPut;
  });

  // Assert : l'alerte disparaît pendant l'enregistrement, la reprise est annoncée, puis l'arrêt réussit
  await expect(page.locator("#failure")).toBeHidden({ timeout: 15_000 });
  await expect(page.locator("#recording-band")).toBeVisible();
  await expect(page.locator("#announcer")).toHaveText("La sauvegarde a repris.");
  await confirmStop(page);
  await expect(page.locator("#view-session")).toBeVisible({ timeout: 120_000 });
  await expect(page.locator("#after-stop")).toBeVisible();
  await expect(page.locator("#failure")).toBeHidden();
});

test("l'échec de la fin d'une séance reste affiché sur l'écran de la séance, sans « terminée et sauvegardée »", async ({ page }) => {
  // Arrange : la sauvegarde de l'audio échoue et continue d'échouer jusqu'à l'arrêt (un refus passager, rattrapé
  // par la réécriture de l'audio, n'est plus un échec) ; la fiche, quelques Ko, s'écrit encore : la séance se relit
  await recordingOutOfSpace(page);
  await page.evaluate(() => {
    const realPut = (window as unknown as { realPut: typeof IDBObjectStore.prototype.put }).realPut;
    IDBObjectStore.prototype.put = function (this: IDBObjectStore, ...args: Parameters<IDBObjectStore["put"]>) {
      if (this.name === "slices") throw new DOMException("The quota has been exceeded.", "QuotaExceededError");
      return realPut.apply(this, args);
    };
  });

  // Act : arrêter, depuis l'accueil (l'ancre change, donc navigation)
  await confirmStop(page);

  // Assert
  await expect(page.locator("#view-session")).toBeVisible({ timeout: 120_000 });
  await expect(page.getByRole("alert")).toBeVisible();
  await expect(page.getByRole("alert")).toContainText("La fin de la séance a échoué");
  await expect(page.locator("#after-stop")).toBeHidden();
});

test("une séance qu'un autre onglet rattrapait se rattrape ici quand on la rouvre après la fin de cet onglet", async ({ page }) => {
  // Arrange : une séance interrompue avec 6 s d'audio non transcrit
  await openReady(page, ISOLATED);
  const at = new Date(2026, 11, 9, 14, 2).getTime();
  await putStoredSession(page, {
    schema: 1, id: "reunion", createdAt: at, language: "fr", speakers: false, speakerNames: {},
    pieces: [{ id: "a", startedAt: at, endedAt: at + 6000, state: "interrupted", savedSeconds: 6, slices: 1, audioDeleted: false, transcribedSeconds: 0, segments: [] }],
  });
  await putStoredSlice(page, "reunion", "a", 0, 6);
  // le verrou de rattrapage est tenu, comme par un autre onglet, jusqu'à ce que le test le rende
  await page.evaluate(() => void navigator.locks.request("oui-dire:rattrapage:reunion", () => new Promise((release) => Object.assign(window, { releaseCatchUp: release }))));
  await page.evaluate(() => (location.hash = "#seance/reunion"));
  await expect(page.locator("#session-catch-up-text")).toContainText("en cours de transcription dans un autre onglet");

  // Act : l'autre onglet se ferme ; on revient à l'accueil, puis on rouvre la séance
  await page.evaluate(() => (window as unknown as { releaseCatchUp: () => void }).releaseCatchUp());
  await page.evaluate(() => (location.hash = "#"));
  await expect(page.locator("#view-home")).toBeVisible();
  await page.evaluate(() => (location.hash = "#seance/reunion"));

  // Assert : le rattrapage a lieu ici, et le message de l'autre onglet disparaît
  await expect(page.locator("#session-catch-up")).toBeHidden({ timeout: 60_000 });
  await expectReady(page);
  expect((await storedSessions(page))[0].pieces[0].transcribedSeconds).toBe(6);
});
