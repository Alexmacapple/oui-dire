#!/usr/bin/env python3
"""Décodage de contrôle par ONNX Runtime pour Python, avec les traits numpy de reference_logmel.py.

Usage (uv run --no-project --with numpy --with onnxruntime==1.32.0 python -I outils/decodage_python.py ...) :
  essai <dossier-essai>   redécode chaque énoncé de segments.jsonl depuis audio.pcm et le compare au texte natif
  wav <fichier.wav>       découpe un WAV propre sur les silences de plus de 1 s et décode chaque morceau
Modèle : $MODELE, sinon models/nano-q4 du dépôt principal.
"""

import json
import os
import sys
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent))
import reference_logmel as ref

MODELE = os.environ.get(
    "MODELE", str(Path.home() / "Claude/git-hors-workflow/oui-dire/models/nano-q4")
)


def decoder(audio):
    return ref.decoder(ref.logmel(audio), MODELE).strip()


def essai(dossier):
    pcm = np.fromfile(dossier / "audio.pcm", dtype="<i2").astype(np.float32) / 32768
    egaux = 0
    segs = [
        json.loads(x)
        for x in (dossier / "segments.jsonl").read_text().splitlines()
        if x.strip()
    ]
    for s in segs:
        texte = decoder(pcm[int(s["debut_s"] * 16000) : int(s["fin_s"] * 16000)])
        egaux += texte == s["texte"]
        print(
            f"{'=' if texte == s['texte'] else '≠'} natif : {s['texte']}\n  python : {texte}"
        )
    print(f"{egaux}/{len(segs)} énoncés identiques")


def wav(chemin):
    a = ref.lire_wav(chemin)
    pic = np.array([np.abs(a[i : i + 480]).max() for i in range(0, len(a) - 480, 480)])
    segs, debut, silence = [], None, 0
    for i, parle in enumerate(pic > 1e-3):
        if parle:
            debut = i if debut is None else debut
            silence = 0
        elif debut is not None:
            silence += 1
            if silence >= 33:
                segs.append((debut, i - silence + 1))
                debut = None
    if debut is not None:
        segs.append((debut, len(pic)))
    for d, f in segs:
        print(
            f"{d * 0.03:5.1f} s : {decoder(a[max(0, d * 480 - 8000) : f * 480 + 16000])}"
        )


if __name__ == "__main__":
    {"essai": lambda p: essai(Path(p)), "wav": wav}[sys.argv[1]](sys.argv[2])
