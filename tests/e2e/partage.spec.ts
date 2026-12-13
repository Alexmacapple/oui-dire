// Ticket #9 : copier et partager le texte d'une séance ; ce que l'app propose à l'arrêt.
import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import { dictate, expectNoOffsiteRequests, expectReady, forbidOffsiteRequests, fakeMicDone, ISOLATED, openReady, outbox, putStoredSession, setStoragePersistence, startRecording, stopRecording, useFakeMic, watchOutbox } from "../support/app.ts";

test.use({ serviceWorkers: "block" });

const at = (hours: number, minutes: number) => new Date(2026, 11, 9, hours, minutes).getTime();

/** Une séance en deux morceaux, avec une coupure de 14 h 21 à 14 h 26. */
const TWO_PIECES = {
  schema: 1, id: "reunion", createdAt: at(14, 2), language: "fr", speakers: false, speakerNames: {},
  pieces: [
    { id: "a", startedAt: at(14, 2), endedAt: at(14, 21), state: "interrupted", savedSeconds: 1140, slices: 0, audioDeleted: true, transcribedSeconds: 1140,
      segments: [{ start: 0, end: 3, text: "Bonjour à tous." }, { start: 3.5, end: 5, text: "On commence." }, { start: 30, end: 33, text: "Premier point : le calendrier." }] },
    { id: "b", startedAt: at(14, 26), endedAt: at(14, 40), state: "done", savedSeconds: 840, slices: 0, audioDeleted: true, transcribedSeconds: 840,
      segments: [{ start: 0, end: 2, text: "Je reprends." }] },
  ],
};
const TWO_PIECES_TEXT = "Bonjour à tous. On commence.\n\nPremier point : le calendrier.\n\n[Coupure de 14 h 21 à 14 h 26]\n\nJe reprends.";

async function openStoredSession(page: Page): Promise<void> {
  await openReady(page, ISOLATED);
  await putStoredSession(page, TWO_PIECES);
  await page.goto(`${ISOLATED}#seance/reunion`);
  await page.reload();
  await expectReady(page);
  await expect(page.locator("#session-text")).toContainText("Je reprends.");
}

test("« Copier » met dans le presse-papiers exactement le texte de la séance, repères de coupure compris", async ({ page, context, browserName }, testInfo) => {
  // Arrange
  if (browserName === "chromium") await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await watchOutbox(page, { share: true });
  await openStoredSession(page);

  // Act
  await page.getByRole("button", { name: "Copier" }).click();

  // Assert
  await expect(page.locator("#session-feedback")).toHaveText("Texte copié.");
  expect((await outbox(page)).copied).toEqual([TWO_PIECES_TEXT]);
  // le vrai presse-papiers se relit dans Chromium ; WebKit ne l'ouvre pas à un navigateur piloté
  if (browserName === "chromium") expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(TWO_PIECES_TEXT);
  else testInfo.annotations.push({ type: "non vérifié", description: "relecture du vrai presse-papiers impossible dans WebKit piloté : seul l'appel à writeText est constaté" });
});

test("« Partager le texte » ouvre la feuille de partage avec le titre et le texte de la séance", async ({ page }) => {
  await watchOutbox(page, { share: true });
  await openStoredSession(page);

  await page.getByRole("button", { name: "Partager le texte" }).click();

  await expect(page.locator("#session-feedback")).toHaveText("Texte partagé.");
  const sent = await outbox(page);
  expect(sent.shared).toEqual([{ title: "Séance du mercredi 9 décembre 2026, 14 h 02", text: TWO_PIECES_TEXT }]);
  expect(sent.copied, "le partage ne copie pas en plus").toEqual([]);
});

test("sans feuille de partage, « Partager le texte » se replie sur la copie et le dit", async ({ page }) => {
  await watchOutbox(page, { share: false });
  await openStoredSession(page);

  await page.getByRole("button", { name: "Partager le texte" }).click();

  await expect(page.locator("#session-feedback")).toHaveText("Le partage n'est pas disponible ici : le texte a été copié à la place.");
  expect(await outbox(page)).toEqual({ copied: [TWO_PIECES_TEXT], shared: [] });
});

test("à l'arrêt d'une dictée courte, la copie est proposée immédiatement", async ({ page }) => {
  // Arrange
  await watchOutbox(page, { share: true });
  await openReady(page, ISOLATED);
  await useFakeMic(page, "fr-courte.wav");

  // Act : dicter une phrase et arrêter
  const text = await dictate(page);

  // Assert : l'avis, le bouton « Copier » sous le focus, et la copie du texte dicté
  await expect(page.locator("#after-stop")).toHaveText("Dictée terminée. Le texte est prêt à être copié.");
  await expect(page.getByRole("button", { name: "Copier" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.locator("#session-feedback")).toHaveText("Texte copié.");
  expect((await outbox(page)).copied).toEqual([text]);
  expect(text).toMatch(/Moldavie/);

  // la proposition ne vaut qu'à l'arrêt : en revenant sur la séance, elle n'y est plus
  await page.getByRole("link", { name: "Séances" }).click();
  await page.locator("#sessions li").getByRole("link").click();
  await expect(page.locator("#view-session")).toBeVisible();
  await expect(page.locator("#after-stop")).toBeHidden();
});

test("à l'arrêt d'une réunion, le partage est rappelé fermement quand le stockage n'est pas garanti, même après un silence prolongé", async ({ page, context }) => {
  const offsite = await forbidOffsiteRequests(context);
  // Arrange : un navigateur qui n'a pas accordé le stockage persistant, et une séance de plus d'une minute
  await setStoragePersistence(page, false);
  await watchOutbox(page, { share: true });
  await openReady(page, ISOLATED);
  await useFakeMic(page, "fr-deux-voix.wav");
  await startRecording(page);
  await fakeMicDone(page);
  await expect(page.locator("#clock")).toHaveText("00:01:02", { timeout: 60_000 });

  // Act
  await stopRecording(page);

  // Assert : le rappel, le bouton de partage sous le focus, et rien n'est bloqué
  await expect(page.locator("#review-list")).toContainText("Silence prolongé");
  await expect(page.locator("#after-stop")).toContainText("Vérifier les passages signalés");
  await expect(page.locator("#after-stop")).toContainText("Partager le texte maintenant");
  await expect(page.locator("#after-stop")).toContainText("n'a pas garanti la conservation des données");
  await expect(page.getByRole("button", { name: "Partager le texte" })).toBeFocused();
  await page.keyboard.press("Enter");
  expect((await outbox(page)).shared).toHaveLength(1);
  await page.getByRole("link", { name: "Séances" }).click();
  await expect(page.locator("#sessions li")).toHaveCount(1);
  await expect(page.getByRole("button", { name: "Démarrer l'enregistrement" })).toBeEnabled();
  await expectNoOffsiteRequests(page, offsite);
});
