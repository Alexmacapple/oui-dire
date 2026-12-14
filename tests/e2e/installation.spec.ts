// Ticket #6 : le manifeste et les icônes qui permettent l'ajout à l'écran d'accueil.
// Issue #17 : le guide d'installation au démarrage (src/install.ts, câblé dans src/main.ts).
import { devices, expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import { expectNoOffsiteRequests, expectReady, forbidOffsiteRequests, ISOLATED, putStoredSession, serverJournal } from "../support/app.ts";
import type { ServedRequest } from "../support/app.ts";
import { expectChoiceFirst, watchModelStart } from "../support/app.ts";

// Le service worker bloqué : l'interception de Playwright reste fiable dans WebKit, et le journal du serveur voit
// toutes les requêtes, celles du worker du modèle comprises (voir tests/support/app.ts).
test.use({ serviceWorkers: "block" });

test("le manifeste décrit Ouï-dire en app autonome, avec des icônes qui existent aux bonnes tailles", async ({ page }) => {
  await page.goto(ISOLATED);

  // la page déclare le manifeste et l'icône d'iOS
  const manifestUrl = await page.locator('link[rel="manifest"]').getAttribute("href");
  expect(manifestUrl).not.toBeNull();
  const manifest = await page.evaluate(async (href) => (await fetch(href)).json(), manifestUrl!);
  expect(manifest.name).toBe("Ouï-dire");
  expect(manifest.short_name).toBe("Ouï-dire");
  expect(manifest.display).toBe("standalone");
  expect(manifest.lang).toBe("fr");
  expect(new URL(manifest.start_url, new URL(manifestUrl!, ISOLATED)).href).toBe(ISOLATED);
  expect(new URL(manifest.scope, new URL(manifestUrl!, ISOLATED)).href).toBe(ISOLATED);

  // chaque icône déclarée existe, en PNG, à la taille annoncée
  const sizes = async (src: string) => page.evaluate(async (url) => {
    const response = await fetch(url);
    const bitmap = await createImageBitmap(await response.blob());
    return { type: response.headers.get("content-type"), size: `${bitmap.width}x${bitmap.height}` };
  }, src);
  const declared: { src: string; sizes: string; type: string; purpose?: string }[] = manifest.icons;
  for (const icon of declared) {
    expect(icon.type).toBe("image/png");
    expect(await sizes(new URL(icon.src, new URL(manifestUrl!, ISOLATED)).href), icon.src).toEqual({ type: "image/png", size: icon.sizes });
  }
  expect(declared.map((icon) => icon.sizes)).toEqual(expect.arrayContaining(["192x192", "512x512"]));
  expect(declared.some((icon) => icon.purpose === "maskable"), "une icône masquable pour Android").toBe(true);

  const touchIcon = await page.locator('link[rel="apple-touch-icon"]').getAttribute("href");
  expect(touchIcon).not.toBeNull();
  expect(await sizes(new URL(touchIcon!, ISOLATED).href)).toEqual({ type: "image/png", size: "180x180" });
  await expect(page.locator('meta[name="theme-color"]')).toHaveAttribute("content", "#0f4a38");
});

// --- Issue #17 : guider l'installation ---
// Sur le poste de développement, le guide est coupé par défaut (le reste de la suite ouvre l'app comme avant) :
// ?installation=1 l'allume. Sur le site publié, il est toujours allumé (tests/unit/installation.test.ts).
// Le modèle vient du miroir local (/oui-dire/models/), qui tient ici le rôle de Hugging Face : le journal du serveur
// prouve qu'aucun de ses fichiers n'est demandé avant le choix, et qu'il l'est après (le témoin n'est pas aveugle).
// Mutation qui fait échouer chaque test de cette partie : ajouter « return { screen: "app", banner: false,
// desktopNote: false }; » en tête de startScreen (src/install.ts). Les autres mutations sont nommées test par test.

const GUIDED = `${ISOLATED}?installation=1`;
const INSTALL_TITLE = "Ajouter Ouï-dire à l'écran d'accueil";

const modelRequests = (journal: ServedRequest[]) => journal.filter((entry) => entry.path.includes("/models/"));

/** Une séance terminée, sans audio : de quoi faire d'un onglet un onglet « déjà utilisé ». */
const storedMeeting = {
  schema: 1, id: "onglet-utilise", createdAt: Date.UTC(2026, 11, 10, 9, 0), language: "fr", speakers: false, speakerNames: {},
  pieces: [{ id: "a", startedAt: Date.UTC(2026, 11, 10, 9, 0), endedAt: Date.UTC(2026, 11, 10, 9, 1), state: "done", savedSeconds: 60, slices: 0,
    audioDeleted: true, transcribedSeconds: 60, segments: [{ start: 0, end: 3, text: "Texte de l'onglet." }] }],
};

/** Fabrique l'événement beforeinstallprompt de Chrome ; window.promptCalls note chaque appel à prompt(). Rend
 * defaultPrevented : l'app doit retenir la proposition de Chrome pour la rendre par son bouton. */
async function offerInstall(page: Page, outcome: "accepted" | "dismissed"): Promise<boolean> {
  return page.evaluate((choice) => {
    const calls: string[] = ((window as unknown as { promptCalls?: string[] }).promptCalls ??= []);
    const event = Object.assign(new Event("beforeinstallprompt", { cancelable: true }), {
      prompt: async () => { calls.push(choice); },
      userChoice: Promise.resolve({ outcome: choice }),
    });
    window.dispatchEvent(event);
    return event.defaultPrevented;
  }, outcome);
}

const promptCalls = (page: Page) => page.evaluate(() => (window as unknown as { promptCalls?: string[] }).promptCalls ?? []);

// Critère 1. Mutations : appeler loadModel avant d'attendre le choix dans boot() (src/main.ts) ; ou ne plus résoudre
// chooseBrowser au clic sur « Utiliser dans le navigateur ».
test("#17 : onglet de téléphone neuf : l'écran d'installation, et aucun fichier du modèle demandé avant le choix", async ({ page, context, request, browserName }, testInfo) => {
  // Arrange
  const offsite = await forbidOffsiteRequests(context);
  await watchModelStart(page);
  const before = (await serverJournal(request)).length;

  // Act : ouvrir l'onglet, laisser à l'app le temps d'aller jusqu'au téléchargement si elle le faisait
  await page.goto(GUIDED);
  await expect(page.getByRole("heading", { level: 1, name: INSTALL_TITLE })).toBeVisible();
  await page.waitForTimeout(3000);

  // Assert : rien du modèle, pas de bouton d'enregistrement, pas d'écran de téléchargement
  expect(modelRequests((await serverJournal(request)).slice(before)), "fichiers du modèle demandés avant le choix").toEqual([]);
  await expect(page.locator("#view-first")).toBeHidden();
  await expect(page.getByRole("button", { name: "Démarrer l'enregistrement" })).toBeHidden();
  await expect(page).toHaveTitle("Ajouter à l'écran d'accueil - Ouï-dire");

  // Le worker a sa propre chronologie. Comparer le geste au journal du serveur sur le même Mac.
  await page.evaluate(() => {
    document.querySelector("#install-browser")!.addEventListener("click", () => {
      performance.mark("choix", { detail: Date.now() });
    }, { capture: true });
  });
  await page.getByRole("button", { name: "Utiliser dans le navigateur" }).click();

  // Assert : l'écran actuel du premier lancement, et le téléchargement part (le témoin voit bien les requêtes)
  await expect(page.getByRole("heading", { level: 1, name: "Avant la première réunion, un téléchargement" })).toBeVisible();
  await expect(page.getByRole("heading", { level: 1, name: "Avant la première réunion, un téléchargement" })).toBeFocused();
  await expect.poll(async () => modelRequests((await serverJournal(request)).slice(before)).length, { timeout: 30_000 }).toBeGreaterThan(0);
  const click = await page.evaluate(() => (performance.getEntriesByName("choix")[0] as PerformanceMark).detail);
  await expectChoiceFirst(page);
  const files = modelRequests((await serverJournal(request)).slice(before));
  expect(files.length).toBeGreaterThan(0);
  for (const file of files) expect(file.receivedAt, file.path).toBeGreaterThanOrEqual(click);
  if (browserName === "chromium") await expectNoOffsiteRequests(page, offsite);
  else testInfo.annotations.push({ type: "non vérifié", description: "garde hors site affirmé en Chromium seulement (tests/support/app.ts)" });
});

test("après une panne complète, Réessayer relance le modèle sans redemander le choix du navigateur", async ({ page }) => {
  let offline = true;
  let requestsAfterRetry = 0;
  await page.route("**/models/nano-q4/**", (route) => {
    if (offline) return route.abort();
    requestsAfterRetry++;
    return route.continue();
  });
  await page.goto(GUIDED);
  await page.locator("#install-browser").click();
  const retry = page.getByRole("button", { name: "Réessayer le téléchargement" });
  await expect(retry).toBeVisible();
  await expect(page.locator("#download-caption")).toHaveText("Téléchargement interrompu.");
  await expect(page.locator("#download-label")).not.toContainText("préparation");
  await expect(page.locator("#keep-open")).toBeHidden();
  // Playwright ferait défiler la page avant le clic et masquerait la superposition du quai.
  expect.soft(await retry.evaluate((button) => {
    const r = button.getBoundingClientRect();
    return button.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2));
  }), "la commande de reprise est directement accessible").toBe(true);

  offline = false;
  await retry.click();
  await expect.poll(() => requestsAfterRetry, { timeout: 10_000 }).toBeGreaterThan(0);
  await expect(page.locator("#view-install")).toBeHidden();
  await expectReady(page);
  await expect(page.locator("#record")).toBeEnabled();
});

test("la reprise après panne ne dispense pas du choix à l’ouverture suivante", async ({ page }) => {
  await page.route("**/models/nano-q4/**", (route) => route.abort());
  await page.goto(GUIDED);
  await page.locator("#install-browser").click();
  await expect(page.locator("#retry")).toBeVisible();
  await Promise.all([page.waitForEvent("load"), page.locator("#retry").click()]);
  await expect(page.locator("#retry")).toBeVisible();
  // Aucun fichier reçu. Un rechargement ordinaire doit de nouveau laisser le choix.
  await page.reload();
  await expect(page.locator("#view-install")).toBeVisible();
  await expect(page.locator("#view-first")).toBeHidden();
});

// Le profil détermine le guide affiché. Chaque projet garde son moteur pour tester les deux guides.
function useDevice(name: string) {
  const { defaultBrowserType, ...options } = devices[name];
  test.use(options);
}

test.describe("Profil iPhone", () => {
  useDevice("iPhone 12 Pro Max");

  // Critère 2, iPhone. Mutation : installGuide rend "android-steps" pour "ios" ; ou renderInstallGuide ignore platform.
  test("#17 : sur iPhone, les étapes de Safari, même si un événement d'installation arrivait", async ({ page }) => {
    await page.goto(GUIDED);
    const steps = page.locator("#install-ios");
    await expect(steps).toBeVisible();
    await expect(steps).toContainText("Partager");
    await expect(steps).toContainText("Sur l'écran d'accueil");
    await expect(steps).toContainText("Ouvrir comme app web");
    await expect(steps).toContainText("Ajouter");
    await expect(steps).toContainText("raccourci vers le navigateur par défaut");
    await expect(page.locator("#install-safari")).toBeVisible();
    await expect(page.locator("#install-safari")).toContainText("peut couper le micro");
    await expect(page.locator("#install-android")).toBeHidden();

    await offerInstall(page, "accepted");
    await expect(steps).toBeVisible();
    await expect(page.getByRole("button", { name: "Installer Ouï-dire" })).toBeHidden();
  });
});

test.describe("Profil Android", () => {
  useDevice("Pixel 7");

  // Critère 2, Android. Mutations : le clic sur « Installer Ouï-dire » n'appelle plus event.prompt() ; le gestionnaire
  // de beforeinstallprompt n'appelle plus renderInstallGuide ; installGuide ignore promptAvailable.
  test("#17 : sur Android, sans l'événement les étapes écrites ; avec lui, le bouton ouvre la fenêtre d'installation", async ({ page }) => {
    await page.goto(GUIDED);
    const steps = page.locator("#install-android");
    const install = page.getByRole("button", { name: "Installer Ouï-dire" });

    // sans l'événement : les étapes du menu de Chrome
    await expect(steps).toBeVisible();
    await expect(steps).toContainText("Installer l'application");
    await expect(install).toBeHidden();
    await expect(page.locator("#install-ios")).toBeHidden();

    // l'événement arrive : le bouton remplace les étapes ; refusé, les étapes reviennent
    expect(await offerInstall(page, "dismissed"), "la proposition de Chrome doit être retenue (preventDefault)").toBe(true);
    await expect(install).toBeVisible();
    await expect(steps).toBeHidden();
    await install.click();
    expect(await promptCalls(page)).toEqual(["dismissed"]);
    await expect(install).toBeHidden();
    await expect(steps).toBeVisible();
    await expect(steps).toBeFocused();

    // un nouvel événement, accepté cette fois : l'app le dit
    await offerInstall(page, "accepted");
    await install.click();
    expect(await promptCalls(page)).toEqual(["dismissed", "accepted"]);
    await expect(page.locator("#install-done")).toBeVisible();
    await expect(page.locator("#install-done")).toHaveText("Ouï-dire est installée : l'ouvrir depuis son icône, sur l'écran d'accueil.");
    await expect(steps).toBeHidden();
  });
});

// Critère 3. Mutation : passer installed: false à startScreen dans boot() (au lieu de standalone()).
test("#17 : lancée depuis l'écran d'accueil, l'app s'ouvre comme avant, sans écran d'installation", async ({ page, request }) => {
  // display-mode: standalone simulé : la requête répond comme « all », qui est toujours vraie
  await page.addInitScript(() => {
    const real = window.matchMedia.bind(window);
    window.matchMedia = (query: string) => real(query.includes("display-mode: standalone") ? "all" : query);
  });
  const before = (await serverJournal(request)).length;

  await page.goto(GUIDED);

  await expect(page.getByRole("heading", { level: 1, name: "Avant la première réunion, un téléchargement" })).toBeVisible();
  await expect(page.locator("#view-install")).toBeHidden();
  await expect(page.locator("#install-banner")).toBeHidden();
  await expect(page.locator("#desktop-note")).toBeHidden();
  await expect.poll(async () => modelRequests((await serverJournal(request)).slice(before)).length, { timeout: 30_000 }).toBeGreaterThan(0);
});

// Critère 4. Mutations : detectPlatform rend "android" pour un ordinateur ; show() ne démasque plus #desktop-note.
test("#17 : sur ordinateur, l'app comme avant, avec la ligne « pensée pour le téléphone » et son adresse", async ({ browser, browserName }) => {
  const desktop = browserName === "webkit" ? "Desktop Safari" : "Desktop Chrome";
  const context = await browser.newContext({ ...devices[desktop], serviceWorkers: "block" });
  const page = await context.newPage();

  await page.goto(GUIDED);

  await expect(page.getByRole("heading", { level: 1, name: "Avant la première réunion, un téléchargement" })).toBeVisible();
  await expect(page.locator("#view-install")).toBeHidden();
  const note = page.locator("#desktop-note");
  await expect(note).toBeVisible();
  await expect(note).toContainText("pensée pour le téléphone");
  await expect(note.getByRole("link", { name: ISOLATED })).toHaveAttribute("href", ISOLATED);
  await context.close();
});

// Critère 5, séances. Mutations : tabUsed ne compte plus les séances ; show() ne démasque plus #install-banner.
test("#17 : onglet avec des séances : accès direct, avec le bandeau d'installation et de partage", async ({ page, browserName }) => {
  // Arrange : un premier passage crée le stockage de l'app, puis une séance y est posée
  await page.goto(GUIDED);
  await expect(page.getByRole("heading", { level: 1, name: INSTALL_TITLE })).toBeVisible();
  await putStoredSession(page, storedMeeting);

  // Act
  await page.reload();

  // Assert : pas d'écran d'installation ; le modèle manque, donc l'écran du téléchargement, avec le bandeau
  await expect(page.getByRole("heading", { level: 1, name: "Avant la première réunion, un téléchargement" })).toBeVisible();
  await expect(page.locator("#view-install")).toBeHidden();
  const banner = page.locator("#install-banner");
  await expect(banner).toBeVisible();
  await expect(banner).toContainText("elle ne verra pas les séances de cet onglet");
  await expect(banner).toContainText("Partager d'abord le texte");
  // le guide de l'appareil se déplie dans le bandeau
  await banner.locator("summary").click();
  await expect(banner.locator("summary")).toHaveText("Ajouter à l'écran d'accueil");
  await expect(banner.locator(browserName === "webkit" ? "#install-ios" : "#install-android")).toBeVisible();
});

// Critère 5, modèle. Mutation : tabUsed ne regarde plus le modèle (missingBytes, modelWasReady).
test("#17 : onglet où le modèle est déjà chargé : accès direct à l'accueil, avec le bandeau", async ({ page }) => {
  // Arrange : le choix de rester dans le navigateur, puis le modèle chargé
  await page.goto(GUIDED);
  await page.getByRole("button", { name: "Utiliser dans le navigateur" }).click();
  await expectReady(page);

  // Act
  await page.reload();

  // Assert
  await expect(page.locator("#view-home")).toBeVisible();
  await expect(page.locator("#view-install")).toBeHidden();
  await expect(page.locator("#install-banner")).toBeVisible();
});
