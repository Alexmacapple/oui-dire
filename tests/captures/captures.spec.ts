// Ticket #14 : une capture réelle de chaque écran de l'app, en largeur téléphone, avant toute correction.
// Les captures vont dans docs/preuves/ticket-14-avant-<écran>.png ; un écran qui déborde du viewport a aussi
// une capture pleine page (suffixe -page). Ce fichier ne vérifie rien de l'app : il la met dans chaque état.
import { fileURLToPath } from "node:url";
import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import {
  chooseImportFile, expectReady, fakeMicDone, putStoredSession, putStoredSlice, repeatedWav, setStoragePersistence,
  slowEngine, startRecording, useFakeMic, watchOutbox,
} from "../support/app.ts";

const ORIGIN = "http://127.0.0.1:8891/oui-dire/";
const OUT = fileURLToPath(new URL("../../docs/preuves/", import.meta.url));

// le service worker est bloqué : l'interception réseau de Playwright reste fiable dans WebKit
test.use({ serviceWorkers: "block" });

// CAPTURES_ETAT (avant ou apres) est obligatoire : un défaut écraserait les captures « avant » versionnées
const ETAT = process.env.CAPTURES_ETAT ?? "";
if (ETAT !== "avant" && ETAT !== "apres") throw new Error("Préciser CAPTURES_ETAT=avant ou CAPTURES_ETAT=apres.");

const at = (hours: number, minutes: number) => new Date(2026, 11, 9, hours, minutes).getTime();

/** Capture le viewport ; si la page déborde, ajoute la pleine page. Journalise les dimensions pour le compte rendu. */
async function shot(page: Page, name: string, settle = 500): Promise<void> {
  await page.waitForTimeout(settle);
  await page.screenshot({ path: `${OUT}ticket-14-${ETAT}-${name}.png` });
  const size = await page.evaluate(() => ({
    scrollHeight: document.documentElement.scrollHeight, innerHeight: window.innerHeight,
    scrollWidth: document.documentElement.scrollWidth, innerWidth: window.innerWidth,
  }));
  const overflows = size.scrollHeight > size.innerHeight + 2;
  if (overflows) await page.screenshot({ path: `${OUT}ticket-14-${ETAT}-${name}-page.png`, fullPage: true });
  console.log(`[capture] ${name} : page ${size.scrollHeight} px pour ${size.innerHeight} px visibles${overflows ? " (pleine page ajoutée)" : ""}${size.scrollWidth > size.innerWidth ? ` ; DÉBORDEMENT HORIZONTAL ${size.scrollWidth} > ${size.innerWidth}` : ""}`);
}

type Piece = Record<string, unknown>;
const piece = (id: string, start: number, end: number, extra: Piece = {}): Piece => ({
  id, startedAt: start, endedAt: end, state: "done", savedSeconds: 1140, slices: 1, audioDeleted: false, transcribedSeconds: 1140,
  segments: [
    { start: 0, end: 4, text: "Bonjour à tous, merci d'être venus." },
    { start: 4.5, end: 9, text: "Premier point : le calendrier de la rentrée et les salles réservées." },
    { start: 9.5, end: 14, text: "Je propose que nous nous retrouvions mardi prochain à neuf heures." },
  ],
  ...extra,
});
const session = (id: string, createdAt: number, pieces: Piece[], extra: Piece = {}): Record<string, unknown> => ({
  schema: 1, id, createdAt, language: "fr", speakers: false, speakerNames: {}, pieces, ...extra,
});

/** Ouvre l'app, attend le modèle, écrit les séances (et leur audio de silence), puis va à la vue demandée. */
async function openWith(page: Page, sessions: Record<string, unknown>[], hash = "", query = ""): Promise<void> {
  await page.goto(ORIGIN + query);
  await expectReady(page);
  for (const stored of sessions) {
    await putStoredSession(page, stored);
    for (const p of stored.pieces as { id: string; slices: number; savedSeconds: number }[]) {
      if (p.slices > 0) await putStoredSlice(page, stored.id as string, p.id, 0, Math.min(p.savedSeconds, 60));
    }
  }
  await page.goto(`${ORIGIN}${query}${hash}`);
  await page.reload();
  await expectReady(page);
}

const MEETING = session("reunion", at(14, 2), [piece("a", at(14, 2), at(14, 21))]);
const INTERRUPTED = session("coupee", at(9, 30), [piece("b", at(9, 30), at(9, 52), { state: "interrupted", savedSeconds: 1300, transcribedSeconds: 1300 })]);
const IMPORTED = session("importee", at(8, 10), [piece("c", at(8, 10), at(8, 40), { savedSeconds: 1800, transcribedSeconds: 1800 })], { importedFrom: "reunion-equipe.m4a" });

/** Retient la requête du plus gros fichier du modèle tant que `release()` n'est pas appelée : le téléchargement s'arrête à mi-chemin. */
async function holdModelDownload(page: Page): Promise<() => void> {
  let release = () => {};
  const gate = new Promise<void>((resolve) => (release = resolve));
  await page.route("**/models/nano-q4/encoder.onnx.data", async (route) => {
    await gate;
    await route.continue();
  });
  return release;
}

test("premier lancement : explication puis progression", async ({ page }) => {
  const release = await holdModelDownload(page);
  await page.goto(ORIGIN);
  await expect(page.locator("#view-first")).toBeVisible();
  await expect(page.locator("#download-label")).toContainText(/Mo sur/, { timeout: 60_000 });
  await expect.poll(() => page.locator("#download").evaluate((bar: HTMLProgressElement) => bar.value / bar.max)).toBeGreaterThan(0.05);
  await shot(page, "premier-lancement-progression");
  if (ETAT !== "avant") {
    await expect(page.locator("#first-awake")).toBeVisible({ timeout: 30_000 });
    await shot(page, "premier-lancement-ecran-allume");
  }
  release();
  await expectReady(page);
});

test("premier lancement : explication avant tout téléchargement", async ({ page }) => {
  // tout le modèle est retenu : l'écran reste sur l'explication
  await page.route("**/models/nano-q4/**", () => new Promise(() => {}));
  await page.goto(ORIGIN);
  await expect(page.locator("#view-first")).toBeVisible();
  await expect(page.locator("#first-size")).toHaveText("308 Mo");
  await shot(page, "premier-lancement");
});

test("retour au premier lancement après effacement des données", async ({ page }) => {
  await openWith(page, [MEETING]);
  await page.evaluate(async () => {
    const root = await navigator.storage.getDirectory().catch(() => null);
    const names: string[] = [];
    if (root) for await (const name of (root as unknown as { keys(): AsyncIterable<string> }).keys()) names.push(name);
    for (const name of names) await root!.removeEntry(name);
    await caches.delete("cohere-transcribe-web-v1");
  });
  const release = await holdModelDownload(page);
  await page.goto(ORIGIN);
  await page.reload();
  await expect(page.locator("#first-cleared")).toBeVisible();
  await expect(page.locator("#download-label")).toContainText(/Mo sur/, { timeout: 60_000 });
  await shot(page, "premier-lancement-donnees-effacees");
  release();
  await expectReady(page);
});

test("accueil vide, accueil avec séances", async ({ page }) => {
  await page.goto(ORIGIN);
  await expectReady(page);
  await shot(page, "accueil-vide");
  await openWith(page, [MEETING, INTERRUPTED, IMPORTED]);
  await expect(page.locator("#sessions li")).toHaveCount(3);
  await shot(page, "accueil-seances");
});

test("stockage persistant refusé", async ({ page }) => {
  await setStoragePersistence(page, false);
  await page.goto(ORIGIN);
  await expectReady(page);
  await expect(page.locator("#storage-notice")).toBeVisible();
  await shot(page, "accueil-stockage-refuse");
});

test("échec du stockage du modèle", async ({ page }) => {
  await page.addInitScript(() => {
    StorageManager.prototype.getDirectory = async () => { throw new DOMException("Storage refused", "SecurityError"); };
    CacheStorage.prototype.open = async () => { throw new DOMException("Storage refused", "SecurityError"); };
  });
  await page.goto(ORIGIN);
  await expectReady(page);
  await expect(page.locator("#model-notice")).toBeVisible();
  await shot(page, "accueil-modele-non-conserve");
});

test("micro refusé", async ({ page }) => {
  await page.goto(ORIGIN);
  await expectReady(page);
  await page.evaluate(() => {
    MediaDevices.prototype.getUserMedia = async () => { throw new DOMException("Permission denied", "NotAllowedError"); };
  });
  await page.getByRole("button", { name: "Démarrer l'enregistrement" }).click();
  await expect(page.getByRole("alert")).toBeVisible();
  await shot(page, "micro-refuse");
});

test("réglages et à propos", async ({ page }) => {
  await page.goto(ORIGIN);
  await expectReady(page);
  await page.getByRole("link", { name: "Réglages" }).click();
  await expect(page.locator("#view-settings")).toBeVisible();
  await shot(page, "reglages");
  await page.getByRole("link", { name: "À propos et mentions" }).click();
  await expect(page.locator("#view-about")).toBeVisible();
  await shot(page, "a-propos");
});

test("séances stockées : terminée, interrompue, reprise, importée, confirmations", async ({ page }) => {
  const resumed = session("reprise", at(10, 0), [
    piece("d", at(10, 0), at(10, 22), { state: "interrupted", savedSeconds: 1300, transcribedSeconds: 1300 }),
    piece("e", at(10, 40), at(11, 5), { savedSeconds: 1500, transcribedSeconds: 1500 }),
  ]);
  await openWith(page, [MEETING, INTERRUPTED, IMPORTED, resumed], "#seance/reunion");
  await expect(page.locator("#session-text")).toContainText("mardi prochain");
  await shot(page, "seance-terminee");

  await page.getByRole("button", { name: "Supprimer l'audio" }).click();
  await expect(page.locator("#delete-confirm")).toBeVisible();
  await shot(page, "confirmation-suppression-audio");
  await page.getByRole("button", { name: "Annuler" }).click();
  await page.getByRole("button", { name: "Supprimer la séance" }).click();
  await expect(page.locator("#delete-confirm")).toBeVisible();
  await shot(page, "confirmation-suppression-seance");

  await page.goto(`${ORIGIN}#seance/coupee`);
  await expect(page.getByRole("button", { name: "Reprendre l'enregistrement" })).toBeVisible({ timeout: 60_000 });
  await shot(page, "seance-interrompue");

  await page.goto(`${ORIGIN}#seance/reprise`);
  await expect(page.locator("#session-text p.break")).toBeVisible();
  await shot(page, "seance-reprise");

  await page.goto(`${ORIGIN}#seance/importee`);
  await expect(page.locator("#session-source")).toHaveText("reunion-equipe.m4a");
  await shot(page, "seance-importee");
});

test("enregistrement en cours puis appui maintenu sur l'arrêt", async ({ page }) => {
  await page.goto(ORIGIN);
  await expectReady(page);
  await useFakeMic(page, "fr-une-voix.wav");
  await startRecording(page);
  await expect.poll(async () => (await page.locator("#final-text").innerText()).length, { timeout: 60_000 }).toBeGreaterThan(40);
  await shot(page, "enregistrement-en-cours");
  const box = await page.locator("#stop").boundingBox();
  if (!box) throw new Error("bouton d'arrêt absent");
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await shot(page, "appui-maintenu", 200); // le geste n'aboutit qu'après une seconde : capturer avant
  await page.waitForTimeout(1200);
  await page.mouse.up();
  await expect(page.locator("#view-session")).toBeVisible({ timeout: 120_000 });
});

/** Tient le bouton d'arrêt appuyé le temps du geste (une seconde). */
async function holdStopButton(page: Page): Promise<void> {
  const box = await page.locator("#stop").boundingBox();
  if (!box) throw new Error("bouton d'arrêt absent");
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.waitForTimeout(1300);
  await page.mouse.up();
}

test("fin d'enregistrement : rattrapage de l'arriéré", async ({ page }) => {
  await page.goto(ORIGIN);
  await expectReady(page);
  await slowEngine(page, 2500);
  await useFakeMic(page, "fr-deux-voix.wav");
  await startRecording(page);
  await fakeMicDone(page);
  await holdStopButton(page); // dès la fin de la parole : il reste de l'audio à transcrire
  await expect(page.getByRole("heading", { name: "Fin de la transcription" })).toBeVisible();
  await shot(page, "fin-enregistrement-rattrapage");
  await expect(page.locator("#view-session")).toBeVisible({ timeout: 300_000 });
});

test("fin d'enregistrement : rappel de partager", async ({ page }) => {
  await setStoragePersistence(page, false);
  await watchOutbox(page, { share: true });
  await page.goto(ORIGIN);
  await expectReady(page);
  await useFakeMic(page, "fr-deux-voix.wav");
  await startRecording(page);
  await fakeMicDone(page);
  // le rappel ferme ne vaut qu'au-delà d'une minute d'enregistrement
  // toute seconde après la première minute : l'horloge peut sauter une valeur sous charge
  await expect(page.locator("#clock")).toHaveText(/^00:01:(0[1-9]|[1-5]\d)$/, { timeout: 60_000 });
  await holdStopButton(page);
  await expect(page.locator("#view-session")).toBeVisible({ timeout: 120_000 });
  await expect(page.locator("#after-stop")).toContainText("Partagez le texte maintenant");
  await shot(page, "fin-enregistrement-rappel-partage");
});

test("import d'un fichier en cours", async ({ page }) => {
  await page.goto(ORIGIN);
  await expectReady(page);
  await slowEngine(page, 2500);
  await chooseImportFile(page, repeatedWav("fr-deux-voix.wav", 3));
  await expect(page.locator("#view-session")).toBeVisible({ timeout: 60_000 });
  await expect(page.locator("#session-catch-up")).toBeVisible();
  await expect.poll(async () => (await page.locator("#session-text").innerText()).length, { timeout: 60_000 }).toBeGreaterThan(30);
  await shot(page, "import-en-cours");
});

test("locuteurs : avant identification, puis étiqueté", async ({ page }) => {
  const base = session("avant", at(14, 2), [piece("a", at(14, 2), at(14, 21))]);
  await openWith(page, [base], "#seance/avant", "?locuteurs=1");
  await expect(page.locator("#speakers")).toBeVisible();
  await shot(page, "locuteurs-avant");

  const labelled = session("reunion", at(15, 2), [piece("a", at(15, 2), at(15, 21), {
    slices: 0, audioDeleted: true,
    segments: [
      { start: 0, end: 3, text: "Bonjour à tous.", speaker: 1 },
      { start: 3.2, end: 6, text: "Bonjour.", speaker: 2 },
      { start: 6.3, end: 9, text: "Premier point : le calendrier.", speaker: 1 },
      { start: 9.2, end: 12, text: "Je propose mardi.", speaker: 2 },
    ],
  })], { speakers: true });
  await putStoredSession(page, labelled);
  await page.goto(`${ORIGIN}?locuteurs=1#seance/reunion`);
  await page.reload();
  await expectReady(page);
  await expect(page.locator("#session-text")).toContainText("Je propose mardi.");
  await shot(page, "locuteurs-etiquete");
  await page.getByLabel("Nom du locuteur 2").fill("Camille");
  await page.getByLabel("Nom du locuteur 2").press("Tab");
  await shot(page, "locuteurs-renommage");
});

// États nouveaux depuis les correctifs (sans équivalent « avant »)
test("enregistrement : écran non maintenu allumé", async ({ page }) => {
  await page.addInitScript(() => Object.defineProperty(Navigator.prototype, "wakeLock", { value: undefined, configurable: true }));
  await page.goto(ORIGIN);
  await expectReady(page);
  await useFakeMic(page, "fr-une-voix.wav");
  await startRecording(page);
  await expect(page.locator("#wake-warning")).toBeVisible();
  await expect.poll(async () => (await page.locator("#final-text").innerText()).length, { timeout: 60_000 }).toBeGreaterThan(40);
  await shot(page, "enregistrement-ecran-non-maintenu");
  await holdStopButton(page);
  await expect(page.locator("#view-session")).toBeVisible({ timeout: 120_000 });
});

test("enregistrement long : dernières lignes visibles", async ({ page }) => {
  await page.goto(ORIGIN);
  await expectReady(page);
  await useFakeMic(page, "fr-deux-voix.wav");
  await startRecording(page);
  await expect(page.locator("#clock")).toHaveText(/00:00:(4[5-9]|5\d)|00:01/, { timeout: 90_000 });
  await expect.poll(async () => (await page.locator("#final-text").innerText()).length, { timeout: 60_000 }).toBeGreaterThan(300);
  await shot(page, "enregistrement-long");
  await fakeMicDone(page);
  await holdStopButton(page);
  await expect(page.locator("#view-session")).toBeVisible({ timeout: 120_000 });
});

test("locuteurs masqués : réafficher sans l'audio", async ({ page }) => {
  const hidden = session("masques", at(15, 2), [piece("a", at(15, 2), at(15, 21), {
    slices: 0, audioDeleted: true,
    segments: [
      { start: 0, end: 3, text: "Bonjour à tous.", speaker: 1 },
      { start: 3.2, end: 6, text: "Bonjour.", speaker: 2 },
      { start: 6.3, end: 9, text: "Premier point : le calendrier.", speaker: 1 },
      { start: 9.2, end: 12, text: "Je propose mardi.", speaker: 2 },
    ],
  })], { speakers: true });
  await openWith(page, [hidden], "#seance/masques", "?locuteurs=1");
  await expect(page.locator("#speakers-off")).toBeVisible();
  await shot(page, "locuteurs-etiquete-extraits");
  await page.getByRole("button", { name: "Ne plus afficher les locuteurs" }).click();
  await expect(page.getByRole("button", { name: "Afficher les locuteurs", exact: true })).toBeVisible();
  await shot(page, "locuteurs-masques");
});
