// Modèle absent (effacé par le navigateur, ou jamais conservé) et téléchargement impossible (pas de réseau) :
// les séances déjà enregistrées restent lisibles, copiables, partageables ; seul ce qui exige le moteur attend.
import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import { ISOLATED, outbox, putStoredSession, watchOutbox } from "../support/app.ts";

// page.route doit voir les requêtes du modèle : sous WebKit, une requête servie par le service worker lui échappe
test.use({ serviceWorkers: "block" });

const at = (hours: number, minutes: number) => new Date(2026, 11, 9, hours, minutes).getTime();

const MEETING = {
  schema: 1, id: "reunion", createdAt: at(14, 2), language: "fr", speakers: false, speakerNames: {},
  pieces: [{ id: "a", startedAt: at(14, 2), endedAt: at(14, 21), state: "done", savedSeconds: 1140, slices: 0, audioDeleted: true, transcribedSeconds: 1140,
    segments: [{ start: 0, end: 3, text: "Bonjour à tous." }, { start: 3.5, end: 5, text: "On commence." }] }],
};
const MEETING_TEXT = "Bonjour à tous. On commence.";

/** Le modèle n'est pas sur l'appareil (contexte neuf) et ses fichiers ne peuvent pas être téléchargés. */
async function cutModelDownload(page: Page): Promise<void> {
  await page.route((url) => url.pathname.includes("/models/") || url.hostname.endsWith("huggingface.co"), (route) => route.abort());
}

const downloadFailed = (page: Page) => expect(page.locator("#failure")).toContainText("Le téléchargement du modèle s'est interrompu", { timeout: 60_000 });

test("modèle absent, téléchargement en échec : une séance enregistrée se lit et se copie, l'enregistrement reste indisponible", async ({ page, context, browserName }) => {
  // Arrange : un premier passage crée le stockage des séances, puis une séance y est écrite
  if (browserName === "chromium") await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await watchOutbox(page, { share: true });
  await cutModelDownload(page);
  await page.goto(ISOLATED);
  await downloadFailed(page);
  await putStoredSession(page, MEETING);

  // Act : rouvrir l'app, toujours sans modèle ni réseau pour le télécharger
  await page.reload();
  await downloadFailed(page);

  // Assert : l'accueil et sa séance, l'échec et « Réessayer » visibles, pas d'enregistrement possible
  await expect(page.locator("#view-home")).toBeVisible();
  await expect(page.locator("#view-first")).toBeHidden();
  await expect(page.locator("#sessions li")).toHaveCount(1);
  await expect(page.getByRole("button", { name: "Réessayer le téléchargement" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Démarrer l'enregistrement" })).toBeDisabled();

  // la séance s'ouvre, son texte se lit, « Copier » copie ce texte
  await page.locator("#sessions li a").click();
  await expect(page.locator("#view-session")).toBeVisible();
  await expect(page.locator("#session-text")).toContainText(MEETING_TEXT);
  await page.getByRole("button", { name: "Copier" }).click();
  await expect(page.locator("#session-feedback")).toHaveText("Texte copié.");
  expect((await outbox(page)).copied).toEqual([MEETING_TEXT]);

  // après la navigation, l'échec et « Réessayer » restent affichés
  await expect(page.locator("#failure")).toContainText("Le téléchargement du modèle s'est interrompu");
  await expect(page.getByRole("button", { name: "Réessayer le téléchargement" })).toBeVisible();
});

test("modèle absent, téléchargement en échec, aucune séance : l'écran de premier lancement reste, avec « Réessayer »", async ({ page }) => {
  // Arrange
  await cutModelDownload(page);

  // Act
  await page.goto(ISOLATED);

  // Assert : rien n'a changé pour une vraie première ouverture
  await downloadFailed(page);
  await expect(page.locator("#view-first")).toBeVisible();
  await expect(page.locator("#view-home")).toBeHidden();
  await expect(page.getByRole("button", { name: "Réessayer le téléchargement" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Démarrer l'enregistrement" })).toBeDisabled();
});
