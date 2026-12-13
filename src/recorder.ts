// L'enregistrement d'un morceau de séance : le micro, la transcription au fil de la parole, la sauvegarde par
// tranches, le verrou qui réserve l'enregistrement à un seul onglet, et l'écran maintenu allumé.
import { AudioBackup } from "./backup.ts";
import type { BackupState } from "./backup.ts";
import { SAMPLE_RATE } from "./audio.ts";
import { backlogSeconds, newPiece, newSession, sessionState } from "./sessions.ts";
import type { Piece, Session } from "./sessions.ts";
import { getSession, savePiece, saveSlice, toPcm16 } from "./store.ts";
import type { PieceSaved } from "./store.ts";
import { MAX_TRACE_EVENTS, messageOf, needsReview, MUTED_RUN_SECONDS, SILENCE_ALERT_SECONDS, TRACE_NOTE_LIMIT, TRACE_VERSION, ZeroRuns } from "./trace.ts";
import type { TraceKind, TraceMark, TraceSave } from "./trace.ts";
import { transcribeStream } from "./transcription.ts";
import type { LiveSession, Speech } from "./transcription.ts";

/** L'audio et le texte sont validés dans le stockage à chaque tranche de cette durée. */
export const SLICE_SECONDS = 5;

/** Le nom du verrou Web Locks tenu par l'onglet qui enregistre. */
export const RECORDING_LOCK = "oui-dire:enregistrement";

const VIEW_EVERY_MS = 250;

/**
 * L'audio refusé par le stockage est gardé en mémoire et retenté en tête de la tranche suivante, jusqu'à cette
 * durée (environ 9,6 Mo) ; au-delà, le morceau est clos « interrompu » plutôt que de perdre de l'audio.
 */
export const MAX_UNSAVED_SECONDS = 300;

/**
 * À l'arrêt, si le moteur ne rend plus rien pendant ce délai, le morceau est clos en laissant le reste à rattraper.
 * Le délai repart à chaque progrès du moteur (file raccourcie, énoncé validé) : un moteur lent qui avance va au bout.
 */
export const STOP_TIMEOUT_MS = 120_000;

/** À l'arrêt, une écriture du stockage sans réponse pendant ce délai (transaction bloquée) : l'arrêt n'attend plus. */
export const WRITES_TIMEOUT_MS = 30_000;

/** Plus de ce délai sans audio du micro (sans événement de piste) : l'écran le signale comme un micro muet. */
export const STALL_ALERT_MS = 3000;

/** Plus de ce délai sans audio, micro non signalé muet : le morceau est clos « interrompu », comme un micro coupé. */
export const STALL_CUT_MS = 15_000;

const WATCH_EVERY_MS = 1000;

/** Ce que l'écran d'enregistrement affiche quand le micro a été coupé par le système. */
export const MICROPHONE_CUT = "Le micro a été coupé (appel, Siri ou autre app) : l'enregistrement s'est arrêté et ce qui a été capté est sauvegardé. Pour continuer, touchez « Reprendre l'enregistrement ».";

/** Une écriture n'a rien écrit : la séance a été supprimée ailleurs (autre onglet), l'enregistrement est arrêté (#25). */
export const SESSION_DELETED = "La séance a été supprimée ailleurs (autre onglet ou fenêtre de l'app) : l'enregistrement est arrêté.";

/** Une tranche n'a pas été écrite : l'audio de la séance a été supprimé ailleurs, l'enregistrement est arrêté (#25). */
export const AUDIO_DELETED = "L'audio de cette séance a été supprimé ailleurs (autre onglet ou fenêtre de l'app) : l'enregistrement est arrêté.";

/**
 * Ajouté à AUDIO_DELETED quand du texte restait à rattraper (moteur muet à l'arrêt, ou direct arrêté) : sans audio,
 * il ne le sera jamais (#26).
 */
export const TEXT_LOST = "Le texte de la fin n'a pas pu être transcrit.";

/** Ce qui a été supprimé ailleurs pendant l'enregistrement : la séance, ou l'audio du morceau. */
export type Deleted = "session" | "audio";

const DELETED_MESSAGES: Record<Deleted, string> = { session: SESSION_DELETED, audio: AUDIO_DELETED };

/** Ajouté à la cause d'un échec antérieur quand le micro est ensuite coupé : rien n'y affirme une sauvegarde. */
const MICROPHONE_CUT_AFTER_FAILURE = "Puis le micro a été coupé (appel, Siri ou autre app) : l'enregistrement s'est arrêté.";

/** La transcription en direct a échoué (deux fois sur le même énoncé) : rien n'est perdu, le rattrapage suivra. */
export const LIVE_STOPPED = "La transcription en direct s'est arrêtée : l'audio continue d'être sauvegardé, le texte manquant sera rattrapé après l'arrêt.";

/** Le moteur n'a rien rendu pendant STOP_TIMEOUT_MS à l'arrêt. */
const ENGINE_SILENT = "La transcription ne répond plus : l'audio est sauvegardé, le texte manquant sera rattrapé à l'ouverture de la séance.";

/** Ajouté à MICROPHONE_CUT quand le direct s'était arrêté avant la coupure : la promesse du rattrapage reste dite. */
const TEXT_PENDING = "Le texte manquant sera rattrapé à l'ouverture de la séance.";

/** Une écriture du stockage n'a pas répondu pendant WRITES_TIMEOUT_MS à l'arrêt ; unsaved : ce qui n'est pas sauvegardé. */
const storageStuck = (unsaved: string): string =>
  `La sauvegarde ne répond plus : ${unsaved}. Fermez et rouvrez l'app, puis rouvrez la séance pour reprendre l'enregistrement.`;

/** Ce que dit l'arrêt quand une écriture reste bloquée, selon l'audio écouté mais non sauvegardé. */
function unsavedText(seconds: number): string {
  if (seconds <= SLICE_SECONDS) return "les dernières secondes ne sont peut-être pas sauvegardées";
  if (seconds < 90) return `environ ${Math.round(seconds)} secondes ne sont pas sauvegardées`;
  return `environ ${Math.round(seconds / 60)} minutes ne sont pas sauvegardées`;
}

/** Plus que cet audio écouté sans être sauvegardé, faute de réponse du stockage : l'écran le signale. */
const UNSAVED_ALERT_SECONDS = 30;

/** Le stockage ne répond plus (connexion perdue, ou écriture sans fin pendant l'enregistrement). */
const STORAGE_UNRESPONSIVE = "La sauvegarde a échoué : le stockage du téléphone ne répond plus. Arrêtez l'enregistrement, puis fermez et rouvrez l'app.";

/** Un autre onglet ou une autre fenêtre de l'app enregistre déjà. */
export class BusyError extends Error {
  constructor() {
    super("un enregistrement est déjà en cours dans un autre onglet");
    this.name = "BusyError";
  }
}

/** La séance à reprendre a changé ailleurs (reprise ou arrêt dans un autre onglet) : elle ne se reprend plus d'ici. */
export class StaleSessionError extends Error {
  constructor() {
    super("cette séance a changé dans un autre onglet ou une autre fenêtre de l'app ; rouvrez-la pour voir où elle en est");
    this.name = "StaleSessionError";
  }
}

/** Le micro n'a pas pu démarrer (refus, absence, autre app qui le tient). */
export class MicrophoneError extends Error {
  constructor(cause: unknown) {
    super((cause as Error)?.message ?? String(cause), { cause });
    this.name = "MicrophoneError";
  }
}

/** Ce que l'écran d'enregistrement affiche. */
export type RecordingView = {
  backup?: BackupState;
  directStalled?: boolean;
  risk?: boolean;
  silent?: boolean;
  /** secondes écoutées depuis le démarrage du morceau */
  seconds: number;
  /** date de la dernière tranche validée dans le stockage, ou null avant la première */
  savedAt: number | null;
  /** secondes d'audio en attente de transcription définitive */
  lagSeconds: number;
  text: string;
  tentative: string;
  /** l'écran est maintenu allumé */
  screenHeld: boolean;
  /** l'écran n'a pas pu être maintenu allumé (refus, navigateur sans Wake Lock, verrou relâché) : il faut le dire */
  screenLost: boolean;
  /** la sauvegarde ou la transcription a échoué */
  failure: string | null;
  /** le morceau a été clos sans arrêt demandé (micro coupé, audio non sauvegardable) : l'écran d'enregistrement n'a plus lieu d'être */
  interrupted: boolean;
  /** la séance ou l'audio du morceau a été supprimé ailleurs : le morceau est clos, failure le dit et n'est plus remplacé */
  deleted: Deleted | null;
  /** le micro est rendu muet par le système (appel, Siri) : l'enregistrement continue */
  microphoneMuted: boolean;
};

export type StopProgress = { remainingSeconds: number; totalSeconds: number };

/**
 * Ce que l'app fait à la fin d'un arrêt (main.ts, stopRecording), d'après la vue de l'enregistreur et le rejet de
 * l'arrêt s'il y en a un : le message à garder sous les yeux, la page où aller, et si la séance est terminée et
 * sauvegardée. Une séance supprimée ailleurs n'a plus de page : retour à l'accueil, avec son message tel quel (#25).
 */
export function stopOutcome(view: Pick<RecordingView, "deleted" | "failure" | "interrupted">, sessionId: string, error?: unknown): { failure: string | null; route: string; finished: boolean } {
  const page = `#seance/${encodeURIComponent(sessionId)}`;
  if (view.deleted) return { failure: view.failure, route: view.deleted === "session" ? "#" : page, finished: false };
  if (error !== undefined) {
    // la cause dit déjà ce qui s'est passé (« Plus de place… Puis le micro a été coupé… ») : sans son point final
    const cause = messageOf(error).replace(/[.\s]+$/, "");
    return { failure: `La fin de la séance a échoué : ${cause}. Ce qui était déjà sauvegardé est conservé.`, route: page, finished: false };
  }
  if (view.interrupted) return { failure: view.failure ?? MICROPHONE_CUT, route: page, finished: false };
  return { failure: null, route: page, finished: true };
}

/** Prend le verrou d'enregistrement s'il est libre. Rend de quoi le relâcher, ou null si un autre onglet le tient. */
export function holdRecordingLock(): Promise<(() => void) | null> {
  if (!("locks" in navigator)) return Promise.resolve(() => {}); // navigateur sans Web Locks : pas d'exclusion
  return new Promise((resolve, reject) => {
    navigator.locks.request(RECORDING_LOCK, { ifAvailable: true }, (lock) => {
      if (!lock) {
        resolve(null);
        return;
      }
      return new Promise<void>((release) => resolve(release)); // le verrou est tenu tant que cette promesse attend
    }).catch(reject);
  });
}

/** Le verrou d'enregistrement est-il tenu, par cet onglet ou par un autre ? */
export async function recordingInProgress(): Promise<boolean> {
  if (!("locks" in navigator)) return false;
  const { held } = await navigator.locks.query();
  return (held ?? []).some((lock) => lock.name === RECORDING_LOCK);
}

/** L'écran maintenu allumé : le navigateur relâche ce verrou dès que la page passe à l'arrière-plan, on le reprend au retour. */
export class ScreenHold {
  held = false;
  /** la demande a abouti à un refus, le navigateur n'a pas de Wake Lock, ou le verrou a été relâché */
  lost = false;
  private sentinel: WakeLockSentinel | null = null;
  private wanted = false;
  private readonly onChange: () => void;
  private readonly onVisibility = () => {
    if (this.wanted && document.visibilityState === "visible") void this.acquire();
  };

  constructor(onChange: () => void) {
    this.onChange = onChange;
  }

  start(): void {
    this.wanted = true;
    document.addEventListener("visibilitychange", this.onVisibility);
    void this.acquire();
  }

  async stop(): Promise<void> {
    this.wanted = false;
    document.removeEventListener("visibilitychange", this.onVisibility);
    const sentinel = this.sentinel;
    this.sentinel = null;
    this.held = false;
    this.lost = false; // l'écran n'a plus à rester allumé : rien n'est perdu
    await sentinel?.release().catch(() => {});
  }

  private async acquire(): Promise<void> {
    if (this.sentinel) return;
    if (!("wakeLock" in navigator)) {
      this.lost = true; // navigateur sans Wake Lock : l'écran peut s'éteindre
      this.onChange();
      return;
    }
    try {
      const sentinel = await navigator.wakeLock.request("screen");
      // plus voulu, ou une autre demande concurrente (démarrage et retour au premier plan) a déjà abouti
      if (!this.wanted || this.sentinel) {
        await sentinel.release().catch(() => {});
        return;
      }
      this.sentinel = sentinel;
      this.held = true;
      this.lost = false;
      sentinel.addEventListener("release", () => {
        if (this.sentinel === sentinel) this.sentinel = null;
        this.held = this.sentinel !== null;
        this.lost = this.wanted && !this.held; // relâché par le système : repris au retour au premier plan
        this.onChange();
      });
    } catch {
      this.held = false; // refusé (batterie faible, page cachée) : l'enregistrement continue, l'écran peut s'éteindre
      this.lost = this.wanted;
    }
    this.onChange();
  }
}

const concat = (parts: Float32Array[], length: number): Float32Array => {
  const out = new Float32Array(length);
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
};

const joinPcm = (head: Int16Array, tail: Int16Array): Int16Array => {
  const out = new Int16Array(head.length + tail.length);
  out.set(head);
  out.set(tail, head.length);
  return out;
};

export type RecordingOptions = {
  backup?: boolean;
  playAndRecord?: boolean;
  /** la séance interrompue à reprendre ; sans elle, une séance neuve est créée */
  session?: Session;
  /** la langue d'une séance neuve (une reprise garde la langue de sa séance) */
  language: string;
  onView: (view: RecordingView) => void;
};


/** Essai indépendant du secours. Safari décide des droits du micro, quel que soit le profil demandé. */
function requestAudioSession(): () => void {
  try {
    const session = (navigator as Navigator & { audioSession?: { type: string } }).audioSession;
    if (session) {
      const previous = session.type;
      session.type = "play-and-record";
      return () => {
        try {
          if (session.type === "play-and-record") session.type = previous;
        } catch { /* le navigateur a déjà repris la session */ }
      };
    }
  } catch { /* API absente ou réglage refusé, laisser le navigateur choisir */ }
  return () => {};
}

export class Recording {
  /** la séance enregistrée ; pour une reprise, la fiche relue dans le stockage au démarrage */
  session: Session;
  readonly piece: Piece;
  private live!: LiveSession;
  private backup?: AudioBackup;
  private restoreSession?: () => void;
  private release: () => void = () => {};
  private readonly screen: ScreenHold;
  private readonly onView: (view: RecordingView) => void;
  private pending: Float32Array[] = [];
  private pendingSamples = 0;
  /** l'audio reçu en longues suites de zéros exacts, noté au journal d'essai (#27) */
  private readonly zeros = new ZeroRuns(MUTED_RUN_SECONDS * SAMPLE_RATE);
  /** les écritures se suivent dans l'ordre : chacune attend la précédente */
  private writes: Promise<void> = Promise.resolve();
  private savedAt: number | null = null;
  private tentative = "";
  private failure: string | null = null;
  private lastViewAt = 0;
  private onStopProgress: ((progress: StopProgress) => void) | null = null;
  private stopTotal = 0;
  /** la séance est enregistrée dans le stockage : les tranches peuvent s'écrire */
  private ready = false;
  /** la fin du morceau (arrêt, ou micro coupé), une fois commencée */
  private ending: Promise<Session> | null = null;
  /**
   * le message de l'échec d'écriture en cours, effacé quand l'audio refusé est réécrit (rien n'est alors perdu) ;
   * le moteur muet et la coupure du micro gardent leurs propres messages
   */
  private saveFailure: string | null = null;
  /** le moteur n'a plus rien rendu pendant STOP_TIMEOUT_MS à l'arrêt */
  private engineSilent = false;
  /** le micro a été coupé (piste terminée, ou plus d'audio depuis STALL_CUT_MS) */
  private microphoneCut = false;
  /** le morceau a été clos sans arrêt demandé */
  private interrupted = false;
  /** une écriture n'a pas écrit : la séance n'existe plus, ou l'audio du morceau a été supprimé (voir gone) */
  private deleted: Deleted | null = null;
  /** le morceau a été clos parce que trop d'audio attendait d'être écrit : l'échec de sauvegarde reste dit */
  private overflowed = false;
  /** la piste du micro est signalée muette (mute) */
  private trackMuted = false;
  /** plus aucun audio n'arrive depuis STALL_ALERT_MS, sans événement de piste */
  private stalled = false;
  private retriedInput = false;
  private risk = false;
  private silent = false;
  private left?: TraceMark;
  private lastAudioAt = 0;
  private lastTickAt = 0;
  private watchdogRestartedAt = 0;
  private watchdog: ReturnType<typeof setInterval> | undefined;
  /** l'audio refusé par le stockage, à réécrire en tête de la tranche suivante (le temps du texte reste celui de l'audio stocké) */
  private unsaved: Int16Array | null = null;
  /** le morceau est clos et le verrou rendu : le moteur, s'il répond encore, n'écrit plus rien */
  private closed = false;
  /** la dernière écriture de l'arrêt est partie : plus aucun repère, pour que le journal stocké soit le journal entier */
  private sealed = false;
  /** retire les écoutes de la piste du micro à la fin du morceau */
  private readonly listening = new AbortController();
  /** suit le rattrapage de l'arrêt ; peut être donné après coup (arrêt demandé après une coupure du micro) */
  private progress: ((progress: StopProgress) => void) | null = null;
  /** le journal d'essai (issue #20) : la page passe à l'arrière-plan ou revient, est gelée ou relancée */
  private readonly onVisibility = () => {
    const hidden = document.visibilityState === "hidden";
    this.note(hidden ? "hidden" : "visible");
    // l'écriture du départ est tentée tout de suite, après les écritures déjà en route (une écriture en parallèle
    // pourrait remettre dans le stockage une fiche plus ancienne) : si le système arrête l'app ensuite, la fiche garde
    // au moins le départ. Elle est marquée : elle ne prouve pas que la capture a continué
    if (!this.ready || this.ending) return;
    if (hidden) {
      this.left = this.mark("hidden");
      this.flush(true); // conserver aussi la fraction de tranche déjà captée avant un éventuel gel
      this.write(() => this.writePiece(true), false);
    } else {
      const left = this.left;
      this.left = undefined;
      if (left && needsReview((Date.now() - left.t) / 1000 - (this.heard() - left.heard), this.muted() - (left.muted ?? 0))) {
        this.risk = true;
        this.emit();
      }
      this.resumeContext();
    }
  };
  private readonly onFreeze = () => this.note("freeze");
  private readonly onResume = () => {
    this.note("resume");
    this.resumeContext();
  };

  private resumeContext(): void {
    const ctx = this.live.ctx;
    if (!this.ending && ctx && ctx.state !== "running" && ctx.state !== "closed") void ctx.resume().catch(() => {});
  }

  /** une écriture a échoué sans être rattrapée, ou le moteur ne répond plus à l'arrêt : l'arrêt rejette avec failure */
  private get failed(): boolean {
    return this.saveFailure !== null || this.engineSilent;
  }

  private constructor(options: RecordingOptions) {
    const now = Date.now();
    const pieceId = crypto.randomUUID();
    if (options.session) {
      // une copie : si le démarrage échoue (micro refusé, autre onglet), la séance de l'appelant reste intacte
      this.session = structuredClone(options.session);
      this.piece = newPiece(pieceId, now);
      this.session.pieces.push(this.piece);
    } else {
      this.session = newSession(crypto.randomUUID(), pieceId, options.language, now);
      this.piece = this.session.pieces[0];
    }
    this.onView = options.onView;
    this.screen = new ScreenHold(() => this.emit());
    this.piece.trace = [];
  }

  /** L'audio reçu du micro jusqu'ici, en secondes : le repère qui date la parole dans le journal d'essai. */
  private heard(): number {
    return this.live.total / SAMPLE_RATE;
  }

  /** L'audio reçu jusqu'ici en longues suites de zéros exacts, en secondes : un indice de micro rendu muet (#27). */
  private muted(): number {
    return this.zeros.samples / SAMPLE_RATE;
  }

  /** Ajoute un événement au journal d'essai ; il est stocké avec la prochaine écriture de la fiche. */
  private note(kind: TraceKind, since?: number): void {
    const trace = (this.piece.trace ??= []);
    // après le départ de la dernière écriture de l'arrêt, plus rien n'est noté ; après la clôture, plus rien ne peut
    // l'être : les écoutes de la page et du micro sont retirées et le chien de garde arrêté (end)
    if (this.sealed) return;
    // l'arrêt a sa place réservée jusqu'au plafond ; les autres repères s'arrêtent avant (TRACE_NOTE_LIMIT, #21)
    if (trace.length >= (kind === "stop" ? MAX_TRACE_EVENTS : TRACE_NOTE_LIMIT)) return this.full();
    const event = this.mark(kind);
    if (since !== undefined) event.since = since;
    trace.push(event);
  }

  private mark(kind: TraceKind): TraceMark {
    const mark: TraceMark = { t: Date.now(), kind, heard: this.heard(), segments: this.live.finals.length, muted: this.muted() };
    if (kind === "stalled") mark.since = this.lastAudioAt;
    if (kind === "start") mark.version = TRACE_VERSION; // la version du journal, pour le lire avec les bonnes règles
    return mark;
  }

  /**
   * Le journal refuse une entrée faute de place : il le note une fois, à la place réservée à ce repère. Seul repère admis
   * après le scellement de l'arrêt : il décrit le journal lui-même, et part avec l'écriture refusée (stamp).
   */
  private full(): void {
    const trace = (this.piece.trace ??= []);
    if (trace.length < MAX_TRACE_EVENTS && !trace.some((event) => event.kind === "full")) trace.push(this.mark("full"));
  }

  /**
   * L'entrée « save » de l'écriture qui part, mise dans la copie écrite : le stockage la garde si et seulement si
   * l'écriture réussit. Elle n'entre au journal en mémoire qu'après la réussite (stamped). Son heure est celle du départ.
   */
  private stamp(piece: Piece, departure = false): TraceSave | null {
    // une écriture qui réussit après une clôture (stockage débloqué) est notée comme les autres (#22)
    const trace = this.piece.trace ?? [];
    // la place de l'entrée en route : jamais au-delà de TRACE_NOTE_LIMIT + 1, ce qui laisse « plein » et l'arrêt
    if (trace.length > TRACE_NOTE_LIMIT) {
      this.full();
      // « plein » part aussi avec cette écriture : si c'est la dernière (arrêt), il est quand même stocké
      piece.trace = [...(this.piece.trace ?? [])];
      return null;
    }
    const entry: TraceSave = { t: Date.now(), kind: "save", heard: this.heard(), saved: piece.savedSeconds, transcribed: piece.transcribedSeconds, segments: piece.segments.length, muted: this.muted() };
    if (departure) entry.departure = true;
    piece.trace = [...trace, entry];
    return entry;
  }

  private stamped(entry: TraceSave | null): void {
    if (!entry) return;
    entry.committed = Date.now(); // l'heure de la réussite, stockée par l'écriture suivante (#22)
    // sa place est réservée depuis stamp : les repères notés pendant l'écriture ne la prennent pas (#21)
    (this.piece.trace ??= []).push(entry);
  }

  private watchPage(on: boolean): void {
    const method = on ? "addEventListener" : "removeEventListener";
    document[method]("visibilitychange", this.onVisibility);
    document[method]("freeze", this.onFreeze);
    document[method]("resume", this.onResume);
  }

  /**
   * Démarre un enregistrement. À appeler dans le geste de l'utilisateur : le micro est demandé tout de suite
   * (iOS l'exige), pendant que le verrou d'enregistrement est pris ; si un autre onglet le tient, le micro est rendu.
   */
  static async start(speech: Speech, options: RecordingOptions): Promise<Recording> {
    const recording = new Recording(options);
    const live = transcribeStream(speech, {
      language: recording.session.language,
      onUpdate: (update) => recording.onLive(update.tentative, update.error),
      onAudio: (pcm) => recording.onAudio(pcm),
    });
    recording.live = live;
    // une demande de verrou rejetée (rare) ne doit pas laisser le micro ouvert : attendre aussi le micro, puis le rendre
    let lockError: unknown = null;
    const lock = holdRecordingLock().catch((error: unknown) => {
      lockError = error;
      return null;
    });
    if (options.playAndRecord) recording.restoreSession = requestAudioSession();
    const mic = live.start().then(() => null, (error: unknown) => new MicrophoneError(error));
    const [release, micError] = await Promise.all([lock, mic]);
    if (!release || micError) {
      release?.();
      void live.stop();
      recording.restoreSession?.();
      throw micError ?? lockError ?? new BusyError();
    }
    recording.release = release;
    try {
      if (options.session) {
        // la vue de l'appelant a pu vieillir : seule la fiche du stockage dit si la séance se reprend encore
        const fresh = await getSession(options.session.id);
        if (!fresh || sessionState(fresh) !== "interrupted" || backlogSeconds(fresh) > 0) throw new StaleSessionError();
        recording.session = structuredClone(fresh);
        recording.session.pieces.push(recording.piece);
      }
      // le repère de début part avec l'écriture initiale (#22) : un morceau tué avant sa première tranche garde son journal
      recording.note("start");
      // Sans clôture explicite, une copie interrompue ne doit jamais paraître complète à la réouverture.
      if (options.backup && live.stream) recording.piece.backupState = "pending";
      // la séance existe dans le stockage dès le démarrage. Seule cette écriture crée une séance neuve : les suivantes,
      // tardives comprises (arrêt abandonné), ne recréent pas une séance supprimée (#25). Une reprise ne crée rien : sa
      // séance, supprimée depuis sa relecture, ne se reprend plus. Son morceau est neuf : l'audio supprimé des précédents
      // ne la refuse pas (#26)
      if ((await savePiece(structuredClone(recording.session), recording.piece.id, { create: !options.session })) === "session-gone") throw new StaleSessionError();
    } catch (error) {
      // rien ne doit rester tenu : ni le verrou (sinon BusyError à chaque essai, suppressions bloquées), ni le micro
      release();
      void live.stop();
      recording.restoreSession?.();
      throw error;
    }
    recording.ready = true;
    if (options.backup && live.stream) {
      recording.backup = new AudioBackup();
      recording.backup.start(live.stream, recording.session.id, recording.piece.id, () => {
        if (!recording.ending && !recording.closed) recording.emit();
      });
    }
    recording.watchPage(true);
    recording.screen.start(); // avant watchMicrophone : un micro déjà coupé clôt aussitôt, écran rendu compris
    recording.watchAudio(); // avant watchMicrophone : la fin d'un micro déjà coupé arrête aussi le chien de garde
    recording.watchMicrophone();
    recording.emit();
    // micro déjà coupé : les vues « interrompu » sont parties avant que l'appelant ait l'enregistreur ; la redire après
    if (recording.interrupted) setTimeout(() => recording.emit(), 0);
    return recording;
  }

  /**
   * Arrête le micro, transcrit ce qui attend encore (l'arriéré), valide la séance. onProgress suit le rattrapage,
   * y compris quand la fin est déjà engagée (micro coupé) : le morceau est alors « interrompu ».
   */
  stop(onProgress?: (progress: StopProgress) => void): Promise<Session> {
    if (onProgress) {
      this.progress = onProgress;
      if (this.onStopProgress) this.reportStop(); // fin déjà engagée : la progression part d'ici
    }
    this.ending ??= this.end("done");
    return this.ending;
  }

  /** Clôt le morceau dans l'état donné : l'audio capté est sauvegardé, le texte en attente transcrit, le verrou rendu. */
  private async end(state: "done" | "interrupted"): Promise<Session> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    clearInterval(this.watchdog);
    try {
      // le journal d'essai : la capture s'arrête ici ; ce qui sera écrit ensuite vient du rattrapage, pas du direct
      this.note("stop");
      // l'écran reste allumé pendant la fin de la transcription : il n'est rendu qu'à la fin (finally)
      const backupDone = this.backup?.stop();
      const finished = this.live.stop(); // clôt l'énoncé ouvert et le met dans la file
      this.restoreSession?.();
      this.flush(); // l'audio est en sécurité avant le rattrapage, qui peut durer
      this.stopTotal = this.live.debug().queuedSeconds;
      // un moteur qui ne rend plus rien (worker mort) ne doit pas garder le verrou : le reste devient de l'arriéré ;
      // le délai court depuis le dernier progrès du moteur, pas depuis l'arrêt
      let expire: (value: "silent") => void = () => {};
      const silent = new Promise<"silent">((resolve) => (expire = resolve));
      const arm = () => {
        clearTimeout(timer);
        timer = setTimeout(() => expire("silent"), STOP_TIMEOUT_MS);
      };
      arm();
      let queued = this.stopTotal;
      let finals = this.live.finals.length;
      this.onStopProgress = (progress) => {
        if (progress.remainingSeconds < queued || this.live.finals.length > finals) arm(); // file raccourcie, énoncé validé
        queued = progress.remainingSeconds;
        finals = this.live.finals.length;
        this.progress?.(progress);
      };
      this.reportStop();
      if ((await Promise.race([finished, silent])) === "silent") {
        this.failure = this.failed && this.failure ? `${this.failure} ${ENGINE_SILENT}` : ENGINE_SILENT;
        this.engineSilent = true;
      }
      await this.drainWrites(); // les tranches en route sont écrites ou refusées : savedSeconds ne compte que les écrites
      if (this.unsaved) {
        this.flush(); // dernier essai pour l'audio refusé en route
        await this.drainWrites();
      }
      await backupDone;
      if (this.backup) this.piece.backupState = this.backup.state === "saving" ? "finalized" : "failed";
      this.piece.state = state;
      // sans échec du moteur, tout l'audio sauvegardé est transcrit ; sinon, la suite reste de l'arriéré à rattraper
      this.syncText();
      this.piece.endedAt = Date.now();
      this.sealed = true;
      this.save();
      await this.drainWrites();
      // séance ou audio supprimés ailleurs : la clôture a abouti, le message de la suppression suffit (view)
      if (this.failed && !this.deleted) throw new Error(this.failure ?? "échec");
    } finally {
      clearTimeout(timer);
      this.watchPage(false);
      await this.screen.stop();
      this.closed = true;
      this.listening.abort();
      this.onStopProgress = null;
      this.release();
    }
    return this.session;
  }

  /**
   * Attend les écritures en route, au plus WRITES_TIMEOUT_MS : une transaction IndexedDB qui ne se termine jamais ne
   * doit pas garder l'arrêt ni le verrou sans fin. La fiche reste alors « en cours » : elle sera vue interrompue.
   */
  private async drainWrites(): Promise<void> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const stuck = new Promise<"stuck">((resolve) => (timer = setTimeout(() => resolve("stuck"), WRITES_TIMEOUT_MS)));
    try {
      if ((await Promise.race([this.writes, stuck])) === "stuck") {
        const message = storageStuck(unsavedText(this.live.total / SAMPLE_RATE - this.piece.savedSeconds));
        this.saveFailure = this.failure = message;
        this.emit();
        throw new Error(message);
      }
    } finally {
      clearTimeout(timer);
    }
  }

  /** Clôt le morceau « interrompu », reprenable, sans arrêt demandé. */
  private interrupt(): void {
    if (this.ending) return;
    this.interrupted = true;
    this.ending = this.end("interrupted");
    this.ending.catch((error: unknown) => {
      // l'arrêt rejette avec failure : ne pas la répéter sous un autre préfixe
      const message = messageOf(error);
      if (message !== this.failure) this.failure = `La sauvegarde a échoué : ${message}`;
      this.emit();
    });
  }

  /**
   * Le micro est coupé : un appel, Siri ou une autre app peuvent couper le micro (« ended ») ; le morceau est alors clos
   * « interrompu », reprenable. Un micro rendu muet ne clôt rien : l'enregistrement continue (la chronologie reste celle
   * de l'audio sauvegardé, même silencieux) et l'écran le signale jusqu'au retour du son.
   */
  private cut(): void {
    if (this.ending) return;
    this.microphoneCut = true;
    this.note("cut");
    // un échec antérieur garde sa cause : la coupure s'y ajoute, sans affirmer une sauvegarde qui a échoué
    this.failure = this.failed ? `${this.failure ?? "La sauvegarde a échoué."} ${MICROPHONE_CUT_AFTER_FAILURE}` : this.cutMessage();
    this.interrupt();
    this.emit();
  }

  /** Le message de la coupure seule ; si le direct s'était arrêté, il dit aussi que le texte manquant sera rattrapé. */
  private cutMessage(): string {
    return this.live.failedFrom !== null ? `${MICROPHONE_CUT} ${TEXT_PENDING}` : MICROPHONE_CUT;
  }

  /** L'audio refusé est réécrit : l'alerte de sauvegarde n'est plus vraie, seuls les autres échecs restent dits. */
  private recoverSave(): void {
    this.saveFailure = null;
    this.failure = this.engineSilent
      ? ENGINE_SILENT
      : this.microphoneCut
        ? this.cutMessage()
        : this.live.failedFrom !== null
          ? LIVE_STOPPED
          : null;
    this.emit();
  }

  private watchMicrophone(): void {
    const track = this.live.stream?.getAudioTracks()[0];
    if (!track) return;
    const cut = () => this.cut();
    const muted = (value: boolean) => {
      this.note(value ? "mute" : "unmute");
      this.trackMuted = value;
      if (value) this.risk = true;
      else this.resumeContext();
      this.emit();
    };
    const { signal } = this.listening;
    track.addEventListener("ended", () => {
      this.note("ended");
      cut();
    }, { signal });
    track.addEventListener("mute", () => muted(true), { signal });
    track.addEventListener("unmute", () => muted(false), { signal });
    // déjà coupé ou muet pendant le démarrage (relecture de la fiche, première écriture) : aucun événement ne viendra
    if (track.readyState === "ended") cut();
    else if (track.muted) muted(true);
  }

  /**
   * Chien de garde à l'horloge : iOS peut arrêter la capture sans « mute » ni « ended » (contexte audio interrompu).
   * Sans audio depuis STALL_ALERT_MS, l'écran le signale ; depuis STALL_CUT_MS, le morceau est clos comme un micro
   * coupé, sauf si la piste est signalée muette ou si le secours écrit encore des fragments.
   */
  private watchAudio(): void {
    this.lastAudioAt = this.lastTickAt = Date.now();
    this.watchdog = setInterval(() => {
      const now = Date.now();
      // la page était gelée (arrière-plan) : l'audio en file arrive peut-être juste après, recompter d'ici
      if (now - this.lastTickAt > 3 * WATCH_EVERY_MS) this.watchdogRestartedAt = now;
      this.lastTickAt = now;
      const silentFor = now - Math.max(this.lastAudioAt, this.watchdogRestartedAt);
      // Ne pas arrêter un encodeur indépendant qui écrit encore lorsque seul le direct paraît gelé.
      if (silentFor > STALL_CUT_MS && !this.trackMuted && !this.backup?.progressing(now)) {
        this.cut();
        return;
      }
      const stalled = silentFor > STALL_ALERT_MS;
      // Ne pas reconstruire le circuit à chaque seconde si le système a réellement retiré le micro.
      if (stalled && !this.retriedInput && !this.trackMuted && document.visibilityState === "visible" &&
          this.live.ctx?.state === "running") {
        this.retriedInput = true;
        try {
          this.live.reconnectInput();
        } catch {
          // L’alerte, la protection de la copie et le délai de clôture restent applicables.
        }
      }
      if (stalled !== this.stalled) {
        if (stalled) {
          this.note("stalled");
          this.risk = true;
        }
        this.stalled = stalled;
        this.emit();
      }
    }, WATCH_EVERY_MS);
    // sous Node (tests) : ce minuteur ne garde pas le processus en vie ; sans effet dans le navigateur
    (this.watchdog as { unref?: () => void }).unref?.();
  }

  view(): RecordingView {
    return {
      seconds: this.live.total / SAMPLE_RATE,
      savedAt: this.savedAt,
      lagSeconds: this.live.debug().queuedSeconds,
      text: this.live.finals.map((segment) => segment.text.trim()).filter(Boolean).join(" "),
      tentative: this.tentative,
      screenHeld: this.screen.held,
      screenLost: this.screen.lost,
      // une suppression faite ailleurs garde son message : ni un échec antérieur ni le moteur muet ne le remplacent ;
      // l'audio supprimé, le texte qui attendait le rattrapage est perdu, et c'est dit (#26)
      failure: this.deleted ? this.deletedMessage(this.deleted) : this.failure,
      interrupted: this.interrupted,
      deleted: this.deleted,
      backup: this.backup?.state,
      risk: this.risk,
      silent: this.silent,
      directStalled: this.stalled && !this.trackMuted,
      microphoneMuted: this.trackMuted || this.stalled,
    };
  }

  /** Le message d'une suppression faite ailleurs ; pour l'audio, il dit aussi le texte qui ne sera jamais rattrapé. */
  private deletedMessage(what: Deleted): string {
    const textLost = what === "audio" && (this.engineSilent || this.live.failedFrom !== null);
    return textLost ? `${AUDIO_DELETED} ${TEXT_LOST}` : DELETED_MESSAGES[what];
  }

  private onAudio(pcm: Float32Array): void {
    this.lastAudioAt = Date.now();
    const threshold = SILENCE_ALERT_SECONDS * SAMPLE_RATE;
    const crossing = this.zeros.add(pcm, threshold);
    if (crossing) {
      this.risk = true;
      this.silent = true;
      this.note("silence", this.lastAudioAt - Math.round(1000 * crossing / SAMPLE_RATE));
    }
    // Si la parole reprend dans ce même paquet, conserver les deux repères sans faire clignoter l’alerte.
    const resumed = this.silent && this.zeros.current < threshold;
    if (resumed) {
      this.silent = false;
      this.note("signal");
    }
    if (crossing || resumed) this.emit();
    if (this.stalled) {
      this.retriedInput = false;
      this.note("flow");
      this.stalled = false;
      this.emit();
    }
    this.pending.push(pcm);
    this.pendingSamples += pcm.length;
    if (this.pendingSamples >= SLICE_SECONDS * SAMPLE_RATE) this.flush();
    // sans refus en cours, un tel retard vient d'une écriture qui ne se termine pas (L-03) : le dire, comme un refus ;
    // l'écriture qui finit par aboutir l'efface (recoverSave)
    if (this.saveFailure === null && !this.ending && this.live.total / SAMPLE_RATE - this.piece.savedSeconds > UNSAVED_ALERT_SECONDS) {
      this.saveFailure = this.failure = STORAGE_UNRESPONSIVE;
      this.emit();
    }
    if (performance.now() - this.lastViewAt >= VIEW_EVERY_MS) this.emit();
  }

  private onLive(tentative: string, error: unknown): void {
    if (this.closed) return; // moteur tardif après un arrêt sur délai de garde : la fiche n'est plus à cet enregistreur
    this.tentative = tentative;
    // une relecture provisoire en échec ne perd rien (failedFrom reste null) ; une transcription définitive en échec
    // laisse l'audio sauvegardé en arriéré, rattrapé après l'arrêt : l'arrêt n'a pas à échouer
    if (error && this.live.failedFrom !== null && !this.failure) this.failure = LIVE_STOPPED;
    if (this.onStopProgress) {
      this.syncText();
      this.save(); // pendant le rattrapage, le texte acquis est validé au fur et à mesure
      this.reportStop();
    }
    this.emit();
  }

  private reportStop(): void {
    this.onStopProgress?.({ remainingSeconds: this.live.debug().queuedSeconds, totalSeconds: this.stopTotal });
  }

  private emit(): void {
    this.lastViewAt = performance.now();
    this.onView(this.view());
  }

  /** Le texte acquis et la position jusqu'où l'audio est transcrit, reportés dans la fiche du morceau. */
  private syncText(piece: Piece = this.piece): void {
    piece.segments = this.live.finals.map(({ start, end, text }) => ({ start, end, text }));
    // tout ce qui précède le premier énoncé en attente est transcrit (ou était du silence) ; le premier en attente
    // est celui dont la transcription a échoué (rien n'est validé après lui), sinon celui dont la transcription est
    // en cours, sinon la tête de la file, sinon l'énoncé encore ouvert
    const firstPending = this.live.failedFrom ?? this.live.committing?.start ?? this.live.queue[0]?.start ?? this.live.seg?.start;
    // rien en attente : tout l'audio sauvegardé est acquis
    piece.transcribedSeconds = firstPending == null ? piece.savedSeconds : Math.min(piece.savedSeconds, firstPending / SAMPLE_RATE);
  }

  /** Valide dans le stockage l'audio accumulé depuis la dernière tranche, avec la fiche de la séance. */
  private flush(departure = false): void {
    if ((!this.pendingSamples && !this.unsaved) || !this.ready) return;
    const pcm = toPcm16(concat(this.pending, this.pendingSamples));
    this.pending = [];
    this.pendingSamples = 0;
    this.write(async () => {
      // l'audio refusé par l'écriture précédente passe en tête : le stockage garde tout l'audio écouté, dans l'ordre,
      // et la position t du texte reste la position t de l'audio stocké
      const audio = this.unsaved ? joinPcm(this.unsaved, pcm) : pcm;
      this.unsaved = null;
      // la tranche n'est comptée dans le morceau qu'une fois écrite : une écriture refusée ne laisse pas un
      // arriéré fantôme (de l'audio compté mais absent du stockage), et la tranche suivante reprend son rang
      const snapshot = structuredClone(this.session);
      const piece = snapshot.pieces.find((candidate) => candidate.id === this.piece.id)!;
      const index = piece.slices;
      piece.savedSeconds += audio.length / SAMPLE_RATE;
      piece.slices = index + 1;
      piece.endedAt = Date.now();
      this.syncText(piece);
      const entry = this.stamp(piece, departure);
      let saved: PieceSaved;
      try {
        saved = await saveSlice(snapshot, piece.id, index, audio);
      } catch (error) {
        this.unsaved = audio; // gardé pour la tranche suivante
        // le texte, lui, peut encore passer sans l'audio (quelques Ko) : il ne reste pas seulement en mémoire
        this.syncText();
        this.write(() => this.writePiece(), false); // pas une tranche : savedAt ne bouge pas
        // trop d'audio en mémoire : clore plutôt que perdre de l'audio ou décaler les temps
        if (audio.length > MAX_UNSAVED_SECONDS * SAMPLE_RATE) {
          this.overflowed = true;
          this.interrupt();
        }
        throw error;
      }
      if (saved !== "saved") {
        this.gone(saved === "session-gone" ? "session" : "audio");
        return false;
      }
      Object.assign(this.piece, { savedSeconds: piece.savedSeconds, slices: piece.slices, endedAt: piece.endedAt });
      this.syncText();
      this.stamped(entry);
    });
  }

  /** Valide le morceau dans la fiche de la séance, sans tranche ; la copie est prise au moment d'écrire. */
  private save(): void {
    this.write(() => this.writePiece());
  }

  /** Écrit la fiche (sans tranche), avec son entrée au journal d'essai ; departure : l'écriture tentée au départ. */
  private async writePiece(departure = false): Promise<boolean> {
    const snapshot = structuredClone(this.session);
    const piece = snapshot.pieces.find((candidate) => candidate.id === this.piece.id)!;
    if (departure) this.syncText(piece); // le départ écrit le texte acquis à cet instant (#22)
    const entry = this.stamp(piece, departure);
    const saved = await savePiece(snapshot, this.piece.id);
    if (saved !== "saved") {
      // l'audio supprimé après la dernière tranche (pendant l'attente du moteur à l'arrêt) n'est su que par la fiche (#26)
      this.gone(saved === "session-gone" ? "session" : "audio");
      return false;
    }
    this.stamped(entry);
    return true;
  }

  /**
   * La séance, ou l'audio du morceau, a été supprimé ailleurs pendant l'enregistrement (une écriture n'a rien écrit, ou
   * pas sa tranche) : le morceau est clos comme une coupure (verrou, micro et écran rendus) et l'écran le dit (view).
   * Rien n'est recréé ni réécrit. Après la clôture (écriture tardive), il n'y a plus d'écran à prévenir.
   */
  private gone(what: Deleted): void {
    if (this.deleted || this.closed) return;
    this.deleted = what;
    this.interrupted = true; // l'arrêt déjà demandé est dit interrompu aussi : la séance n'est ni terminée ni sauvegardée
    this.interrupt();
    this.emit();
  }


  /**
   * slice : l'écriture valide de l'audio (savedAt, « sauvegardé il y a N s », la suit). Une action qui rend false n'a
   * rien écrit (séance supprimée, voir gone) : rien n'est annoncé sauvegardé.
   */
  private write(action: () => Promise<boolean | void>, slice = true): void {
    this.writes = this.writes.then(action).then(
      (written) => {
        if (written === false) return;
        if (slice) this.savedAt = Date.now();
        // plus rien n'attend d'être réécrit : l'échec était passager (sauf audio en trop, qui a clos le morceau)
        if (this.saveFailure !== null && this.unsaved === null && !this.overflowed && !this.closed) this.recoverSave();
      },
      (error: unknown) => {
        const name = (error as Error | null)?.name;
        const message = name === "QuotaExceededError"
          ? "Plus de place sur ce téléphone : ce qui se dit maintenant n'est plus sauvegardé. Arrêtez l'enregistrement, puis supprimez l'audio d'anciennes séances ou libérez de l'espace."
          : name === "UnknownError" || name === "InvalidStateError" // connexion au stockage perdue, même après une reconnexion
            ? STORAGE_UNRESPONSIVE
            : `La sauvegarde a échoué : ${messageOf(error)}`;
        this.saveFailure = message;
        // la même cause, déjà dite (éventuellement suivie de la coupure du micro), n'est pas réécrite
        if (!this.failure?.startsWith(message)) this.failure = message;
        this.emit();
      },
    );
  }
}
