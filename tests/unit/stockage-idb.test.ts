// Le vrai writePiece de src/store.ts (saveSlice, savePiece) sur un faux IndexedDB minimal, écrit ici faute de
// fake-indexeddb (aucune dépendance ajoutée) : il ne simule que ce que store.ts utilise pour écrire et relire une
// fiche, une transaction qui se valide quand ses requêtes sont finies, l'abandon, et une connexion perdue.
import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { newSession, SCHEMA_VERSION } from "../../src/sessions.ts";
import type { Session } from "../../src/sessions.ts";

type Request = { result?: unknown; error?: unknown; onsuccess?: () => void; onerror?: () => void; onupgradeneeded?: () => void };

/** L'état du faux IndexedDB, que les tests lisent et pilotent. */
const idb = {
  sessions: new Map<string, unknown>(),
  slices: new Map<string, ArrayBuffer>(),
  opens: 0,
  /** la prochaine création de transaction lève cette erreur (connexion perdue) */
  transactionFailure: undefined as unknown,
  connections: [] as FakeDatabase[],
};

class FakeTransaction {
  error: unknown = null;
  oncomplete?: () => void;
  onerror?: (event: unknown) => void;
  onabort?: () => void;
  private pending = 0;
  private state: "active" | "done" = "active";
  private readonly writes: (() => void)[] = [];

  constructor() {
    this.check();
  }

  /** Se valide une fois toutes ses requêtes finies (comme IndexedDB, au premier tour sans requête). */
  private check(): void {
    setTimeout(() => {
      if (this.state !== "active" || this.pending > 0) return;
      this.state = "done";
      for (const write of this.writes) write();
      this.oncomplete?.();
    }, 0);
  }

  private request(run: () => unknown): Request {
    if (this.state !== "active") throw Object.assign(new Error("transaction inactive"), { name: "TransactionInactiveError" });
    const request: Request = {};
    this.pending++;
    queueMicrotask(() => {
      request.result = run();
      this.pending--;
      request.onsuccess?.();
      this.check();
    });
    return request;
  }

  objectStore(name: string) {
    const store = name === "sessions" ? idb.sessions : idb.slices;
    // une plage de clés de tranches [séance, morceau?, …] : les clés stockées « séance/morceau/rang » qui commencent ainsi
    const inRange = (key: string, range: FakeRange) => key.startsWith(`${range.lower.filter((part) => typeof part === "string").join("/")}/`);
    const keysIn = (range?: FakeRange) => [...store.keys()].filter((key) => !range || inRange(key, range)).sort((a, b) => Number(a.split("/")[2]) - Number(b.split("/")[2]));
    return {
      get: (key: string) => this.request(() => structuredClone(store.get(key))),
      getAll: (range?: FakeRange) => this.request(() => keysIn(range).map((key) => structuredClone(store.get(key)))),
      delete: (key: string | FakeRange) =>
        this.request(() => {
          const keys = typeof key === "string" ? [key] : keysIn(key);
          this.writes.push(() => keys.forEach((one) => store.delete(one)));
        }),
      put: (value: { id?: string }, key?: unknown[]) =>
        this.request(() => {
          const copy = structuredClone(value);
          this.writes.push(() => (store as Map<string, unknown>).set(key ? key.join("/") : value.id!, copy));
        }),
    };
  }

  abort(): void {
    if (this.state !== "active") return;
    this.state = "done";
    setTimeout(() => this.onabort?.(), 0);
  }
}

class FakeDatabase {
  closed = false;
  onclose?: () => void;
  onversionchange?: () => void;
  objectStoreNames = { contains: () => true };
  createObjectStore(): void {}
  close(): void {
    this.closed = true;
  }
  transaction(): FakeTransaction {
    if (this.closed) throw Object.assign(new Error("The database connection is closing."), { name: "InvalidStateError" });
    if (idb.transactionFailure !== undefined) {
      const error = idb.transactionFailure;
      idb.transactionFailure = undefined;
      throw error;
    }
    return new FakeTransaction();
  }
}

type FakeRange = { lower: unknown[]; upper: unknown[] };
Object.defineProperty(globalThis, "IDBKeyRange", { configurable: true, value: { bound: (lower: unknown[], upper: unknown[]): FakeRange => ({ lower, upper }) } });

Object.defineProperty(globalThis, "indexedDB", {
  configurable: true,
  value: {
    open(): Request {
      idb.opens++;
      const request: Request = {};
      const db = new FakeDatabase();
      idb.connections.push(db);
      setTimeout(() => {
        request.result = db;
        request.onsuccess?.();
      }, 0);
      return request;
    },
  },
});

const { amendSession, deleteAudio, deleteSession, getSession, listSessions, putSession, readPieceAudio, savePiece, saveSlice } = await import("../../src/store.ts");

const T0 = Date.UTC(2026, 11, 10, 9, 0);

beforeEach(() => {
  idb.sessions.clear();
  idb.slices.clear();
  idb.transactionFailure = undefined;
});

test("writePiece : la tranche et la fiche sont écrites ensemble ; seul le morceau de l'écrivain remplace celui de la fiche stockée", async () => {
  // Arrange : la fiche stockée a des noms de locuteurs donnés ailleurs
  const stored = newSession("s", "p1", "fr", T0);
  stored.speakerNames = { "1": "Marie" };
  idb.sessions.set("s", structuredClone(stored));
  const mine = newSession("s", "p1", "fr", T0);
  Object.assign(mine.pieces[0], { savedSeconds: 5, slices: 1 });

  // Act
  await saveSlice(mine, "p1", 0, new Int16Array([1, 2, 3]));

  // Assert
  assert.deepEqual([...idb.slices.keys()], ["s/p1/0"]);
  assert.deepEqual([...new Int16Array(idb.slices.get("s/p1/0")!)], [1, 2, 3]);
  const written = (await getSession("s"))!;
  assert.deepEqual(written.speakerNames, { "1": "Marie" });
  assert.equal(written.pieces[0].savedSeconds, 5);
});

test("r1-z04-012 : une fiche stockée illisible (schéma plus récent) n'est pas écrasée et la tranche n'est pas écrite seule", async () => {
  idb.sessions.set("s", { ...structuredClone(newSession("s", "p1", "fr", T0)), schema: SCHEMA_VERSION + 1 });

  await assert.rejects(saveSlice(newSession("s", "p1", "fr", T0), "p1", 0, new Int16Array(4)));
  await new Promise((resolve) => setTimeout(resolve, 10)); // la transaction se serait validée entre-temps

  assert.equal(idb.slices.size, 0, "la tranche ne doit pas être validée sans sa fiche");
  assert.equal((idb.sessions.get("s") as Session).schema, SCHEMA_VERSION + 1);
});

test("M3 (E) : une connexion perdue est rouverte et l'écriture refaite une fois", async () => {
  // Arrange : une connexion ouverte, puis perdue (Safari, retour de l'arrière-plan)
  await savePiece(newSession("s", "p1", "fr", T0), "p1");
  const opens = idb.opens;
  idb.connections.at(-1)!.close();

  // Act
  await saveSlice(newSession("s", "p1", "fr", T0), "p1", 0, new Int16Array(4));

  // Assert
  assert.equal(idb.opens, opens + 1, "une nouvelle connexion doit être ouverte");
  assert.ok(idb.slices.has("s/p1/0"));
});

test("M3 (E) : une perte signalée par Safari (UnknownError) est retentée une fois, pas plus", async () => {
  await savePiece(newSession("s", "p1", "fr", T0), "p1");
  idb.transactionFailure = Object.assign(new Error("Connection to Indexed Database server lost. Refresh the page to try again"), { name: "UnknownError" });

  await saveSlice(newSession("s", "p1", "fr", T0), "p1", 0, new Int16Array(4));
  assert.ok(idb.slices.has("s/p1/0"));

  // une erreur d'une autre nature (quota) n'est pas retentée
  const quota = Object.assign(new Error("quota"), { name: "QuotaExceededError" });
  idb.transactionFailure = quota;
  await assert.rejects(saveSlice(newSession("s", "p1", "fr", T0), "p1", 1, new Int16Array(4)), { name: "QuotaExceededError" });
  assert.equal(idb.slices.has("s/p1/1"), false);
});

test("M3 (E) : une connexion fermée par le navigateur (onclose) n'est plus utilisée", async () => {
  await savePiece(newSession("s", "p1", "fr", T0), "p1");
  const db = idb.connections.at(-1)!;
  const opens = idb.opens;
  db.onclose?.();

  await savePiece(newSession("s", "p1", "fr", T0), "p1");
  assert.equal(idb.opens, opens + 1);
});

// r1-z04-004 : une connexion perdue (Safari, sans événement close) ne doit pas laisser en panne la liste, les
// modifications de fiche, la réécoute ni les suppressions jusqu'au rechargement
const lost = () => Object.assign(new Error("Connection to Indexed Database server lost. Refresh the page to try again"), { name: "UnknownError" });

/** Une séance d'un morceau avec deux tranches de 2 échantillons, déjà stockée ; la connexion est ensuite perdue. */
async function storedThenLost(): Promise<number> {
  await saveSlice(newSession("s", "p1", "fr", T0), "p1", 0, Int16Array.from([1, 2]));
  await saveSlice(newSession("s", "p1", "fr", T0), "p1", 1, Int16Array.from([3, 4]));
  idb.transactionFailure = lost();
  return idb.opens;
}

test("r1-z04-004 : listSessions se reconnecte après une connexion perdue", async () => {
  const opens = await storedThenLost();
  const { sessions } = await listSessions();
  assert.deepEqual(sessions.map((session) => session.id), ["s"]);
  assert.equal(idb.opens, opens + 1);
});

test("r1-z04-004 : putSession se reconnecte après une connexion perdue", async () => {
  const opens = await storedThenLost();
  const session = newSession("t", "p1", "fr", T0);
  await putSession(session);
  assert.equal((idb.sessions.get("t") as Session).id, "t");
  assert.equal(idb.opens, opens + 1);
});

test("r1-z04-004 : amendSession se reconnecte et applique le changement une fois", async () => {
  const opens = await storedThenLost();
  const written = await amendSession("s", (stored) => {
    stored.speakerNames[1] = "Marie";
  });
  assert.deepEqual(written?.speakerNames, { 1: "Marie" });
  assert.deepEqual((idb.sessions.get("s") as Session).speakerNames, { 1: "Marie" });
  assert.equal(idb.opens, opens + 1);
});

test("r1-z04-004 : readPieceAudio se reconnecte après une connexion perdue", async () => {
  const opens = await storedThenLost();
  assert.deepEqual([...await readPieceAudio("s", "p1")], [1, 2, 3, 4]);
  assert.equal(idb.opens, opens + 1);
});

test("r1-z04-004 : deleteAudio se reconnecte, garde la fiche et retire l'audio", async () => {
  const opens = await storedThenLost();
  const written = await deleteAudio("s");
  assert.ok(written?.pieces.every((piece) => piece.audioDeleted));
  assert.equal(idb.slices.size, 0);
  assert.equal(idb.opens, opens + 1);
});

test("r1-z04-004 : deleteSession se reconnecte et retire fiche et audio", async () => {
  const opens = await storedThenLost();
  await deleteSession("s");
  assert.equal(idb.sessions.has("s"), false);
  assert.equal(idb.slices.size, 0);
  assert.equal(idb.opens, opens + 1);
});

test("r1-z04-008 : une fiche abîmée est comptée à part, laissée telle quelle, et n'empêche pas d'afficher les autres", async () => {
  // Arrange : une séance lisible, une d'une version plus récente, une abîmée (format sans migration)
  idb.sessions.set("ok", structuredClone(newSession("ok", "p1", "fr", T0)));
  idb.sessions.set("newer", { ...structuredClone(newSession("newer", "p1", "fr", T0)), schema: SCHEMA_VERSION + 1 });
  const damaged = { ...structuredClone(newSession("damaged", "p1", "fr", T0)), schema: -1 };
  idb.sessions.set("damaged", structuredClone(damaged));

  // Act
  const listed = await listSessions();

  // Assert
  assert.deepEqual(listed.sessions.map((session) => session.id), ["ok"]);
  assert.equal(listed.unreadable, 1, "seule la fiche d'une version plus récente est « illisible »");
  assert.equal(listed.damaged, 1);
  assert.deepEqual(idb.sessions.get("damaged"), damaged, "la fiche abîmée n'est pas réécrite");
});

// #23 ; mutation : la lecture sans écriture réécrit quand même les séances à migrer
test("#23 : la lecture des séances sans écriture ne réécrit pas une séance à migrer", async () => {
  // Arrange : une séance au format le plus ancien, qui demande une migration
  const old = { schema: 0, id: "ancienne", createdAt: T0, seconds: 5, text: "bonjour" };
  idb.sessions.set("ancienne", structuredClone(old));

  // Act
  const listed = await listSessions({ persist: false });

  // Assert : la séance est lue au format courant, la fiche stockée est intacte
  assert.deepEqual(listed.sessions.map((session) => session.id), ["ancienne"]);
  assert.deepEqual(idb.sessions.get("ancienne"), old);
});
