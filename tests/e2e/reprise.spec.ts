// Ticket #8 : coupure en cours d'enregistrement, rattrapage de l'arriéré, reprise dans la même séance.
import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import { dictate, expectReady, fakeMicDone, ISOLATED, MAX_WER, openReady, PLAIN, references, slowEngine, startRecording, stopRecording, storedAudioSeconds, storedSessions, storedSliceCount, useFakeMic } from "../support/app.ts";
import { wer } from "../support/wer.ts";

const ONE_VOICE = "fr-une-voix.wav";
const TWO_VOICES = "fr-deux-voix.wav";
const SHORT = "fr-courte.wav";

const storedText = async (page: Page) => (await storedSessions(page))[0]?.pieces.flatMap((piece) => piece.segments.map((segment) => segment.text)).join(" ") ?? "";
/** Les secondes écoutées, lues sur le minuteur de l'écran d'enregistrement. */
const clockSeconds = async (page: Page) => (await page.locator("#clock").innerText()).split(":").map(Number).reduce((total, part) => total * 60 + part, 0);

/** Enregistre le fichier jusqu'au bout, attend que son texte soit dans le stockage, puis recharge brutalement la page. */
async function recordThenCrash(page: Page, file: string): Promise<{ heard: number; savedText: string }> {
  await useFakeMic(page, file);
  await startRecording(page);
  await fakeMicDone(page);
  await expect.poll(() => storedText(page), { timeout: 30_000, message: "le texte dicté doit atteindre le stockage" }).toMatch(/\p{L}{3,}.*[.!?]$/u);
  const written = await storedSliceCount(page);
  await expect.poll(() => storedSliceCount(page)).toBeGreaterThan(written);
  const heard = await clockSeconds(page);
  const savedText = await storedText(page);
  await page.reload(); // coupure : ni arrêt, ni fin de transcription
  await expectReady(page);
  return { heard, savedText };
}

test("un rechargement brutal laisse une séance interrompue, lisible jusqu'à la dernière sauvegarde, à 5 secondes près", async ({ page }, testInfo) => {
  // Arrange et Act
  await openReady(page, ISOLATED);
  const { heard, savedText } = await recordThenCrash(page, ONE_VOICE);

  // Assert : la séance est listée « Interrompue », son texte sauvegardé se lit
  const item = page.locator("#sessions li");
  await expect(item).toHaveCount(1);
  await expect(item.locator(".state")).toHaveText("Interrompue");
  await item.getByRole("link").click();
  await expect(page.locator("#session-notice")).toContainText("Séance interrompue à");
  const text = (await page.locator("#session-text").innerText()).replace(/\s+/g, " ");
  expect(text).toContain(savedText.replace(/\s+/g, " ").trim());
  expect(wer(references[ONE_VOICE].text, text), `texte après la coupure : ${text}`).toBeLessThanOrEqual(MAX_WER);

  // la perte : ce qui avait été écouté au moment de la coupure, moins ce qui est dans le stockage
  const [stored] = await storedSessions(page);
  expect(stored.pieces.map((piece) => piece.state)).toEqual(["interrupted"]);
  const lost = heard - stored.pieces[0].savedSeconds;
  console.log(`[${testInfo.project.name}] coupure à ${heard} s écoutées, ${stored.pieces[0].savedSeconds.toFixed(1)} s sauvegardées : ${lost.toFixed(1)} s perdues`);
  testInfo.annotations.push({ type: "perte à la coupure", description: `${lost.toFixed(1)} s` });
  expect(lost, "au plus une tranche de 5 secondes (le minuteur est lu à la seconde entière)").toBeLessThanOrEqual(5);
});

test("l'arriéré non transcrit au moment de la coupure est transcrit à la réouverture, avant la proposition de reprise", async ({ page }, testInfo) => {
  // Arrange : un moteur ralenti, pour que la coupure tombe avec de l'audio sauvegardé mais pas encore transcrit
  await openReady(page, ISOLATED);
  await slowEngine(page, 6_000);
  await useFakeMic(page, TWO_VOICES);
  await startRecording(page);
  await fakeMicDone(page);
  await expect.poll(async () => (await storedSessions(page))[0].pieces[0].savedSeconds, { timeout: 30_000 }).toBeGreaterThan(references[TWO_VOICES].seconds + 1);
  const [before] = await storedSessions(page);
  const backlog = before.pieces[0].savedSeconds - before.pieces[0].transcribedSeconds;
  const textBefore = await storedText(page);
  expect(backlog, "de l'audio sauvegardé n'est pas encore transcrit").toBeGreaterThan(10);
  expect(wer(references[TWO_VOICES].text, textBefore), "le texte sauvegardé est très incomplet").toBeGreaterThan(0.3);

  // Act : couper, rouvrir, ouvrir la séance en notant le texte affiché au moment où la reprise est proposée
  await page.reload();
  await expectReady(page);
  await page.evaluate(() => {
    const resume = document.getElementById("resume")!;
    const note = () => {
      const seen = window as unknown as { textWhenResumeOffered?: string };
      if (!resume.hidden && seen.textWhenResumeOffered === undefined) seen.textWhenResumeOffered = document.getElementById("session-text")!.innerText;
    };
    new MutationObserver(note).observe(document.getElementById("view-session")!, { attributes: true, childList: true, subtree: true });
  });
  await page.locator("#sessions li").getByRole("link").click();

  // Assert : la reprise n'est proposée qu'une fois le texte complété
  await expect(page.locator("#view-session").getByRole("button", { name: "Reprendre l'enregistrement" })).toBeVisible({ timeout: 120_000 });
  const whenOffered = await page.evaluate(() => (window as unknown as { textWhenResumeOffered?: string }).textWhenResumeOffered ?? "");
  const rate = wer(references[TWO_VOICES].text, whenOffered);
  console.log(`[${testInfo.project.name}] arriéré de ${backlog.toFixed(1)} s à la coupure : ${textBefore.length} caractères sauvegardés, ${whenOffered.length} au moment de proposer la reprise, WER ${(rate * 100).toFixed(1)} %`);
  expect(rate, `texte au moment où la reprise est proposée : ${whenOffered}`).toBeLessThanOrEqual(MAX_WER);
  const [after] = await storedSessions(page);
  expect(after.pieces[0].transcribedSeconds).toBe(after.pieces[0].savedSeconds);
  expect(after.pieces[0].state).toBe("interrupted");
});

test("la reprise ajoute un morceau à la même séance, et le texte enchaîne les morceaux avec un repère de coupure", async ({ page }) => {
  // Arrange : une séance interrompue
  await openReady(page, ISOLATED);
  await recordThenCrash(page, ONE_VOICE);
  await page.locator("#sessions li").getByRole("link").click();

  // Act : reprendre, dicter la suite, arrêter
  await useFakeMic(page, SHORT);
  await page.locator("#view-session").getByRole("button", { name: "Reprendre l'enregistrement" }).click();
  await expect(page.locator("#recording-band")).toBeVisible();
  await fakeMicDone(page);
  await page.waitForTimeout(1500);
  await stopRecording(page);

  // Assert : une seule séance, deux morceaux, un repère entre les deux textes
  const stored = await storedSessions(page);
  expect(stored).toHaveLength(1);
  expect(stored[0].pieces.map((piece) => piece.state)).toEqual(["interrupted", "done"]);
  const paragraphs = await page.locator("#session-text p").evaluateAll((nodes) => nodes.map((node) => ({ isBreak: node.classList.contains("break"), text: (node as HTMLElement).innerText })));
  const breakAt = paragraphs.findIndex((paragraph) => paragraph.isBreak);
  expect(paragraphs.filter((paragraph) => paragraph.isBreak)).toHaveLength(1);
  expect(paragraphs[breakAt].text).toMatch(/^Coupure de \d{1,2} h \d{2} à \d{1,2} h \d{2}$/);
  const firstPart = paragraphs.slice(0, breakAt).map((paragraph) => paragraph.text).join(" ");
  const secondPart = paragraphs.slice(breakAt + 1).map((paragraph) => paragraph.text).join(" ");
  expect(wer(references[ONE_VOICE].text, firstPart), `avant la coupure : ${firstPart}`).toBeLessThanOrEqual(MAX_WER);
  expect(wer(references[SHORT].text, secondPart), `après la coupure : ${secondPart}`).toBeLessThanOrEqual(MAX_WER);

  // la séance est terminée : elle ne se reprend plus, et la liste n'en compte qu'une
  await expect(page.locator("#view-session").getByRole("button", { name: "Reprendre l'enregistrement" })).toBeHidden();
  await expect(page.locator("#session-notice")).toBeHidden();
  await page.getByRole("link", { name: "Séances" }).click();
  await expect(page.locator("#sessions li")).toHaveCount(1);
  await expect(page.locator("#sessions li .state")).toHaveCount(0);
});

test("hors connexion, une prise coupée puis reprise conserve ses deux morceaux après réouverture", async ({ page, context }) => {
  await openReady(page, PLAIN);
  await context.setOffline(true);
  expect(await page.evaluate(() => fetch("/__test/journal").then(() => true, () => false))).toBe(false);
  await recordThenCrash(page, SHORT);
  const [cut] = await storedSessions(page);
  const slices = await storedSliceCount(page);
  expect(slices).toBeGreaterThan(0);

  await useFakeMic(page, ONE_VOICE);
  await page.locator("#resume-offer-button").click();
  await fakeMicDone(page);
  await stopRecording(page);
  const [finished] = await storedSessions(page);
  await page.reload();
  await expectReady(page);
  const sessions = await storedSessions(page);
  expect(sessions).toHaveLength(1);
  expect(sessions[0].id).toBe(cut.id);
  expect(sessions[0].pieces).toEqual(finished.pieces);
  expect(sessions[0].pieces.map((piece) => piece.state)).toEqual(["interrupted", "done"]);
  const pieces = sessions[0].pieces;
  expect(pieces[0].slices).toBe(slices);
  expect(pieces[1].slices).toBeGreaterThan(0);
  expect(await storedSliceCount(page)).toBe(pieces[0].slices + pieces[1].slices);
  expect(await storedAudioSeconds(page, cut.id)).toBeCloseTo(pieces[0].savedSeconds + pieces[1].savedSeconds, 2);
  for (const [index, piece] of pieces.entries()) {
    const text = piece.segments.map((segment) => segment.text).join(" ");
    expect(wer(references[index === 0 ? SHORT : ONE_VOICE].text, text)).toBeLessThanOrEqual(MAX_WER);
  }
});

test("#28 : après une coupure, l'accueil propose de reprendre en un geste, dans la même séance", async ({ page }) => {
  // Arrange : une coupure récente, comme le rechargement imposé par l'économiseur d'énergie d'Android ; la page
  // rechargée s'ouvre sur l'accueil
  await openReady(page, ISOLATED);
  await recordThenCrash(page, ONE_VOICE);
  const [cut] = await storedSessions(page);
  const offer = page.locator("#resume-offer");
  await expect(offer).toBeVisible();
  await expect(page.locator("#resume-offer-text")).toHaveText(/^La séance de \d{1,2} h \d{2} a été coupée à \d{1,2} h \d{2}\. Ce qui a été enregistré est conservé\.$/);

  // Act : un seul geste, depuis l'accueil
  await useFakeMic(page, SHORT);
  await offer.getByRole("button", { name: "Reprendre l'enregistrement" }).click();
  await expect(page.locator("#recording-band")).toBeVisible();
  await fakeMicDone(page);
  await page.waitForTimeout(1500);
  await stopRecording(page);

  // Assert : la même séance a un second morceau, et l'accueil ne propose plus rien
  const stored = await storedSessions(page);
  expect(stored).toHaveLength(1);
  expect(stored[0].id).toBe(cut.id);
  expect(stored[0].pieces.map((piece) => piece.state)).toEqual(["interrupted", "done"]);
  await page.getByRole("link", { name: "Séances" }).click();
  await expect(page.locator("#sessions li")).toHaveCount(1);
  await expect(offer).toBeHidden();
});

test("#28 : avec de l'audio à transcrire au rechargement, le bloc de reprise est là d'emblée, grisé, puis s'active et l'annonce", async ({ page }) => {
  // Arrange : un moteur ralenti, pour que le rechargement tombe avec de l'audio sauvegardé mais pas encore transcrit,
  // comme quand l'économiseur d'énergie recharge l'app pendant une réunion
  await openReady(page, ISOLATED);
  await slowEngine(page, 6_000);
  await useFakeMic(page, TWO_VOICES);
  await startRecording(page);
  await fakeMicDone(page);
  await expect.poll(async () => (await storedSessions(page))[0].pieces[0].savedSeconds, { timeout: 30_000 }).toBeGreaterThan(references[TWO_VOICES].seconds + 1);
  const [before] = await storedSessions(page);
  expect(before.pieces[0].savedSeconds - before.pieces[0].transcribedSeconds, "de l'audio sauvegardé n'est pas encore transcrit").toBeGreaterThan(10);
  // chaque état du bloc, noté dès le début de la page rechargée
  await page.addInitScript(() => {
    const seen: { visible: boolean; disabled: boolean }[] = [];
    (window as unknown as { offerStates: typeof seen }).offerStates = seen;
    const note = () => {
      const block = document.getElementById("resume-offer");
      const button = document.getElementById("resume-offer-button") as HTMLButtonElement | null;
      if (!block || !button) return;
      const state = { visible: !block.hidden, disabled: button.disabled };
      const last = seen.at(-1);
      if (!last || last.visible !== state.visible || last.disabled !== state.disabled) seen.push(state);
    };
    document.addEventListener("DOMContentLoaded", () => {
      note();
      new MutationObserver(note).observe(document.body, { attributes: true, subtree: true, attributeFilter: ["hidden", "disabled"] });
    });
  });

  // Act
  await page.reload();
  const button = page.locator("#resume-offer").getByRole("button", { name: "Reprendre l'enregistrement" });
  await expect(button).toBeEnabled({ timeout: 120_000 });

  // Assert : visible et grisé avant d'être possible, jamais masqué entre-temps (rien ne bouge sous le doigt)
  const states = await page.evaluate(() => (window as unknown as { offerStates: { visible: boolean; disabled: boolean }[] }).offerStates);
  const shown = states.findIndex((state) => state.visible);
  expect(states[shown], `états du bloc : ${JSON.stringify(states)}`).toEqual({ visible: true, disabled: true });
  expect(states.slice(shown).every((state) => state.visible), `états du bloc : ${JSON.stringify(states)}`).toBe(true);
  expect(states.at(-1)).toEqual({ visible: true, disabled: false });
  // la reprise n'est proposée qu'avec l'audio entièrement transcrit (T-03), et ce moment est annoncé
  const [after] = await storedSessions(page);
  expect(after.pieces[0].transcribedSeconds).toBeGreaterThanOrEqual(after.pieces[0].savedSeconds - 0.5);
  await expect(page.locator("#resume-offer-text")).not.toContainText("La reprise sera proposée");
  await expect(page.locator("#announcer")).toHaveText("La reprise de l'enregistrement est possible depuis l'accueil.");
  // grisé, le bouton doit se voir grisé : un bouton qui a l'air actif et ne répond pas trompe
  const look = () => button.evaluate((node) => getComputedStyle(node).backgroundColor);
  const enabledLook = await look();
  await button.evaluate((node) => { (node as HTMLButtonElement).disabled = true; });
  expect(await look(), "fond du bouton grisé").not.toBe(enabledLook);
});

test("un second onglet ouvert pendant un enregistrement ne marque pas la séance interrompue", async ({ page, context }) => {
  // Arrange : le premier onglet enregistre
  await openReady(page, ISOLATED);
  await useFakeMic(page, ONE_VOICE);
  await startRecording(page);
  await expect.poll(() => storedSessions(page)).toHaveLength(1);

  // Act : un second onglet s'ouvre, charge le modèle, affiche la liste et la séance
  const second = await context.newPage();
  await openReady(second, ISOLATED);
  const item = second.locator("#sessions li");
  await expect(item).toHaveCount(1);
  await expect(item.locator(".state")).toHaveText("En cours");
  await item.getByRole("link").click();
  await expect(second.locator("#view-session")).toBeVisible();

  // Assert : la séance est toujours « en cours », sans proposition de reprise, et le premier onglet enregistre toujours
  expect((await storedSessions(second))[0].pieces.map((piece) => piece.state)).toEqual(["recording"]);
  await expect(second.locator("#view-session").getByRole("button", { name: "Reprendre l'enregistrement" })).toBeHidden();
  await expect(second.locator("#session-notice")).toContainText("en cours d'enregistrement dans un autre onglet");
  await expect(page.locator("#recording-band")).toBeVisible();
  await stopRecording(page);
  expect((await storedSessions(page))[0].pieces.map((piece) => piece.state)).toEqual(["done"]);
});

test("une séance terminée ne propose pas de reprise", async ({ page }) => {
  await openReady(page, ISOLATED);
  await useFakeMic(page, SHORT);
  await dictate(page);

  await expect(page.locator("#view-session")).toBeVisible();
  await expect(page.locator("#view-session").getByRole("button", { name: "Reprendre l'enregistrement" })).toBeHidden();
  await page.reload();
  await expectReady(page);
  await expect(page.locator("#view-session")).toBeVisible();
  await expect(page.locator("#session-text")).toContainText(/\p{L}{3,}/u);
  await expect(page.locator("#view-session").getByRole("button", { name: "Reprendre l'enregistrement" })).toBeHidden();
});
