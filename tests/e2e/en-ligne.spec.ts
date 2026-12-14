// Test de fumée contre le site publié : le seul test qui sort du poste. Il télécharge le vrai modèle depuis
// Hugging Face (308 Mo) et transcrit l'extrait de référence. Lancé à part : npm run test:en-ligne.
import { expect, test } from "@playwright/test";
import { expectChoiceFirst, MAX_WER, references, watchModelStart } from "../support/app.ts";
import { wer } from "../support/wer.ts";

const SITE = process.env.OUI_DIRE_SITE ?? "https://alexmacapple.github.io/oui-dire/";

test("le site publié se charge, télécharge le modèle depuis Hugging Face et transcrit l'extrait de référence @en-ligne", async ({ page }, testInfo) => {
  test.setTimeout(20 * 60_000);
  const modelRequests: string[] = [];
  await watchModelStart(page);
  page.on("request", (request) => { if (/huggingface\.co|hf\.co/.test(new URL(request.url()).hostname)) modelRequests.push(request.url()); });

  // la page d'accueil répond, et le service worker l'isole (GitHub Pages n'envoie pas COOP ni COEP)
  const response = await page.goto(SITE);
  expect(response?.status()).toBe(200);
  // (la page se recharge une fois quand le service worker prend la main : une lecture pendant ce rechargement échoue, on réessaie)
  await expect.poll(() => page.evaluate(() => crossOriginIsolated).catch(() => false), { timeout: 30_000 }).toBe(true);

  // Sur téléphone neuf, le bouton d’enregistrement du HTML initial est inactif et transitoire.
  const choice = page.getByRole("button", { name: "Utiliser dans le navigateur" });
  await expect(choice).toBeVisible();
  expect(modelRequests, "aucun téléchargement avant le choix").toHaveLength(0);
  await page.screenshot({ path: testInfo.outputPath("guide-en-ligne.png"), fullPage: true });
  expect(modelRequests).toHaveLength(0);
  await choice.click();
  await expect(choice).toBeHidden();
  const record = page.getByRole("button", { name: "Démarrer l'enregistrement" });
  await expect(record).toBeEnabled({ timeout: 15 * 60_000 });
  await expect(record).toBeVisible();
  await expectChoiceFirst(page);
  const files = new Set(modelRequests.map((url) => new URL(url)).filter((url) => url.hostname === "huggingface.co").map((url) => url.pathname));
  expect(files.size, "six fichiers distincts du modèle sur Hugging Face").toBeGreaterThanOrEqual(6);
  await page.screenshot({ path: testInfo.outputPath("accueil-en-ligne.png"), fullPage: true });

  // La page de diagnostic doit réutiliser le modèle que l’application vient de charger.
  const downloaded = modelRequests.length;
  await page.goto(`${SITE}diagnostic.html`);
  await expect(page.getByRole("status")).toHaveText("Prêt pour la mesure", { timeout: 15 * 60_000 });
  await expect(page.locator("#diag-source")).toContainText("Hugging Face");
  await expect(page.locator("#diag-engine")).toHaveText("WebAssembly (CPU)");
  await expect(page.locator("#diag-isolated")).toHaveText("oui");
  expect(modelRequests, "aucun second téléchargement dans le diagnostic").toHaveLength(downloaded);

  // l'extrait de référence est transcrit
  await page.getByRole("button", { name: "Lancer la mesure" }).click();
  await expect(page.getByRole("status")).toHaveText("Mesure terminée", { timeout: 5 * 60_000 });
  const text = await page.locator("#diag-text").innerText();
  const rate = wer(references["fr-courte.wav"].text, text);
  console.log(`[${testInfo.project.name}] en ligne (${SITE}) : WER ${(rate * 100).toFixed(1)} %, ${await page.locator("#diag-threads").innerText()} fil(s), ${await page.locator("#diag-time").innerText()}\n  texte : ${text}`);
  console.log(`  modèle : ${modelRequests.length} requêtes vers ${[...new Set(modelRequests.map((url) => new URL(url).hostname))].join(", ")}`);
  await page.screenshot({ path: testInfo.outputPath("diagnostic-en-ligne.png"), fullPage: true });
  expect(rate, `texte transcrit : ${text}`).toBeLessThanOrEqual(MAX_WER);
});
