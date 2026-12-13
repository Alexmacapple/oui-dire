#!/usr/bin/env python3
"""Analyse d'un essai du prototype natif.

Usage : analyse.py <dossier-essai> <reference.wav>

Lit journal.jsonl (une ligne par seconde), audio.pcm (16 kHz mono 16 bits) et
deroule.txt (horodatages de la parole, du départ et du retour). Découpe les
phrases dans la référence, recale la capture sur la référence par corrélation
d'enveloppes, puis donne le niveau capté pendant chaque phrase et pendant les
blancs. Écrit analyse.json et affiche un résumé. Bibliothèque standard seule.
"""

import array
import json
import math
import re
import statistics
import sys
import wave
from pathlib import Path

PAS = 0.1  # résolution de l'enveloppe, en secondes


def enveloppe(echantillons, taux):
    n = int(taux * PAS)
    env = []
    for i in range(0, len(echantillons) - n + 1, n):
        bloc = echantillons[i : i + n]
        rms = math.sqrt(sum(s * s for s in bloc) / n) / 32768.0
        env.append(20 * math.log10(rms) if rms > 0 else -120.0)
    return env


def lire_wav(chemin):
    with wave.open(str(chemin)) as w:
        assert w.getsampwidth() == 2 and w.getnchannels() == 1
        taux = w.getframerate()
        a = array.array("h", w.readframes(w.getnframes()))
    return a, taux


def phrases(env, seuil=-45.0, blanc_min=0.6, duree_min=0.5):
    """Segments où la référence dépasse le seuil, fusionnés si le blanc est court."""
    segs, debut = [], None
    for i, v in enumerate(env):
        if v > seuil and debut is None:
            debut = i
        elif v <= seuil and debut is not None:
            segs.append([debut, i])
            debut = None
    if debut is not None:
        segs.append([debut, len(env)])
    fus = []
    for s in segs:
        if fus and (s[0] - fus[-1][1]) * PAS < blanc_min:
            fus[-1][1] = s[1]
        else:
            fus.append(s)
    return [(a * PAS, b * PAS) for a, b in fus if (b - a) * PAS >= duree_min]


def correlation(x, y):
    mx, my = statistics.fmean(x), statistics.fmean(y)
    num = sum((a - mx) * (b - my) for a, b in zip(x, y))
    den = math.sqrt(sum((a - mx) ** 2 for a in x) * sum((b - my) ** 2 for b in y))
    return num / den if den else 0.0


def main():
    dossier, ref_chemin = Path(sys.argv[1]), Path(sys.argv[2])
    deroule = (dossier / "deroule.txt").read_text()
    epoch = lambda cle: int(re.search(cle + r" epoch_ms (\d+)", deroule).group(1))
    t_parole, t_depart, t_retour = epoch("parole"), epoch("depart"), epoch("retour")

    lignes = [
        json.loads(l)
        for l in (dossier / "journal.jsonl").read_text().splitlines()
        if l.strip()
    ]
    secondes = [l for l in lignes if "s" in l]
    evts = [l for l in lignes if "evt" in l]
    # Fin de la seconde s (horloge murale) : sert à dater le PCM.
    t_debut_pcm = secondes[0]["t"] - 1000

    pcm = array.array("h", (dossier / "audio.pcm").read_bytes())
    env_cap = enveloppe(pcm, 16000)
    ref, taux_ref = lire_wav(ref_chemin)
    env_ref = enveloppe(ref, taux_ref)

    # Recalage : décalage nominal (horloges) puis meilleur décalage dans ±1,5 s,
    # mesuré sur les 14 premières secondes, app au premier plan.
    nominal = round((t_parole - t_debut_pcm) / 1000 / PAS)
    fen = int(14 / PAS)
    meilleur = max(
        range(nominal - 15, nominal + 16),
        key=lambda d: (
            correlation(env_ref[:fen], env_cap[d : d + fen]) if d >= 0 else -1
        ),
    )
    decal = meilleur  # index d'enveloppe de capture correspondant à t=0 de la référence

    abs_deb = (t_depart - t_parole) / 1000 + 1.0  # marge d'une seconde après le geste
    abs_fin = (t_retour - t_parole) / 1000
    res_phrases = []
    segs = phrases(env_ref)
    for n, (a, b) in enumerate(segs, 1):
        i0, i1 = decal + int(a / PAS), decal + int(b / PAS)
        cap = env_cap[i0:i1]
        ref_niv = env_ref[int(a / PAS) : int(b / PAS)]
        res_phrases.append(
            {
                "phrase": n,
                "debut_s": round(a, 1),
                "fin_s": round(b, 1),
                "pendant_absence": a >= abs_deb and b <= abs_fin,
                "chevauche_absence": b > abs_deb and a < abs_fin,
                "capte_dbfs_mediane": round(statistics.median(cap), 1) if cap else None,
                "ref_dbfs_mediane": round(statistics.median(ref_niv), 1),
                "correlation_enveloppe": round(correlation(ref_niv, cap), 2)
                if len(cap) == len(ref_niv) > 2
                else None,
            }
        )
    # Blancs : instants hors phrases (avec 0,3 s de marge), dans la durée de la référence.
    dans_phrase = set()
    for a, b in segs:
        dans_phrase.update(range(int(a / PAS) - 3, int(b / PAS) + 3))
    blancs = [
        env_cap[decal + i]
        for i in range(len(env_ref))
        if i not in dans_phrase and decal + i < len(env_cap)
    ]
    blancs_abs = [
        env_cap[decal + i]
        for i in range(len(env_ref))
        if i not in dans_phrase
        and abs_deb <= i * PAS <= abs_fin
        and decal + i < len(env_cap)
    ]

    # Journal par seconde pendant l'absence (horloge murale).
    sec_abs = [
        s for s in secondes if t_depart + 1000 <= s["t"] - 1000 and s["t"] <= t_retour
    ]
    resume = {
        "essai": dossier.name,
        "secondes_journal": len(secondes),
        "duree_pcm_s": round(len(pcm) / 16000, 1),
        "absence_s": round((t_retour - t_depart) / 1000, 1),
        "absence": {
            "secondes": len(sec_abs),
            "dbfs_min": min(s["dbfs"] for s in sec_abs) if sec_abs else None,
            "dbfs_mediane": statistics.median(s["dbfs"] for s in sec_abs)
            if sec_abs
            else None,
            "rms_nul": sum(1 for s in sec_abs if s["rms"] == 0),
            "zeros_max": max(s["zeros"] for s in sec_abs) if sec_abs else None,
            "secondes_100pc_zeros": sum(1 for s in sec_abs if s["zeros"] >= 1.0),
            "muet_systeme_vrai": sum(
                1 for s in sec_abs if s.get("muet_systeme") is True
            ),
        },
        "toute_seance": {
            "secondes_100pc_zeros": sum(1 for s in secondes if s["zeros"] >= 1.0),
            "muet_systeme_vrai": sum(
                1 for s in secondes if s.get("muet_systeme") is True
            ),
        },
        "recalage": {
            "nominal_pas": nominal,
            "retenu_pas": decal,
            "ecart_s": round((decal - nominal) * PAS, 1),
        },
        "blancs_dbfs_mediane": round(statistics.median(blancs), 1) if blancs else None,
        "blancs_absence_dbfs_mediane": round(statistics.median(blancs_abs), 1)
        if blancs_abs
        else None,
        "phrases": res_phrases,
        "evenements": [e["evt"] for e in evts],
    }
    (dossier / "analyse.json").write_text(
        json.dumps(resume, ensure_ascii=False, indent=1)
    )

    a = resume["absence"]
    print(
        f"{dossier.name} : {resume['secondes_journal']} s journalisées, absence {resume['absence_s']} s "
        f"({a['secondes']} s mesurées) ; dBFS min {a['dbfs_min']}, médiane {a['dbfs_mediane']} ; "
        f"secondes 100 % zéros {a['secondes_100pc_zeros']} ; muet_systeme {a['muet_systeme_vrai']} ; "
        f"recalage {resume['recalage']['ecart_s']} s ; blancs {resume['blancs_dbfs_mediane']} dBFS "
        f"(absence {resume['blancs_absence_dbfs_mediane']})"
    )
    for p in res_phrases:
        marque = (
            "ABSENCE"
            if p["pendant_absence"]
            else ("chevauche" if p["chevauche_absence"] else "")
        )
        print(
            f"  phrase {p['phrase']:2} {p['debut_s']:5}-{p['fin_s']:5} s : captée {p['capte_dbfs_mediane']} dBFS, "
            f"corr {p['correlation_enveloppe']} {marque}"
        )
    print("  événements : " + ", ".join(resume["evenements"]))


if __name__ == "__main__":
    main()
