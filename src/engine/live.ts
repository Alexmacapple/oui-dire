// Adapté d'Earshot (Robert Wittams, licence Apache-2.0), fichier src/live.ts au commit
// 1fae56383b5d5eb9ac553cd78278004aaefd6445. Modifications pour Ouï-dire :
// - retrait de l'écoute d'un onglet, de la lecture d'un extrait (startFromAudio) et du choix du micro ;
// - l'audio capté n'est plus accumulé en mémoire : il est remis à onAudio() au fil de l'eau, pour qu'une
//   réunion d'une heure ne tienne pas en RAM ;
// - les relectures provisoires ne demandent plus l'horodatage des mots (moins de calcul sur un téléphone) ;
// - le rééchantillonneur est exporté, pour que les fichiers importés passent par le même que le micro ;
// - l'énoncé en cours de transcription définitive est gardé dans `committing` : il compte dans l'audio en attente
//   (debug().queuedSeconds), et l'enregistreur sait ainsi jusqu'où le texte est acquis ;
// - un échec de la transcription définitive n'est plus avalé : l'énoncé en échec et tout l'audio qui suit ne sont
//   plus transcrits en direct (failedFrom marque où), ils restent de l'arriéré que le rattrapage transcrira depuis
//   l'audio sauvegardé ; et l'arrêt se résout quand même ;
// - une transcription définitive en échec est réessayée une fois avant de poser failedFrom ;
// - à l'arrêt, une relecture provisoire en échec ne laisse plus la file en plan : pump() repart jusqu'à la vider ;
// - les rejets de resume() et close() du contexte audio sont absorbés ;
// - la file des énoncés est bornée (MAX_QUEUED_SECONDS) : au-delà, le reste devient de l'arriéré, comme après un
//   échec ; un appel au moteur sans réponse pendant ENGINE_TIMEOUT_MS fait de même (moteur figé) ;
// - la reprise sans majuscule d'une phrase coupée d'office se décide au commit, pas à la mise en file.
//
// Transcription en direct du micro, sur le modèle du mode direct de simonw/cohere-transcribe-ui :
// un détecteur d'activité vocale par énergie découpe la parole en énoncés ; l'énoncé ouvert est retranscrit
// toutes les 0,3 s de nouvel audio (texte provisoire) et validé après 1 s de silence, ou coupé d'office à 20 s.
// Les relectures sont aussi bornées en temps : après chacune, la suivante attend que les relectures n'aient
// pas pris plus de PARTIAL_DUTY du temps écoulé. Un appareil lent a donc moins de mises à jour provisoires
// plutôt qu'un arriéré. Les énoncés validés passent toujours en premier.
import { SAMPLE_RATE } from "./features.ts";
import type { ChunkResult, ChunkTranscriber, Segment } from "./types.ts";

/** Ce que reçoit onUpdate. finals : les énoncés validés ; tentative : le texte pas encore validé. */
export interface LiveUpdate {
  finals: Segment[];
  tentative: string;
  latencyMs?: number;
  error?: unknown;
}

export interface LiveOptions {
  language?: string | null;
  mode?: string;
  onUpdate: (u: LiveUpdate) => void;
  onLevel?: (level: number) => void;
  /** l'audio capté, en 16 kHz mono, à mesure qu'il arrive (pour le sauvegarder) */
  onAudio?: (pcm: Float32Array) => void;
}

/** L'instantané que rend debug(). */
export interface LiveDebug {
  heard: number;
  ctx?: AudioContextState;
  rate?: number;
  inSpeech: boolean;
  segSeconds: number;
  partials: number;
  /** secondes d'audio en attente de transcription définitive */
  queuedSeconds: number;
  queued: number;
  finals: number;
  busy: boolean;
  level: number;
}

/** L'énoncé en cours d'écoute. */
interface OpenUtterance { frames: Float32Array[]; start: number; speech: number; silence: number; lastPartialAt: number; id: number }
/** Un énoncé qui attend sa transcription définitive. */
interface QueuedUtterance {
  audio: Float32Array;
  start: number;
  partial: string;
  forced?: boolean;
}

const FRAME = 480; // 30 ms à 16 kHz
const PREROLL_FRAMES = 17; // ~0,5 s gardée avant le début de la parole
const END_SILENCE_FRAMES = Math.round(1.0 / 0.03);
const MIN_SPEECH_FRAMES = Math.ceil(0.25 / 0.03);
const PARTIAL_EVERY = 0.3 * SAMPLE_RATE;
const PARTIAL_DUTY = 0.6;
const MAX_SEGMENT = 20 * SAMPLE_RATE;
const SPLIT_SEARCH = [5 * SAMPLE_RATE, 2 * SAMPLE_RATE]; // chercher une coupe calme de 5 s à 2 s avant la fin
const NOISE_HISTORY = 100;
/**
 * Retard maximal du direct, en secondes d'audio en attente de transcription définitive (environ 7,7 Mo de Float32).
 * Au-delà, la file est vidée et le reste devient de l'arriéré : l'audio est déjà sauvegardé par onAudio, le
 * rattrapage le transcrira après l'arrêt. Un moteur normal (0,48 fois le temps réel sur iPhone 12) n'en approche pas.
 */
export const MAX_QUEUED_SECONDS = 120;
/**
 * Délai de garde d'un appel au moteur pendant l'enregistrement. Sans réponse, le moteur est tenu pour figé : le
 * direct s'arrête et le reste devient de l'arriéré. Plus long que le délai d'arrêt de l'enregistreur
 * (STOP_TIMEOUT_MS, 120 s), qui reste seul juge à l'arrêt. Un énoncé de 20 s prend environ 10 s sur iPhone 12.
 */
export const ENGINE_TIMEOUT_MS = 180_000;

/** Le moteur n'a pas répondu dans le délai de garde. */
export class EngineTimeoutError extends Error {}
const MIN_SPEECH_RMS = 0.002; // plancher absolu ; c'est surtout le seuil adaptatif (3 x le bruit) qui décide

const WORKLET = `
class Capture extends AudioWorkletProcessor {
  constructor() { super(); this.buf = new Float32Array(2048); this.n = 0; }
  process(inputs) {
    const input = inputs[0];
    if (input && input.length) {
      const len = input[0].length;
      for (let i = 0; i < len; i++) {
        let s = 0;
        for (let c = 0; c < input.length; c++) s += input[c][i];
        this.buf[this.n++] = s / input.length;
        if (this.n === this.buf.length) { this.port.postMessage(this.buf.slice()); this.n = 0; }
      }
    }
    return true;
  }
}
registerProcessor("capture", Capture);
`;

/** Rééchantillonneur à état (filtre en boîte) du débit de l'appareil vers 16 kHz. */
export function makeResampler(fromRate: number) {
  const r = fromRate / SAMPLE_RATE;
  let rest = new Float32Array(0);
  return (input: Float32Array) => {
    const x = new Float32Array(rest.length + input.length);
    x.set(rest);
    x.set(input, rest.length);
    const n = Math.floor(x.length / r);
    const out = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const a = Math.floor(i * r), b = Math.max(a + 1, Math.floor((i + 1) * r));
      let s = 0;
      for (let j = a; j < b; j++) s += x[j];
      out[i] = s / (b - a);
    }
    rest = x.slice(Math.floor(n * r));
    return out;
  };
}

const concat = (parts: readonly Float32Array[]) => {
  const out = new Float32Array(parts.reduce((a, p) => a + p.length, 0));
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
};

const rms = (x: Float32Array, a = 0, b = x.length) => {
  let s = 0;
  for (let i = a; i < b; i++) s += x[i] * x[i];
  return Math.sqrt(s / Math.max(1, b - a));
};

const endsSentence = (t: string) => /[.!?。！？]["'”’)\]]*$/.test(t.trim());
const decapitalize = (t: string) => t.replace(/^(\P{L}*)(\p{Lu})(\p{Ll})/u, (_, p: string, a: string, b: string) => p + a.toLowerCase() + b);

export class LiveSession {
  asr: ChunkTranscriber;
  language: string | null;
  mode: string;
  onUpdate: (u: LiveUpdate) => void;
  onLevel?: (level: number) => void;
  onAudio?: (pcm: Float32Array) => void;
  finals: Segment[] = [];
  /** échantillons reçus */
  total = 0;
  carry: Float32Array = new Float32Array(0);
  preroll: Float32Array[] = [];
  noise: number[] = [];
  seg: OpenUtterance | null = null;
  /** les énoncés qui attendent leur transcription définitive */
  queue: QueuedUtterance[] = [];
  /** l'énoncé sorti de la file dont la transcription définitive est en cours */
  committing: QueuedUtterance | null = null;
  /**
   * le début (en échantillons) de l'énoncé dont la transcription définitive a échoué, ou null. Rien n'est plus
   * validé ensuite : le texte acquis s'arrête là, sans trou ni doublon pour le rattrapage.
   */
  failedFrom: number | null = null;
  tentative = "";
  busy = false;
  level = 0;
  latencyMs = 0;
  /** l'énoncé suivant continue une phrase qu'une coupe d'office a interrompue */
  continuing: boolean | undefined = false;
  segId = 0;
  running?: boolean;
  stopping?: boolean;
  resolveStop?: ((finals: Segment[]) => void) | null;
  ctx?: AudioContext;
  stream?: MediaStream;
  private inputSource?: MediaStreamAudioSourceNode;
  node?: AudioWorkletNode;
  partials = 0;
  nextPartialAt = 0;
  engineTimeoutMs = ENGINE_TIMEOUT_MS;

  constructor(asr: ChunkTranscriber, { language = null, mode = "verbatim", onUpdate, onLevel, onAudio }: LiveOptions) {
    this.asr = asr; this.language = language; this.mode = mode;
    this.onUpdate = onUpdate; this.onLevel = onLevel; this.onAudio = onAudio;
  }

  /** À appeler de façon synchrone depuis un geste de l'utilisateur (iOS garde suspendu un AudioContext tardif). */
  async start() {
    this.ctx = new AudioContext();
    this.ctx.resume().catch(() => {}); // nudge() relance si besoin
    const ctx = this.ctx;
    this.stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
    const url = URL.createObjectURL(new Blob([WORKLET], { type: "text/javascript" }));
    await ctx.audioWorklet.addModule(url);
    URL.revokeObjectURL(url);
    this.connectInput(ctx, this.stream);
    this.running = true;
    // iOS peut suspendre ou interrompre le contexte quand la session du micro démarre : le relancer
    const nudge = () => this.running && ctx.state !== "running" && ctx.resume().catch(() => {});
    ctx.onstatechange = nudge;
    nudge();
  }

  /** Garder la source vivante pendant une suspension prolongée du contexte audio. */
  private connectInput(ctx: AudioContext, stream: MediaStream): void {
    const source = ctx.createMediaStreamSource(stream);
    const node = new AudioWorkletNode(ctx, "capture");
    const resample = makeResampler(ctx.sampleRate);
    node.port.onmessage = (e: MessageEvent<Float32Array>) => this.ingest(resample(e.data));
    source.connect(node);
    node.connect(ctx.destination);
    // Remplacer le circuit précédent seulement une fois le nouveau prêt.
    if (this.node) this.node.port.onmessage = null;
    this.inputSource?.disconnect();
    this.node?.disconnect();
    this.inputSource = source;
    this.node = node;
  }

  /** Le contexte tourne sans livrer de paquets. Réutiliser la piste, sans rouvrir le micro ni toucher au secours. */
  reconnectInput(): void {
    if (!this.running || !this.stream?.active || this.ctx?.state !== "running") return;
    this.connectInput(this.ctx, this.stream);
  }

  /** Instantané pour une ligne d'état : ce que la session a entendu et fait jusqu'ici. */
  debug(): LiveDebug {
    return {
      heard: this.total / SAMPLE_RATE,
      ctx: this.ctx?.state,
      rate: this.ctx?.sampleRate,
      inSpeech: !!this.seg,
      segSeconds: this.seg ? this.segLength() / SAMPLE_RATE : 0,
      partials: this.partials,
      queuedSeconds: this.queuedSamples() / SAMPLE_RATE,
      queued: this.queue.length,
      finals: this.finals.length,
      busy: this.busy,
      level: this.level,
    };
  }

  ingest(pcm: Float32Array) {
    if (!this.running) return;
    this.onAudio?.(pcm);
    let peak = 0;
    for (const v of pcm) peak = Math.max(peak, Math.abs(v));
    this.level = 0.7 * this.level + 0.3 * peak;
    this.onLevel?.(this.level);

    const data = concat([this.carry, pcm]);
    let o = 0;
    for (; o + FRAME <= data.length; o += FRAME) this.frame(data.subarray(o, o + FRAME).slice());
    this.carry = data.slice(o);
    if (this.seg && this.segLength() >= MAX_SEGMENT) this.forceSplit();
    this.pump();
  }

  frame(f: Float32Array) {
    const e = rms(f);
    this.noise.push(e);
    if (this.noise.length > NOISE_HISTORY) this.noise.shift();
    const floor = [...this.noise].sort((a, b) => a - b)[Math.floor(this.noise.length * 0.1)];
    const speech = e > Math.max(MIN_SPEECH_RMS, 3 * floor);
    const pos = this.total;
    this.total += FRAME;

    if (!this.seg) {
      if (speech) {
        const frames = [...this.preroll, f];
        this.seg = { frames, start: pos + FRAME - frames.length * FRAME, speech: 1, silence: 0, lastPartialAt: 0, id: ++this.segId };
        this.preroll = [];
      } else {
        this.preroll.push(f);
        if (this.preroll.length > PREROLL_FRAMES) this.preroll.shift();
      }
      return;
    }
    this.seg.frames.push(f);
    if (speech) { this.seg.speech++; this.seg.silence = 0; }
    else if (++this.seg.silence >= END_SILENCE_FRAMES) this.endSegment();
  }

  segLength() { return this.seg!.frames.length * FRAME; } // seulement tant qu'un énoncé est ouvert

  endSegment() {
    const s = this.seg;
    if (!s) return;
    this.seg = null;
    if (s.speech >= MIN_SPEECH_FRAMES) this.enqueue({ audio: concat(s.frames), start: s.start, partial: this.tentative });
    this.tentative = "";
  }

  /** Énoncé trop long : valider jusqu'à la fenêtre de 0,1 s la plus calme entre 5 s et 2 s avant la fin. */
  forceSplit() {
    const s = this.seg;
    if (!s) return;
    const audio = concat(s.frames);
    const win = 1600;
    let best = Infinity, split = audio.length - SPLIT_SEARCH[1];
    for (let i = audio.length - SPLIT_SEARCH[0]; i + win <= audio.length - SPLIT_SEARCH[1]; i += 160) {
      const e = rms(audio, i, i + win);
      if (e < best) { best = e; split = i + win / 2; }
    }
    split = Math.floor(split / FRAME) * FRAME;
    this.enqueue({ audio: audio.slice(0, split), start: s.start, partial: this.tentative, forced: true });
    const restFrames = s.frames.slice(split / FRAME);
    this.seg = { frames: restFrames, start: s.start + split, speech: restFrames.length, silence: 0, lastPartialAt: 0, id: ++this.segId };
    this.tentative = "";
  }

  queuedSamples() { return (this.committing?.audio.length ?? 0) + this.queue.reduce((a, u) => a + u.audio.length, 0); }

  /** Met un énoncé en file ; au-delà de MAX_QUEUED_SECONDS en attente, le direct s'arrête et tout devient arriéré. */
  enqueue(u: QueuedUtterance) {
    if (this.failedFrom !== null) return; // plus rien ne se transcrit en direct : c'est l'arriéré
    this.queue.push(u);
    if (this.queuedSamples() <= MAX_QUEUED_SECONDS * SAMPLE_RATE) return;
    // le moteur ne suit plus (lent ou figé) : même chemin qu'un échec, depuis le premier énoncé non acquis. Celui en
    // cours de transcription en fait partie : s'il ne répond jamais, son audio doit rester dans l'arriéré.
    this.backlog((this.committing ?? this.queue[0]).start);
    const error = new Error(`la transcription en direct a plus de ${MAX_QUEUED_SECONDS} s de retard`);
    console.error(error);
    this.onUpdate({ finals: this.finals, tentative: "", error });
  }

  /**
   * Plus rien n'est transcrit en direct à partir de `from` (en échantillons) : la file est vidée, l'audio, déjà
   * sauvegardé, reste de l'arriéré que le rattrapage transcrira. Le texte acquis s'arrête là, sans trou ni doublon.
   */
  backlog(from: number) {
    this.failedFrom = Math.min(this.failedFrom ?? from, from);
    this.queue = [];
    this.tentative = "";
  }

  /** Un appel au moteur, rejeté par EngineTimeoutError s'il ne répond pas dans le délai de garde. */
  deadline<T>(call: Promise<T>): Promise<T> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new EngineTimeoutError(`le moteur de transcription n'a pas répondu en ${Math.round(this.engineTimeoutMs / 1000)} s`)), this.engineTimeoutMs);
      // sous Node (tests) : ce minuteur ne garde pas le processus en vie ; sans effet dans le navigateur
      (timer as { unref?: () => void }).unref?.();
    });
    return Promise.race([call, late]).finally(() => clearTimeout(timer));
  }

  async pump() {
    if (this.busy) return;
    this.busy = true;
    try {
      for (;;) {
        if (this.failedFrom !== null) break; // plus rien ne se transcrit en direct : c'est l'arriéré
        if (this.queue.length) {
          await this.commit(this.queue.shift()!);
        } else if (this.seg && this.seg.speech >= MIN_SPEECH_FRAMES && this.segLength() - this.seg.lastPartialAt >= PARTIAL_EVERY &&
          performance.now() >= this.nextPartialAt) {
          const s = this.seg;
          s.lastPartialAt = this.segLength();
          const t0 = performance.now();
          let r: ChunkResult;
          try {
            r = await this.deadline(this.asr.transcribeChunk(concat(s.frames), { language: this.language, mode: this.mode, timestamps: false }));
          } catch (e) {
            // une relecture en échec ne perd rien ; une relecture figée bloque tout le moteur : arriéré dès cet énoncé
            if (e instanceof EngineTimeoutError) this.backlog(s.start);
            throw e;
          }
          this.latencyMs = performance.now() - t0;
          this.partials++;
          // le temps propre du modèle (pas l'attente), et la pause qui garde les relectures dans leur part
          const busyMs = ["features", "encoder", "decoder", "align"].reduce((a, k) => a + (r.timing?.[k] || 0), 0) || this.latencyMs;
          this.nextPartialAt = performance.now() + (busyMs * (1 - PARTIAL_DUTY)) / PARTIAL_DUTY;
          if (this.seg === s && this.failedFrom === null) this.tentative = this.continuing ? decapitalize(r.text) : r.text;
          this.emit();
        } else break;
      }
    } catch (e) {
      console.error(e);
      this.onUpdate({ finals: this.finals, tentative: "", error: e });
    } finally {
      this.busy = false;
    }
    if (this.stopping) {
      // une relecture provisoire en échec a pu interrompre la boucle avec des énoncés en file : repartir
      if (this.queue.length && this.failedFrom === null) void this.pump();
      else this.finish();
    }
  }

  async commit(u: QueuedUtterance) {
    const t0 = performance.now();
    this.committing = u;
    let r: ChunkResult;
    const transcribe = () => this.deadline(this.asr.transcribeChunk(u.audio, { language: this.language, mode: this.mode, timestamps: true }));
    try {
      // un échec passager (mémoire) ne doit pas arrêter le direct pour tout le reste de la séance : un second essai ;
      // pas après un délai dépassé : le second appel attendrait derrière le premier, dans la file exclusive du moteur
      r = await transcribe().catch((e: unknown) => {
        console.error(e);
        if (e instanceof EngineTimeoutError) throw e;
        return transcribe();
      });
    } catch (e) {
      // l'énoncé n'est pas perdu : son audio est sauvegardé, il reste de l'arriéré à partir de son début
      this.backlog(u.start);
      throw e;
    } finally {
      this.committing = null;
    }
    // la file a débordé pendant ce commit : l'arriéré commence à cet énoncé (ou avant), son texte n'est plus validé
    if (this.failedFrom !== null) return;
    this.latencyMs = performance.now() - t0;
    // this.continuing vient du commit précédent, rendu juste avant celui-ci : à la mise en file, il pouvait être en cours
    const seg = this.segment(r, u.start, u.audio.length, this.continuing);
    if (seg) {
      this.finals.push(seg);
      this.continuing = u.forced && !endsSentence(seg.text);
    }
    this.emit();
  }

  /** Un énoncé transcrit sous la forme {start, end, text, words} en secondes de session (null si rien n'a été dit). */
  segment(r: ChunkResult, startSample: number, samples: number, continuing: boolean | undefined): Segment | null {
    if (!r.text) return null;
    const start = startSample / SAMPLE_RATE;
    const words = (r.words || []).map((w) => ({ ...w, start: w.start + start, end: w.end + start }));
    let text = r.text;
    if (continuing) {
      text = decapitalize(text);
      if (words[0]) words[0].text = decapitalize(words[0].text);
    }
    return { start, end: start + samples / SAMPLE_RATE, text, words };
  }

  emit() {
    // les énoncés en attente montrent leur dernier texte provisoire jusqu'à l'arrivée du définitif
    const pending = this.queue.map((u) => u.partial).filter(Boolean);
    this.onUpdate({ finals: this.finals, tentative: [...pending, this.tentative].filter(Boolean).join(" "), latencyMs: this.latencyMs });
  }

  /** Arrête la capture et vide l'énoncé ouvert ; se résout avec les énoncés validés quand tout est transcrit. */
  stop(): Promise<Segment[]> {
    this.running = false;
    this.inputSource?.disconnect();
    this.inputSource = undefined;
    this.node?.disconnect();
    this.stream?.getTracks().forEach((t) => t.stop());
    this.ctx?.close().catch(() => {}); // déjà fermé : rien à faire
    if (this.seg) this.endSegment();
    this.stopping = true;
    return new Promise((resolve) => {
      this.resolveStop = resolve;
      // direct déjà arrêté (échec, file pleine) : tout le reste est de l'arriéré, ne pas attendre un appel figé
      if (this.failedFrom !== null) this.finish();
      else void this.pump();
    });
  }

  finish() {
    if (!this.resolveStop) return;
    const r = this.resolveStop;
    this.resolveStop = null;
    this.onUpdate({ finals: this.finals, tentative: "", latencyMs: this.latencyMs });
    r(this.finals);
  }
}

/** WAV PCM 16 bits, pour réécouter un enregistrement. */
export function wavBlob(audio: Float32Array) {
  const buf = new ArrayBuffer(44 + audio.length * 2);
  const v = new DataView(buf);
  const w = (o: number, s: string) => [...s].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)));
  w(0, "RIFF"); v.setUint32(4, 36 + audio.length * 2, true); w(8, "WAVE"); w(12, "fmt ");
  v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, SAMPLE_RATE, true); v.setUint32(28, SAMPLE_RATE * 2, true);
  v.setUint16(32, 2, true); v.setUint16(34, 16, true); w(36, "data"); v.setUint32(40, audio.length * 2, true);
  for (let i = 0; i < audio.length; i++) v.setInt16(44 + i * 2, Math.max(-1, Math.min(1, audio[i])) * 0x7fff, true);
  return new Blob([buf], { type: "audio/wav" });
}
