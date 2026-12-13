// Ticket #7 : une séance enregistrée, sauvegardée au fil de l'eau, listée, relue et réécoutée.
import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import { dictate, expectNoOffsiteRequests, expectReady, fakeMicDone, forbidOffsiteRequests, confirmStop, ISOLATED, MAX_WER, openReady, references, slowEngine, startRecording, stopRecording, storedAudioSeconds, storedSessions, useFakeMic } from "../support/app.ts";
import { wer } from "../support/wer.ts";

const ONE_VOICE = "fr-une-voix.wav";
const TWO_VOICES = "fr-deux-voix.wav";

/** « 00:21 » ou « 1:04:37 » en secondes. */
const seconds = (shown: string) => shown.split(":").map(Number).reduce((total, part) => total * 60 + part, 0);

test("une séance dictée est listée après l'arrêt, avec son texte, sa durée et son audio", async ({ page, context, browserName }, testInfo) => {
  // Arrange : aucune requête hors du serveur local, garde posé avant le chargement de la page
  const offsite = await forbidOffsiteRequests(context);
  await openReady(page, ISOLATED);
  await expect(page.getByRole("heading", { name: "Aucune séance" })).toBeVisible();
  await useFakeMic(page, ONE_VOICE);

  // Act : dicter, arrêter, revenir à l'accueil
  const text = await dictate(page);
  const shownDuration = seconds(await page.locator("#session-duration").innerText());
  const [stored] = await storedSessions(page);
  const audioSeconds = await storedAudioSeconds(page, stored.id);
  await page.getByRole("button", { name: "Lire" }).click();
  await expect(page.getByRole("button", { name: "Pause" })).toBeVisible();
  const audioDuration = () => page.evaluate(() => (document.getElementById("player-audio") as HTMLAudioElement).duration);
  await expect.poll(audioDuration, "le lecteur connaît la durée de l'audio").toBeGreaterThan(1);
  const playable = await audioDuration();
  await page.getByRole("link", { name: "Séances" }).click();

  // Assert : le texte, la durée, la liste, le stockage, la réécoute
  const rate = wer(references[ONE_VOICE].text, text);
  console.log(`[${testInfo.project.name}] séance : WER ${(rate * 100).toFixed(1)} %, ${shownDuration} s affichées, ${audioSeconds.toFixed(1)} s d'audio stockées\n  texte : ${text}`);
  expect(rate, `texte de la séance : ${text}`).toBeLessThanOrEqual(MAX_WER);
  expect(shownDuration, "la durée couvre au moins le fichier dicté").toBeGreaterThanOrEqual(Math.floor(references[ONE_VOICE].seconds));
  expect(shownDuration).toBeLessThan(references[ONE_VOICE].seconds + 15);

  await expect(page.getByRole("heading", { name: "1 séance" })).toBeVisible();
  const item = page.locator("#sessions li");
  await expect(item).toHaveCount(1);
  expect(seconds(await item.locator(".session-meta .figures").innerText())).toBe(shownDuration);
  const excerpt = (await item.locator(".session-excerpt").innerText()).replace(/…$/, "");
  expect(text.replace(/\s+/g, " ").startsWith(excerpt), `l'extrait « ${excerpt} » est le début du texte`).toBe(true);
  expect(excerpt.length).toBeGreaterThan(20);

  expect(stored.schema).toBe(1);
  expect(stored.language).toBe("fr");
  expect(stored.pieces.map((piece) => piece.state)).toEqual(["done"]);
  expect(Math.abs(audioSeconds - stored.pieces[0].savedSeconds), "l'audio stocké correspond à la durée de la fiche").toBeLessThan(0.01);
  expect(Math.abs(playable - audioSeconds), "l'audio réécouté dure ce qui est stocké").toBeLessThan(0.5);
  // Dans WebKit, l'interception est aveugle sous service worker (voir hors-connexion.spec.ts) : vérifié sous Chromium seulement.
  if (browserName === "chromium") await expectNoOffsiteRequests(page, offsite);
  else testInfo.annotations.push({ type: "non vérifié", description: "requêtes hors site invisibles pour Playwright dans WebKit sous service worker" });
});

test("pendant l'enregistrement, la séance est dans le stockage avec son texte, mise à jour au moins toutes les 5 secondes", async ({ page }) => {
  // Arrange
  await openReady(page, ISOLATED);
  await useFakeMic(page, TWO_VOICES);

  // Act : enregistrer, et relever la fiche stockée deux fois par seconde pendant 16 secondes
  await startRecording(page);
  const samples: { at: number; saved: number; text: string; state: string }[] = [];
  const begun = Date.now();
  while (Date.now() - begun < 16_000) {
    const [session] = await storedSessions(page);
    const piece = session?.pieces[0];
    if (piece) samples.push({ at: Date.now(), saved: piece.savedSeconds, text: piece.segments.map((segment) => segment.text).join(" "), state: piece.state });
    await page.waitForTimeout(500);
  }
  const onScreen = await page.locator("#final-text").innerText();
  await stopRecording(page);

  // Assert : présente dès le début, toujours « en cours », audio et texte qui avancent sans trou de plus de 5 s
  expect(samples.length).toBeGreaterThan(20);
  expect(new Set(samples.map((sample) => sample.state))).toEqual(new Set(["recording"]));
  const saves = samples.filter((sample, index) => index === 0 || sample.saved !== samples[index - 1].saved);
  const gaps = saves.slice(1).map((save, index) => save.at - saves[index].at);
  console.log(`sauvegardes relevées : ${saves.map((save) => save.saved.toFixed(1)).join(" s, ")} s ; écarts ${gaps.join(" ms, ")} ms`);
  expect(saves.length, "au moins trois tranches en 16 secondes").toBeGreaterThanOrEqual(3);
  expect(Math.max(...gaps), "jamais plus de 5 s (et la marge du relevé) entre deux sauvegardes").toBeLessThanOrEqual(5_800);
  const last = samples.at(-1)!;
  expect(last.text, "le texte transcrit jusque-là est dans le stockage").toMatch(/\p{L}{3,}/u);
  expect(onScreen.startsWith(last.text.trim().slice(0, 30)), `le texte stocké « ${last.text} » est celui de l'écran « ${onScreen} »`).toBe(true);
});

test("l'écran est maintenu allumé : demandé au démarrage, repris au retour au premier plan, relâché à l'arrêt", async ({ page }) => {
  // Arrange : un faux verrou d'écran qui compte les demandes, et une visibilité de page pilotable
  await page.addInitScript(() => {
    type Sentinel = EventTarget & { released: boolean; release: () => Promise<void> };
    const log = { requests: 0, releasedByApp: 0, sentinels: [] as Sentinel[], visibility: "visible" };
    Object.assign(window, { wakeLog: log });
    Object.defineProperty(Navigator.prototype, "wakeLock", {
      configurable: true,
      get: () => ({
        request: async () => {
          log.requests++;
          const sentinel = Object.assign(new EventTarget(), {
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
    Object.defineProperty(Document.prototype, "visibilityState", { configurable: true, get: () => log.visibility });
  });
  type WakeLog = { requests: number; releasedByApp: number; sentinels: (EventTarget & { released: boolean })[]; visibility: string };
  const wakeLog = () => page.evaluate(() => {
    const { requests, releasedByApp, sentinels } = (window as unknown as { wakeLog: WakeLog }).wakeLog;
    return { requests, releasedByApp, held: sentinels.filter((sentinel) => !sentinel.released).length };
  });
  const setVisibility = (state: "visible" | "hidden") => page.evaluate((value) => {
    const log = (window as unknown as { wakeLog: WakeLog }).wakeLog;
    log.visibility = value;
    if (value === "hidden") {
      // le système relâche le verrou quand la page passe à l'arrière-plan
      for (const sentinel of log.sentinels.filter((held) => !held.released)) {
        sentinel.released = true;
        sentinel.dispatchEvent(new Event("release"));
      }
    }
    document.dispatchEvent(new Event("visibilitychange"));
  }, state);
  await openReady(page, ISOLATED);
  await useFakeMic(page, ONE_VOICE);
  // un contexte neuf est un premier lancement : le verrou pris pendant le téléchargement du modèle doit être rendu
  expect((await wakeLog()).held, "aucun verrou tenu avant l'enregistrement").toBe(0);
  await page.evaluate(() => {
    const log = (window as unknown as { wakeLog: WakeLog }).wakeLog;
    log.requests = 0;
    log.releasedByApp = 0;
  });

  // Act et Assert : démarrage
  await startRecording(page);
  await expect.poll(wakeLog).toEqual({ requests: 1, releasedByApp: 0, held: 1 });
  await expect(page.locator("#clock-caption")).toContainText("Écran maintenu allumé");

  // passage à l'arrière-plan : le verrou est perdu, et l'écran le dit ; pas de nouvelle demande tant que la page est cachée
  await setVisibility("hidden");
  await expect.poll(wakeLog).toEqual({ requests: 1, releasedByApp: 0, held: 0 });
  await expect(page.locator("#clock-caption")).toContainText("L'écran peut s'éteindre");

  // retour au premier plan : le verrou est repris
  await setVisibility("visible");
  await expect.poll(wakeLog).toEqual({ requests: 2, releasedByApp: 0, held: 1 });
  await expect(page.locator("#clock-caption")).toContainText("Écran maintenu allumé");

  // arrêt : le verrou est relâché, et un retour au premier plan ne le reprend plus
  await stopRecording(page);
  expect(await wakeLog()).toEqual({ requests: 2, releasedByApp: 1, held: 0 });
  await setVisibility("hidden");
  await setVisibility("visible");
  expect(await wakeLog()).toEqual({ requests: 2, releasedByApp: 1, held: 0 });
});

test("un second onglet ne peut pas démarrer d'enregistrement tant que le premier enregistre", async ({ page, context }) => {
  // Arrange : le premier onglet enregistre
  await openReady(page, ISOLATED);
  await useFakeMic(page, ONE_VOICE);
  await startRecording(page);
  const second = await context.newPage();
  await openReady(second, ISOLATED);
  await useFakeMic(second, ONE_VOICE);

  // Act : le second onglet tente de démarrer
  await second.getByRole("button", { name: "Démarrer l'enregistrement" }).click();

  // Assert : refus expliqué, pas d'écran d'enregistrement, pas de seconde séance, micro rendu
  await expect(second.getByRole("alert")).toContainText("déjà en cours dans un autre onglet");
  await expect(second.locator("#recording-band")).toBeHidden();
  await expect(second.locator("#view-home")).toBeVisible();
  expect(await storedSessions(second)).toHaveLength(1);
  await expect(page.locator("#recording-band")).toBeVisible();

  // le premier s'arrête : le second peut alors enregistrer
  await stopRecording(page);
  await startRecording(second);
  await stopRecording(second);
  expect(await storedSessions(second)).toHaveLength(2);
});

test("à l'arrêt avec un arriéré, la progression s'affiche et le texte se complète", async ({ page }, testInfo) => {
  // Arrange : un moteur ralenti, pour que la transcription prenne du retard sur la parole
  await openReady(page, ISOLATED);
  await slowEngine(page, 2500);
  await useFakeMic(page, TWO_VOICES);
  await startRecording(page);
  await fakeMicDone(page);

  // Act : arrêter dès la fin de la parole, avant que tout soit transcrit
  const atStop = await page.locator("#final-text").innerText();
  await confirmStop(page);

  // Assert : l'écran annonce le rattrapage et sa progression, l'enregistrement n'est plus signalé en cours
  await expect(page.getByRole("heading", { name: "Fin de la transcription" })).toBeVisible();
  await expect(page.locator("#recording-band")).toBeHidden();
  const bar = page.locator("#catch-up-progress");
  await expect(bar).toBeVisible();
  const total = Number(await bar.getAttribute("max"));
  expect(total, "secondes d'audio à rattraper").toBeGreaterThan(1);
  await expect(page.locator("#catch-up-text")).toContainText(/Il reste \d+ s d'audio à transcrire/);
  // l'audio est déjà en sécurité pendant le rattrapage
  const [during] = await storedSessions(page);
  expect(during.pieces[0].savedSeconds).toBeGreaterThan(references[TWO_VOICES].seconds);

  // puis le texte complet
  await expect(page.locator("#view-session")).toBeVisible({ timeout: 180_000 });
  const text = await page.locator("#session-text").innerText();
  const rate = wer(references[TWO_VOICES].text, text);
  console.log(`[${testInfo.project.name}] arriéré de ${total.toFixed(1)} s : ${atStop.length} caractères à l'arrêt, ${text.length} à la fin, WER ${(rate * 100).toFixed(1)} %`);
  expect(text.length, "le texte s'est complété après l'arrêt").toBeGreaterThan(atStop.length);
  expect(rate, `texte de la séance : ${text}`).toBeLessThanOrEqual(MAX_WER);
  const [after] = await storedSessions(page);
  expect(after.pieces[0].state).toBe("done");
  expect(after.pieces[0].transcribedSeconds).toBe(after.pieces[0].savedSeconds);
});

/** Écrit une fiche brute dans le stockage, comme l'aurait fait une autre version de l'app. */
async function putRawSession(page: Page, record: Record<string, unknown>): Promise<void> {
  await page.evaluate((value) => new Promise<void>((resolve, reject) => {
    const open = indexedDB.open("oui-dire");
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const transaction = open.result.transaction("sessions", "readwrite");
      transaction.objectStore("sessions").put(value);
      transaction.oncomplete = () => {
        open.result.close();
        resolve();
      };
      transaction.onerror = () => reject(transaction.error);
    };
  }), record);
}

test("une séance d'un ancien format survit au changement de schéma, une séance d'un format futur est laissée intacte", async ({ page }) => {
  // Arrange : une fiche au format 0 (avant les morceaux) et une fiche d'un format que cette version ne connaît pas
  await openReady(page, ISOLATED);
  const old = { schema: 0, id: "ancienne", createdAt: new Date(2026, 11, 3, 17, 48).getTime(), seconds: 41, text: "Penser à rappeler l'imprimeur avant vendredi." };
  const future = { schema: 99, id: "future", createdAt: Date.now(), chapitres: ["inconnu de cette version"] };
  await putRawSession(page, old);
  await putRawSession(page, future);

  // Act : rouvrir l'app
  await page.reload();
  await expectReady(page);

  // Assert : la séance ancienne est listée et lisible, la fiche est réécrite au format courant
  const item = page.locator("#sessions li");
  await expect(item).toHaveCount(1);
  await expect(item).toContainText("17 h 48");
  await expect(item).toContainText("00:41");
  await expect(item).toContainText(old.text);
  await item.getByRole("link").click();
  await expect(page.locator("#session-text")).toHaveText(old.text);
  await expect(page.locator("#session-duration")).toHaveText("00:41");

  const stored = await storedSessions(page);
  const migrated = stored.find((session) => session.id === "ancienne")!;
  expect(migrated.schema).toBe(1);
  expect(migrated.pieces).toHaveLength(1);
  expect(migrated.pieces[0]).toMatchObject({ state: "done", savedSeconds: 41, segments: [{ text: old.text }] });
  // la fiche du futur n'est ni affichée ni modifiée, et l'app le dit
  expect(stored.find((session) => session.id === "future")).toEqual(future);
  await page.getByRole("link", { name: "Séances" }).click();
  await expect(page.locator("#sessions-unreadable")).toContainText("version plus récente");
});

test("le français est la langue par défaut ; une autre langue choisie est appliquée à la séance et au moteur", async ({ page }) => {
  // Arrange : relever la langue passée au moteur à chaque transcription
  await openReady(page, ISOLATED);
  await page.evaluate(() => {
    const { speech } = (globalThis as unknown as { ouiDire: { speech: { transcribeChunk: (audio: unknown, options?: { language?: string }) => Promise<unknown> } } }).ouiDire;
    const original = speech.transcribeChunk.bind(speech);
    const asked: (string | undefined)[] = [];
    Object.assign(window, { languagesAsked: asked });
    speech.transcribeChunk = (audio, options) => {
      asked.push(options?.language);
      return original(audio, options);
    };
  });
  const languagesAsked = () => page.evaluate(() => [...new Set((window as unknown as { languagesAsked: string[] }).languagesAsked)]);

  // par défaut : français
  await page.getByRole("link", { name: "Réglages" }).click();
  const choice = page.getByLabel("Langue des prochaines séances");
  await expect(choice).toHaveValue("fr");
  await expect(choice.locator("option")).toHaveCount(14);

  // Act : choisir l'anglais, puis enregistrer
  await choice.selectOption({ label: "Anglais" });
  await page.getByRole("link", { name: "Séances" }).click();
  await useFakeMic(page, ONE_VOICE);
  await dictate(page);

  // Assert : la séance est en anglais, le moteur n'a reçu que cette langue, et le choix est retenu
  await expect(page.locator("#session-language")).toHaveText("Anglais");
  expect(await languagesAsked()).toEqual(["en"]);
  expect((await storedSessions(page))[0].language).toBe("en");
  await page.reload();
  await expectReady(page);
  await page.getByRole("link", { name: "Séances" }).click();
  await page.getByRole("link", { name: "Réglages" }).click();
  await expect(page.getByLabel("Langue des prochaines séances")).toHaveValue("en");
});

test.describe("arrêt en deux gestes", () => {
  test.use({ serviceWorkers: "block" });

  test("après plusieurs retours, un toucher demande confirmation et seul le second choix arrête", async ({ page, context }, info) => {
    const offsite = await forbidOffsiteRequests(context);
    await openReady(page, ISOLATED);
    await page.click("#nav-settings");
    await page.check("#backup-enabled");
    await page.click("#nav-back");
    await useFakeMic(page, ONE_VOICE);
    await startRecording(page);
    const band = page.locator("#recording-band");
    const stop = page.getByRole("button", { name: "Arrêter", exact: true });
    const question = page.getByRole("group", { name: "Arrêter l'enregistrement ?" });
    const confirm = question.getByRole("button", { name: "Oui, arrêter" });
    await expect(stop).toBeVisible({ timeout: 3000 });
    // Les événements de visibilité reproduisent le retour dans la page, sans simuler la politique du micro.
    for (let i = 0; i < 3; i++) {
      for (const state of ["hidden", "visible"]) {
        await page.evaluate((value) => {
          Object.defineProperty(document, "visibilityState", { configurable: true, value });
          document.dispatchEvent(new Event("visibilitychange"));
        }, state);
      }
    }
    await page.evaluate(() => Reflect.deleteProperty(document, "visibilityState"));
    await expect(page.locator("#clock")).toHaveText(/00:00:0[1-9]/);
    await page.screenshot({ path: info.outputPath("prise.png"), scale: "css" });
    const box = (await stop.boundingBox())!;
    await stop.tap();
    await expect(question).toBeVisible();
    await expect(page.locator("#stop-confirm-title")).toBeFocused();
    await expect(confirm).toBeInViewport({ ratio: 1 });
    const target = (await confirm.boundingBox())!;
    expect(target.y + target.height, "un deuxième toucher au même endroit ne doit pas confirmer").toBeLessThanOrEqual(box.y);
    await page.screenshot({ path: info.outputPath("confirmation.png"), scale: "css" });
    const before = seconds(await page.locator("#clock").innerText());
    await expect.poll(async () => seconds(await page.locator("#clock").innerText())).toBeGreaterThan(before);
    await expect(band).toBeVisible();
    await question.getByRole("button", { name: "Continuer" }).tap();
    await expect(question).toBeHidden();
    await expect(stop).toBeFocused();
    await expect(band).toBeVisible();
    await fakeMicDone(page);
    await stop.tap();
    await confirm.tap();
    await expect(band).toBeHidden();
    await expect(page.locator("#view-session")).toBeVisible({ timeout: 90_000 });
    const sessions = await storedSessions(page);
    expect(sessions).toHaveLength(1);
    expect(sessions[0].pieces[0].state).toBe("done");
    expect(sessions[0].pieces[0].backupState).toBe("finalized");
    expect(wer(references[ONE_VOICE].text, await page.locator("#session-text").innerText())).toBeLessThanOrEqual(MAX_WER);
    await expectNoOffsiteRequests(page, offsite);
  });

  test("un appui prolongé ne coupe rien et le clavier permet d’annuler puis de confirmer", async ({ page, context }) => {
    const offsite = await forbidOffsiteRequests(context);
    await openReady(page, ISOLATED);
    await useFakeMic(page, "fr-courte.wav");
    await startRecording(page);
    const stop = page.locator("#stop");
    const box = (await stop.boundingBox())!;
    // Vérifier le geste immobile et le glissement de 12 pixels qui annulait l’ancien maintien.
    for (const delta of [0, 12]) {
      const x = box.x + box.width / 2;
      const y = box.y + box.height / 2;
      await page.mouse.move(x, y);
      await page.mouse.down();
      if (delta) await page.mouse.move(x + delta, y);
      await page.waitForTimeout(1250);
      await expect(page.locator("#recording-band")).toBeVisible({ timeout: 1500 });
      await page.mouse.up();
      await expect(page.locator("#stop-confirm")).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(stop).toBeFocused();
    }
    await page.keyboard.press("Enter");
    await expect(page.locator("#stop-confirm-title")).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(page.locator("#stop-yes")).toBeFocused();
    await page.keyboard.press("Space");
    await expect(page.locator("#view-session")).toBeVisible({ timeout: 90_000 });
    expect((await storedSessions(page))[0].pieces[0].state).toBe("done");
    await expectNoOffsiteRequests(page, offsite);
  });
});
