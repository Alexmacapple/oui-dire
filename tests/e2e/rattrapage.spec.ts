// Un rattrapage qui échoue sur l'écran d'une séance : pas de relance automatique (avant, renderRoute puis
// renderSession le relançaient sans fin), un message clair et un bouton « Réessayer le rattrapage », qui aboutit.
// Mutation qui doit faire échouer ce test : dans src/main.ts, retirer « && !catchUpFailed.has(session.id) » de
// renderSession et « || catchUpFailed.has(session.id) » de runCatchUp (le moteur est alors rappelé en boucle).
import { expect, test } from "@playwright/test";
import { ISOLATED, openReady, putStoredSession, putStoredSlice, storedSessions } from "../support/app.ts";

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
  await expect(page.getByRole("button", { name: "Reprendre l'enregistrement" })).toBeHidden();
  const afterFailure = await calls();
  await page.waitForTimeout(3000);
  expect(await calls(), "aucune relance automatique après l'échec").toBe(afterFailure);

  // Act : le moteur est réparé, l'utilisateur réessaie
  await page.evaluate(() => ((window as unknown as { catchUpEngine: { broken: boolean } }).catchUpEngine.broken = false));
  await retry.click();

  // Assert : l'arriéré est transcrit, le bloc disparaît, la reprise est proposée
  await expect(page.locator("#session-catch-up")).toBeHidden({ timeout: 60_000 });
  await expect(page.getByRole("button", { name: "Reprendre l'enregistrement" })).toBeVisible();
  expect(await calls()).toBe(afterFailure + 1);
  const [stored] = await storedSessions(page);
  expect(stored.pieces[0].transcribedSeconds).toBe(5);
});
