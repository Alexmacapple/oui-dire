// #25 dans le vrai IndexedDB : une écriture de l'enregistreur reste en file après un arrêt abandonné (stockage
// bloqué plus de WRITES_TIMEOUT_MS), puis le stockage se débloque. Les tests unitaires (tests/unit/ecritures-tardives)
// passent par des doublures qui imposent l'ordre des transactions ; ici, c'est l'ordonnanceur du navigateur qui le fait.
//
// Technique de blocage : la prochaine transaction d'écriture d'une tranche par l'app est gardée active par le test
// (des count() enchaînés sur la même transaction, après les écritures de l'app). C'est une vraie transaction readwrite
// sur [sessions, slices] qui ne se termine pas : toute transaction créée ensuite sur ces magasins attend, dans l'ordre
// de création, comme derrière un stockage qui ne répond plus. Limite : le blocage réel (Safari qui ne rend pas la main)
// peut avoir une autre forme ; seul l'ordre des transactions est réel ici.
//
// Délai : WRITES_TIMEOUT_MS (30 s) est subi, pas raccourci.
import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import { ISOLATED, openReady, startRecording, confirmStop, storedAudioSeconds, storedSessions, useFakeMic } from "../support/app.ts";

const ONE_VOICE = "fr-une-voix.wav";

type LateWrite = { read: boolean; put: string[] | null; completed: boolean };
type Hold = { engaged: boolean; released: boolean; late: LateWrite[]; events: string[] };

test.setTimeout(300_000);

/**
 * Arme la rétention : la prochaine transaction où l'app écrit une tranche reste active jusqu'à releaseStorage().
 * Consigne aussi, après le déblocage, chaque écriture de morceau de l'app (lecture de la fiche dans une transaction
 * readwrite sur [sessions, slices], comme writePiece) : ce qu'elle a lu, ce qu'elle a écrit, et si elle s'est terminée.
 */
async function armStorageHold(page: Page): Promise<void> {
  await page.evaluate(() => {
    const hold: Hold = { engaged: false, released: false, late: [], events: [] };
    Object.assign(window, {
      storageHold: hold,
      releaseStorage: () => {
        hold.released = true;
        hold.events.push("déblocage");
      },
    });
    const put = IDBObjectStore.prototype.put;
    const get = IDBObjectStore.prototype.get;
    IDBObjectStore.prototype.put = function (this: IDBObjectStore, ...args: Parameters<IDBObjectStore["put"]>) {
      const request = put.apply(this, args);
      const transaction = this.transaction;
      if (!hold.engaged && this.name === "slices" && transaction.db.name === "oui-dire" && transaction.mode === "readwrite") {
        hold.engaged = true;
        hold.events.push("rétention");
        const keep = transaction.objectStore("slices");
        const spin = () => {
          if (hold.released) return;
          keep.count().onsuccess = spin;
        };
        spin();
        transaction.addEventListener("complete", () => hold.events.push("écriture retenue terminée"));
      }
      if (hold.released && this.name === "sessions" && transaction.objectStoreNames.length === 2) {
        const entry = hold.late.at(-1);
        const record = args[0] as { pieces?: { state: string }[] };
        if (entry) entry.put = (record.pieces ?? []).map((piece) => piece.state);
      }
      return request;
    };
    IDBObjectStore.prototype.get = function (this: IDBObjectStore, ...args: Parameters<IDBObjectStore["get"]>) {
      const request = get.apply(this, args);
      const transaction = this.transaction;
      if (hold.released && this.name === "sessions" && transaction.mode === "readwrite" && transaction.objectStoreNames.length === 2) {
        const entry: LateWrite = { read: false, put: null, completed: false };
        hold.late.push(entry);
        request.addEventListener("success", () => (entry.read = request.result !== undefined));
        transaction.addEventListener("complete", () => {
          entry.completed = true;
          hold.events.push(`écriture tardive terminée (fiche ${entry.read ? "lue" : "absente"}, ${entry.put ? `écrite : ${entry.put.join(",")}` : "rien écrit"})`);
        });
      }
      return request;
    };
  });
}

async function holdState(page: Page): Promise<Hold> {
  return page.evaluate(() => structuredClone((window as unknown as { storageHold: Hold }).storageHold));
}

/**
 * Lance, pendant la rétention, une transaction du test sur une autre connexion ; elle attend derrière la transaction
 * retenue. Rend sans attendre sa fin : window.testWrite la porte.
 */
async function queueTestWrite(page: Page, sessionId: string, kind: "delete" | "interrupt"): Promise<void> {
  await page.evaluate(([id, action]) => {
    const hold = (window as unknown as { storageHold: Hold }).storageHold;
    const done = new Promise<void>((resolve, reject) => {
      const open = indexedDB.open("oui-dire");
      open.onerror = () => reject(open.error);
      open.onsuccess = () => {
        const db = open.result;
        const transaction = db.transaction(["sessions", "slices"], "readwrite");
        const sessions = transaction.objectStore("sessions");
        if (action === "delete") {
          // comme deleteSession (src/store.ts) : tranches et fiche, dans une transaction
          transaction.objectStore("slices").delete(IDBKeyRange.bound([id], [id, []]));
          sessions.delete(id);
        } else {
          // comme markInterrupted (src/catchup.ts) à la réouverture : les morceaux « en cours » passent « interrompus »
          const read = sessions.get(id);
          read.onsuccess = () => {
            for (const piece of read.result.pieces) if (piece.state === "recording") piece.state = "interrupted";
            sessions.put(read.result);
          };
        }
        transaction.oncomplete = () => {
          hold.events.push(action === "delete" ? "suppression du test terminée" : "passage « interrompu » du test terminé");
          db.close();
          resolve();
        };
        transaction.onerror = () => reject(transaction.error);
      };
    });
    Object.assign(window, { testWrite: done });
  }, [sessionId, kind] as const);
}

/** Les tranches stockées d'un morceau (nombre), sans passer par l'app. */
async function storedPieceSlices(page: Page, sessionId: string, pieceId: string): Promise<number> {
  return page.evaluate(([session, piece]) => new Promise<number>((resolve, reject) => {
    const open = indexedDB.open("oui-dire");
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const count = open.result.transaction("slices").objectStore("slices").count(IDBKeyRange.bound([session, piece, 0], [session, piece, Infinity]));
      count.onsuccess = () => {
        open.result.close();
        resolve(count.result);
      };
      count.onerror = () => reject(count.error);
    };
  }), [sessionId, pieceId] as const);
}

/**
 * Enregistre jusqu'à ce qu'une tranche soit écrite, retient l'écriture de la tranche suivante, arrête : l'arrêt
 * met la dernière seconde en file derrière la tranche retenue et est abandonné au bout de WRITES_TIMEOUT_MS.
 * Rend la séance, le morceau et le nombre de tranches stockées avant la rétention.
 */
async function abandonedStop(page: Page): Promise<{ sessionId: string; pieceId: string; slicesBefore: number }> {
  await openReady(page, ISOLATED);
  await useFakeMic(page, ONE_VOICE);
  await startRecording(page);
  await expect.poll(async () => (await storedSessions(page))[0]?.pieces[0].slices ?? 0, { timeout: 30_000 }).toBeGreaterThan(0);
  const [session] = await storedSessions(page);
  const sessionId = session.id;
  const pieceId = session.pieces[0].id;
  const slicesBefore = await storedPieceSlices(page, sessionId, pieceId);
  await armStorageHold(page);
  await expect.poll(async () => (await holdState(page)).engaged, { timeout: 20_000 }).toBe(true);
  await page.waitForTimeout(1500); // de l'audio s'accumule derrière la tranche retenue : l'arrêt aura une tranche à écrire
  await confirmStop(page);
  // l'arrêt abandonné : message, et verrou d'enregistrement rendu
  await expect(page.locator("#failure"), "l'arrêt est abandonné au bout de WRITES_TIMEOUT_MS").toContainText("La sauvegarde ne répond plus", { timeout: 120_000 });
  await expect.poll(() => page.evaluate(async () => (await navigator.locks.query()).held?.filter((lock) => lock.name === "oui-dire:enregistrement").length ?? 0)).toBe(0);
  expect((await holdState(page)).late, "rien n'a été écrit pendant la rétention").toEqual([]);
  return { sessionId, pieceId, slicesBefore };
}

/** Débloque le stockage et attend que les écritures tardives de l'app se soient exécutées (au moins une). */
async function releaseAndDrain(page: Page): Promise<Hold> {
  await page.evaluate(() => (window as unknown as { releaseStorage: () => void }).releaseStorage());
  await page.evaluate(() => (window as unknown as { testWrite?: Promise<void> }).testWrite);
  await expect.poll(async () => {
    const { late } = await holdState(page);
    return late.length > 0 && late.every((entry) => entry.completed);
  }, { timeout: 20_000, message: "au moins une écriture tardive de l'app doit s'exécuter après le déblocage" }).toBe(true);
  await page.waitForTimeout(2000); // d'autres écritures en file éventuelles
  const hold = await holdState(page);
  expect(hold.late.every((entry) => entry.completed), JSON.stringify(hold.events)).toBe(true);
  return hold;
}

test("#25 contrôle : après un arrêt abandonné puis le déblocage, l'audio tardif d'une séance existante est écrit, avec son décompte", async ({ page }) => {
  // Arrange
  const { sessionId, pieceId, slicesBefore } = await abandonedStop(page);

  // Act
  const hold = await releaseAndDrain(page);
  console.log(`contrôle : ${hold.events.join(" ; ")}`);

  // Assert : la tranche retenue et celle de l'arrêt sont stockées, et le morceau les compte
  const stored = (await storedSessions(page)).find((session) => session.id === sessionId);
  expect(stored, "la séance existe toujours").toBeTruthy();
  const piece = stored!.pieces.find((candidate) => candidate.id === pieceId)!;
  const slices = await storedPieceSlices(page, sessionId, pieceId);
  expect(slices, "la tranche retenue et la dernière seconde de l'arrêt sont écrites").toBeGreaterThanOrEqual(slicesBefore + 2);
  expect(piece.slices).toBe(slices);
  expect(Math.abs(piece.savedSeconds - (await storedAudioSeconds(page, sessionId)))).toBeLessThan(0.01);
});

test("#25 S1 : une séance supprimée après l'arrêt abandonné n'est pas recréée par une écriture tardive", async ({ page }) => {
  // Arrange
  const { sessionId } = await abandonedStop(page);

  // Act : suppression pendant la rétention (elle attend derrière la transaction retenue), puis déblocage
  await queueTestWrite(page, sessionId, "delete");
  const hold = await releaseAndDrain(page);
  console.log(`S1 : ${hold.events.join(" ; ")}`);

  // Assert : la suppression passe avant l'écriture tardive, qui ne recrée ni fiche ni tranche
  expect(hold.events.indexOf("suppression du test terminée")).toBeLessThan(hold.events.findIndex((event) => event.startsWith("écriture tardive")));
  expect((await storedSessions(page)).map((session) => session.id), "la séance supprimée a été recréée").not.toContain(sessionId);
  expect(await storedAudioSeconds(page, sessionId), "des tranches de la séance supprimée ont été réécrites").toBe(0);
});

test("#25 S2 : un morceau passé « interrompu » après l'arrêt abandonné n'est pas remis « en cours », et l'audio tardif est écrit", async ({ page }) => {
  // Arrange
  const { sessionId, pieceId, slicesBefore } = await abandonedStop(page);

  // Act : passage « interrompu » pendant la rétention, puis déblocage
  await queueTestWrite(page, sessionId, "interrupt");
  const hold = await releaseAndDrain(page);
  console.log(`S2 : ${hold.events.join(" ; ")}`);

  // Assert : aucune écriture tardive n'a remis le morceau « en cours »
  expect(hold.late.some((entry) => entry.put !== null), "une écriture tardive a écrit la fiche").toBe(true);
  for (const entry of hold.late) expect(entry.put ?? [], "l'écriture tardive a remis le morceau « en cours »").not.toContain("recording");
  const stored = (await storedSessions(page)).find((session) => session.id === sessionId)!;
  const piece = stored.pieces.find((candidate) => candidate.id === pieceId)!;
  expect(piece.state).toBe("interrupted");
  // et l'audio tardif est bien là, compté
  const slices = await storedPieceSlices(page, sessionId, pieceId);
  expect(slices).toBeGreaterThanOrEqual(slicesBefore + 2);
  expect(piece.slices).toBe(slices);
  expect(Math.abs(piece.savedSeconds - (await storedAudioSeconds(page, sessionId)))).toBeLessThan(0.01);
});
