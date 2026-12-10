// Ticket #4 : isolation cross-origin par service worker, quand le serveur n'envoie pas COOP et COEP
// (le cas de GitHub Pages), et repli à un seul fil quand le service worker est absent.
import { expect, test } from "@playwright/test";
import { engine, expectReady, openReady, PLAIN } from "../support/app.ts";

test("servie sans en-têtes, l'app s'isole par son service worker après un seul rechargement", async ({ page }) => {
  // Arrange : compter les chargements de la page
  let loads = 0;
  page.on("framenavigated", (frame) => { if (frame === page.mainFrame()) loads++; });

  // Act
  await openReady(page, PLAIN);

  // Assert : la page est isolée, le moteur a plusieurs fils, et il n'y a eu qu'un rechargement
  expect(await page.evaluate(() => crossOriginIsolated)).toBe(true);
  expect(await page.evaluate(() => navigator.serviceWorker.controller?.scriptURL)).toBe(`${PLAIN}sw.js`);
  expect((await engine(page)).isolated).toBe("oui");
  expect((await engine(page)).threads).toBeGreaterThan(1);
  expect(loads, "chargement initial, puis un seul rechargement").toBe(2);

  // un rechargement volontaire ne relance pas la boucle
  await page.reload();
  await expectReady(page);
  expect(await page.evaluate(() => crossOriginIsolated)).toBe(true);
  expect(loads).toBe(3);
});

test.describe("service worker bloqué", () => {
  test.use({ serviceWorkers: "block" });

  test("sans service worker d'isolation, l'app charge le modèle à un seul fil, sans recharger", async ({ page }) => {
    let loads = 0;
    page.on("framenavigated", (frame) => { if (frame === page.mainFrame()) loads++; });

    await openReady(page, PLAIN);

    expect(await page.evaluate(() => crossOriginIsolated)).toBe(false);
    expect(await engine(page)).toMatchObject({ isolated: "non", threads: 1 });
    await expect(page.getByRole("button", { name: "Démarrer l'enregistrement" })).toBeEnabled();
    expect(loads).toBe(1);
  });
});
