// L'enregistrement d'un morceau de séance : le micro, la transcription au fil de la parole, la sauvegarde par
// tranches, le verrou qui réserve l'enregistrement à un seul onglet, et l'écran maintenu allumé.
import { SAMPLE_RATE } from "./audio.ts";
import { backlogSeconds, newPiece, newSession, sessionState } from "./sessions.ts";
import type { Piece, Session } from "./sessions.ts";
import { getSession, savePiece, saveSlice, toPcm16 } from "./store.ts";
import { transcribeStream } from "./transcription.ts";
import type { LiveSession, Speech } from "./transcription.ts";

/** L'audio et le texte sont validés dans le stockage à chaque tranche de cette durée. */
export const SLICE_SECONDS = 5;

/** Le nom du verrou Web Locks tenu par l'onglet qui enregistre. */
export const RECORDING_LOCK = "oui-dire:enregistrement";

const VIEW_EVERY_MS = 250;

/** Un micro rendu muet (appel, Siri) plus longtemps que ce délai est tenu pour coupé. */
export const MUTE_CUT_MS = 3000;

/** Ce que l'écran d'enregistrement affiche quand le micro a été coupé par le système. */
export const MICROPHONE_CUT = "Le micro a été coupé (appel, Siri ou autre app) : l'enregistrement s'est arrêté et ce qui a été capté est sauvegardé. Pour continuer, touchez « Reprendre l'enregistrement ».";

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

/** Le message d'une erreur quelconque, même null ou sans message (certaines erreurs d'IndexedDB). */
const messageOf = (error: unknown): string => (error as Error | null)?.message ?? String(error);

export class Recording {
  /** la séance enregistrée ; pour une reprise, la fiche relue dans le stockage au démarrage */
  session: Session;
  readonly piece: Piece;
  private live!: LiveSession;
  private release: () => void = () => {};
  private readonly screen: ScreenHold;
  private readonly onView: (view: RecordingView) => void;
  private pending: Float32Array[] = [];
  private pendingSamples = 0;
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
  private muteTimer: ReturnType<typeof setTimeout> | undefined;
  /** une écriture ou la transcription a échoué (failure peut ensuite montrer la coupure du micro, qui n'en est pas une) */
  private failed = false;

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
    try {
      if (options.session) {
        // la vue de l'appelant a pu vieillir : seule la fiche du stockage dit si la séance se reprend encore
        const fresh = await getSession(options.session.id);
        if (!fresh || sessionState(fresh) !== "interrupted" || backlogSeconds(fresh) > 0) throw new StaleSessionError();
        recording.session = structuredClone(fresh);
        recording.session.pieces.push(recording.piece);
      }
      await savePiece(structuredClone(recording.session), recording.piece.id); // la séance existe dans le stockage dès le démarrage
    } catch (error) {
      // rien ne doit rester tenu : ni le verrou (sinon BusyError à chaque essai, suppressions bloquées), ni le micro
      release();
      void live.stop();
      throw error;
    }
    recording.ready = true;
    recording.watchMicrophone();
    recording.screen.start();
    recording.emit();
    return recording;
  }

  /**
   * Arrête le micro, transcrit ce qui attend encore (l'arriéré), valide la séance. onProgress suit le rattrapage.
   * Si le micro a déjà été coupé par le système, rend la fin déjà engagée (le morceau est alors « interrompu »).
   */
  stop(onProgress?: (progress: StopProgress) => void): Promise<Session> {
    this.ending ??= this.end("done", onProgress);
    return this.ending;
  }

  /** Clôt le morceau dans l'état donné : l'audio capté est sauvegardé, le texte en attente transcrit, le verrou rendu. */
  private async end(state: "done" | "interrupted", onProgress?: (progress: StopProgress) => void): Promise<Session> {
    clearTimeout(this.muteTimer);
    try {
      await this.screen.stop();
      const finished = this.live.stop(); // clôt l'énoncé ouvert et le met dans la file
      this.flush(); // l'audio est en sécurité avant le rattrapage, qui peut durer
      this.stopTotal = this.live.debug().queuedSeconds;
      this.onStopProgress = onProgress ?? (() => {});
      this.reportStop();
      await finished;
      await this.writes; // les tranches en route sont écrites ou refusées : savedSeconds ne compte que les écrites
      this.piece.state = state;
      // sans échec du moteur, tout l'audio sauvegardé est transcrit ; sinon, la suite reste de l'arriéré à rattraper
      this.syncText();
      this.piece.endedAt = Date.now();
      this.save();
      await this.writes;
      if (this.failed) throw new Error(this.failure ?? "échec");
    } finally {
      this.release();
    }
    return this.session;
  }

  /** Un appel, Siri ou une autre app peuvent couper le micro : le morceau est alors clos « interrompu », reprenable. */
  private watchMicrophone(): void {
    const track = this.live.stream?.getAudioTracks()[0];
    if (!track) return;
    const cut = () => {
      if (this.ending) return;
      this.failure = MICROPHONE_CUT;
      this.emit();
      this.ending = this.end("interrupted");
      this.ending.catch((error: unknown) => {
        this.failure = `La sauvegarde a échoué : ${messageOf(error)}`;
        this.emit();
      });
    };
    track.addEventListener("ended", cut);
    track.addEventListener("mute", () => {
      clearTimeout(this.muteTimer);
      this.muteTimer = setTimeout(cut, MUTE_CUT_MS);
    });
    track.addEventListener("unmute", () => clearTimeout(this.muteTimer));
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
    if (error) {
      this.failed = true;
      this.failure = `La transcription a échoué : ${messageOf(error)}`;
    }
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
  private flush(): void {
    if (!this.pendingSamples || !this.ready) return;
    const pcm = toPcm16(concat(this.pending, this.pendingSamples));
    this.pending = [];
    this.pendingSamples = 0;
    this.write(async () => {
      // la tranche n'est comptée dans le morceau qu'une fois écrite : une écriture refusée ne laisse pas un
      // arriéré fantôme (de l'audio compté mais absent du stockage), et la tranche suivante reprend son rang
      const snapshot = structuredClone(this.session);
      const piece = snapshot.pieces.find((candidate) => candidate.id === this.piece.id)!;
      const index = piece.slices;
      piece.savedSeconds += pcm.length / SAMPLE_RATE;
      piece.slices = index + 1;
      piece.endedAt = Date.now();
      this.syncText(piece);
      await saveSlice(snapshot, piece.id, index, pcm);
      Object.assign(this.piece, { savedSeconds: piece.savedSeconds, slices: piece.slices, endedAt: piece.endedAt });
      this.syncText();
    });
  }

  /** Valide le morceau dans la fiche de la séance, sans tranche ; la copie est prise au moment d'écrire. */
  private save(): void {
    this.write(() => savePiece(structuredClone(this.session), this.piece.id));
  }

  private write(action: () => Promise<void>): void {
    this.writes = this.writes.then(action).then(
      () => {
        this.savedAt = Date.now();
      },
      (error: unknown) => {
        this.failed = true;
        this.failure = (error as Error | null)?.name === "QuotaExceededError"
          ? "Plus de place sur ce téléphone : ce qui se dit maintenant n'est plus sauvegardé. Arrêtez l'enregistrement, puis supprimez l'audio d'anciennes séances ou libérez de l'espace."
          : `La sauvegarde a échoué : ${messageOf(error)}`;
        this.emit();
      },
    );
  }
}
