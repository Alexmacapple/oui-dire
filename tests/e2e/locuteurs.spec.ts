// Ticket #13 : identification des locuteurs, livrée masquée derrière un drapeau (?locuteurs=1 l'allume).
import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import { engine, expectReady, fakeMicDone, ISOLATED, openReady, outbox, putStoredSession, putStoredSlice, startRecording, stopRecording, storedSessions, useFakeMic, watchOutbox } from "../support/app.ts";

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

// page.on("request") ne voit pas, sous WebKit, une requête servie par le service worker (voice-model.json est dans
// son cache) : sans service worker, toute demande du modèle de voix passe sous les yeux du test.
test.describe("drapeau inactif", () => {
  test.use({ serviceWorkers: "block" });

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
    // la page À propos garde l'attribution de WeSpeaker, sans décrire la fonction
    await page.getByRole("link", { name: "À propos et mentions" }).click();
    await expect(page.locator("#view-about")).toBeVisible();
    await expect(page.locator("#credits")).toContainText("Projet WeSpeaker, licence CC BY 4.0");
    expect(await page.locator("body").innerText()).not.toMatch(/locuteur|voix/i);
    expect(voiceRequests).toEqual([]);
  });
});

test("drapeau actif : la page À propos décrit la fonction en plus de l'attribution", async ({ page }) => {
  await page.goto(`${ISOLATED}?locuteurs=1#a-propos`);
  await expectReady(page);
  await expect(page.locator("#credits")).toContainText(/WeSpeaker\s*Projet WeSpeaker, licence CC BY 4\.0\. Un modèle qui distingue les voix, pour l'identification des locuteurs/);
});

/** Une séance qui garde 10 s d'audio (du silence), entièrement transcrite : on peut en distinguer les voix. */
const withAudio = (id: string, state: "interrupted" | "done") => ({
  schema: 1, id, createdAt: at(id === "coupee" ? 10 : 11, 0), language: "fr", speakers: false, speakerNames: {},
  pieces: [{ id: "a", startedAt: at(10, 0), endedAt: at(10, 1), state, savedSeconds: 10, slices: 1, audioDeleted: false, transcribedSeconds: 10,
    segments: [{ start: 0, end: 3, text: "Bonjour à tous." }, { start: 3.2, end: 6, text: "Bonjour." }] }],
});

// page.route doit retenir le modèle de voix : sous WebKit, une requête servie par le service worker lui échappe
test.describe("modèle de voix retenu", () => {
  test.use({ serviceWorkers: "block" });

test("pendant l'identification : pas de reprise de cette séance, et une autre séance n'en porte aucune trace", async ({ page }) => {
  test.setTimeout(180_000);
  // Arrange : le calcul reste bloqué au chargement du modèle de voix tant que le test ne le libère pas
  let release!: () => void;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  await page.route("**/assets/voice-model.json", async (route) => {
    await gate;
    await route.continue();
  });
  await openReady(page, ISOLATED);
  for (const id of ["coupee", "autre"]) {
    await putStoredSession(page, withAudio(id, id === "coupee" ? "interrupted" : "done"));
    await putStoredSlice(page, id, "a", 0, 10);
  }
  await page.goto(`${ISOLATED}?locuteurs=1#seance/coupee`);
  await page.reload();
  await expectReady(page);
  const resume = page.locator("#view-session").getByRole("button", { name: "Reprendre l'enregistrement" });
  const identify = page.getByRole("button", { name: "Identifier les locuteurs" });
  await expect(resume).toBeEnabled();

  // Act : l'identification démarre au clavier
  await identify.focus();
  await identify.press("Enter");

  // Assert : la reprise est bloquée tant que les voix de cette séance sont écoutées
  await expect(page.locator("#speakers-work")).toBeVisible();
  await expect(resume).toBeDisabled();
  await expect(identify).toBeDisabled();

  // une autre séance ouverte pendant le calcul : ni barre, ni bouton désactivé à cause de la première
  await page.evaluate(() => { location.hash = "#seance/autre"; });
  await expect(page.locator("#session-text")).toContainText("Bonjour à tous.");
  await expect(page.locator("#speakers-work")).toBeHidden();
  await expect(identify).toBeEnabled();
  await identify.click();
  await expect(page.locator("#speakers-status")).toHaveText("Les voix d'une autre séance sont en cours d'identification. Réessayez quand elle sera finie.");

  // retour à la séance en calcul : la barre et le blocage de la reprise y sont toujours
  await page.evaluate(() => { location.hash = "#seance/coupee"; });
  await expect(resume).toBeVisible();
  await expect(page.locator("#speakers-work")).toBeVisible();
  await expect(resume).toBeDisabled();

  // fin du calcul : la reprise revient
  release();
  await expect(page.getByRole("button", { name: "Ne plus afficher les locuteurs" })).toBeVisible({ timeout: 150_000 });
  await expect(page.locator("#speakers-work")).toBeHidden();
  await expect(resume).toBeEnabled();
  const other = (await storedSessions(page)).find((session) => session.id === "autre")!;
  expect(other.speakers, "l'autre séance n'a pas été étiquetée").toBe(false);
});
});

test("fin de l'identification lancée au clavier : le focus passe au bouton qui remplace « Identifier »", async ({ page }) => {
  test.setTimeout(180_000);
  await openReady(page, ISOLATED);
  await putStoredSession(page, withAudio("autre", "done"));
  await putStoredSlice(page, "autre", "a", 0, 10);
  await page.goto(`${ISOLATED}?locuteurs=1#seance/autre`);
  await page.reload();
  await expectReady(page);
  const identify = page.getByRole("button", { name: "Identifier les locuteurs" });
  await identify.focus();
  await identify.press("Enter");
  await expect(page.getByRole("button", { name: "Ne plus afficher les locuteurs" })).toBeVisible({ timeout: 150_000 });
  await expect(identify).toBeHidden();
  await expect(page.locator("#speakers-off")).toBeFocused();
});

test("« Ne plus afficher les locuteurs » au clavier : le focus ne se perd pas quand le bouton disparaît", async ({ page }) => {
  await openLabelled(page, "?locuteurs=1");
  const off = page.getByRole("button", { name: "Ne plus afficher les locuteurs" });
  await off.focus();
  await off.press("Enter");
  await expect(off).toBeHidden();
  // l'audio de cette séance est supprimé : « Identifier » est désactivé, le focus va au message d'état
  await expect(page.locator("#speakers-status")).toBeFocused();
  await expect(page.locator("#speakers-status")).toHaveText("Les locuteurs ne sont plus affichés.");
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
  expect(speakerOf("Noël"), "« Noël » est bien transcrit et porte un locuteur").toBeDefined();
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
