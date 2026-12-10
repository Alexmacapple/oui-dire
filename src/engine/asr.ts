// Adapté d'Earshot (Robert Wittams, licence Apache-2.0), fichier src/asr.ts au commit
// 1fae56383b5d5eb9ac553cd78278004aaefd6445. Modifications pour Ouï-dire :
// - moteur CPU (WebAssembly) imposé : retrait de tout le chemin WebGPU (décodeur écrit à la main, encodeur fp16,
//   sorties gardées sur le GPU, décodeur de comparaison du banc de mesures) ;
// - ONNX Runtime servi depuis le site, nombre de fils choisi par l'appelant ;
// - manifeste fourni par l'app (épinglé), au lieu d'être téléchargé à côté du modèle ;
// - retrait de la demande de stockage persistant, faite par la page ;
// - fichiers annexes lus par fetchAsset (statut HTTP contrôlé), nettoyage du cache sans rejet non géré ;
// - un alignement des mots en échec laisse le texte décodé ; sorties de l'encodeur libérées si le décodage lève.
//
// Cohere Transcribe 2 Nano dans le navigateur, avec onnxruntime-web.
import * as ort from "./ort.ts";
import { ORT_DIR } from "./ort.ts";
import { logMel, SAMPLE_RATE } from "./features.ts";
import { fetchAsset, Tokenizer } from "./tokenizer.ts";
import { CtcTokenizer, alignmentTargets, ctcFrames, timeWords } from "./align.ts";
import { exclusive } from "./ortlock.ts";
import type { ChunkResult, ChunkTranscriber, Segment, TranscribeOptions, Word } from "./types.ts";
import { CACHE_NAME, fetchCached, pruneStore, storeName } from "./modelstore.ts";
import type { Manifest, ProgressFn } from "./modelstore.ts";
export type { Manifest, ProgressFn } from "./modelstore.ts";

const DECODER_START = 13764; // "▁"
const EOS = 3;
const MAX_LENGTH = 512;
const CHUNK_S = 35, OVERLAP_S = 5, ENERGY_WIN = 1600;

export interface LoadOptions {
  /** l'URL de base de l'app (ses assets/ sont dessous) */
  base: string;
  /** l'URL du dossier des fichiers du modèle */
  dir: string;
  /** le manifeste épinglé du modèle : chaque fichier téléchargé lui est comparé */
  manifest: Manifest;
  /** fils d'exécution d'ONNX Runtime ; plus de 1 exige une page isolée (crossOriginIsolated) */
  threads: number;
  onProgress?: ProgressFn;
}

/** Millisecondes par étape d'un morceau (et son nombre de tokens). */
export type ChunkTiming = { features: number; encoder: number; decoder: number; tokens: number; align?: number };

export interface ChunkOptions extends TranscribeOptions {
  /** appelé avec le texte obtenu jusqu'ici, à mesure que les tokens arrivent */
  onToken?: (text: string) => void;
}

export interface TranscriberResult extends ChunkResult {
  tokens: number[];
  timing: ChunkTiming;
  alignmentError?: string | null;
}

/** Un morceau transcrit d'un audio long, temps en secondes depuis le début de l'audio. */
export interface TimedSegment extends Segment { timing: ChunkTiming }

export interface TranscribeAllOptions extends TranscribeOptions {
  /** un morceau est fini ; les segments sont dans l'ordre du temps */
  onSegment?: (seg: TimedSegment, segments: TimedSegment[]) => void | Promise<unknown>;
  /** les segments jusqu'ici et le morceau en cours */
  onToken?: (segments: TimedSegment[], partial: Segment) => void;
}

/** Ce que transcribeChunkNow passe à finish(). */
interface FinishInputs {
  frames: number;
  feats: ort.Tensor;
  enc: ort.InferenceSession.ReturnType;
  timestamps: boolean;
  language: string | null;
}

/** Coupe un audio long à la fenêtre de 0,1 s la plus calme des 5 dernières secondes de chaque morceau de 35 s. */
export function splitAudio(audio: Float32Array): { start: number; audio: Float32Array }[] {
  const size = CHUNK_S * SAMPLE_RATE, ctx = OVERLAP_S * SAMPLE_RATE;
  if (audio.length <= (CHUNK_S - OVERLAP_S) * SAMPLE_RATE) return [{ start: 0, audio }];
  const chunks: [number, number][] = [];
  let idx = 0;
  while (idx < audio.length) {
    if (idx + size >= audio.length) { chunks.push([idx, audio.length]); break; }
    const s = Math.max(idx, idx + size - ctx), e = Math.min(idx + size, audio.length);
    let split = Math.floor((s + e) / 2);
    if (e - s > ENERGY_WIN) {
      let best = Infinity;
      for (let i = s; i < e - ENERGY_WIN; i += ENERGY_WIN) {
        let en = 0;
        for (let j = i; j < i + ENERGY_WIN; j++) en += audio[j] * audio[j];
        if (en < best) { best = en; split = i; }
      }
    }
    split = Math.max(idx + 1, Math.min(split, audio.length));
    chunks.push([idx, split]);
    idx = split;
  }
  return chunks.map(([a, b]) => ({ start: a, audio: audio.subarray(a, b) }));
}

export class Transcriber implements ChunkTranscriber {
  /** le moteur CPU (WebAssembly), le seul */
  readonly device = "wasm";
  threads!: number;
  manifest!: Manifest;
  /** d'où viennent les fichiers du modèle, par exemple "opfs" ou "opfs+network" */
  source!: string;
  /** ms pour obtenir les fichiers du modèle, puis pour créer les sessions */
  loadMs!: number;
  initMs!: number;
  mel!: Float32Array;
  tokenizer!: Tokenizer;
  ctcTokenizer!: CtcTokenizer;
  encoder!: ort.InferenceSession;
  decoder!: ort.InferenceSession;
  align!: ort.InferenceSession;

  static async load({ base, dir, manifest, threads, onProgress }: LoadOptions): Promise<Transcriber> {
    const t = new Transcriber();
    // à fixer avant la première session : ONNX Runtime les lit une fois, quand il charge son module WebAssembly
    ort.env.wasm.wasmPaths = ORT_DIR;
    ort.env.wasm.numThreads = threads;
    t.threads = threads;
    t.manifest = manifest;
    const [mel, tok, ctcTok] = await Promise.all([
      fetchAsset(`${base}assets/mel_filters.bin`).then((r) => r.arrayBuffer()),
      Tokenizer.load(`${base}assets/tokenizer.json`),
      CtcTokenizer.load(`${base}assets/ctc_tokenizer.json`),
    ]);
    t.mel = new Float32Array(mel);
    t.tokenizer = tok;
    t.ctcTokenizer = ctcTok;

    // Un fichier du modèle garde ses poids dans "<nom>.data" : ONNX Runtime les reçoit à part du graphe.
    type Bufs = Record<string, Uint8Array<ArrayBuffer>>;
    const files = Object.keys(manifest.files);
    const total = files.reduce((a, f) => a + manifest.files[f].size, 0);
    const progress: Record<string, number> = Object.fromEntries(files.map((f) => [f, 0]));
    const report = () => onProgress?.(files.reduce((a, f) => a + progress[f], 0), total);
    let t0 = performance.now();
    const got = await Promise.all(files.map((f) => fetchCached(`${dir}${f}`, manifest.files[f], (g) => { progress[f] = g; report(); })));
    let bufs: Bufs | null = {};
    for (let i = 0; i < files.length; i++) bufs[files[i]] = got[i].buf;
    // garder les fichiers stockés de ce modèle ; supprimer ceux d'une version précédente
    pruneStore(new Set(files.map((f) => storeName(`${dir}${f}`, manifest.files[f].sha256))), dir);
    void (async () => {
      const cache = await caches.open(CACHE_NAME);
      for (const k of await cache.keys()) if (!/\?v=/.test(k.url)) await cache.delete(k);
    })().catch(() => { /* pas de Cache API, ou nettoyage refusé : sans conséquence */ });
    t.source = [...new Set(got.map((x) => x.source))].join("+");
    t.loadMs = performance.now() - t0;
    t0 = performance.now();
    const opts: ort.InferenceSession.SessionOptions = {
      executionProviders: ["wasm"],
      logSeverityLevel: 3, // erreurs seulement : les graphes portent des avertissements sans conséquence
      graphOptimizationLevel: "all",
    };
    const session = (f: string, b: Bufs) => exclusive(() => ort.InferenceSession.create(b[f],
      b[`${f}.data`] ? { ...opts, externalData: [{ path: `${f}.data`, data: b[`${f}.data`] }] } : opts));
    t.encoder = await session("encoder.onnx", bufs);
    t.decoder = await session("decoder.onnx", bufs);
    t.align = await session("align.onnx", bufs);
    bufs = null; // les poids sont dans ONNX Runtime maintenant
    t.initMs = performance.now() - t0;
    return t;
  }

  prompt(language: string | null | undefined, mode: string): number[] {
    const tk = this.tokenizer;
    return [
      DECODER_START,
      tk.id("<|startofcontext|>"),
      tk.id("<|startoftranscript|>"),
      tk.id("<|pnc|>"),
      tk.id(`<|${mode}|>`),
      // sans langue, la case reste ouverte : le modèle y met la langue qu'il entend, puis les mots
      ...(language ? [tk.id(`<|${language}|>`)] : []),
    ];
  }

  /** La langue par laquelle un décodage commence quand le prompt l'a laissée ouverte, et les tokens qui suivent. */
  heard(out: number[]): [string | null, number[]] {
    const m = out.length ? /^<\|([a-z]{2,3})\|>$/.exec(this.tokenizer.vocab[out[0]] ?? "") : null;
    return m && this.tokenizer.special.has(out[0]) ? [m[1], out.slice(1)] : [null, out];
  }

  /**
   * Transcrit un morceau de 35 s au plus. onToken(texteJusquIci) est appelé à mesure que les tokens arrivent.
   * Avec timestamps, le résultat a aussi words : [{ text, start, end }] en secondes depuis le début du morceau.
   */
  transcribeChunk(audio: Float32Array, opts?: ChunkOptions): Promise<TranscriberResult> { return exclusive(() => this.transcribeChunkNow(audio, opts)); }
  async transcribeChunkNow(audio: Float32Array, { language = null, mode = "verbatim", onToken, timestamps = false }: ChunkOptions = {}): Promise<TranscriberResult> {
    const timing: ChunkTiming = { features: 0, encoder: 0, decoder: 0, tokens: 0 };
    let t0 = performance.now();
    const { data, frames } = logMel(audio, this.mel);
    timing.features = performance.now() - t0;

    t0 = performance.now();
    const feats = new ort.Tensor("float32", data, [1, frames, 128]);
    const enc = await this.encoder.run({ features: feats }, ["cross_k", "cross_v", ...(timestamps ? ["h_ts", "h_wb"] : [])]);
    const crossK = enc.cross_k, crossV = enc.cross_v;
    timing.encoder = performance.now() - t0;

    t0 = performance.now();
    const prompt = this.prompt(language, mode);
    // décodeur fusionné (caches par couche, longueurs de séquence passées) ou tracé : ses entrées le disent
    const decoder = this.decoder;
    const fused = decoder.inputNames.includes("past_k_0");
    const meta = (n: string) => {
      const m = decoder.inputMetadata?.find?.((m) => m.name === n);
      // le nombre de têtes et leur taille sont fixes ; seules les dimensions de séquence sont symboliques
      return m?.isTensor ? (m.shape as readonly number[]) : undefined;
    };
    const LAYERS = crossK.dims[0];
    const [, KV_HEADS = 4, , HEAD_DIM = 128] = meta(fused ? "past_k_0" : "past_k") || [];
    const empty = (shape: number[]) => new ort.Tensor("float32", new Float32Array(0), shape);
    let cache: Record<string, ort.Tensor> = fused
      ? Object.fromEntries([...Array(LAYERS).keys()].flatMap((i) => [[`past_k_${i}`, empty([1, KV_HEADS, 0, HEAD_DIM])], [`past_v_${i}`, empty([1, KV_HEADS, 0, HEAD_DIM])]]))
      : { past_k: empty([LAYERS, KV_HEADS, 0, HEAD_DIM]), past_v: empty([LAYERS, KV_HEADS, 0, HEAD_DIM]) };
    let ids = prompt;
    let past = 0;
    const out: number[] = [];
    try {
      while (prompt.length + out.length < MAX_LENGTH) {
        const feed: Record<string, ort.Tensor> = {
          input_ids: new ort.Tensor("int64", BigInt64Array.from(ids, BigInt), [1, ids.length]),
          cross_k: crossK, cross_v: crossV, ...cache,
        };
        if (fused) {
          feed.seqlens_k = new ort.Tensor("int32", Int32Array.of(past + ids.length - 1), [1]);
          feed.total_seq_len = new ort.Tensor("int32", Int32Array.of(past + ids.length), []);
        }
        const r = await decoder.run(feed);
        past += ids.length;
        for (const t of Object.values(cache)) t.dispose?.();
        cache = Object.fromEntries(Object.keys(cache).map((k) => [k, r[k.replace("past", "present")]]));
        const logits = r.logits.data as Float32Array;
        let best = 0;
        for (let i = 1; i < logits.length; i++) if (logits[i] > logits[best]) best = i;
        r.logits.dispose?.();
        if (best === EOS) break;
        out.push(best);
        ids = [best];
        onToken?.(this.tokenizer.decode(out));
      }
    } catch (e) {
      // finish() ne sera pas atteint : libérer ici les sorties de l'encodeur qu'il aurait libérées
      enc.h_ts?.dispose?.(); enc.h_wb?.dispose?.();
      throw e;
    } finally {
      for (const t of Object.values(cache)) t.dispose?.();
      crossK.dispose?.(); crossV.dispose?.();
    }
    return this.finish(out, timing, t0, { frames, feats, enc, timestamps, language });
  }

  /** Texte, durées et (en option) horodatage des mots pour les tokens décodés. */
  async finish(all: number[], timing: ChunkTiming, t0: number, { frames, feats, enc, timestamps, language }: FinishInputs): Promise<TranscriberResult> {
    timing.decoder = performance.now() - t0;
    timing.tokens = all.length;
    const [heard, out] = language ? [null, all] : this.heard(all);
    language = language ?? heard;
    const text = this.tokenizer.decode(out).trim();
    const result: TranscriberResult = { text, tokens: out, timing, language: language ?? undefined };
    if (timestamps) {
      const ta = performance.now();
      try {
        const targets = alignmentTargets(text, out, language, this.tokenizer, this.ctcTokenizer);
        if (targets.labels.length) {
          const r = await this.align.run({
            h_ts: enc.h_ts, h_wb: enc.h_wb, features: feats,
            labels: new ort.Tensor("int64", BigInt64Array.from(targets.labels, BigInt), [targets.labels.length]),
          });
          const S = ctcFrames(frames);
          const timed = timeWords(targets, r.ctc.data as Float32Array, S, r.boundary.data as Float32Array, frames);
          result.words = timed.words;
          result.alignmentError = timed.error;
        } else result.words = [];
      } catch (e) {
        // l'horodatage des mots est accessoire (ni l'enregistreur ni le rattrapage ne le gardent) : le texte décodé
        // reste acquis plutôt que de faire échouer tout l'énoncé
        console.error(e);
        result.alignmentError = `alignement impossible : ${(e as Error).message}`;
      } finally {
        enc.h_ts.dispose?.(); enc.h_wb.dispose?.();
      }
      timing.align = performance.now() - ta;
    }
    return result;
  }

  /** Transcrit un audio de n'importe quelle longueur. Rend des segments avec début et fin en secondes. */
  async transcribe(audio: Float32Array, { language = null, mode = "verbatim", onSegment, onToken, timestamps = true }: TranscribeAllOptions = {}): Promise<TimedSegment[]> {
    const segments: TimedSegment[] = [];
    let waitFor: void | Promise<unknown> = undefined;
    for (const chunk of splitAudio(audio)) {
      const start = chunk.start / SAMPLE_RATE;
      const end = start + chunk.audio.length / SAMPLE_RATE;
      const [chars, secs] = segments.reduce(([c, d], x) => [c + x.text.length, d + x.end - x.start], [0, 0]);
      const rate = secs > 5 && chars ? chars / secs : 14; // caractères par seconde
      const r = await this.transcribeChunk(chunk.audio, {
        // le texte partiel n'a pas encore de temps : lui donner l'étendue qu'il couvre sans doute, au rythme entendu
        language, mode, timestamps, onToken: (text) => onToken?.(segments, { start, end: Math.min(end, start + text.length / rate), text }),
      });
      const seg: TimedSegment = { start, end, text: r.text, timing: r.timing, ...(r.language ? { language: r.language } : {}) };
      if (r.words) seg.words = r.words.map((w): Word => ({ ...w, start: w.start + start, end: w.end + start }));
      segments.push(seg);
      await waitFor; // le travail de suivi du morceau précédent (il a tourné pendant celui-ci)
      waitFor = onSegment?.(seg, segments);
    }
    await waitFor;
    return segments;
  }
}
