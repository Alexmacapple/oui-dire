// Audit de logique : les cas de panne et de concurrence de la séance, dans le vrai navigateur (IndexedDB, Web Locks,
// moteur réel). Les mêmes règles sont tenues sous Node par tests/unit/enregistreur.test.ts et stockage.test.ts.
import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import { expectReady, fakeMicDone, confirmStop, ISOLATED, openReady, putStoredSession, putStoredSlice, startRecording, stopRecording, storedSessions, useFakeMic } from "../support/app.ts";

const SHORT = "fr-courte.wav";
const ONE_VOICE = "fr-une-voix.wav";
const at = (hours: number, minutes: number) => new Date(2026, 11, 10, hours, minutes).getTime();

/** Une séance interrompue, sans arriéré : 5 s d'audio, toutes transcrites. */
function storedInterrupted(): Record<string, unknown> {
  return {
    schema: 1, id: "coupee", createdAt: at(10, 0), language: "fr", speakers: false, speakerNames: {},
    pieces: [{ id: "a", startedAt: at(10, 0), endedAt: at(10, 1), state: "interrupted", savedSeconds: 5, slices: 1, audioDeleted: false, transcribedSeconds: 5,
      segments: [{ start: 0, end: 3, text: "Avant la coupure." }] }],
  };
}

async function openInterrupted(page: Page): Promise<void> {
  await page.goto(`${ISOLATED}#seance/coupee`);
  await expectReady(page);
  await expect(page.locator("#view-session").getByRole("button", { name: "Reprendre l'enregistrement" })).toBeVisible();
}

/** Modifie la fiche stockée d'une séance dans une transaction, comme amendSession le fait dans un autre onglet. */
async function amendStored(page: Page, id: string, names: Record<string, string>): Promise<void> {
  await page.evaluate(([sessionId, speakerNames]) => new Promise<void>((resolve, reject) => {
    const open = indexedDB.open("oui-dire");
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const transaction = open.result.transaction("sessions", "readwrite");
      const store = transaction.objectStore("sessions");
      const get = store.get(sessionId);
      get.onsuccess = () => store.put({ ...get.result, speakerNames });
      transaction.oncomplete = () => {
        open.result.close();
        resolve();
      };
      transaction.onerror = () => reject(transaction.error);
    };
  }), [id, names] as const);
}

test("logic-001 : un onglet resté sur une vue périmée ne reprend pas une séance reprise puis terminée ailleurs", async ({ page, context }) => {
  // Arrange : une séance interrompue, affichée dans deux onglets
  await openReady(page, ISOLATED);
  await putStoredSession(page, storedInterrupted());
  await putStoredSlice(page, "coupee", "a", 0, 5);
  await openInterrupted(page);
  const stale = await context.newPage();
  await openReady(stale, ISOLATED);
  await openInterrupted(stale);

  // A reprend, dicte, arrête : la séance est terminée et porte un second morceau
  await useFakeMic(page, SHORT);
  await page.locator("#view-session").getByRole("button", { name: "Reprendre l'enregistrement" }).click();
  await expect(page.locator("#recording-band")).toBeVisible();
  await fakeMicDone(page);
  await page.waitForTimeout(1500);
  await stopRecording(page);
  const [finished] = await storedSessions(page);
  expect(finished.pieces.map((piece) => piece.state)).toEqual(["interrupted", "done"]);

  // Act : B, toujours sur sa copie « interrompue », touche Reprendre
  await useFakeMic(stale, SHORT);
  await expect(stale.locator("#view-session").getByRole("button", { name: "Reprendre l'enregistrement" }), "la vue de B est bien périmée").toBeVisible();
  await stale.locator("#view-session").getByRole("button", { name: "Reprendre l'enregistrement" }).click();

  // Assert : refus clair, la fiche est exactement celle laissée par A, le verrou est rendu
  await expect(stale.getByRole("alert")).toContainText("a changé dans un autre onglet");
  await expect(stale.locator("#recording-band")).toBeHidden();
  expect(await storedSessions(page)).toEqual([finished]);
  expect(await stale.evaluate(async () => (await navigator.locks.query()).held?.length ?? 0)).toBe(0);
});

test("logic-002 : un renommage fait ailleurs pendant un enregistrement n'est pas effacé par les tranches suivantes", async ({ page }) => {
  // Arrange : la séance interrompue est reprise dans cet onglet
  await openReady(page, ISOLATED);
  await putStoredSession(page, storedInterrupted());
  await putStoredSlice(page, "coupee", "a", 0, 5);
  await openInterrupted(page);
  await useFakeMic(page, ONE_VOICE);
  await page.locator("#view-session").getByRole("button", { name: "Reprendre l'enregistrement" }).click();
  await expect(page.locator("#recording-band")).toBeVisible();

  // Act : un autre onglet renomme un locuteur, puis au moins deux tranches passent, puis l'arrêt
  await amendStored(page, "coupee", { 1: "Marie" });
  const slicesBefore = (await storedSessions(page))[0].pieces[1]?.slices ?? 0;
  await expect.poll(async () => (await storedSessions(page))[0].pieces[1]?.slices ?? 0, { timeout: 30_000 }).toBeGreaterThanOrEqual(slicesBefore + 2);
  await confirmStop(page);
  await expect(page.locator("#view-session")).toBeVisible({ timeout: 120_000 });

  // Assert
  const [after] = await storedSessions(page);
  expect(after.speakerNames).toEqual({ 1: "Marie" });
  expect(after.pieces.map((piece) => piece.state)).toEqual(["interrupted", "done"]);
});

test("z02-001 : un démarrage dont la première écriture échoue rend le verrou ; un nouvel essai démarre", async ({ page }) => {
  // Arrange : la prochaine écriture de fiche échoue, une seule fois
  await openReady(page, ISOLATED);
  await useFakeMic(page, SHORT);
  await page.evaluate(() => {
    const put = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (this: IDBObjectStore, ...args: Parameters<IDBObjectStore["put"]>) {
      IDBObjectStore.prototype.put = put;
      throw new DOMException("The quota has been exceeded.", "QuotaExceededError");
    };
  });

  // Act : premier essai, refusé
  await page.getByRole("button", { name: "Démarrer l'enregistrement" }).click();
  await expect(page.getByRole("alert")).toContainText("L'enregistrement n'a pas pu démarrer");
  expect(await page.evaluate(async () => (await navigator.locks.query()).held?.length ?? 0), "le verrou est rendu").toBe(0);

  // Assert : le second essai démarre, sans « déjà en cours dans un autre onglet »
  await useFakeMic(page, SHORT);
  await startRecording(page);
  await stopRecording(page);
});

test("logic-004 : un échec du moteur pendant l'enregistrement ne bloque pas l'arrêt, et l'énoncé perdu est rattrapé", async ({ page }) => {
  // Arrange : la première transcription définitive échoue, et sa nouvelle tentative aussi
  await openReady(page, ISOLATED);
  await page.evaluate(() => {
    type Engine = { transcribeChunk: (audio: unknown, options?: { timestamps?: boolean }) => Promise<unknown> };
    const { speech } = (globalThis as unknown as { ouiDire: { speech: Engine } }).ouiDire;
    const chunk = speech.transcribeChunk.bind(speech);
    let failures = 0;
    speech.transcribeChunk = async (audio, options) => {
      if (options?.timestamps && failures < 2) {
        failures++;
        throw new Error("moteur en panne");
      }
      return chunk(audio, options);
    };
  });
  await useFakeMic(page, ONE_VOICE);
  await startRecording(page);
  await fakeMicDone(page);
  await page.waitForTimeout(1500);

  // Act : l'arrêt doit aboutir à l'écran de la séance
  await confirmStop(page);
  await expect(page.locator("#view-session")).toBeVisible({ timeout: 60_000 });

  // Assert : la fiche terminée garde l'arriéré, puis le rattrapage le transcrit
  const [stopped] = await storedSessions(page);
  expect(stopped.pieces[0].state).toBe("done");
  expect(stopped.pieces[0].savedSeconds - stopped.pieces[0].transcribedSeconds, "l'audio de l'énoncé en échec reste à transcrire").toBeGreaterThan(0.5);
  expect(await page.evaluate(async () => (await navigator.locks.query()).held?.filter((lock) => lock.name === "oui-dire:enregistrement").length ?? 0)).toBe(0);
  await expect.poll(async () => {
    const piece = (await storedSessions(page))[0].pieces[0];
    return piece.savedSeconds - piece.transcribedSeconds;
  }, { timeout: 120_000 }).toBeLessThanOrEqual(0.5);
  await expect(page.locator("#session-text")).toContainText(/\p{L}{3,}/u);
});

test("M1 micro coupé : la fin de la piste du micro clôt le morceau « interrompu », et la séance se reprend", async ({ page }) => {
  // Arrange
  await openReady(page, ISOLATED);
  await useFakeMic(page, ONE_VOICE);
  await startRecording(page);
  await expect.poll(async () => (await storedSessions(page))[0]?.pieces[0].slices ?? 0, { timeout: 30_000 }).toBeGreaterThan(0);

  // Act : le système coupe le micro (appel entrant, Siri)
  await page.evaluate(() => {
    const [, , destination] = (window as unknown as { fakeMicNodes: [AudioContext, AudioNode, MediaStreamAudioDestinationNode] }).fakeMicNodes;
    destination.stream.getAudioTracks()[0].dispatchEvent(new Event("ended"));
  });

  // Assert : la coupure est dite, la fiche est interrompue, le verrou rendu
  await expect(page.getByRole("alert")).toContainText("Le micro a été coupé");
  await expect.poll(async () => (await storedSessions(page))[0].pieces[0].state, { timeout: 30_000 }).toBe("interrupted");
  expect(await page.evaluate(async () => (await navigator.locks.query()).held?.filter((lock) => lock.name === "oui-dire:enregistrement").length ?? 0)).toBe(0);
  // sans geste de l'utilisateur, l'app revient à la séance, qui garde le message et propose la reprise
  await expect(page.locator("#view-session")).toBeVisible({ timeout: 60_000 });
  await expect(page.getByRole("alert")).toContainText("touchez « Reprendre l'enregistrement »");
  await expect(page.locator("#view-session")).not.toContainText("terminée et sauvegardée");
  await expect(page.locator("#view-session").getByRole("button", { name: "Reprendre l'enregistrement" })).toBeVisible({ timeout: 60_000 });
});
