// Décodage d'un fichier audio ou vidéo vers le format du moteur : 16 kHz, mono, Float32Array.
import { SAMPLE_RATE } from "./engine/features.ts";
import { makeResampler } from "./engine/live.ts";

export { SAMPLE_RATE };

/** Le navigateur n'a pas su décoder le fichier (format non pris en charge, fichier abîmé). */
export class UnsupportedAudioError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "UnsupportedAudioError";
  }
}

/** Décode un fichier audio ou la piste audio d'un fichier vidéo, puis le ramène à 16 kHz mono. */
export async function decodeAudioFile(data: ArrayBuffer): Promise<Float32Array> {
  // Un contexte hors ligne décode sans toucher au matériel audio ni exiger un geste de l'utilisateur.
  const context = new OfflineAudioContext(1, 1, 48000);
  let buffer: AudioBuffer;
  try {
    buffer = await context.decodeAudioData(data);
  } catch (error) {
    throw new UnsupportedAudioError(`décodage impossible : ${(error as Error).message || "format non pris en charge"}`);
  }
  if (buffer.length === 0) throw new UnsupportedAudioError("le fichier ne contient pas de son");
  // Mélange des canaux en mono, puis même rééchantillonneur que le micro : le moteur entend la même chose.
  const mono = new Float32Array(buffer.length);
  for (let channel = 0; channel < buffer.numberOfChannels; channel++) {
    const samples = buffer.getChannelData(channel);
    for (let i = 0; i < samples.length; i++) mono[i] += samples[i] / buffer.numberOfChannels;
  }
  return buffer.sampleRate === SAMPLE_RATE ? mono : makeResampler(buffer.sampleRate)(mono);
}
