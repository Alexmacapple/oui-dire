// Ticket #6 : fonctionnement hors connexion, mise à jour de l'app sans retélécharger le modèle, installation.
// L'app est servie sans en-têtes, comme sur GitHub Pages : le service worker l'isole et la garde en cache.
import { expect, test } from "@playwright/test";
import { dictate, expectNoOffsiteRequests, forbidOffsiteRequests, MAX_WER, openReady, PLAIN, publishAppVersion, references, serverJournal, useFakeMic } from "../support/app.ts";
import { wer } from "../support/wer.ts";

const AUDIO = "fr-courte.wav";
const APP_CACHE = /^oui-dire-app-/;

const appCaches = (page: import("@playwright/test").Page) => page.evaluate(async () => (await caches.keys()).filter((name) => name.startsWith("oui-dire-app-")));

test.afterEach(async ({ request }) => {
  await publishAppVersion(request, "");
});

test("après un premier chargement, réseau coupé, l'app s'ouvre et transcrit le faux micro", async ({ page, context, request }, testInfo) => {
  // Arrange : un premier chargement avec réseau, puis plus de réseau
  await openReady(page, PLAIN);
  await context.setOffline(true);
  expect(await page.evaluate(() => fetch("/__test/journal").then(() => "joint", () => "injoignable")), "le réseau doit être réellement coupé").toBe("injoignable");
  const before = (await serverJournal(request)).length;

  // Act : rouvrir l'app sans réseau, puis dicter
  await page.reload();
  await expect(page.getByRole("status")).toHaveText("Prêt", { timeout: 120_000 });
  await useFakeMic(page, AUDIO); // le rechargement a effacé le faux micro
  const text = await dictate(page);

  // Assert : le texte attendu, sans qu'aucune requête n'ait atteint le serveur
  const rate = wer(references[AUDIO].text, text);
  console.log(`[${testInfo.project.name}] hors connexion : WER ${(rate * 100).toFixed(1)} %\n  texte : ${text}`);
  expect(rate, `texte transcrit : ${text}`).toBeLessThanOrEqual(MAX_WER);
  expect(await page.evaluate(() => crossOriginIsolated), "l'app reste isolée hors connexion").toBe(true);
  // Seule exception admise : au rechargement, le navigateur regarde si sw.js a changé. Chromium laisse passer
  // cette vérification malgré le mode hors connexion émulé, qui ne s'applique qu'à la page ; elle ne vient pas de l'app.
  const served = (await serverJournal(request)).slice(before).filter((entry) => !entry.path.endsWith("/sw.js"));
  expect(served, "requêtes reçues par le serveur, réseau coupé").toEqual([]);
});

test("avec réseau, une transcription ne fait aucune requête", async ({ page, context, request, browserName }, testInfo) => {
  // Arrange : l'app chargée et en cache, le fichier du faux micro déjà lu
  const offsite = await forbidOffsiteRequests(context);
  await openReady(page, PLAIN);
  await useFakeMic(page, AUDIO);
  const before = (await serverJournal(request)).length;

  // Act
  const text = await dictate(page);

  // Assert : rien n'a atteint le serveur local pendant la dictée, et rien n'est sorti du poste
  expect(wer(references[AUDIO].text, text), `texte transcrit : ${text}`).toBeLessThanOrEqual(MAX_WER);
  expect((await serverJournal(request)).slice(before), "requêtes reçues par le serveur pendant la dictée").toEqual([]);
  // Dans WebKit, l'interception de Playwright ne voit pas une page contrôlée par un service worker : le garde
  // hors site n'y prouve rien, il n'est donc affirmé que dans Chromium, témoin compris.
  if (browserName === "chromium") await expectNoOffsiteRequests(page, offsite);
  else testInfo.annotations.push({ type: "non vérifié", description: "requêtes hors site invisibles pour Playwright dans WebKit sous service worker" });
});

test("une mise à jour de l'app remplace son cache sans retélécharger le modèle", async ({ page, request }) => {
  // Arrange : l'app installée, le modèle stocké
  await openReady(page, PLAIN);
  const [installed] = await appCaches(page);
  expect(installed).toMatch(APP_CACHE);
  const before = (await serverJournal(request)).length;

  // Act : une nouvelle version est publiée, l'app est rouverte
  await publishAppVersion(request, "version-suivante");
  await page.reload();
  await expect.poll(() => appCaches(page).catch(() => []), { timeout: 60_000 }).toEqual(["oui-dire-app-version-suivante"]);
  await page.reload();
  await expect(page.getByRole("status")).toHaveText("Prêt", { timeout: 120_000 });

  // Assert : le cache de l'app est celui de la nouvelle version, et aucun fichier du modèle n'a été redemandé
  expect(await appCaches(page)).toEqual(["oui-dire-app-version-suivante"]);
  const served = (await serverJournal(request)).slice(before).map((entry) => entry.path);
  expect(served.filter((path) => path.includes("/models/")), "fichiers du modèle redemandés au serveur").toEqual([]);
  expect(served.some((path) => path.endsWith("/sw.js")), "le nouveau service worker a bien été lu").toBe(true);
  await expect(page.locator("#engine-source")).not.toHaveText("network");
});
