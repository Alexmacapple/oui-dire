// La politique de sécurité du contenu (CSP, balise meta de app/index.html et app/diagnostic.html) : une requête vers
// un hôte non autorisé est refusée par le navigateur lui-même, et l'app se charge et enregistre sans aucune violation
// (moteur WebAssembly, worker, worklet audio chargé depuis un blob, réécoute).
// Mutation qui doit faire échouer ce fichier : retirer la balise meta Content-Security-Policy de app/index.html.
import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import { expectReady, ISOLATED, stopRecording, useFakeMic, fakeMicDone, startRecording } from "../support/app.ts";

type Violation = { directive: string; blocked: string };

/** Consigne, dès le chargement, chaque violation de la CSP dans window.cspViolations. */
async function watchViolations(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const seen: { directive: string; blocked: string }[] = [];
    (window as unknown as { cspViolations: typeof seen }).cspViolations = seen;
    document.addEventListener("securitypolicyviolation", (event) => seen.push({ directive: event.effectiveDirective, blocked: event.blockedURI }));
  });
}

const violations = (page: Page): Promise<Violation[]> => page.evaluate(() => (window as unknown as { cspViolations: Violation[] }).cspViolations);

test("B-002 : l'app se charge et enregistre sans violation de CSP ; un fetch vers un hôte non autorisé est refusé", async ({ page }) => {
  // Arrange
  await watchViolations(page);
  await page.goto(ISOLATED);
  await expectReady(page);
  expect(await page.locator('meta[http-equiv="Content-Security-Policy"]').getAttribute("content")).toContain("connect-src 'self' https://huggingface.co https://*.hf.co;");

  // l'enregistrement charge le worklet audio depuis un blob : la CSP doit le laisser passer
  await useFakeMic(page, "fr-courte.wav");
  await startRecording(page);
  await fakeMicDone(page);
  await page.waitForTimeout(1500);
  await stopRecording(page);
  expect(await violations(page), "aucune violation pendant le chargement et l'enregistrement").toEqual([]);

  // Act : une requête vers un hôte que la CSP n'autorise pas
  const outcome = await page.evaluate(() => fetch("https://exemple-non-autorise.invalid/fuite").then(() => "envoyée", () => "refusée"));

  // Assert : refusée, et refusée par la CSP (pas seulement par l'absence de réseau)
  expect(outcome).toBe("refusée");
  // (selon le navigateur, blockedURI donne l'URL entière ou la seule origine)
  await expect.poll(async () => (await violations(page)).map(({ directive, blocked }) => `${directive} ${new URL(blocked).hostname}`))
    .toEqual(["connect-src exemple-non-autorise.invalid"]);
});

test("B-002 : la page de diagnostic porte la même CSP que l'app", async ({ page }) => {
  await page.goto(ISOLATED);
  const app = await page.locator('meta[http-equiv="Content-Security-Policy"]').getAttribute("content");
  await page.goto(`${ISOLATED}diagnostic.html`);
  expect(app).toBeTruthy();
  expect(await page.locator('meta[http-equiv="Content-Security-Policy"]').getAttribute("content")).toBe(app);
});
