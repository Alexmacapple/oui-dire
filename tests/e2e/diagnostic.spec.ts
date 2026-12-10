// Ticket #4 : la page de diagnostic, outil du ticket humain #5. Elle affiche l'état du moteur et mesure
// la transcription de l'extrait de référence embarqué.
import { expect, test } from "@playwright/test";
import { expectNoOffsiteRequests, forbidOffsiteRequests, ISOLATED, MAX_WER, references } from "../support/app.ts";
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
