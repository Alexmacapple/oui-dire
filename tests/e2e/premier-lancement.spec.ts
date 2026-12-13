// Ticket #12 : premier lancement, données effacées, micro refusé, stockage en échec, page « À propos ».
import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import { dictate, expectReady, ISOLATED, openReady, PLAIN, startRecording, storedSessions, useFakeMic } from "../support/app.ts";

type Sighting = { label: string; bar: number; caption: string; firstVisible: boolean; homeVisible: boolean; header: boolean; cleared: boolean; recordDisabled: boolean };

/** Note chaque état de l'écran de premier lancement, dès le chargement de la page : le téléchargement local est bref. */
async function watchFirstLaunch(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const seen: unknown[] = [];
    Object.assign(window, { firstLaunchSeen: seen });
    const visible = (id: string) => {
      const node = document.getElementById(id);
      return !!node && !node.hidden;
    };
    const note = () => {
      const label = document.getElementById("download-label")?.textContent ?? "";
      const last = seen.at(-1) as { label: string } | undefined;
      if (!document.getElementById("view-first") || last?.label === label) return;
      seen.push({
        label,
        bar: ((bar) => (bar ? bar.value / bar.max : -1))(document.getElementById("download") as HTMLProgressElement | null),
        caption: document.getElementById("download-caption")?.textContent ?? "",
        firstVisible: visible("view-first"),
        homeVisible: visible("view-home"),
        header: visible("header-state"),
        cleared: visible("first-cleared"),
        recordDisabled: (document.getElementById("record") as HTMLButtonElement | null)?.disabled ?? false,
      });
    };
    new MutationObserver(note).observe(document, { subtree: true, childList: true, characterData: true, attributes: true });
  });
}

const sightings = (page: Page) => page.evaluate(() => (window as unknown as { firstLaunchSeen: Sighting[] }).firstLaunchSeen);
const megabytesDone = (sighting: Sighting) => Number(/Modèle : (\d+) Mo sur 308 Mo/.exec(sighting.label)?.[1] ?? NaN);

test("au premier lancement, l'écran d'explication puis la progression s'affichent", async ({ page }) => {
  // Arrange : un appareil qui n'a rien
  await watchFirstLaunch(page);

  // Act
  await page.goto(ISOLATED);

  // Assert : l'explication, lisible pendant le téléchargement
  await expect(page.locator("#view-first")).toBeVisible();
  await expect(page.getByRole("heading", { level: 1, name: "Avant la première réunion, un téléchargement" })).toBeVisible();
  await expect(page.locator("#first-size")).toHaveText("308 Mo");
  await expect(page.locator("#view-first")).toContainText("à télécharger");
  await expect(page.locator("#view-first")).toContainText("Wi-Fi conseillé");
  await expect(page.locator("#view-first")).toContainText("Sur iPhone, l’app installée et Safari ont chacun leur stockage");
  await expect(page.locator("#view-first")).toContainText("Si le modèle est effacé");
  await expect(page.locator("#view-first, #view-install").filter({ hasText: /plus jamais|une seule fois/ })).toHaveCount(0);
  await expectReady(page);

  // la progression : des étapes croissantes jusqu'à 308 Mo, sur l'écran de premier lancement, bouton indisponible
  const during = (await sightings(page)).filter((sighting) => !Number.isNaN(megabytesDone(sighting)));
  const done = during.map(megabytesDone);
  expect(done.length, `étapes relevées : ${done.join(", ")}`).toBeGreaterThanOrEqual(3);
  expect(done).toEqual([...done].sort((a, b) => a - b));
  expect(done.at(-1)).toBe(308);
  // la barre suit le libellé : même proportion, à un mégaoctet près
  for (const sighting of during) expect(sighting.bar, sighting.label).toBeCloseTo(megabytesDone(sighting) / 308, 2);
  expect(during.every((sighting) => sighting.firstVisible && !sighting.homeVisible && sighting.header && sighting.recordDisabled)).toBe(true);
  expect(during.some((sighting) => sighting.cleared), "une vraie première ouverture ne parle pas de données effacées").toBe(false);
  expect(await page.locator("#download-caption").textContent(), "la dernière légende écrite").toBe("100 % téléchargés.");

  // puis l'app : l'accueil, prête
  await expect(page.locator("#view-first")).toBeHidden();
  await expect(page.locator("#view-home")).toBeVisible();
  await expect(page.locator("#header-state")).toBeHidden();
  await expect(page.getByRole("button", { name: "Démarrer l'enregistrement" })).toBeEnabled();

  // à l'ouverture suivante, le modèle est là : pas de premier lancement
  await page.reload();
  await expectReady(page);
  expect((await sightings(page)).some((sighting) => sighting.firstVisible)).toBe(false);
  // les relevés ne suivent que les changements du libellé de téléchargement : l'écran lui-même est vérifié
  await expect(page.locator("#view-first")).toBeHidden();
  await expect(page.locator("#view-home")).toBeVisible();
});

test("si le navigateur a effacé le modèle après un premier usage, l'app revient au premier lancement et le dit", async ({ page }) => {
  // Arrange : un premier usage, avec une séance
  await watchFirstLaunch(page);
  await openReady(page, ISOLATED);
  await useFakeMic(page, "fr-courte.wav");
  await dictate(page);

  // Act : le navigateur efface le modèle (stockage de fichiers et cache), pas les séances
  await page.evaluate(async () => {
    // le stockage de fichiers n'existe pas partout (le WebKit de test le refuse) : le modèle est alors dans le cache
    const root = await navigator.storage.getDirectory().catch(() => null);
    const names: string[] = [];
    if (root) for await (const name of (root as unknown as { keys(): AsyncIterable<string> }).keys()) names.push(name);
    for (const name of names) await root!.removeEntry(name);
    await caches.delete("cohere-transcribe-web-v1");
  });
  await page.goto(ISOLATED);
  await page.reload();

  // Assert : le parcours de premier lancement, avec l'explication de ce qui s'est passé
  await expectReady(page);
  const during = (await sightings(page)).filter((sighting) => sighting.firstVisible);
  expect(during.length).toBeGreaterThan(0);
  expect(during.every((sighting) => sighting.cleared)).toBe(true);
  await expect(page.locator("#first-cleared")).toContainText("le navigateur a effacé des données de l'app");
  // et la séance est toujours là
  await expect(page.locator("#sessions li")).toHaveCount(1);
  expect(await storedSessions(page)).toHaveLength(1);
});

test("micro refusé : un message explique comment le réautoriser", async ({ page, browserName }) => {
  // Arrange : le navigateur refuse le micro
  await openReady(page, ISOLATED);
  await expect(page.locator("#sessions-empty")).toContainText("le téléphone demande l'accès au micro : il faut l'autoriser");
  await page.evaluate(() => {
    MediaDevices.prototype.getUserMedia = async () => {
      throw new DOMException("Permission denied", "NotAllowedError");
    };
  });

  // Act
  await page.getByRole("button", { name: "Démarrer l'enregistrement" }).click();

  // Assert : la cause, le chemin pour autoriser, et quoi faire ensuite ; rien n'a démarré
  const alert = page.getByRole("alert");
  await expect(alert).toBeVisible();
  await expect(alert).toContainText("L'accès au micro a été refusé");
  // les étapes, numérotées, pour Safari (le test ne tourne pas en app ajoutée à l'écran d'accueil) ;
  // les espaces des guillemets sont insécables : comparer sans en dépendre
  const steps = (await alert.locator("ol > li").allTextContents()).map((step) => step.replaceAll("\u00a0", " "));
  expect(steps).toEqual(browserName === "chromium" ? [
    "Ouvrez les autorisations de ce site dans le navigateur.",
    "Autorisez l’accès au micro.",
    "Revenez ici et touchez de nouveau « Démarrer l'enregistrement ».",
  ] : [
    "Dans Safari, touchez le bouton à gauche de l'adresse.",
    "Touchez « Réglages du site web ».",
    "Touchez Micro, puis « Autoriser ».",
    "Revenez ici et touchez de nouveau « Démarrer l'enregistrement ».",
  ]);
  await expect(page.locator("#recording-band")).toBeHidden();
  await expect(page.locator("#view-home")).toBeVisible();
  expect(await storedSessions(page)).toHaveLength(0);
});

test("micro refusé, app installée : les étapes correspondent au téléphone", async ({ page, browserName }) => {
  // Arrange : l'app tourne hors de l'onglet de Safari (navigator.standalone, propre à iOS), et le navigateur refuse le micro
  await page.addInitScript(() => {
    Object.defineProperty(Navigator.prototype, "standalone", { configurable: true, get: () => true });
  });
  await openReady(page, ISOLATED);
  await page.evaluate(() => {
    MediaDevices.prototype.getUserMedia = async () => {
      throw new DOMException("Permission denied", "NotAllowedError");
    };
  });

  // Act
  await page.getByRole("button", { name: "Démarrer l'enregistrement" }).click();

  // Assert : la cause, puis les étapes de l'app installée, sans barre d'adresse ; rien n'a démarré
  const alert = page.getByRole("alert");
  await expect(alert).toBeVisible();
  await expect(alert).toContainText("L'accès au micro a été refusé");
  await expect(alert).not.toContainText("à gauche de l'adresse");
  const steps = (await alert.locator("ol > li").allTextContents()).map((step) => step.replaceAll("\u00a0", " "));
  expect(steps).toEqual(browserName === "chromium" ? [
    "Ouvrez les paramètres Android, puis les autorisations de l’application.",
    "Autorisez l’accès au micro.",
    "Revenez ici et touchez de nouveau « Démarrer l'enregistrement ».",
  ] : [
    "Ouvrez les Réglages de l'iPhone.",
    "Touchez Apps, puis Safari, puis Micro.",
    "Choisissez « Autoriser ».",
    "Revenez ici et touchez de nouveau « Démarrer l'enregistrement ».",
  ]);
  await expect(page.locator("#recording-band")).toBeHidden();
  await expect(page.locator("#view-home")).toBeVisible();
  expect(await storedSessions(page)).toHaveLength(0);
});

test("plus de place pendant un enregistrement : un message clair dit quoi faire", async ({ page }) => {
  // Arrange : un enregistrement en cours
  await openReady(page, ISOLATED);
  await useFakeMic(page, "fr-une-voix.wav");
  await startRecording(page);

  // Act : le stockage refuse toute écriture, faute de place
  await page.evaluate(() => {
    IDBObjectStore.prototype.put = () => {
      throw new DOMException("The quota has been exceeded.", "QuotaExceededError");
    };
  });

  // Assert : au plus une tranche plus tard, le message
  const alert = page.getByRole("alert");
  await expect(alert).toBeVisible({ timeout: 15_000 });
  await expect(alert).toContainText("Plus de place sur ce téléphone : ce qui se dit maintenant n'est plus sauvegardé.");
  await expect(alert).toContainText("supprimez l'audio d'anciennes séances");
});

test("modèle impossible à conserver : l'app le signale et dit la conséquence", async ({ page }) => {
  // Arrange : un navigateur qui refuse le stockage de fichiers et le cache
  await page.addInitScript(() => {
    StorageManager.prototype.getDirectory = async () => {
      throw new DOMException("Storage refused", "SecurityError");
    };
    CacheStorage.prototype.open = async () => {
      throw new DOMException("Storage refused", "SecurityError");
    };
  });

  // Act
  await openReady(page, ISOLATED);

  // Assert
  const notice = page.locator("#model-notice");
  await expect(notice).toBeVisible();
  await expect(notice).toContainText("Le modèle n'a pas pu être conservé sur ce téléphone");
  await expect(notice).toContainText("elle devra le télécharger de nouveau à la prochaine ouverture et ne s'ouvrira pas hors connexion");
});

// Issue #19 : servie par le service worker (comme sur GitHub Pages), l'app annonçait « Prête, hors connexion » tout
// en avertissant qu'elle ne s'ouvrirait pas hors connexion. Mutation qui doit faire échouer ce test : main.ts
// revient à `status.textContent = navigator.serviceWorker?.controller ? "Prête, hors connexion." : "Prête."`.
test("modèle impossible à conserver, page servie par le service worker : un seul état, sans promesse hors connexion", async ({ page }) => {
  // Arrange : le stockage du modèle refusé, l'app servie sans en-têtes, donc par son service worker
  await page.addInitScript(() => {
    StorageManager.prototype.getDirectory = async () => {
      throw new DOMException("Storage refused", "SecurityError");
    };
    CacheStorage.prototype.open = async () => {
      throw new DOMException("Storage refused", "SecurityError");
    };
  });

  // Act
  await openReady(page, PLAIN);

  // Assert : le cas signalé (page contrôlée), puis un état cohérent avec l'avertissement
  expect(await page.evaluate(() => navigator.serviceWorker.controller !== null), "la page doit être servie par le service worker").toBe(true);
  await expect(page.locator("#model-notice")).toBeVisible();
  await expect(page.locator("#status")).toHaveText("Prête pour cette séance. Connexion nécessaire au prochain démarrage.");
  await expect(page.locator("#view-home")).not.toContainText("Prête, hors connexion");
});

test("la page « À propos » porte les mentions de licence et l'engagement", async ({ page }) => {
  await openReady(page, ISOLATED);
  await expect(page.locator("#model-notice"), "modèle conservé : pas d'avis").toBeHidden();

  await page.getByRole("link", { name: "Réglages" }).click();
  await page.getByRole("link", { name: "À propos et mentions" }).click();

  await expect(page.getByRole("heading", { level: 1, name: "À propos" })).toBeVisible();
  const credits = page.locator("#credits");
  await expect(credits).toContainText(/Earshot\s*Robert Wittams, licence Apache-2\.0/);
  await expect(credits).toContainText(/Cohere Transcribe 2\s*Cohere, licence Apache-2\.0/);
  await expect(credits).toContainText(/WeSpeaker\s*Projet WeSpeaker, licence CC BY 4\.0/);
  await expect(page.locator("#view-about")).toContainText("L'audio et le texte restent sur cet appareil. L'app ne les envoie nulle part");
  await expect(page.getByRole("heading", { level: 2, name: "Rien ne quitte ce téléphone" })).toBeVisible();
  // on en revient
  await page.getByRole("link", { name: "Séances" }).click();
  await expect(page.locator("#view-home")).toBeVisible();
});

for (const method of ["getItem", "setItem"] as const) {
  test(`le modèle reste utilisable quand le témoin de chargement est inaccessible (${method})`, async ({ page }) => {
    await page.addInitScript((action) => {
      const original = Storage.prototype[action];
      Storage.prototype[action] = function (key: string, value?: string) {
        if (key === "oui-dire:modele-pret") throw new DOMException("Stockage indisponible", action === "getItem" ? "SecurityError" : "QuotaExceededError");
        return Reflect.apply(original, this, [key, value]);
      };
    }, method);
    await page.goto(ISOLATED);
    await expect(page.locator("#record")).toBeEnabled({ timeout: 15000 });
    await useFakeMic(page, "fr-courte.wav");
    await startRecording(page);
    await expect(page.locator("#stop")).toBeVisible();
  });
}
