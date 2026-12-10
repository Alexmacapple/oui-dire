// Lecture des fichiers WAV de référence : les échantillons PCM, après contrôle de leur format.

/** Les échantillons PCM d'un WAV 16 kHz, mono, 16 bits ; lève si le fichier a un autre format ou pas de bloc « data ».
 * Les blocs sont parcourus un à un (un bloc LIST peut contenir la chaîne « data »), octet de bourrage compris. */
export function wavSamples(wav: Buffer): Buffer {
  if (wav.toString("latin1", 0, 4) !== "RIFF" || wav.toString("latin1", 8, 12) !== "WAVE") throw new Error("pas un fichier WAV");
  let format: { tag: number; channels: number; rate: number; bits: number } | null = null;
  for (let at = 12; at + 8 <= wav.length;) {
    const id = wav.toString("latin1", at, at + 4);
    const size = wav.readUInt32LE(at + 4);
    if (id === "fmt ") format = { tag: wav.readUInt16LE(at + 8), channels: wav.readUInt16LE(at + 10), rate: wav.readUInt32LE(at + 12), bits: wav.readUInt16LE(at + 22) };
    if (id === "data") {
      if (!format || format.tag !== 1 || format.channels !== 1 || format.rate !== 16000 || format.bits !== 16)
        throw new Error(`WAV attendu en PCM 16 kHz mono 16 bits, reçu ${JSON.stringify(format)}`);
      return wav.subarray(at + 8, at + 8 + size);
    }
    at += 8 + size + (size & 1);
  }
  throw new Error("bloc « data » absent");
}
