// Ticket #10 : espace occupé, suppression de l'audio ou de la séance, stockage persistant.
import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import { dictate, expectReady, ISOLATED, openReady, putStoredSession, putStoredSlice, setStoragePersistence, startRecording, stopRecording, storedSessions, storedSliceCount, useFakeMic } from "../support/app.ts";

const at = (hours: number, minutes: number) => new Date(2026, 11, 9, hours, minutes).getTime();

/** Une séance terminée d'une minute, avec son audio (une tranche de silence) et son texte. */
function storedMeeting(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    schema: 1, id: "reunion", createdAt: at(14, 2), language: "fr", speakers: false, speakerNames: {},
    pieces: [{ id: "a", startedAt: at(14, 2), endedAt: at(14, 3), state: "done", savedSeconds: 60, slices: 1, audioDeleted: false, transcribedSeconds: 60,
      segments: [{ start: 0, end: 3, text: "Bonjour à tous." }], ...overrides }],
  };
}

async function openStoredMeeting(page: Page, overrides: Record<string, unknown> = {}): Promise<void> {
  await openReady(page, ISOLATED);
  await putStoredSession(page, storedMeeting(overrides));
  await putStoredSlice(page, "reunion", "a", 0, 60);
  await page.goto(`${ISOLATED}#seance/reunion`);
  await page.reload();
  await expectReady(page);
  await expect(page.locator("#session-text")).toContainText("Bonjour à tous.");
}

test("supprimer l'audio garde le texte, rend la réécoute indisponible et réduit l'espace affiché", async ({ page }) => {
  // Arrange : une dictée réelle, donc de l'audio réel dans le stockage
  await openReady(page, ISOLATED);
  await useFakeMic(page, "fr-courte.wav");
  const text = await dictate(page);
  await expect(page.locator("#session-audio")).toBeVisible();
  const before = await page.locator("#session-space").innerText();
  expect(before).toMatch(/^Cette séance occupe 0,[1-9] Mo, dont 0,[1-9] Mo d'audio\.$/);
  expect(await storedSliceCount(page)).toBeGreaterThan(0);

  // Act : demander la suppression de l'audio, puis confirmer
  await page.getByRole("button", { name: "Supprimer l'audio" }).click();
  await expect(page.locator("#delete-confirm-title")).toHaveText("Supprimer l'audio de cette séance ? Le texte est gardé, la réécoute ne sera plus possible.");
  await expect(page.locator("#delete-warning"), "tout est transcrit : pas d'avertissement").toBeHidden();
  expect(await storedSliceCount(page), "rien n'est supprimé avant la confirmation").toBeGreaterThan(0);
  await page.getByRole("button", { name: "Oui, supprimer" }).click();

  // Assert : le texte est là, la réécoute a disparu, l'espace a diminué, à l'écran et dans le stockage
  await expect(page.locator("#session-space")).toHaveText("Cette séance occupe moins de 0,1 Mo. Son audio a été supprimé : il ne peut pas être réécouté.");
  await expect(page.locator("#session-text")).toHaveText(text);
  await expect(page.locator("#session-audio")).toBeHidden();
  await expect(page.getByRole("button", { name: "Supprimer l'audio" })).toBeHidden();
  expect(await storedSliceCount(page)).toBe(0);
  const [stored] = await storedSessions(page);
  expect(stored.pieces.map((piece) => piece.audioDeleted)).toEqual([true]);
  expect(stored.pieces[0].segments.map((segment) => segment.text).join(" ")).toBe(text);

  // l'accueil : le total et la ligne de la séance ont suivi, et le texte survit à un rechargement
  await page.getByRole("link", { name: "Séances" }).click();
  await expect(page.locator("#sessions-space")).toHaveText("Espace occupé : moins de 0,1 Mo");
  await expect(page.locator("#sessions li .session-space")).toHaveText("moins de 0,1 Mo");
  await page.reload();
  await expect(page.locator("#sessions li")).toContainText(text.slice(0, 20));
});

test("l'accueil affiche l'espace occupé, au total et par séance", async ({ page }) => {
  await openReady(page, ISOLATED);
  await putStoredSession(page, storedMeeting());
  await putStoredSession(page, { ...storedMeeting({ savedSeconds: 3600 }), id: "longue", createdAt: at(9, 0) });
  await page.reload();

  await expect(page.locator("#sessions li .session-space")).toHaveText(["1,9 Mo", "115 Mo"]);
  await expect(page.locator("#sessions-space")).toHaveText("Espace occupé : 117 Mo");
});

test("supprimer l'audio d'un morceau dont une partie n'est pas transcrite affiche un avertissement", async ({ page }) => {
  // Arrange : 60 s sauvegardées, 20 s transcrites, et une transcription du reste qui ne peut pas démarrer ici
  // (son verrou est tenu, comme par un autre onglet) : l'arriéré dure le temps du test
  await page.addInitScript(() => void navigator.locks.request("oui-dire:rattrapage:reunion", () => new Promise(() => {})));
  await openStoredMeeting(page, { transcribedSeconds: 20 });
  await expect(page.locator("#session-catch-up-text")).toContainText("en cours de transcription dans un autre onglet");

  // Act
  await page.getByRole("button", { name: "Supprimer l'audio" }).click();

  // Assert : l'avertissement dit ce qui sera perdu ; annuler ne supprime rien
  await expect(page.locator("#delete-warning")).toBeVisible();
  await expect(page.locator("#delete-warning")).toHaveText("Attention : 40 secondes d'audio ne sont pas encore transcrites. Sans cet audio, leur texte ne pourra plus être obtenu.");
  await page.getByRole("button", { name: "Annuler" }).click();
  await expect(page.locator("#delete-confirm")).toBeHidden();
  await expect(page.getByRole("button", { name: "Supprimer l'audio" })).toBeFocused();
  expect(await storedSliceCount(page)).toBe(1);
  expect((await storedSessions(page))[0].pieces[0].audioDeleted).toBe(false);
});

test("pendant un enregistrement, les actions de suppression sont indisponibles", async ({ page, context }) => {
  // Arrange : un onglet affiche une séance terminée, actions disponibles
  await openStoredMeeting(page);
  const removeAudio = page.getByRole("button", { name: "Supprimer l'audio" });
  const removeSession = page.getByRole("button", { name: "Supprimer la séance" });
  await expect(removeAudio).toBeEnabled();
  await expect(removeSession).toBeEnabled();

  // Act : un autre onglet démarre un enregistrement
  const recorder = await context.newPage();
  await openReady(recorder, ISOLATED);
  await useFakeMic(recorder, "fr-une-voix.wav");
  await startRecording(recorder);

  // Assert : la demande faite sur l'écran déjà affiché est refusée, et les actions se ferment
  await removeSession.click();
  await expect(page.locator("#manage-locked")).toBeVisible();
  await expect(page.locator("#manage-locked")).toHaveText("Un enregistrement est en cours : aucune suppression n'est possible avant son arrêt.");
  await expect(page.locator("#delete-confirm")).toBeHidden();
  await expect(removeAudio).toBeDisabled();
  await expect(removeSession).toBeDisabled();
  // et sur un écran affiché pendant l'enregistrement, elles sont indisponibles d'emblée
  await page.reload();
  await expectReady(page);
  await expect(page.locator("#manage-locked")).toBeVisible();
  await expect(removeAudio).toBeDisabled();
  await expect(removeSession).toBeDisabled();
  expect((await storedSessions(page)).map((session) => session.id)).toContain("reunion");
  expect(await storedSliceCount(page)).toBeGreaterThanOrEqual(1);

  // l'enregistrement arrêté, elles reviennent
  await stopRecording(recorder);
  await page.reload();
  await expectReady(page);
  await expect(page.locator("#manage-locked")).toBeHidden();
  await expect(removeSession).toBeEnabled();
});

test("Échap annule la suppression au clavier et rend le focus au bouton d'origine", async ({ page }) => {
  await openStoredMeeting(page);
  const before = await storedSessions(page);
  for (const id of ["delete-audio", "delete-session"]) {
    const origin = page.locator("#" + id);
    await origin.press("Enter");
    await expect(page.locator("#delete-confirm-title")).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(page.locator("#delete-yes")).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(page.locator("#delete-confirm")).toBeHidden({ timeout: 2000 });
    await expect(origin).toBeFocused();
    await expect(origin).toHaveAttribute("aria-expanded", "false");
    expect(await storedSessions(page)).toEqual(before);
    expect(await storedSliceCount(page)).toBe(1);
  }
});

test("supprimer une séance demande confirmation, puis la retire de la liste et du stockage", async ({ page }) => {
  // Arrange
  await openStoredMeeting(page);

  // Act 1 : demander, puis renoncer
  await page.getByRole("button", { name: "Supprimer la séance" }).click();
  await expect(page.locator("#delete-confirm-title")).toHaveText("Supprimer cette séance, son texte et son audio ? Rien ne permettra de les retrouver.");
  await expect(page.locator("#delete-confirm-title")).toBeFocused();
  await page.getByRole("button", { name: "Annuler" }).click();

  // Assert 1 : rien n'a bougé
  expect(await storedSessions(page)).toHaveLength(1);
  expect(await storedSliceCount(page)).toBe(1);

  // Act 2 : demander, puis confirmer
  await page.getByRole("button", { name: "Supprimer la séance" }).click();
  await page.getByRole("button", { name: "Oui, supprimer" }).click();

  // Assert 2 : retour à l'accueil, liste vide, stockage vide, et cela tient après rechargement
  await expect(page.locator("#view-home")).toBeVisible();
  await expect(page.locator("#sessions-title")).toHaveText("Aucune séance");
  await expect(page.locator("#sessions li")).toHaveCount(0);
  expect(await storedSessions(page)).toHaveLength(0);
  expect(await storedSliceCount(page)).toBe(0);
  await page.reload();
  await expect(page.locator("#sessions-title")).toHaveText("Aucune séance");
});

test("le refus du stockage persistant est signalé à l'écran ; son accord ne l'est pas", async ({ page, context }) => {
  // Arrange et Act : un navigateur qui refuse
  await setStoragePersistence(page, false);
  await openReady(page, ISOLATED);

  // Assert
  await expect(page.locator("#storage-notice")).toBeVisible();
  await expect(page.locator("#storage-notice")).toContainText("Ce navigateur n'a pas garanti la conservation des données");

  // un navigateur qui accorde : pas d'avis
  const granted = await context.newPage();
  await setStoragePersistence(granted, true);
  await openReady(granted, ISOLATED);
  await expect(granted.locator("#storage-notice")).toBeHidden();
});

test("un texte reporté après coup dans une séance ne défait pas une suppression faite entre-temps", async ({ page }) => {
  // Arrange : le rattrapage d'une séance travaille sur une copie lue avant la suppression
  await openStoredMeeting(page, { transcribedSeconds: 20 });

  // Act : l'audio est supprimé, puis le rattrapage reporte son texte ; la séance est supprimée, puis il recommence
  const outcome = await page.evaluate(async () => {
    const store = await import(new URL("js/store.js", document.baseURI).href);
    const late = (stored: { pieces: { segments: unknown[]; transcribedSeconds: number }[] }) => {
      stored.pieces[0].segments.push({ start: 20, end: 22, text: "Texte rattrapé." });
      stored.pieces[0].transcribedSeconds = 60;
    };
    await store.deleteAudio("reunion");
    const afterAudio = await store.amendSession("reunion", late);
    await store.deleteSession("reunion");
    const afterSession = await store.amendSession("reunion", late);
    return { afterAudio, afterSession };
  });

  // Assert : le texte rattrapé est gardé, l'audio reste supprimé ; la séance supprimée ne revient pas
  expect(outcome.afterAudio.pieces[0].audioDeleted).toBe(true);
  expect(outcome.afterAudio.pieces[0].slices).toBe(0);
  expect(outcome.afterAudio.pieces[0].segments.map((segment: { text: string }) => segment.text)).toEqual(["Bonjour à tous.", "Texte rattrapé."]);
  expect(outcome.afterSession).toBeNull();
  expect(await storedSessions(page)).toHaveLength(0);
  expect(await storedSliceCount(page)).toBe(0);
});
