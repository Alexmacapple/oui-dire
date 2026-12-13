// Ticket #14, audit UX : les correctifs de logique (SE-1, SE-3, EN-2, PL-1). PL-3 est vérifié dans premier-lancement.spec.ts.
import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import { expectReady, ISOLATED, openReady, putStoredSession, startRecording, storedSessions, useFakeMic } from "../support/app.ts";

const at = (hours: number, minutes: number) => new Date(2026, 11, 9, hours, minutes).getTime();
const spaces = (text: string) => text.replaceAll(" ", " ");

/** Une séance dont les voix ont été distinguées et le locuteur 2 nommé, puis l'audio supprimé. */
const LABELLED = {
  schema: 1, id: "reunion", createdAt: at(14, 2), language: "fr", speakers: true, speakerNames: { 2: "Camille" },
  pieces: [
    { id: "a", startedAt: at(14, 2), endedAt: at(14, 21), state: "done", savedSeconds: 1140, slices: 0, audioDeleted: true, transcribedSeconds: 1140,
      segments: [
        { start: 0, end: 3, text: "Bonjour à tous.", speaker: 1 },
        { start: 3.2, end: 6, text: "Bonjour.", speaker: 2 },
        { start: 6.3, end: 9, text: "Premier point : le calendrier.", speaker: 1 },
        { start: 9.2, end: 12, text: "Je propose mardi.", speaker: 2 },
      ] },
  ],
};

async function openLabelled(page: Page): Promise<void> {
  await openReady(page, ISOLATED);
  await putStoredSession(page, LABELLED);
  await page.goto(`${ISOLATED}?locuteurs=1#seance/reunion`);
  await page.reload();
  await expectReady(page);
  await expect(page.locator("#session-text")).toContainText("Je propose mardi.");
}

const paragraphs = async (page: Page) => (await page.locator("#session-text p").allInnerTexts()).map(spaces);

test("SE-1 : audio supprimé, les locuteurs masqués se réaffichent avec leurs noms, sans réidentification", async ({ page }) => {
  // Arrange
  await openLabelled(page);
  const show = page.getByRole("button", { name: "Afficher les locuteurs", exact: true });
  await expect(show).toBeHidden();
  await page.getByRole("button", { name: "Ne plus afficher les locuteurs" }).click();
  await expect(page.locator("#session-text p")).toHaveText(["Bonjour à tous. Bonjour. Premier point : le calendrier. Je propose mardi."]);
  await expect(page.getByRole("button", { name: "Identifier les locuteurs" })).toBeDisabled();

  // Act
  await expect(show).toBeVisible();
  await show.focus();
  await show.press("Enter");

  // Assert : les étiquettes et le nom donné reviennent, le focus passe au bouton qui remplace « Afficher »
  await expect(page.locator("#speakers-status")).toHaveText("Les locuteurs sont de nouveau affichés.");
  expect(await paragraphs(page)).toEqual([
    "Locuteur 1 : Bonjour à tous.",
    "Camille : Bonjour.",
    "Locuteur 1 : Premier point : le calendrier.",
    "Camille : Je propose mardi.",
  ]);
  await expect(show).toBeHidden();
  await expect(page.locator("#speakers-off")).toBeFocused();
  await expect(page.getByLabel("Nom du locuteur 2")).toHaveValue("Camille");
  const [stored] = await storedSessions(page);
  expect(stored.speakers).toBe(true);
  expect(stored.speakerNames).toEqual({ 2: "Camille" });
});

test("SE-3 : sous chaque nom à donner, un extrait de ce que dit la voix, lié au champ", async ({ page }) => {
  await openLabelled(page);

  // le nom accessible du champ ne change pas ; l'extrait en est la description
  const first = page.getByLabel("Nom du locuteur 1", { exact: true });
  const second = page.getByLabel("Nom du locuteur 2", { exact: true });
  await expect(first).toHaveAccessibleName("Nom du locuteur 1");
  await expect(first).toHaveAccessibleDescription(/^2 paragraphes, dont\s*:\s*«\s*Bonjour à tous\.\s*»$/);
  await expect(second).toHaveAccessibleDescription(/^2 paragraphes, dont\s*:\s*«\s*Bonjour\.\s*»$/);
  await expect(page.locator("#speakers-names .speaker-sample")).toHaveCount(2);
});

/** Démarre un enregistrement avec le faux micro, sur un appareil dont le Wake Lock est réglé par setup. */
async function recordWith(page: Page, setup: () => void): Promise<void> {
  await page.addInitScript(setup);
  await openReady(page, ISOLATED);
  await useFakeMic(page, "fr-une-voix.wav");
  await startRecording(page);
}

const WAKE_WARNING = /L'écran n'est pas maintenu allumé\s*: s'il s'éteint, l'enregistrement s'arrête\./;

test("EN-2 : navigateur sans Wake Lock, l'écran d'enregistrement dit le risque et quoi faire", async ({ page }) => {
  await recordWith(page, () => {
    delete (Navigator.prototype as unknown as Record<string, unknown>).wakeLock;
  });
  const warning = page.locator("#wake-warning");
  await expect(warning).toBeVisible();
  await expect(warning).toHaveText(WAKE_WARNING);
  await expect(warning).toContainText("Verrouillage automatique");
  // pas une alerte ARIA : #failure doit rester la seule alerte de la page ; le message passe par l'annonceur poli
  await expect(page.locator("#wake-warning[role]")).toHaveCount(0);
  await expect(page.getByRole("alert").filter({ hasText: WAKE_WARNING })).toHaveCount(0);
  await expect(page.locator("#announcer")).toHaveAttribute("aria-live", "polite");
  await expect(page.locator("#announcer")).toHaveText(new RegExp(`^Enregistrement démarré\\. ${WAKE_WARNING.source}`));
});

test("EN-2 : Wake Lock refusé, l'alerte s'affiche", async ({ page }) => {
  await recordWith(page, () => {
    Object.defineProperty(Navigator.prototype, "wakeLock", {
      configurable: true,
      get: () => ({ request: async () => { throw new DOMException("refusé", "NotAllowedError"); } }),
    });
  });
  await expect(page.locator("#wake-warning")).toBeVisible();
  await expect(page.locator("#wake-warning")).toHaveText(WAKE_WARNING);
});

test("EN-2 : Wake Lock refusé après l'annonce du démarrage, l'alerte s'y ajoute sans l'écraser", async ({ page }) => {
  // Arrange : le refus arrive après la fin de startRecording (cas de Chromium headless, sans permission d'écran)
  await recordWith(page, () => {
    Object.defineProperty(Navigator.prototype, "wakeLock", {
      configurable: true,
      get: () => ({
        request: () => new Promise((_, reject) => setTimeout(() => reject(new DOMException("refusé", "NotAllowedError")), 300)),
      }),
    });
  });

  // Assert : l'alerte est visible, et l'annonceur dit toujours le démarrage, suivi de l'alerte
  // (mutation : dans renderRecording de src/main.ts, remplacer
  //  « announce(startAnnounced ? `${startAnnounced} ${WAKE_WARNING}` : WAKE_WARNING) » par « announce(WAKE_WARNING) »)
  await expect(page.locator("#wake-warning")).toBeVisible();
  await expect(page.locator("#announcer")).toHaveText(new RegExp(`^Enregistrement démarré\\. ${WAKE_WARNING.source}`));
});

test("EN-2 : verrou relâché par le système, l'alerte s'affiche, puis disparaît quand il est repris", async ({ page }) => {
  // Arrange : un faux verrou d'écran, relâchable comme le fait le système, et une visibilité de page pilotable
  await recordWith(page, () => {
    type Sentinel = EventTarget & { released: boolean; release: () => Promise<void> };
    const log = { sentinels: [] as Sentinel[], visibility: "visible" };
    Object.assign(window, { wakeLog: log });
    Object.defineProperty(Navigator.prototype, "wakeLock", {
      configurable: true,
      get: () => ({
        request: async () => {
          const sentinel: Sentinel = Object.assign(new EventTarget(), {
            released: false,
            release: async () => {
              if (sentinel.released) return;
              sentinel.released = true;
              sentinel.dispatchEvent(new Event("release"));
            },
          });
          log.sentinels.push(sentinel);
          return sentinel;
        },
      }),
    });
    Object.defineProperty(Document.prototype, "visibilityState", { configurable: true, get: () => log.visibility });
  });
  type WakeLog = { sentinels: (EventTarget & { released: boolean })[]; visibility: string };
  const warning = page.locator("#wake-warning");
  await expect(page.locator("#clock-caption")).toContainText("Écran maintenu allumé");
  await expect(warning).toBeHidden();
  await expect(page.locator("#announcer")).toHaveText("Enregistrement démarré.");

  // Act : le système relâche le verrou (page à l'arrière-plan)
  await page.evaluate(() => {
    const log = (window as unknown as { wakeLog: WakeLog }).wakeLog;
    log.visibility = "hidden";
    for (const sentinel of log.sentinels.filter((held) => !held.released)) {
      sentinel.released = true;
      sentinel.dispatchEvent(new Event("release"));
    }
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await expect(warning).toBeVisible();
  await expect(warning).toHaveText(WAKE_WARNING);
  // annoncée une fois par l'annonceur poli, sans rôle alert
  await expect(page.locator("#announcer")).toHaveText(WAKE_WARNING);
  await expect(page.locator("#wake-warning[role]")).toHaveCount(0);

  // retour au premier plan : le verrou est repris, l'alerte disparaît
  await page.evaluate(() => {
    const log = (window as unknown as { wakeLog: WakeLog }).wakeLog;
    log.visibility = "visible";
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await expect(warning).toBeHidden();
  await expect(page.locator("#clock-caption")).toContainText("Écran maintenu allumé");
});

type FirstLaunchWakeLog = { requests: number; releasedByApp: number; held: number; seen: string[] };

/**
 * Pose, avant le chargement de la page, un faux verrou d'écran qui compte demandes et relâchements (ou refuse chaque
 * demande si refuse vaut true), et relève chaque texte de #first-awake affiché sur l'écran de premier lancement.
 */
async function spyFirstLaunchWakeLock(page: Page, refuse: boolean): Promise<() => Promise<FirstLaunchWakeLog>> {
  await page.addInitScript((refused: boolean) => {
    type Sentinel = EventTarget & { released: boolean; release: () => Promise<void> };
    const log = { requests: 0, releasedByApp: 0, sentinels: [] as Sentinel[], seen: [] as string[] };
    Object.assign(window, { wakeLog: log });
    Object.defineProperty(Navigator.prototype, "wakeLock", {
      configurable: true,
      get: () => ({
        request: async () => {
          log.requests++;
          if (refused) throw new DOMException("refusé", "NotAllowedError");
          const sentinel: Sentinel = Object.assign(new EventTarget(), {
            released: false,
            release: async () => {
              if (sentinel.released) return;
              sentinel.released = true;
              log.releasedByApp++;
              sentinel.dispatchEvent(new Event("release"));
            },
          });
          log.sentinels.push(sentinel);
          return sentinel;
        },
      }),
    });
    new MutationObserver(() => {
      const note = document.getElementById("first-awake");
      const view = document.getElementById("view-first");
      if (!note || note.hidden || !view || view.hidden) return;
      const text = note.textContent ?? "";
      if (text && log.seen.at(-1) !== text) log.seen.push(text);
    }).observe(document, { subtree: true, childList: true, characterData: true, attributes: true });
  }, refuse);
  type WakeLog = { requests: number; releasedByApp: number; sentinels: { released: boolean }[]; seen: string[] };
  return () => page.evaluate(() => {
    const { requests, releasedByApp, sentinels, seen } = (window as unknown as { wakeLog: WakeLog }).wakeLog;
    return { requests, releasedByApp, held: sentinels.filter((sentinel) => !sentinel.released).length, seen };
  });
}

test("PL-1 : pendant le téléchargement du premier lancement, l'écran est maintenu allumé et l'app le dit, puis le verrou est rendu", async ({ page }) => {
  // Arrange : un faux verrou d'écran qui compte demandes et relâchements, et le relevé de #first-awake
  const wakeLog = await spyFirstLaunchWakeLock(page, false);

  // Act : un appareil qui n'a rien
  await page.goto(ISOLATED);
  await expect(page.locator("#view-first")).toBeVisible();
  await expectReady(page);

  // Assert : demandé une fois, annoncé pendant le téléchargement, rendu à la fin
  await expect(page.locator("#view-first")).toBeHidden();
  await expect.poll(wakeLog).toEqual({
    requests: 1,
    releasedByApp: 1,
    held: 0,
    seen: ["L'écran est maintenu allumé jusqu'à la fin du téléchargement."],
  });
});

test("PL-1 : Wake Lock refusé au premier lancement, l'app dit que l'écran n'a pas pu être maintenu allumé", async ({ page }) => {
  // Arrange : chaque demande de verrou d'écran est refusée
  const wakeLog = await spyFirstLaunchWakeLock(page, true);

  // Act : un appareil qui n'a rien
  await page.goto(ISOLATED);
  await expect(page.locator("#view-first")).toBeVisible();
  await expectReady(page);

  // Assert : demandé une fois, et le refus dit quoi faire pendant le téléchargement
  await expect(page.locator("#view-first")).toBeHidden();
  await expect.poll(wakeLog).toEqual({
    requests: 1,
    releasedByApp: 0,
    held: 0,
    seen: ["L'écran n'a pas pu être maintenu allumé : gardez-le allumé et l'app ouverte jusqu'à la fin du téléchargement."],
  });
});

test("PL-1 : modèle déjà sur l'appareil, aucun verrou d'écran n'est demandé au lancement", async ({ page }) => {
  // Arrange : un premier lancement télécharge le modèle ; l'espion est reposé à chaque chargement de page
  const wakeLog = await spyFirstLaunchWakeLock(page, false);
  await page.goto(ISOLATED);
  await expect(page.locator("#view-first")).toBeVisible();
  await expectReady(page);

  // Act : second lancement, le modèle est déjà là
  await page.reload();
  await expectReady(page);

  // Assert : pas d'écran de premier lancement, et aucune demande de verrou
  await expect(page.locator("#view-first")).toBeHidden();
  expect(await wakeLog()).toEqual({ requests: 0, releasedByApp: 0, held: 0, seen: [] });
});

test("A11Y : la barre d'enregistrement est une zone de repère nommée, à l'accueil comme pendant l'enregistrement", async ({ page }) => {
  // accesslint (site publié) : #dock était hors de toute zone de repère ; il devient une région « Enregistrement »
  // (mutation qui doit faire échouer ce test : dans app/index.html, remettre <div class="dock" id="dock">)
  await openReady(page, ISOLATED);
  const dock = page.getByRole("region", { name: "Enregistrement" });
  await expect(dock.getByRole("button", { name: "Démarrer l'enregistrement" })).toBeVisible();
  await useFakeMic(page, "fr-courte.wav");
  await startRecording(page);
  await expect(dock.getByRole("button", { name: "Maintenir pour arrêter" })).toBeVisible();
});

test("r1-z03-003 : un micro déjà muet au démarrage est annoncé avec le démarrage, pas seulement affiché", async ({ page }) => {
  // Arrange : la piste du faux micro est muette dès sa création (appel en cours, par exemple)
  await openReady(page, ISOLATED);
  await useFakeMic(page, "fr-courte.wav");
  await page.evaluate(() => {
    const original = MediaDevices.prototype.getUserMedia;
    MediaDevices.prototype.getUserMedia = async function (...args) {
      const stream = await original.apply(this, args);
      Object.defineProperty(stream.getAudioTracks()[0], "muted", { configurable: true, get: () => true });
      return stream;
    };
  });

  // Act
  await startRecording(page);

  // Assert : l'alerte est visible et l'annonceur la dit (mutation : dans startRecording de src/main.ts, retirer
  // « mutedWarning.hidden ? "" : MICROPHONE_MUTED » de la liste des alertes annoncées)
  await expect(page.locator("#mic-muted-warning")).toBeVisible();
  await expect(page.locator("#announcer")).toContainText("Enregistrement démarré.");
  await expect(page.locator("#announcer")).toContainText("Le micro ne capte plus rien");
});

test("r1-z04-003 : un micro déjà coupé au démarrage finit comme une coupure ordinaire : séance interrompue, cause dite, reprise proposée", async ({ page }) => {
  // Arrange : la piste du faux micro est déjà terminée quand l'app la reçoit (appel en cours, par exemple)
  await openReady(page, ISOLATED);
  await useFakeMic(page, "fr-courte.wav");
  await page.evaluate(() => {
    const original = MediaDevices.prototype.getUserMedia;
    MediaDevices.prototype.getUserMedia = async function (...args) {
      const stream = await original.apply(this, args);
      stream.getAudioTracks()[0].stop(); // readyState « ended » : aucun événement ne viendra
      return stream;
    };
  });

  // Act
  await page.getByRole("button", { name: "Démarrer l'enregistrement" }).click();

  // Assert : l'écran d'enregistrement ne reste pas affiché ; la séance est interrompue, la coupure est dite
  // (mutation : dans src/main.ts, renderRecording, remplacer
  //  « if (view.interrupted && recording && !stopping) » par « if (false) »)
  await expect(page.locator("#view-session")).toBeVisible({ timeout: 30_000 });
  await expect(page.locator("#recording-band")).toBeHidden();
  await expect(page.getByRole("alert")).toContainText("Le micro a été coupé");
  await expect(page.locator("#session-notice-text")).toContainText("Séance interrompue");
  await expect(page.locator("#view-session").getByRole("button", { name: "Reprendre l'enregistrement" })).toBeVisible();
  expect((await storedSessions(page)).map((session) => session.pieces.at(-1)!.state)).toEqual(["interrupted"]);
});
