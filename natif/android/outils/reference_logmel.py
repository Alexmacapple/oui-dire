#!/usr/bin/env python3
"""Référence numpy des traits log-mel, écrite indépendamment du portage Kotlin (FFT de numpy).

Usage :
  reference_logmel.py <entree.wav> <sortie.f32>          écrit [trames x 128] float32 petit-boutiste
  reference_logmel.py <entree.wav> --decoder <dossier-modele>
      contrôle la référence : encodeur et décodeur ONNX Runtime pour Python sur ces traits, texte affiché
      (uv run --with numpy --with onnxruntime==1.32.0 outils/reference_logmel.py ...)

Recette (src/engine/features.ts) : préaccentuation 0,97 ; Hann symétrique de 400 centrée dans 512 ;
pas de 160 ; centre avec bourrage de zéros ; puissance ; filtres mel de app/assets/mel_filters.bin ;
log(x + 2^-24) ; normalisation par bande, écart-type non biaisé, + 1e-5.
"""

import json
import sys
import wave
from pathlib import Path

import numpy as np

RACINE = Path(__file__).resolve().parents[3]
ANNEXES = RACINE / "app" / "assets"


def lire_wav(chemin):
    with wave.open(str(chemin)) as w:
        assert (
            w.getframerate() == 16000
            and w.getnchannels() == 1
            and w.getsampwidth() == 2
        )
        return (
            np.frombuffer(w.readframes(w.getnframes()), dtype="<i2").astype(np.float32)
            / 32768.0
        )


def logmel(audio):
    filtres = (
        np.fromfile(ANNEXES / "mel_filters.bin", dtype="<f4")
        .reshape(128, 257)
        .astype(np.float64)
    )
    t = len(audio)
    trames = t // 160
    x = audio.astype(np.float32).copy()
    x[1:] = audio[1:] - np.float32(0.97) * audio[:-1]
    n = np.arange(400)
    hann = (
        (0.5 - 0.5 * np.cos(2 * np.pi * n / 399)).astype(np.float32).astype(np.float64)
    )
    fen = np.zeros(512)
    fen[56:456] = hann
    pad = np.concatenate(
        [np.zeros(256, np.float32), x, np.zeros(256 + 512, np.float32)]
    ).astype(np.float64)
    idx = np.arange(trames)[:, None] * 160 + np.arange(512)[None, :]
    spec = np.abs(np.fft.rfft(pad[idx] * fen[None, :], axis=1)) ** 2
    mel = np.log(spec @ filtres.T + 2.0**-24).astype(np.float32).astype(np.float64)
    moy = mel.mean(axis=0)
    et = mel.std(axis=0, ddof=1)
    return ((mel - moy) / (et + 1e-5)).astype(np.float32)


def decoder(traits, dossier):
    import onnxruntime as ort

    tok = json.loads((ANNEXES / "tokenizer.json").read_text())
    vocab, special, ids = tok["vocab"], set(tok["special"]), tok["ids"]
    so = ort.SessionOptions()
    so.intra_op_num_threads = 4
    enc = ort.InferenceSession(str(Path(dossier) / "encoder.onnx"), so)
    dec = ort.InferenceSession(str(Path(dossier) / "decoder.onnx"), so)
    ck, cv = enc.run(["cross_k", "cross_v"], {"features": traits[None]})
    invite = [13764] + [
        ids[k]
        for k in (
            "<|startofcontext|>",
            "<|startoftranscript|>",
            "<|pnc|>",
            "<|verbatim|>",
            "<|fr|>",
        )
    ]
    cache = {
        f"past_{c}_{i}": np.zeros((1, 4, 0, 128), np.float32)
        for i in range(4)
        for c in "kv"
    }
    ent, passe, sortie = invite, 0, []
    while len(invite) + len(sortie) < 512:
        r = dec.run(
            None,
            {
                "input_ids": np.array([ent], np.int64),
                "cross_k": ck,
                "cross_v": cv,
                **cache,
                "seqlens_k": np.array([passe + len(ent) - 1], np.int32),
                "total_seq_len": np.array(passe + len(ent), np.int32),
            },
        )
        noms = [o.name for o in dec.get_outputs()]
        res = dict(zip(noms, r))
        passe += len(ent)
        cache = {k: res[k.replace("past", "present")] for k in cache}
        meilleur = int(res["logits"].reshape(-1).argmax())
        if meilleur == 3:
            break
        sortie.append(meilleur)
        ent = [meilleur]
    octets = bytearray()
    for t in sortie:
        if t in special:
            continue
        p = vocab[t]
        if p.startswith("<0x") and p.endswith(">") and len(p) == 6:
            octets.append(int(p[3:5], 16))
        else:
            octets += p.replace("▁", " ").encode()
    texte = octets.decode("utf-8", "replace")
    return texte.removeprefix(" ")


def main():
    traits = logmel(lire_wav(sys.argv[1]))
    if sys.argv[2] == "--decoder":
        print(decoder(traits, sys.argv[3]).strip())
        return
    sortie = Path(sys.argv[2])
    sortie.parent.mkdir(parents=True, exist_ok=True)
    traits.astype("<f4").tofile(sortie)
    print(f"{sortie} : {traits.shape[0]} trames x {traits.shape[1]}")


if __name__ == "__main__":
    main()
