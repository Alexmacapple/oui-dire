// Ticket #13 : identification des locuteurs, livrée masquée derrière un drapeau (?locuteurs=1 l'allume).
import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import { engine, expectReady, fakeMicDone, ISOLATED, openReady, outbox, putStoredSession, startRecording, stopRecording, storedSessions, useFakeMic, watchOutbox } from "../support/app.ts";

const at = (hours: number, minutes: number) => new Date(2026, 11, 9, hours, minutes).getTime();
const spaces = (text: string) => text.replaceAll(" ", " ");

/** Une séance dont les voix ont déjà été distinguées : deux locuteurs qui alternent. */
const LABELLED = {
  schema: 1, id: "reunion", createdAt: at(14, 2), language: "fr", speakers: true, speakerNames: {},
  pieces: [
    { id: "a", startedAt: at(14, 2), endedAt: at(14, 21), state: "done", savedSeconds: 1140, slices: 0, audioDeleted: true, transcribedSeconds: 1140,
      segments: [
        { start: 0, end: 3, text: "Bonjour à tous.", speaker: 1 },
        { start: 3.2, end: 6, text: "Bonjour.", speaker: 2 },
        { start: 6.3, end: 9, text: "Premier point : le calendrier.", speaker: 1 },
        { start: 9.2, end: 12, text: "Je propose mardi.", speaker: 2 },
      ] },
  ],
};

async function openLabelled(page: Page, flag: "" | "?locuteurs=1"): Promise<void> {
  await openReady(page, ISOLATED);
  await putStoredSession(page, LABELLED);
  await page.goto(`${ISOLATED}${flag}#seance/reunion`);
  await page.reload();
  await expectReady(page);
  await expect(page.locator("#session-text")).toContainText("Je propose mardi.");
}

test("drapeau inactif : aucune trace de la fonction dans l'interface, même pour une séance déjà étiquetée", async ({ page }) => {
  // Arrange : le modèle de voix ne doit pas être demandé
  const voiceRequests: string[] = [];
  page.on("request", (request) => {
    if (/wespeaker|voice-model/i.test(request.url())) voiceRequests.push(request.url());
  });
  await watchOutbox(page, { share: true });

  // Act
  await openLabelled(page, "");

  // Assert : l'écran de la séance, l'accueil et les réglages ne disent rien des locuteurs
  await expect(page.locator("#speakers")).toBeHidden();
  expect(await page.locator("body").innerText()).not.toMatch(/locuteur|voix/i);
  await expect(page.locator("#session-text p")).toHaveText(["Bonjour à tous. Bonjour. Premier point : le calendrier. Je propose mardi."]);
  await page.getByRole("button", { name: "Copier" }).click();
  await page.getByRole("button", { name: "Partager le texte" }).click();
  const sent = await outbox(page);
  expect(sent.copied).toEqual(["Bonjour à tous. Bonjour. Premier point : le calendrier. Je propose mardi."]);
  expect(sent.shared.map((share) => share.text)).toEqual(sent.copied);
  await page.getByRole("link", { name: "Séances" }).click();
  await expect(page.locator("#view-home")).toBeVisible();
  expect(await page.locator("body").innerText()).not.toMatch(/locuteur|voix/i);
  await page.getByRole("link", { name: "Réglages" }).click();
  await expect(page.locator("#view-settings")).toBeVisible();
  expect(await page.locator("body").innerText()).not.toMatch(/locuteur|voix/i);
  expect(voiceRequests).toEqual([]);
});

test("drapeau actif : désactivée par défaut, puis deux locuteurs distincts sont étiquetés sur l'audio à deux voix", async ({ page }, testInfo) => {
  test.setTimeout(420_000);
  // Arrange : une séance enregistrée avec le fichier de référence à deux voix (homme, femme, homme, femme)
  await page.goto(`${ISOLATED}?locuteurs=1`);
  await expectReady(page);
  await useFakeMic(page, "fr-deux-voix.wav");
  await startRecording(page);
  await fakeMicDone(page);
  await page.waitForTimeout(1500);
  await stopRecording(page);

  // désactivée par défaut : rien n'est étiqueté, l'option est proposée, l'attribution est affichée
  const [before] = await storedSessions(page);
  expect(before.speakers).toBe(false);
  expect(before.pieces.flatMap((piece) => piece.segments).every((segment) => segment.speaker === undefined)).toBe(true);
  expect(spaces(await page.locator("#session-text").innerText())).not.toMatch(/Locuteur \d/);
  await expect(page.locator("#speakers")).toBeVisible();
  await expect(page.locator("#speakers-credit")).toBeVisible();
  await expect(page.locator("#speakers-credit")).toContainText("modèle WeSpeaker ResNet34 du projet WeSpeaker, sous licence CC BY 4.0");

  // Act
  await page.getByRole("button", { name: "Identifier les locuteurs" }).click();
  await expect(page.getByRole("button", { name: "Ne plus afficher les locuteurs" })).toBeVisible({ timeout: 300_000 });

  // Assert : chaque énoncé a un locuteur ; l'homme du début et la femme qui suit sont distingués
  const [after] = await storedSessions(page);
  const segments = after.pieces.flatMap((piece) => piece.segments).filter((segment) => segment.text.trim());
  console.log(`[${testInfo.project.name}] locuteurs : ${segments.map((segment) => `${segment.start.toFixed(1)}-${segment.end.toFixed(1)} s L${segment.speaker} « ${segment.text.trim().slice(0, 28)} »`).join(" | ")}`);
  expect(after.speakers).toBe(true);
  expect(segments.every((segment) => Number.isInteger(segment.speaker))).toBe(true);
  const distinct = new Set(segments.map((segment) => segment.speaker));
  expect(distinct.size, "au moins deux voix, au plus quatre (voir LICENCES.md)").toBeGreaterThanOrEqual(2);
  expect(distinct.size).toBeLessThanOrEqual(4);
  const speakerOf = (word: string) => segments.find((segment) => segment.text.includes(word))?.speaker;
  expect(speakerOf("Espagnols"), "l'homme du premier extrait").toBe(1);
  expect(speakerOf("Noël"), "la femme du deuxième extrait").not.toBe(speakerOf("Espagnols"));
  // à l'écran : le texte est découpé et chaque paragraphe nomme sa voix
  const paragraphs = (await page.locator("#session-text p").allInnerTexts()).map(spaces);
  expect(paragraphs.length).toBeGreaterThanOrEqual(2);
  expect(paragraphs[0]).toMatch(/^Locuteur 1 : .*Espagnols/);
  expect(paragraphs.every((paragraph) => /^Locuteur \d : \S/.test(paragraph)), paragraphs.join(" / ")).toBe(true);
  await expect(page.locator("#speakers-status")).toHaveText(`${distinct.size} voix distinguées.`);
  await expect(page.getByLabel("Nom du locuteur 1")).toBeVisible();
  await expect(page.getByLabel("Nom du locuteur 2")).toBeVisible();

  // le modèle de parole est resté sur l'appareil : charger le modèle de voix ne l'a pas délogé
  await page.reload();
  await expectReady(page);
  expect((await engine(page)).source).not.toBe("network");
  expect(spaces(await page.locator("#session-text p").first().innerText())).toMatch(/^Locuteur 1 : /);
});

test("le renommage d'un locuteur se répercute dans tout le texte, la copie et le partage", async ({ page }) => {
  // Arrange
  await watchOutbox(page, { share: true });
  await openLabelled(page, "?locuteurs=1");
  expect((await page.locator("#session-text p").allInnerTexts()).map(spaces)).toEqual([
    "Locuteur 1 : Bonjour à tous.", "Locuteur 2 : Bonjour.", "Locuteur 1 : Premier point : le calendrier.", "Locuteur 2 : Je propose mardi.",
  ]);

  // Act
  await page.getByLabel("Nom du locuteur 2").fill("Camille");
  await page.getByLabel("Nom du locuteur 2").press("Tab");

  // Assert : partout dans le texte, puis dans la copie et le partage
  const renamed = ["Locuteur 1 : Bonjour à tous.", "Camille : Bonjour.", "Locuteur 1 : Premier point : le calendrier.", "Camille : Je propose mardi."];
  await expect(page.locator("#speakers-status")).toContainText("s'appelle maintenant « Camille »");
  expect((await page.locator("#session-text p").allInnerTexts()).map(spaces)).toEqual(renamed);
  await page.getByRole("button", { name: "Copier" }).click();
  await page.getByRole("button", { name: "Partager le texte" }).click();
  const sent = await outbox(page);
  expect(sent.copied.map(spaces)).toEqual([renamed.join("\n\n")]);
  expect(sent.shared.map((share) => spaces(share.text ?? ""))).toEqual([renamed.join("\n\n")]);
  // le nom est dans la fiche, et tient au rechargement
  expect((await storedSessions(page))[0].speakerNames).toEqual({ 2: "Camille" });
  await page.reload();
  await expectReady(page);
  expect((await page.locator("#session-text p").allInnerTexts()).map(spaces)).toEqual(renamed);
  await expect(page.getByLabel("Nom du locuteur 2")).toHaveValue("Camille");

  // « Ne plus afficher les locuteurs » rend le texte d'origine
  await page.getByRole("button", { name: "Ne plus afficher les locuteurs" }).click();
  await expect(page.locator("#session-text p")).toHaveText(["Bonjour à tous. Bonjour. Premier point : le calendrier. Je propose mardi."]);
  await expect(page.getByRole("button", { name: "Identifier les locuteurs" })).toBeDisabled(); // l'audio de cette séance est supprimé
});
