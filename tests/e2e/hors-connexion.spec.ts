// Ticket #6 : fonctionnement hors connexion, mise à jour de l'app sans retélécharger le modèle, installation.
// L'app est servie sans en-têtes, comme sur GitHub Pages : le service worker l'isole et la garde en cache.
import { expect, test } from "@playwright/test";
import { dictate, engine, expectReady, expectNoOffsiteRequests, fakeMicDone, forbidOffsiteRequests, MAX_WER, openReady, PLAIN, publishAppVersion, putStoredSession, references, serverJournal, startRecording, stopRecording, storedSessions, useFakeMic } from "../support/app.ts";
import { wer } from "../support/wer.ts";

const AUDIO = "fr-courte.wav";
const APP_CACHE = /^oui-dire-app-/;

const appCaches = (page: import("@playwright/test").Page) => page.evaluate(async () => (await caches.keys()).filter((name) => name.startsWith("oui-dire-app-")));

test.afterEach(async ({ request }) => {
  await publishAppVersion(request, "");
});

test("après la perte de la page en cache, la réouverture avec réseau rétablit le démarrage hors connexion", async ({ page, context, request }) => {
  await openReady(page, PLAIN);
  const [installed] = await appCaches(page);
  const lost = ["index.html", "diagnostic.html"];
  const missing = await page.evaluate(async ({ installed, lost }) => {
    const cache = await caches.open(installed);
    return Promise.all(lost.map((path) => cache.delete(new URL(path, location.href))));
  }, { installed, lost });
  expect(missing).toEqual([true, true]);
  const before = (await serverJournal(request)).length;

  await page.reload();
  await expectReady(page);
  const restored = await page.evaluate(async ({ installed, lost }) => {
    const cache = await caches.open(installed);
    return Promise.all(lost.map(async (path) => Boolean(await cache.match(new URL(path, location.href)))));
  }, { installed, lost });
  expect(restored).toEqual([true, true]);
  await expect(page.locator("#status")).toHaveText("Prête, hors connexion.");
  const served = (await serverJournal(request)).slice(before);
  expect(served.filter(({ path }) => path.includes("/models/"))).toEqual([]);
  await context.setOffline(true);
  await page.reload();
  await expectReady(page);
  await expect(page.locator("#status")).toHaveText("Prête, hors connexion.");
});

test("un cache incomplet impossible à réparer ne promet pas le hors connexion", async ({ page, context }) => {
  await openReady(page, PLAIN);
  const [installed] = await appCaches(page);
  expect(await page.evaluate(async (name) => (await caches.open(name)).delete(new URL("diagnostic.html", location.href)), installed)).toBe(true);
  // La page principale est intacte, mais le réseau ne peut plus fournir le diagnostic.
  await context.setOffline(true);
  await page.reload();
  await expectReady(page);
  await expect(page.locator("#status")).toHaveText("Prête.", { timeout: 2000 });
  await expect(page.locator("#record")).toBeEnabled();
  await useFakeMic(page, AUDIO);
  const text = await dictate(page);
  expect(wer(references[AUDIO].text, text)).toBeLessThanOrEqual(MAX_WER);
  await context.setOffline(false);
  await page.reload();
  await expect(page.locator("#status")).toHaveText("Prête, hors connexion.");
});

test("après un premier chargement, réseau coupé, l'app s'ouvre et transcrit le faux micro", async ({ page, context, request }, testInfo) => {
  // Arrange : un premier chargement avec réseau, puis plus de réseau
  await openReady(page, PLAIN);
  await context.setOffline(true);
  expect(await page.evaluate(() => fetch("/__test/journal").then(() => "joint", () => "injoignable")), "le réseau doit être réellement coupé").toBe("injoignable");
  const before = (await serverJournal(request)).length;

  // Act : rouvrir l'app sans réseau, puis dicter
  await page.reload();
  await expectReady(page);
  // #19 : app et modèle bien là sans réseau, l'indication reste (mutation : readyStatus rend toujours « Prête. »)
  await expect(page.locator("#status")).toHaveText("Prête, hors connexion.");
  await expect(page.locator("#model-notice")).toBeHidden();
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

/** L'état du service worker en attente (une nouvelle version installée qui n'a pas encore la main), ou null. */
const waitingState = (page: import("@playwright/test").Page) => page.evaluate(async () => (await navigator.serviceWorker.getRegistration())?.waiting?.state ?? null);

test("une mise à jour publiée pendant que l'app est ouverte attend : la page reste servie par sa version", async ({ page, request }) => {
  // Arrange : l'app ouverte, contrôlée par son service worker ; tout changement de contrôleur est compté
  await openReady(page, PLAIN);
  const [installed] = await appCaches(page);
  await page.evaluate(() => {
    const w = window as unknown as { controllerChanges: number };
    w.controllerChanges = 0;
    navigator.serviceWorker.addEventListener("controllerchange", () => { w.controllerChanges++; });
  });

  // Act : une nouvelle version est publiée et le navigateur la découvre, la page restant ouverte
  await publishAppVersion(request, "version-suivante");
  await page.evaluate(async () => { await (await navigator.serviceWorker.getRegistration())!.update(); });
  await expect.poll(() => waitingState(page), { timeout: 60_000 }).toBe("installed");
  await expect(page.locator("#update-notice")).toBeVisible();
  // Une deuxième page doit rester sur la même version tant que la première est ouverte.
  const other = await page.context().newPage();
  await openReady(other, PLAIN);
  expect(await waitingState(other)).toBe("installed");
  await other.close();

  // Assert : la nouvelle version attend, l'ancienne garde la page et son cache
  // (mutation qui doit faire échouer ce test : rappeler self.skipWaiting() sans condition dans app/sw.js)
  expect(await waitingState(page), "la nouvelle version attend la fermeture de l'app").toBe("installed");
  expect(await page.evaluate(() => (window as unknown as { controllerChanges: number }).controllerChanges), "la page a changé de service worker").toBe(0);
  expect((await appCaches(page)).sort(), "le cache de la version ouverte est gardé").toEqual([installed, "oui-dire-app-%2Foui-dire%2F:version-suivante"].sort());
});

test("P-03 : une mise à jour en attente est signalée pendant un enregistrement, sans recharger ni l'interrompre", async ({ page, request }) => {
  // Arrange : l'app ouverte, un enregistrement en cours ; tout chargement de page et tout changement de contrôleur sont comptés
  await openReady(page, PLAIN);
  const notice = page.locator("#update-notice");
  await expect(notice, "rien n'attend encore : la ligne est absente").toBeHidden();
  let loads = 0;
  page.on("load", () => loads++);
  await page.evaluate(() => {
    const w = window as unknown as { controllerChanges: number };
    w.controllerChanges = 0;
    navigator.serviceWorker.addEventListener("controllerchange", () => { w.controllerChanges++; });
  });
  await useFakeMic(page, AUDIO);
  await startRecording(page);

  // Act : une nouvelle version est publiée et découverte pendant l'enregistrement
  await publishAppVersion(request, "version-suivante");
  await page.evaluate(async () => { await (await navigator.serviceWorker.getRegistration())!.update(); });
  await expect.poll(() => waitingState(page), { timeout: 60_000 }).toBe("installed");

  // Assert : la phrase est dite, dans une zone de statut, et l'enregistrement continue sur la même page
  // (mutation qui doit faire échouer ce test : dans src/main.ts, remplacer « void watchUpdate(); » par « ; »)
  await expect(notice).toHaveText("Une mise à jour est prête\u00a0: fermez et rouvrez l'app pour l'installer.");
  await expect(notice).toHaveRole("status");
  await expect(page.locator("#recording-band")).toBeVisible();
  expect(loads, "la page a été rechargée").toBe(0);
  expect(await page.evaluate(() => (window as unknown as { controllerChanges: number }).controllerChanges), "la page a changé de service worker").toBe(0);
  await fakeMicDone(page);
  await page.waitForTimeout(1500);
  expect(await stopRecording(page), "la séance enregistrée pendant la mise à jour garde son texte").not.toBe("");
  expect(await waitingState(page), "la mise à jour attend encore après la dictée").toBe("installed");
  expect(loads, "aucun rechargement jusqu’à la fin de la dictée").toBe(0);
  expect(await page.evaluate(() => (window as unknown as { controllerChanges: number }).controllerChanges)).toBe(0);
});

test("une mise à jour de l'app prend la main au lancement suivant, sans retélécharger le modèle", async ({ page, request }) => {
  // Arrange : l'app installée, le modèle stocké
  await openReady(page, PLAIN);
  const [installed] = await appCaches(page);
  expect(installed).toMatch(APP_CACHE);
  // T-06 : une séance existe avant la mise à jour ; elle doit la traverser intacte
  const meeting = {
    schema: 1, id: "avant-maj", createdAt: Date.UTC(2026, 11, 10, 9, 0), language: "fr", speakers: false, speakerNames: {},
    pieces: [{ id: "a", startedAt: Date.UTC(2026, 11, 10, 9, 0), endedAt: Date.UTC(2026, 11, 10, 9, 1), state: "done", savedSeconds: 60, slices: 0,
      audioDeleted: true, transcribedSeconds: 60, segments: [{ start: 0, end: 3, text: "Texte d'avant la mise à jour." }] }],
  };
  await putStoredSession(page, meeting);
  const before = (await serverJournal(request)).length;

  // Act : une nouvelle version est publiée, l'app est rouverte (le navigateur lit sw.js), puis fermée et relancée
  await publishAppVersion(request, "version-suivante");
  await page.reload();
  await expect.poll(() => waitingState(page), { timeout: 60_000 }).toBe("installed");
  const context = page.context();
  await page.close();
  // hors de la portée du service worker, pour ne pas retenir l'ancienne version pendant son remplacement
  const next = await context.newPage();
  await next.goto(new URL("/__test/journal", PLAIN).href);
  await expect.poll(() => appCaches(next).catch(() => []), { timeout: 60_000 }).toEqual(["oui-dire-app-%2Foui-dire%2F:version-suivante"]);
  await openReady(next, PLAIN);

  // Assert : le cache de l'app est celui de la nouvelle version, et aucun fichier du modèle n'a été redemandé
  expect(await appCaches(next)).toEqual(["oui-dire-app-%2Foui-dire%2F:version-suivante"]);
  const served = (await serverJournal(request)).slice(before).map((entry) => entry.path);
  expect(served.filter((path) => path.includes("/models/")), "fichiers du modèle redemandés au serveur").toEqual([]);
  expect(served.some((path) => path.endsWith("/sw.js")), "le nouveau service worker a bien été lu").toBe(true);
  expect((await engine(next)).source, "le modèle vient du stockage de l'appareil").not.toBe("network");
  expect(await storedSessions(next), "la séance d'avant la mise à jour est intacte").toEqual([meeting]);
  await expect(next.locator("#sessions"), "et la nouvelle version l'affiche").toContainText("Texte d'avant la mise à jour.");
});
