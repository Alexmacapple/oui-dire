// L'enregistrement d'un morceau de séance : le micro, la transcription au fil de la parole, la sauvegarde par
// tranches, le verrou qui réserve l'enregistrement à un seul onglet, et l'écran maintenu allumé.
import { SAMPLE_RATE } from "./audio.ts";
import { newPiece, newSession } from "./sessions.ts";
import type { Piece, Session } from "./sessions.ts";
import { putSession, saveSlice, toPcm16 } from "./store.ts";
import { transcribeStream } from "./transcription.ts";
import type { LiveSession, Speech } from "./transcription.ts";

/** L'audio et le texte sont validés dans le stockage à chaque tranche de cette durée. */
export const SLICE_SECONDS = 5;

/** Le nom du verrou Web Locks tenu par l'onglet qui enregistre. */
export const RECORDING_LOCK = "oui-dire:enregistrement";

const VIEW_EVERY_MS = 250;

/** Un autre onglet ou une autre fenêtre de l'app enregistre déjà. */
export class BusyError extends Error {
  constructor() {
    super("un enregistrement est déjà en cours dans un autre onglet");
    this.name = "BusyError";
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
};

export type StopProgress = { remainingSeconds: number; totalSeconds: number };

/** Prend le verrou d'enregistrement s'il est libre. Rend de quoi le relâcher, ou null si un autre onglet le tient. */
function holdRecordingLock(): Promise<(() => void) | null> {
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
      if (!this.wanted) {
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

export type RecordingOptions = {
  /** la séance interrompue à reprendre ; sans elle, une séance neuve est créée */
  session?: Session;
  /** la langue d'une séance neuve (une reprise garde la langue de sa séance) */
  language: string;
  onView: (view: RecordingView) => void;
};

export class Recording {
  readonly session: Session;
  readonly piece: Piece;
  private live!: LiveSession;
  private release: () => void = () => {};
  private readonly screen: ScreenHold;
  private readonly onView: (view: RecordingView) => void;
  private pending: Float32Array[] = [];
  private pendingSamples = 0;
  private sliceIndex = 0;
  /** les écritures se suivent dans l'ordre : chacune attend la précédente */
  private writes: Promise<void> = Promise.resolve();
  private savedAt: number | null = null;
  private tentative = "";
  private failure: string | null = null;
  private lastViewAt = 0;
  private onStopProgress: ((progress: StopProgress) => void) | null = null;
  private stopTotal = 0;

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
    const lock = holdRecordingLock();
    const mic = live.start().then(() => null, (error: unknown) => new MicrophoneError(error));
    const [release, micError] = await Promise.all([lock, mic]);
    if (!release || micError) {
      release?.();
      void live.stop();
      throw micError ?? new BusyError();
    }
    recording.release = release;
    await putSession(structuredClone(recording.session)); // la séance existe dans le stockage dès le démarrage
    recording.screen.start();
    recording.emit();
    return recording;
  }

  /** Arrête le micro, transcrit ce qui attend encore (l'arriéré), valide la séance. onProgress suit le rattrapage. */
  async stop(onProgress?: (progress: StopProgress) => void): Promise<Session> {
    await this.screen.stop();
    const finished = this.live.stop(); // clôt l'énoncé ouvert et le met dans la file
    this.flush(); // l'audio est en sécurité avant le rattrapage, qui peut durer
    this.stopTotal = this.live.debug().queuedSeconds;
    this.onStopProgress = onProgress ?? null;
    this.reportStop();
    try {
      await finished;
      this.piece.state = "done";
      this.syncText();
      this.piece.transcribedSeconds = this.piece.savedSeconds;
      this.piece.endedAt = Date.now();
      this.save();
      await this.writes;
      if (this.failure) throw new Error(this.failure);
    } finally {
      this.release();
    }
    return this.session;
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
      failure: this.failure,
    };
  }

  private onAudio(pcm: Float32Array): void {
    this.pending.push(pcm);
    this.pendingSamples += pcm.length;
    if (this.pendingSamples >= SLICE_SECONDS * SAMPLE_RATE) this.flush();
    if (performance.now() - this.lastViewAt >= VIEW_EVERY_MS) this.emit();
  }

  private onLive(tentative: string, error: unknown): void {
    this.tentative = tentative;
    if (error) this.failure = `La transcription a échoué : ${(error as Error).message ?? error}`;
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
  private syncText(): void {
    this.piece.segments = this.live.finals.map(({ start, end, text }) => ({ start, end, text }));
    // tout ce qui précède le premier énoncé en attente est transcrit (ou était du silence) ; le premier en attente
    // est celui dont la transcription est en cours, sinon la tête de la file, sinon l'énoncé encore ouvert
    const firstPending = this.live.committing?.start ?? this.live.queue[0]?.start ?? this.live.seg?.start;
    // rien en attente : tout l'audio sauvegardé est acquis
    this.piece.transcribedSeconds = firstPending === undefined ? this.piece.savedSeconds : Math.min(this.piece.savedSeconds, firstPending / SAMPLE_RATE);
  }

  /** Valide dans le stockage l'audio accumulé depuis la dernière tranche, avec la fiche de la séance. */
  private flush(): void {
    if (!this.pendingSamples) return;
    const audio = concat(this.pending, this.pendingSamples);
    this.pending = [];
    this.pendingSamples = 0;
    const index = this.sliceIndex++;
    this.piece.savedSeconds += audio.length / SAMPLE_RATE;
    this.piece.slices = this.sliceIndex;
    this.piece.endedAt = Date.now();
    this.syncText();
    const snapshot = structuredClone(this.session);
    this.write(() => saveSlice(snapshot, this.piece.id, index, toPcm16(audio)));
  }

  /** Valide la fiche de la séance seule. */
  private save(): void {
    const snapshot = structuredClone(this.session);
    this.write(() => putSession(snapshot));
  }

  private write(action: () => Promise<void>): void {
    this.writes = this.writes.then(action).then(
      () => {
        this.savedAt = Date.now();
      },
      (error: unknown) => {
        this.failure = (error as Error)?.name === "QuotaExceededError"
          ? "Plus de place sur ce téléphone : ce qui se dit maintenant n'est plus sauvegardé. Arrêtez l'enregistrement, puis supprimez l'audio d'anciennes séances ou libérez de l'espace."
          : `La sauvegarde a échoué : ${(error as Error).message ?? error}`;
        this.emit();
      },
    );
  }
}
