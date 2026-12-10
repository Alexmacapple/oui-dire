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
    return {
      get: (key: string) => this.request(() => structuredClone(store.get(key))),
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

const { getSession, savePiece, saveSlice } = await import("../../src/store.ts");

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
