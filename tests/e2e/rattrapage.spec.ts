// Un rattrapage qui échoue sur l'écran d'une séance : pas de relance automatique (avant, renderRoute puis
// renderSession le relançaient sans fin), un message clair et un bouton « Réessayer le rattrapage », qui aboutit.
// Mutation qui doit faire échouer ce test : dans src/main.ts, retirer « && !catchUpFailed.has(session.id) » de
// renderSession et « || catchUpFailed.has(session.id) » de runCatchUp (le moteur est alors rappelé en boucle).
import { expect, test } from "@playwright/test";
import { fakeMicDone, ISOLATED, openReady, putStoredSession, putStoredSlice, startRecording, stopRecording, storedSessions, useFakeMic } from "../support/app.ts";

const at = (hours: number, minutes: number) => new Date(2026, 11, 10, hours, minutes).getTime();

/** Une séance interrompue dont les 5 s d'audio sauvegardé restent à transcrire. */
function lateInterrupted(): Record<string, unknown> {
  return {
    schema: 1, id: "arriere", createdAt: at(11, 0), language: "fr", speakers: false, speakerNames: {},
    pieces: [{ id: "a", startedAt: at(11, 0), endedAt: at(11, 1), state: "interrupted", savedSeconds: 5, slices: 1, audioDeleted: false, transcribedSeconds: 0, segments: [] }],
  };
}

test("M5 : un rattrapage en échec ne se relance pas seul ; « Réessayer le rattrapage » le relance et la reprise revient", async ({ page }) => {
  // Arrange : le moteur échoue à chaque transcription d'audio entier, et compte ses appels
  await openReady(page, ISOLATED);
  await putStoredSession(page, lateInterrupted());
  await putStoredSlice(page, "arriere", "a", 0, 5);
  await page.evaluate(() => {
    type Engine = { transcribe: (...args: unknown[]) => Promise<unknown> };
    const { speech } = (globalThis as unknown as { ouiDire: { speech: Engine } }).ouiDire;
    const real = speech.transcribe.bind(speech);
    const state = { calls: 0, broken: true };
    (window as unknown as { catchUpEngine: typeof state }).catchUpEngine = state;
    speech.transcribe = async (...args) => {
      state.calls++;
      if (state.broken) throw new Error("panne simulée du moteur");
      return real(...args);
    };
  });
  const calls = () => page.evaluate(() => (window as unknown as { catchUpEngine: { calls: number } }).catchUpEngine.calls);

  // Act : ouvrir l'écran de la séance (sans recharger : le moteur reste en panne)
  await page.evaluate(() => (location.hash = "#seance/arriere"));

  // Assert : l'échec est dit, le bouton est là, et le moteur n'est plus rappelé
  const retry = page.getByRole("button", { name: "Réessayer le rattrapage" });
  await expect(retry).toBeVisible();
  await expect(page.locator("#session-catch-up-text")).toContainText("a échoué : panne simulée du moteur. L'audio est conservé.");
  // T-02 : un échec durable garde une sortie, dite à l'écran (mutation : retirer ces deux phrases de renderSessionCatchUp)
  await expect(page.locator("#session-catch-up-text")).toContainText("si l'échec se répète, fermez complètement l'app, puis rouvrez-la");
  await expect(page.locator("#session-catch-up-text")).toContainText("démarrez une nouvelle séance depuis l'accueil");
  await expect(page.locator("#view-session").getByRole("button", { name: "Reprendre l'enregistrement" })).toBeHidden();
  const afterFailure = await calls();
  await page.waitForTimeout(3000);
  expect(await calls(), "aucune relance automatique après l'échec").toBe(afterFailure);

  // Act : le moteur est réparé, l'utilisateur réessaie
  await page.evaluate(() => ((window as unknown as { catchUpEngine: { broken: boolean } }).catchUpEngine.broken = false));
  await retry.click();

  // Assert : l'arriéré est transcrit, le bloc disparaît, la reprise est proposée
  await expect(page.locator("#session-catch-up")).toBeHidden({ timeout: 60_000 });
  await expect(page.locator("#view-session").getByRole("button", { name: "Reprendre l'enregistrement" })).toBeVisible();
  expect(await calls()).toBe(afterFailure + 1);
  const [stored] = await storedSessions(page);
  expect(stored.pieces[0].transcribedSeconds).toBe(5);
});

test("T-03 : une reprise refusée parce qu'il reste de l'audio à transcrire le dit, sans parler d'un autre onglet", async ({ page }) => {
  // Arrange : une séance interrompue, tout transcrit : « Reprendre » est proposé
  await openReady(page, ISOLATED);
  const caughtUp = { ...lateInterrupted(), pieces: [{ ...(lateInterrupted().pieces as object[])[0], transcribedSeconds: 5 }] };
  await putStoredSession(page, caughtUp);
  await putStoredSlice(page, "arriere", "a", 0, 5);
  await page.evaluate(() => (location.hash = "#seance/arriere"));
  const resume = page.locator("#view-session").getByRole("button", { name: "Reprendre l'enregistrement" });
  await expect(resume).toBeVisible();
  // la fiche du stockage change sous l'écran affiché : 5 s redeviennent à transcrire (vue périmée)
  await putStoredSession(page, lateInterrupted());
  await useFakeMic(page, "fr-courte.wav");

  // Act
  await resume.click();

  // Assert : la vraie raison du refus (mutation : dans src/main.ts, remettre le message fixe « a changé dans un autre onglet »)
  await expect(page.getByRole("alert")).toContainText("Il reste de l'audio à transcrire dans cette séance");
  await expect(page.getByRole("alert")).not.toContainText("autre onglet");
});

test("r1-z03-006 : la fin d'un rattrapage laisse ouverte la confirmation de suppression, et le focus dessus", async ({ page }) => {
  // Arrange : le rattrapage attend un feu vert du test avant de transcrire
  await openReady(page, ISOLATED);
  await putStoredSession(page, lateInterrupted());
  await putStoredSlice(page, "arriere", "a", 0, 5);
  await page.evaluate(() => {
    type Engine = { transcribe: (...args: unknown[]) => Promise<unknown> };
    const { speech } = (globalThis as unknown as { ouiDire: { speech: Engine } }).ouiDire;
    const real = speech.transcribe.bind(speech);
    const gate: { open?: () => void } = {};
    const opened = new Promise<void>((resolve) => (gate.open = resolve));
    (window as unknown as { catchUpGate: typeof gate }).catchUpGate = gate;
    speech.transcribe = async (...args) => {
      await opened;
      return real(...args);
    };
  });
  await page.evaluate(() => (location.hash = "#seance/arriere"));
  await expect(page.locator("#session-catch-up")).toBeVisible();
  await page.getByRole("button", { name: "Supprimer l'audio" }).click();
  await expect(page.locator("#delete-warning")).toBeVisible(); // 5 s pas encore transcrites

  // Act : le rattrapage finit pendant que la confirmation est ouverte
  await page.evaluate(() => (window as unknown as { catchUpGate: { open: () => void } }).catchUpGate.open());
  await expect(page.locator("#session-catch-up")).toBeHidden({ timeout: 60_000 });

  // Assert : la confirmation reste, son avertissement est à jour, le focus n'est pas tombé sur la page
  // (mutation : dans renderSession de src/main.ts, appeler renderManage(session) sans second argument)
  await expect(page.locator("#delete-confirm")).toBeVisible();
  await expect(page.locator("#delete-warning")).toBeHidden();
  await expect(page.locator("#delete-confirm-title")).toBeFocused();
});

test("r1-z03-002 : un enregistrement démarré pendant un rattrapage le met en pause ; il reprend après l'arrêt", async ({ page }) => {
  // Arrange : une séance dont deux morceaux ont chacun 5 s d'audio à transcrire. Le rattrapage passe par
  // speech.transcribe (un appel par morceau), le direct par transcribeChunk : on ne compte que le rattrapage.
  await openReady(page, ISOLATED);
  const twoPieces = {
    ...lateInterrupted(),
    pieces: [
      { id: "a", startedAt: at(11, 0), endedAt: at(11, 1), state: "done", savedSeconds: 5, slices: 1, audioDeleted: false, transcribedSeconds: 0, segments: [] },
      { id: "b", startedAt: at(11, 2), endedAt: at(11, 3), state: "interrupted", savedSeconds: 5, slices: 1, audioDeleted: false, transcribedSeconds: 0, segments: [] },
    ],
  };
  await putStoredSession(page, twoPieces);
  await putStoredSlice(page, "arriere", "a", 0, 5);
  await putStoredSlice(page, "arriere", "b", 0, 5);
  await page.evaluate(() => {
    type Engine = { transcribe: (...args: unknown[]) => Promise<unknown> };
    const { speech } = (globalThis as unknown as { ouiDire: { speech: Engine } }).ouiDire;
    const real = speech.transcribe.bind(speech);
    const state: { calls: number; open?: () => void } = { calls: 0 };
    const opened = new Promise<void>((resolve) => (state.open = resolve));
    (window as unknown as { catchUpEngine: typeof state }).catchUpEngine = state;
    speech.transcribe = async (...args) => {
      state.calls++;
      if (state.calls === 1) await opened; // le premier morceau attend que l'enregistrement ait démarré
      return real(...args);
    };
  });
  const calls = () => page.evaluate(() => (window as unknown as { catchUpEngine: { calls: number } }).catchUpEngine.calls);
  await page.evaluate(() => (location.hash = "#seance/arriere"));
  await expect.poll(calls).toBe(1);

  // Act : retour à l'accueil, un enregistrement démarre, puis le premier morceau du rattrapage se libère
  await page.evaluate(() => (location.hash = "#"));
  await useFakeMic(page, "fr-courte.wav");
  await startRecording(page);
  await page.evaluate(() => (window as unknown as { catchUpEngine: { open: () => void } }).catchUpEngine.open());

  // Assert : pendant l'enregistrement, le second morceau n'est pas passé au moteur
  // (mutation : dans runCatchUp de src/main.ts, remplacer « }, engineBusy); » par « }); »)
  await page.waitForTimeout(5000);
  expect(await calls(), "le rattrapage a repris le moteur pendant l'enregistrement").toBe(1);
  await fakeMicDone(page);
  await page.waitForTimeout(1500);
  await stopRecording(page);

  // Assert : l'enregistrement fini, le rattrapage reprend et va au bout
  await expect.poll(calls, { timeout: 60_000 }).toBe(2);
  await expect.poll(async () => (await storedSessions(page)).find((session) => session.id === "arriere")?.pieces.map((piece) => piece.transcribedSeconds), { timeout: 60_000 }).toEqual([5, 5]);
});

test("une suppression extérieure retire la proposition de réessayer le rattrapage", async ({ page }, testInfo) => {
  await openReady(page, ISOLATED);
  await putStoredSession(page, lateInterrupted());
  await putStoredSlice(page, "arriere", "a", 0, 5);
  await page.evaluate(() => {
    Object.assign(Reflect.get(window, "ouiDire").speech, { transcribe: async () => { throw new Error("Panne simulée"); } });
    location.hash = "#seance/arriere";
  });
  await expect(page.locator("#catch-up-retry")).toBeVisible();
  await page.getByRole("link", { name: "Séances" }).click();
  await expect(page.locator("#view-home")).toBeVisible();
  await page.evaluate(async () => {
    const store = await import(new URL("js/store.js", location.href).href);
    await store.deleteAudio("arriere");
    location.hash = "#seance/arriere";
  });
  await expect(page.locator("#session-space")).toContainText("supprimé");
  await expect(page.locator("#session-catch-up")).toBeHidden({ timeout: 2500 });
  await page.screenshot({ path: testInfo.outputPath("rattrapage.png"), fullPage: true });
});

test("le rattrapage lancé à l’accueil partage le texte visible et préserve la réécoute", async ({ page }, testInfo) => {
  await openReady(page, ISOLATED);
  await putStoredSession(page, lateInterrupted());
  await putStoredSlice(page, "arriere", "a", 0, 5);
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "clipboard", { value: { writeText: async (text: string) => { Reflect.set(window, "copied", text); } } });
    Object.defineProperty(navigator, "share", { value: async ({ text }: ShareData) => { Reflect.set(window, "shared", text); } });
    // Retenir le moteur au premier énoncé pour ouvrir la séance depuis l’accueil.
    Object.defineProperty(window, "ouiDire", {
      set({ speech }) {
        speech.transcribe = async (_audio: unknown, { onSegment }: { onSegment: (segment: unknown, segments: unknown[]) => Promise<void> }) => {
          const segment = { start: 0, end: 3, text: "Paroles acquises." };
          await new Promise<void>((resolve) => Reflect.set(window, "advance", resolve));
          await onSegment(segment, [segment]);
          await new Promise<void>((resolve) => Reflect.set(window, "finish", resolve));
          return [segment];
        };
      },
    });
  });
  await page.reload();
  await page.waitForFunction(() => Reflect.has(window, "advance"), undefined, { timeout: 30000 });
  await page.evaluate(() => { location.hash = "#seance/arriere"; });
  await expect(page.locator("#session-catch-up")).toBeVisible();
  await page.evaluate(() => Reflect.get(window, "advance")());
  await expect(page.locator("#session-text")).toContainText("Paroles acquises.");
  await page.locator("#copy").click();
  await page.locator("#share").click();
  for (const key of ["copied", "shared"]) {
    expect.soft(await page.evaluate((name) => Reflect.get(window, name), key), key).toContain("Paroles acquises.");
  }
  await page.locator("#player-toggle").click();
  await expect(page.locator("#player-label")).toHaveText("Pause", { timeout: 3500 });
  await page.evaluate(() => Reflect.get(window, "finish")());
  await expect(page.locator("#resume")).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath("lecture.png"), fullPage: true });
  expect(await page.locator("#player-audio").evaluate((audio: HTMLAudioElement) => audio.paused)).toBe(false);
});
