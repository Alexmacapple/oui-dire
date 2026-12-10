// Repris d'Earshot (Robert Wittams, licence Apache-2.0), fichier src/fbank.ts au commit
// 1fae56383b5d5eb9ac553cd78278004aaefd6445. Modifications pour Ouï-dire : commentaires traduits ; le code
// est inchangé. Voir NOTICE à la racine du dépôt.
//
// Banc de filtres mel logarithmiques à la manière de Kaldi, comme WeSpeaker a été entraîné
// (torchaudio.compliance.kaldi.fbank avec num_mel_bins=80, dither=0, fenêtre de Hamming) : trames de 25 ms
// toutes les 10 ms, retrait de la composante continue, pré-accentuation 0,97, spectre de puissance sur
// 512 points, 80 bandes mel à partir de 20 Hz, sur des échantillons à l'échelle int16 ; puis la moyenne de
// l'énoncé est retranchée.

const SR = 16000, WIN = 400, HOP = 160, NFFT = 512, LOW_HZ = 20;
export const NMEL = 80;
const FLT_EPS = 1.1920928955078125e-7;

const hamming = Float64Array.from({ length: WIN }, (_, i) => 0.54 - 0.46 * Math.cos((2 * Math.PI * i) / (WIN - 1)));
const mel = (f: number) => 1127 * Math.log(1 + f / 700);
// filtres triangulaires sur les cases 0 à 255 de la FFT, comme torchaudio.compliance.kaldi.get_mel_banks
const banks = (() => {
  const lo = mel(LOW_HZ), hi = mel(SR / 2), d = (hi - lo) / (NMEL + 1), out: { w: Float64Array; first: number; last: number }[] = [];
  for (let m = 0; m < NMEL; m++) {
    const l = lo + m * d, c = l + d, r = c + d, w = new Float64Array(NFFT / 2);
    let first = -1, last = -1;
    for (let k = 0; k < NFFT / 2; k++) {
      const x = mel((k * SR) / NFFT);
      w[k] = Math.max(0, Math.min((x - l) / (c - l), (r - x) / (r - c)));
      if (w[k] > 0) { if (first < 0) first = k; last = k; }
    }
    out.push({ w, first, last });
  }
  return out;
})();

// FFT complexe radix 2 sur place, de taille NFFT
const rev = Uint16Array.from({ length: NFFT }, (_, i) => { let r = 0; for (let b = 0; b < 9; b++) r |= ((i >> b) & 1) << (8 - b); return r; });
const cosT = Float64Array.from({ length: NFFT / 2 }, (_, i) => Math.cos((2 * Math.PI * i) / NFFT));
const sinT = Float64Array.from({ length: NFFT / 2 }, (_, i) => -Math.sin((2 * Math.PI * i) / NFFT));
function fft(re: Float64Array, im: Float64Array) {
  for (let i = 0; i < NFFT; i++) { const j = rev[i]; if (j > i) { [re[i], re[j]] = [re[j], re[i]]; [im[i], im[j]] = [im[j], im[i]]; } }
  for (let size = 2; size <= NFFT; size *= 2) {
    const half = size / 2, step = NFFT / size;
    for (let s = 0; s < NFFT; s += size) for (let k = 0; k < half; k++) {
      const c = cosT[k * step], n = sinT[k * step], a = s + k, b = a + half;
      const tr = re[b] * c - im[b] * n, ti = re[b] * n + im[b] * c;
      re[b] = re[a] - tr; im[b] = im[a] - ti; re[a] += tr; im[a] += ti;
    }
  }
}

/** Audio 16 kHz en Float32Array (-1 à 1) vers { data: Float32Array(frames * 80), frames }, moyenne retranchée. */
export function fbank(audio: Float32Array): { data: Float32Array; frames: number } {
  const frames = audio.length < WIN ? 0 : 1 + Math.floor((audio.length - WIN) / HOP);
  const data = new Float32Array(frames * NMEL), re = new Float64Array(NFFT), im = new Float64Array(NFFT), x = new Float64Array(WIN);
  for (let f = 0; f < frames; f++) {
    let mean = 0;
    for (let i = 0; i < WIN; i++) { x[i] = audio[f * HOP + i] * 32768; mean += x[i]; }
    mean /= WIN;
    for (let i = 0; i < WIN; i++) x[i] -= mean;
    for (let i = WIN - 1; i > 0; i--) x[i] -= 0.97 * x[i - 1];
    x[0] -= 0.97 * x[0];
    re.fill(0); im.fill(0);
    for (let i = 0; i < WIN; i++) re[i] = x[i] * hamming[i];
    fft(re, im);
    for (let m = 0; m < NMEL; m++) {
      const { w, first, last } = banks[m];
      let e = 0;
      for (let k = first; k <= last; k++) e += w[k] * (re[k] * re[k] + im[k] * im[k]);
      data[f * NMEL + m] = Math.log(Math.max(e, FLT_EPS));
    }
  }
  for (let m = 0; m < NMEL; m++) { // retrancher la moyenne de l'énoncé pour chaque bande
    let s = 0;
    for (let f = 0; f < frames; f++) s += data[f * NMEL + m];
    s /= frames || 1;
    for (let f = 0; f < frames; f++) data[f * NMEL + m] -= s;
  }
  return { data, frames };
}

