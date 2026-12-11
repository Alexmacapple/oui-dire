// Ticket #4 : la page de diagnostic, outil du ticket humain #5. Elle affiche l'état du moteur et mesure
// la transcription de l'extrait de référence embarqué.
import { expect, test } from "@playwright/test";
import { expectNoOffsiteRequests, fakeMicDone, forbidOffsiteRequests, ISOLATED, MAX_WER, openReady, references, startRecording, stopRecording, useFakeMic } from "../support/app.ts";
import { wer } from "../support/wer.ts";

// Ce test mesure le réseau : le service worker est bloqué (voir expectNoOffsiteRequests). Le serveur isole la page.
test.use({ serviceWorkers: "block" });

test("la page de diagnostic affiche l'état du moteur et transcrit l'extrait de référence", async ({ page, context }, testInfo) => {
  // Arrange
  const offsite = await forbidOffsiteRequests(context);
  await page.goto(`${ISOLATED}diagnostic.html`);
  await expect(page.getByRole("status")).toHaveText("Prêt pour la mesure", { timeout: 120_000 });

  // Assert : les valeurs que le ticket #5 doit relever
  await expect(page.locator("#diag-isolated")).toHaveText("oui");
  await expect(page.locator("#diag-engine")).toHaveText("WebAssembly (CPU)");
  expect(Number(await page.locator("#diag-threads").innerText())).toBeGreaterThan(1);
  expect(Number(await page.locator("#diag-cores").innerText())).toBeGreaterThan(0);
  await expect(page.locator("#diag-user-agent")).toHaveText(await page.evaluate(() => navigator.userAgent));

  // Act : mesurer
  await page.getByRole("button", { name: "Lancer la mesure" }).click();
  await expect(page.getByRole("status")).toHaveText("Mesure terminée", { timeout: 120_000 });

  // Assert : le texte, le temps et le rapport à la durée de parole
  const text = await page.locator("#diag-text").innerText();
  const rate = wer(references["fr-courte.wav"].text, text);
  const seconds = Number((await page.locator("#diag-time").innerText()).replace(",", ".").replace(/[^\d.]/g, ""));
  const ratio = Number((await page.locator("#diag-ratio").innerText()).replace(",", ".").replace(/[^\d.]/g, ""));
  console.log(`[${testInfo.project.name}] diagnostic : ${seconds} s pour 10,5 s de parole (rapport ${ratio}), WER ${(rate * 100).toFixed(1)} %\n  texte : ${text}`);
  expect(rate, `texte transcrit : ${text}`).toBeLessThanOrEqual(MAX_WER);
  expect(seconds).toBeGreaterThan(0);
  expect(ratio).toBeCloseTo(seconds / references["fr-courte.wav"].seconds, 1);
  await expectNoOffsiteRequests(page, offsite);

  // le résumé à coller dans le ticket reprend les valeurs affichées
  const summary = await page.locator("#diag-summary").inputValue();
  expect(summary).toContain("crossOriginIsolated : oui");
  expect(summary).toContain(text);
});

// Issue #20 : le journal d'essai. Un vrai passage à l'arrière-plan est impossible dans Playwright : la page annonce
// « hidden » puis « visible » comme le ferait le navigateur, et l'audio continue (ce que l'essai sur téléphone vérifie).
// Mutations qui doivent faire échouer ce test : la page de diagnostic n'appelle plus showTrace, ou le rapport recopie
// le texte des énoncés.
test("#20 : la page de diagnostic donne le journal d'essai du dernier enregistrement, sans le texte de la réunion", async ({ page }) => {
  // Arrange : un enregistrement pendant lequel l'app passe 6 s à l'arrière-plan
  const turn = (state: "hidden" | "visible") => page.evaluate((value) => {
    Object.defineProperty(document, "visibilityState", { value, configurable: true });
    document.dispatchEvent(new Event("visibilitychange"));
  }, state);
  await openReady(page, ISOLATED);
  await useFakeMic(page, "fr-courte.wav");
  await startRecording(page);
  await page.waitForTimeout(1000);
  await turn("hidden");
  await page.waitForTimeout(6000); // le départ est écrit aussitôt, puis au moins une tranche de 5 s
  await turn("visible");
  await fakeMicDone(page);
  await page.waitForTimeout(1500);
  const text = await stopRecording(page);
  expect(text.length, "la séance doit avoir du texte, pour vérifier qu'il n'est pas dans le journal").toBeGreaterThan(20);

  // Act
  await page.goto(`${ISOLATED}diagnostic.html`);

  // Assert : le résumé de l'absence, avec au moins une sauvegarde faite pendant, et aucun mot de la séance
  const report = page.locator("#trace-report");
  await expect(report).toHaveValue(/Morceau 1 sur 1/);
  const value = await report.inputValue();
  const absence = value.match(/Absence 1 à [\d:]+ : [\d,]+ s, audio non capté \S+ s, (\d+) sauvegardes?, (\d+) énoncés? transcrits?/);
  expect(absence, `journal : ${value}`).not.toBeNull();
  expect(Number(absence![1]), `journal : ${value}`).toBeGreaterThan(0);
  expect(value).toMatch(/retard du texte au retour \S+ s/);
  expect(value).toMatch(/Événements : .*arrière-plan, .*premier plan/);
  for (const word of text.split(/\s+/).filter((candidate) => candidate.length > 6)) expect(value).not.toContain(word);
});
