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

/** Le contexte de décodage : au taux du moteur si le navigateur l'accepte (le décodage rééchantillonne alors
 * lui-même, et une heure en stéréo pèse 460 Mo au lieu de 1,4 Go à 48 kHz), sinon 48 kHz. */
function decodingContext(): OfflineAudioContext {
  try {
    return new OfflineAudioContext(1, 1, SAMPLE_RATE);
  } catch {
    return new OfflineAudioContext(1, 1, 48000);
  }
}

/** Décode un fichier audio ou la piste audio d'un fichier vidéo, puis le ramène à 16 kHz mono. */
export async function decodeAudioFile(data: ArrayBuffer): Promise<Float32Array> {
  // Un contexte hors ligne décode sans toucher au matériel audio ni exiger un geste de l'utilisateur.
  const context = decodingContext();
  let buffer: AudioBuffer;
  try {
    buffer = await context.decodeAudioData(data);
  } catch (error) {
    throw new UnsupportedAudioError(`décodage impossible : ${(error as Error).message || "format non pris en charge"}`);
  }
  if (buffer.length === 0) throw new UnsupportedAudioError("le fichier ne contient pas de son");
  // Mélange des canaux en mono dans le premier canal décodé : pas de second tableau de la taille du fichier
  // (230 Mo pour une heure à 16 kHz). Puis, si le décodage n'a pas pu se faire à 16 kHz, même rééchantillonneur
  // que le micro : le moteur entend la même chose.
  const mono = buffer.getChannelData(0);
  const channels = buffer.numberOfChannels;
  if (channels > 1) {
    for (let channel = 1; channel < channels; channel++) {
      const samples = buffer.getChannelData(channel);
      for (let i = 0; i < mono.length; i++) mono[i] += samples[i];
    }
    for (let i = 0; i < mono.length; i++) mono[i] /= channels;
  }
  return buffer.sampleRate === SAMPLE_RATE ? mono : makeResampler(buffer.sampleRate)(mono);
}
