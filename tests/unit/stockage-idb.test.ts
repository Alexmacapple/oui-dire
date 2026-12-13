// Le vrai writePiece de src/store.ts (saveSlice, savePiece) sur un faux IndexedDB minimal, écrit ici faute de
// fake-indexeddb (aucune dépendance ajoutée) : il ne simule que ce que store.ts utilise pour écrire et relire une
// fiche, une transaction qui se valide quand ses requêtes sont finies, l'abandon, et une connexion perdue.
import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { audioBytes, dropAudio, newPiece, newSession, SCHEMA_VERSION } from "../../src/sessions.ts";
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

const { amendSession, deleteAudio, deleteSession, getSession, listSessions, putSession, readBackup, readPieceAudio, saveBackup, savePiece, saveSlice } = await import("../../src/store.ts");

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
  await savePiece(newSession("s", "p1", "fr", T0), "p1", { create: true });
  const opens = idb.opens;
  idb.connections.at(-1)!.close();

  // Act
  await saveSlice(newSession("s", "p1", "fr", T0), "p1", 0, new Int16Array(4));

  // Assert
  assert.equal(idb.opens, opens + 1, "une nouvelle connexion doit être ouverte");
  assert.ok(idb.slices.has("s/p1/0"));
});

test("M3 (E) : une perte signalée par Safari (UnknownError) est retentée une fois, pas plus", async () => {
  await savePiece(newSession("s", "p1", "fr", T0), "p1", { create: true });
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
  await savePiece(newSession("s", "p1", "fr", T0), "p1", { create: true });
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
  await saveSlice(newSession("s", "p1", "fr", T0), "p1", 0, Int16Array.from([1, 2]), { create: true });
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

// #25 : les écritures tardives d'un enregistreur dont l'arrêt a été abandonné (stockage bloqué) aboutissent quand le
// stockage se débloque. L'audio et son décompte doivent passer, sans recréer une séance supprimée ni faire régresser
// un morceau que la réouverture (« interrompu ») ou le rattrapage (texte) ont avancé entre-temps.

/** Le morceau de l'enregistreur au moment de son écriture tardive : 6 s sauvegardées en 2 tranches, encore « en cours ». */
function lateWriter(): Session {
  const mine = newSession("s", "p1", "fr", T0);
  Object.assign(mine.pieces[0], { state: "recording", savedSeconds: 6, slices: 2, endedAt: T0 + 6000, transcribedSeconds: 6, segments: [], trace: [{ t: T0 + 6000, kind: "stop" }] });
  return mine;
}

/** La fiche stockée où le morceau p1 a été avancé par un autre que l'enregistreur. */
function storedPiece(change: Partial<Session["pieces"][number]>): void {
  const stored = newSession("s", "p1", "fr", T0);
  Object.assign(stored.pieces[0], { savedSeconds: 5, slices: 1, endedAt: T0 + 5000 }, change);
  idb.sessions.set("s", structuredClone(stored));
  idb.slices.set("s/p1/0", new Int16Array(4).buffer);
}

const caughtUp = [{ start: 0, end: 5, text: "texte rattrapé" }];

// mutation : writePiece écrit la séance de l'écrivain quand la fiche stockée est absente
test("#25 : séance absente et écriture non initiale : ni fiche ni tranche ne sont écrites", async () => {
  // Arrange : la séance a été supprimée (aucune fiche, aucune tranche)

  // Act : une tranche tardive, puis une fiche tardive
  const slice = await saveSlice(lateWriter(), "p1", 1, new Int16Array(4));
  const piece = await savePiece(lateWriter(), "p1");
  await new Promise((resolve) => setTimeout(resolve, 10)); // une transaction se serait validée entre-temps

  // Assert
  assert.equal(idb.sessions.has("s"), false, "la séance supprimée a été recréée");
  assert.equal(idb.slices.size, 0, "une tranche d'une séance supprimée a été écrite");
  assert.deepEqual([slice, piece], ["session-gone", "session-gone"], "l'écrivain doit savoir que rien n'a été écrit");
});

// mutation : l'indicateur de création n'est pas suivi (la séance absente n'est jamais créée)
test("#25 : séance absente et écriture initiale : la séance est créée, fiche et tranche", async () => {
  // Act : l'écriture initiale d'un enregistrement (fiche seule), puis celle d'un import (première tranche)
  const recorded = await savePiece(newSession("s", "p1", "fr", T0), "p1", { create: true });
  const imported = newSession("i", "p1", "fr", T0);
  Object.assign(imported.pieces[0], { state: "done", savedSeconds: 30, slices: 1 });
  const first = await saveSlice(imported, "p1", 0, Int16Array.from([7, 8]), { create: true });

  // Assert
  assert.equal((idb.sessions.get("s") as Session).pieces[0].state, "recording");
  assert.equal((idb.sessions.get("i") as Session).pieces[0].savedSeconds, 30);
  assert.deepEqual([...new Int16Array(idb.slices.get("i/p1/0")!)], [7, 8]);
  assert.deepEqual([recorded, first], ["saved", "saved"]);
});

for (const state of ["interrupted", "done"] as const) {
  // mutation : la fusion laisse l'état « en cours » de l'écrivain remplacer l'état stocké
  test(`#25 : morceau stocké « ${state} » : l'écriture tardive garde son état et son texte, et écrit l'audio, le décompte et le journal`, async () => {
    // Arrange : la réouverture a clos le morceau, le rattrapage y a écrit son texte
    storedPiece({ state, segments: caughtUp, transcribedSeconds: 5 });
    const mine = lateWriter();

    // Act
    const written = await saveSlice(mine, "p1", 1, Int16Array.from([5, 6]));

    // Assert : ce que l'enregistreur possède passe
    const piece = (await getSession("s"))!.pieces[0];
    assert.deepEqual([...new Int16Array(idb.slices.get("s/p1/1")!)], [5, 6], "la tranche tardive doit être écrite");
    assert.deepEqual([piece.savedSeconds, piece.slices, piece.endedAt], [6, 2, T0 + 6000]);
    assert.deepEqual(piece.trace, mine.pieces[0].trace);
    // ce qu'un autre a avancé ne régresse pas
    assert.equal(piece.state, state, "l'écriture tardive a remis le morceau « en cours »");
    assert.deepEqual(piece.segments, caughtUp, "le texte rattrapé a été effacé");
    assert.equal(piece.transcribedSeconds, 5);
    assert.equal(written, "saved");
  });
}

// mutation : la fusion ne compare pas l'avancement du texte stocké et de celui de l'écrivain
test("#25 : un texte stocké plus avancé n'est pas remplacé par celui de l'écrivain, même morceau clos des deux côtés", async () => {
  // Arrange : la dernière écriture de l'arrêt (moteur muet : texte acquis jusqu'à 2 s) arrive après le rattrapage
  storedPiece({ state: "interrupted", segments: caughtUp, transcribedSeconds: 5 });
  const mine = lateWriter();
  Object.assign(mine.pieces[0], { state: "interrupted", transcribedSeconds: 2, segments: [{ start: 0, end: 2, text: "direct" }] });

  // Act
  await savePiece(mine, "p1");

  // Assert
  const piece = (await getSession("s"))!.pieces[0];
  assert.deepEqual([piece.state, piece.savedSeconds, piece.transcribedSeconds], ["interrupted", 6, 5]);
  assert.deepEqual(piece.segments, caughtUp);
});

test("#25 (contrôle) : les écritures ordinaires de l'enregistreur passent entières, état final compris", async () => {
  // Arrange : le morceau stocké est celui de la tranche précédente, « en cours »
  storedPiece({ state: "recording", segments: [], transcribedSeconds: 0 });
  const mine = lateWriter();
  mine.pieces[0].segments = [{ start: 0, end: 6, text: "bonjour" }];

  // Act : une tranche en cours d'enregistrement, puis la fiche finale de l'arrêt
  await saveSlice(mine, "p1", 1, new Int16Array(4));
  const during = structuredClone((await getSession("s"))!.pieces[0]);
  mine.pieces[0].state = "done";
  await savePiece(mine, "p1");

  // Assert
  assert.deepEqual(during, { ...mine.pieces[0], state: "recording" });
  assert.deepEqual((await getSession("s"))!.pieces[0], mine.pieces[0]);
  assert.ok(idb.slices.has("s/p1/1"));
});

// L'import (src/import.ts) écrit par le vrai saveSlice : sa première tranche crée la séance, les suivantes non. Le
// décodage du navigateur est remplacé par un OfflineAudioContext factice qui rend `decoded` secondes à 16 kHz.
let decoded = 0;
Object.defineProperty(globalThis, "OfflineAudioContext", {
  configurable: true,
  value: class {
    async decodeAudioData() {
      const samples = new Float32Array(decoded * 16_000);
      return { length: samples.length, numberOfChannels: 1, sampleRate: 16_000, getChannelData: () => samples };
    }
  },
});
const { IMPORT_AUDIO_DELETED, importFile, IMPORT_SLICE_SECONDS } = await import("../../src/import.ts");
const audioFile = { name: "reunion.wav", arrayBuffer: async () => new ArrayBuffer(8) } as unknown as File;

// mutation : l'import n'écrit pas sa première tranche comme écriture initiale (create)
test("#25 (contrôle) : un import crée sa séance et écrit toutes ses tranches", async () => {
  // Arrange : 65 s d'audio, soit trois tranches
  decoded = 2 * IMPORT_SLICE_SECONDS + 5;

  // Act
  const session = await importFile(audioFile, "fr", () => {});

  // Assert
  const stored = (await getSession(session.id))!;
  assert.equal(stored.importedFrom, "reunion.wav");
  assert.deepEqual([stored.pieces[0].slices, stored.pieces[0].savedSeconds], [3, 65]);
  assert.equal([...idb.slices.keys()].filter((key) => key.startsWith(`${session.id}/`)).length, 3);
});

// mutation : toutes les tranches de l'import créent la séance
test("#25 : une séance supprimée pendant l'import n'est pas recréée par ses tranches suivantes", async () => {
  // Arrange : la séance est supprimée juste après l'écriture de sa première tranche
  decoded = 2 * IMPORT_SLICE_SECONDS + 5;
  const set = idb.sessions.set.bind(idb.sessions);
  idb.sessions.set = (key: string, value: unknown) => {
    set(key, value);
    idb.sessions.set = set;
    queueMicrotask(() => {
      idb.sessions.delete(key);
      for (const slice of [...idb.slices.keys()]) if (slice.startsWith(`${key}/`)) idb.slices.delete(slice);
    });
    return idb.sessions;
  };

  // Act
  const outcome = await importFile(audioFile, "fr", () => {}).then(() => "importé", (error: Error) => error.message);

  // Assert : l'import s'arrête, le dit, et rien n'est recréé
  assert.equal(idb.sessions.size, 0, "l'import a recréé une séance supprimée");
  assert.equal(idb.slices.size, 0);
  assert.match(outcome, /supprimée pendant l'import/, "l'import d'une séance supprimée a été annoncé comme réussi");
});

// #26 ; mutation : l'import ne s'arrête que sur "session-gone" et va au bout en annonçant une transcription
test("#26 : l'audio supprimé pendant l'import arrête l'import, qui le dit, sans réécrire d'audio", async () => {
  // Arrange : l'audio de la séance est supprimé (deleteAudio, autre onglet) juste après l'écriture de sa première tranche
  decoded = 2 * IMPORT_SLICE_SECONDS + 5;
  let writes = 0;
  const set = idb.sessions.set.bind(idb.sessions);
  idb.sessions.set = (key: string, value: unknown) => {
    set(key, value);
    if (++writes === 1) {
      queueMicrotask(() => {
        dropAudio(idb.sessions.get(key) as Session);
        for (const slice of [...idb.slices.keys()]) if (slice.startsWith(`${key}/`)) idb.slices.delete(slice);
      });
    }
    return idb.sessions;
  };

  // Act
  const outcome = await importFile(audioFile, "fr", () => {}).then(() => "importé", (error: Error) => error.message);
  idb.sessions.set = set;

  // Assert : l'import s'arrête à la première tranche jetée et le dit ; la séance reste, sans audio
  assert.equal(outcome, IMPORT_AUDIO_DELETED, "l'import d'un audio supprimé a été annoncé comme réussi");
  assert.equal(writes, 2, "l'import a continué après la tranche jetée");
  assert.equal(idb.slices.size, 0, "de l'audio a été réécrit");
  const [stored] = [...idb.sessions.values()] as Session[];
  assert.deepEqual([stored.pieces[0].audioDeleted, stored.pieces[0].slices], [true, 0]);
});

// #25, audio supprimé : une écriture tardive ne réécrit pas d'audio sur un morceau dont l'audio a été supprimé
// (dropAudio : audioDeleted, par morceau, et slices à 0), et ne remet pas audioDeleted à faux. La fiche passe.

// mutation : la tranche tardive est écrite sur un morceau à l'audio supprimé ; mutation : audioDeleted ou slices de l'écrivain
test("#25 : audio supprimé après l'abandon : la tranche tardive n'est pas écrite, la fiche l'est sans défaire la suppression", async () => {
  // Arrange : le morceau a été clos à la réouverture, puis son audio supprimé (deleteAudio)
  storedPiece({ state: "interrupted", audioDeleted: true, slices: 0 });
  idb.slices.clear();
  const mine = lateWriter();

  // Act
  const written = await saveSlice(mine, "p1", 1, Int16Array.from([5, 6]));

  // Assert
  assert.equal(idb.slices.size, 0, "de l'audio a été réécrit sur un morceau dont l'audio est supprimé");
  const piece = (await getSession("s"))!.pieces[0];
  assert.equal(piece.audioDeleted, true, "l'écriture tardive a remis audioDeleted à faux");
  assert.equal(piece.slices, 0, "le morceau compte des tranches absentes");
  assert.deepEqual([piece.savedSeconds, piece.endedAt], [6, T0 + 6000]);
  assert.deepEqual(piece.trace, mine.pieces[0].trace);
  assert.equal(written, "audio-deleted", "l'écrivain doit savoir que sa tranche n'a pas été écrite");
});

test("#25 (contrôle) : la reprise d'une séance dont l'audio a été supprimé enregistre l'audio de son nouveau morceau", async () => {
  // Arrange : p1 sans audio (supprimé avant la reprise) ; la reprise ajoute p2
  storedPiece({ state: "interrupted", audioDeleted: true, slices: 0 });
  idb.slices.clear();
  const mine = (await getSession("s"))!;
  mine.pieces.push({ ...newPiece("p2", T0 + 60_000), savedSeconds: 5, slices: 1 });

  // Act
  await saveSlice(mine, "p2", 0, Int16Array.from([9]));

  // Assert
  assert.deepEqual([...idb.slices.keys()], ["s/p2/0"]);
  const [p1, p2] = (await getSession("s"))!.pieces;
  assert.deepEqual([p1.audioDeleted, p2.audioDeleted, p2.slices], [true, false, 1]);
});

// relecture de #26 (sonde d) ; mutation : savePiece rend "saved" sur un morceau dont l'audio a été supprimé
test("#26 : une fiche seule sur un morceau dont l'audio a été supprimé est écrite, et le dit (audio-deleted)", async () => {
  // Arrange : l'audio du morceau a été supprimé ailleurs (deleteAudio) après sa dernière tranche
  storedPiece({ state: "recording", audioDeleted: true, slices: 0 });
  idb.slices.clear();
  const mine = lateWriter();
  mine.pieces[0].state = "done";

  // Act
  const written = await savePiece(mine, "p1");

  // Assert : la fiche passe (mergedPiece), sans défaire la suppression, et l'écrivain le sait
  const piece = (await getSession("s"))!.pieces[0];
  assert.deepEqual([piece.state, piece.audioDeleted, piece.slices], ["done", true, 0]);
  assert.equal(written, "audio-deleted", "l'écrivain d'une fiche ne sait pas que l'audio du morceau est supprimé");
});

// relecture de #26 ; mutation : savePiece rend "audio-deleted" dès qu'un morceau de la séance a perdu son audio
test("#26 (contrôle) : la fiche initiale d'une reprise après la suppression de l'audio rend « saved »", async () => {
  // Arrange : p1 sans audio ; la reprise ajoute p2, morceau neuf
  storedPiece({ state: "interrupted", audioDeleted: true, slices: 0 });
  idb.slices.clear();
  const mine = (await getSession("s"))!;
  mine.pieces.push(newPiece("p2", T0 + 60_000));

  // Act
  const written = await savePiece(mine, "p2");

  // Assert
  assert.equal(written, "saved");
  assert.deepEqual((await getSession("s"))!.pieces.map((piece) => piece.audioDeleted), [true, false]);
});

// relecture de #25 (trou MC) ; mutation : late ne tient pas compte de l'état de l'écrivain
test("#25 : la fiche finale de l'arrêt, tardive, sur un morceau marqué « interrompu » à la réouverture : elle l'emporte, texte compris", async () => {
  // Arrange : la réouverture a marqué le morceau « interrompu » et le rattrapage a transcrit ses 5 premières secondes
  storedPiece({ state: "interrupted", segments: caughtUp, transcribedSeconds: 5 });
  const mine = lateWriter();
  const full = [{ start: 0, end: 6, text: "texte complet de l'arrêt" }];
  Object.assign(mine.pieces[0], { state: "done", transcribedSeconds: 6, segments: full });

  // Act
  await savePiece(mine, "p1");

  // Assert : l'écrivain final porte la transcription complète de l'arrêt, au-delà du rattrapage
  const piece = (await getSession("s"))!.pieces[0];
  assert.deepEqual([piece.state, piece.transcribedSeconds, piece.savedSeconds], ["done", 6, 6]);
  assert.deepEqual(piece.segments, full);
});

test("secours : une écriture du direct ne remplace ni les fragments ni leur décompte", async () => {
  const session = newSession("s", "p", "fr", T0);
  await putSession(session);
  const bytes = new Uint8Array([1, 2, 3]).buffer;
  await saveBackup("s", "p", 0, "audio/mp4", bytes);
  await saveBackup("s", "p", 0, "audio/mp4", bytes); // réessai après reconnexion
  await assert.rejects(saveBackup("s", "p", 2, "audio/mp4", bytes), /manquant/);
  await savePiece(session, "p");
  await saveBackup("s", "p", 1, "", new Uint8Array([4]).buffer);
  await savePiece(session, "p");
  const fresh = (await getSession("s"))!;
  assert.equal(audioBytes(fresh), 4);
  assert.deepEqual(fresh.pieces[0].backup, { type: "audio/mp4", count: 2, bytes: 4 });
  const blob = await readBackup("s", fresh.pieces[0]);
  assert.equal(blob.type, "audio/mp4");
  assert.deepEqual([...new Uint8Array(await blob.arrayBuffer())], [1, 2, 3, 4]);
});

for (const remove of [deleteSession, deleteAudio]) {
  test(`secours : ${remove.name} efface aussi les fragments et interdit toute réécriture tardive`, async () => {
    await putSession(newSession("s", "p", "fr", T0));
    const bytes = new Uint8Array([1]).buffer;
    await saveBackup("s", "p", 0, "audio/webm", bytes);
    const stale = (await getSession("s"))!;
    await remove("s");
    await assert.rejects(saveBackup("s", "p", 1, "audio/webm", bytes), /supprimé/);
    await savePiece(stale, "p");
    await assert.rejects(readBackup("s", stale.pieces[0]), /incomplète/);
    assert.equal(idb.slices.size, 0);
    const remaining = await getSession("s");
    if (remove === deleteSession) assert.equal(remaining, null);
    else {
      assert.equal(remaining?.pieces[0].backup, undefined);
      assert.equal(audioBytes(remaining!), 0);
    }
  });
}

test("la clôture du secours survit aux écritures tardives et disparaît avec l’audio", async () => {
  const session = newSession("s", "p", "fr", T0);
  session.pieces[0].backupState = "pending";
  await putSession(session);
  await saveBackup("s", "p", 0, "audio/webm", new Uint8Array([1]).buffer);
  const stale = structuredClone(session);
  session.pieces[0].backupState = "failed";
  session.pieces[0].state = "done";
  await savePiece(session, "p");
  await savePiece(stale, "p");
  const piece = (await getSession("s"))!.pieces[0];
  assert.equal(piece.backupState, "failed");
  assert.equal(piece.backup?.count, 1);
  await deleteAudio("s");
  await savePiece(session, "p");
  assert.equal((await getSession("s"))!.pieces[0].backupState, undefined);
});
