#!/usr/bin/env python3
"""Analyse de la transcription en direct d'un essai du prototype natif (étape 2).

Usage : analyse_asr.py <dossier-essai> [<dossier-temoin>]

Lit deroule.txt (départ, retour, PID), segments.jsonl (énoncés validés : heure de production,
audio reçu, texte), journal.jsonl (secondes d'audio datées), memoire.txt (PSS), logcat-silence.txt
et logcat-hal.txt. Écrit analyse-asr.json et affiche un résumé. Bibliothèque standard seule.

Repères : comptage strict « Repère N » (N en lettres ou en chiffres), et comptage par phrase
(un mot propre à chaque repère), donnés séparément. Délai parole -> texte écrit : audio reçu au
moment de l'écriture moins la fin de l'énoncé, en secondes d'audio (indépendant des horloges).
"""

import json
import re
import statistics
import sys
from pathlib import Path

NOMBRES = [
    "un",
    "deux",
    "trois",
    "quatre",
    "cinq",
    "six",
    "sept",
    "huit",
    "neuf",
    "dix",
]
MOTS_CLES = [
    "facteur",
    "girafe",
    "boulanger",
    "bibliothèque",
    "vélo",
    "train",
    "martin",
    "concert",
    "pigeons",
    "réunion",
]
STRICT = re.compile(r"\brep[eè]re\s+(" + "|".join(NOMBRES) + r"|\d+)\b", re.IGNORECASE)


def numero(mot):
    mot = mot.lower()
    return int(mot) if mot.isdigit() else NOMBRES.index(mot) + 1


def charger(dossier):
    deroule = (dossier / "deroule.txt").read_text()
    epoch = lambda cle: int(re.search(cle + r" epoch_ms (\d+)", deroule).group(1))
    lignes = [
        json.loads(x)
        for x in (dossier / "journal.jsonl").read_text().splitlines()
        if x.strip()
    ]
    segs = [
        json.loads(x)
        for x in (dossier / "segments.jsonl").read_text().splitlines()
        if x.strip()
    ]
    return deroule, epoch, lignes, segs


def horloge(lignes):
    """Heure murale (ms) d'un instant de l'audio (s), par les lignes par seconde du journal."""
    pts = [((x["s"] + 1), x["t"]) for x in lignes if "s" in x]

    def f(sec):
        for (a, ta), (b, tb) in zip(pts, pts[1:]):
            if a <= sec <= b:
                return ta + (tb - ta) * (sec - a) / (b - a)
        a, ta = pts[0] if sec < pts[0][0] else pts[-1]
        return ta + (sec - a) * 1000

    return f


def analyser(dossier):
    deroule, epoch, lignes, segs = charger(dossier)
    t_depart, t_retour = epoch("depart"), epoch("retour")
    mur = horloge(lignes)
    reperes = {}
    for s in segs:
        for m in STRICT.finditer(s["texte"]):
            n = numero(m.group(1))
            if 1 <= n <= 10:
                reperes.setdefault(n, s)
    par_phrase = {}
    for i, mot in enumerate(MOTS_CLES, 1):
        for s in segs:
            if mot in s["texte"].lower():
                par_phrase.setdefault(i, s)
                break
    detail = []
    for n in range(1, 11):
        s = reperes.get(n) or par_phrase.get(n)
        if not s:
            detail.append({"repere": n, "strict": False, "phrase": False})
            continue
        dit_deb, dit_fin = mur(s["debut_s"]), mur(s["fin_s"])
        detail.append(
            {
                "repere": n,
                "strict": n in reperes,
                "phrase": n in par_phrase,
                "texte": s["texte"],
                "dit_pendant_absence": dit_deb >= t_depart and dit_fin <= t_retour,
                "ecrit_pendant_absence": t_depart <= s["t"] <= t_retour,
                "ecrit_apres_depart_s": round((s["t"] - t_depart) / 1000, 1),
                "ecrit_avant_retour_s": round((t_retour - s["t"]) / 1000, 1),
                "delai_s": round(s["delai_s"], 2),
            }
        )
    absents = [s for s in segs if t_depart <= s["t"] <= t_retour]
    pids = set(re.findall(r"\bpid[^0-9]*(\d+)", deroule)) | {
        str(s["pid"]) for s in segs
    }
    pids |= {str(x["pid"]) for x in lignes if "pid" in x}
    pss = []
    mem = dossier / "memoire.txt"
    t_parole = epoch("parole")
    if mem.exists():
        for x in mem.read_text().splitlines():
            m = re.match(r"(\d+)\s+TOTAL PSS:\s*(\d+)", x)
            if m:
                pss.append((int(m.group(1)), int(m.group(2))))
    lire = lambda nom: (
        (dossier / nom).read_text().splitlines() if (dossier / nom).exists() else []
    )
    evts = [x["evt"] for x in lignes if "evt" in x]
    return {
        "essai": dossier.name,
        "enonces": len(segs),
        "reperes_stricts": sorted(reperes),
        "reperes_par_phrase": sorted(par_phrase),
        "reperes": detail,
        "delai_median_s": round(statistics.median(s["delai_s"] for s in segs), 2)
        if segs
        else None,
        "delai_median_absence_s": round(
            statistics.median(s["delai_s"] for s in absents), 2
        )
        if absents
        else None,
        "delai_max_s": round(max(s["delai_s"] for s in segs), 2) if segs else None,
        "enonces_ecrits_pendant_absence": len(absents),
        "rapport_median": round(statistics.median(s["rapport"] for s in segs), 3)
        if segs
        else None,
        "rapport_max": round(max(s["rapport"] for s in segs), 3) if segs else None,
        "pids": sorted(pids),
        "pid_constant": len(pids) == 1,
        "pss_repos_ko": statistics.median(p for t, p in pss if t < t_parole)
        if any(t < t_parole for t, _ in pss)
        else None,
        "pss_max_ko": max(p for _, p in pss) if pss else None,
        "lignes_silencing": len([x for x in lire("logcat-silence.txt") if x.strip()]),
        "lignes_hal_io_error": len(
            [x for x in lire("logcat-hal.txt") if "I/O error" in x]
        ),
        "evenements": evts,
    }


def main():
    dossier = Path(sys.argv[1])
    r = analyser(dossier)
    if len(sys.argv) > 2:
        t = analyser(Path(sys.argv[2]))
        r["temoin"] = {
            "essai": t["essai"],
            "delai_median_s": t["delai_median_s"],
            "delai_median_fenetre_s": t["delai_median_absence_s"],
        }
        if r["delai_median_absence_s"] is not None and t["delai_median_s"]:
            r["rapport_delai_absence_sur_temoin"] = round(
                r["delai_median_absence_s"] / t["delai_median_s"], 2
            )
    (dossier / "analyse-asr.json").write_text(
        json.dumps(r, ensure_ascii=False, indent=1)
    )
    absence = [d["repere"] for d in r["reperes"] if d.get("dit_pendant_absence")]
    ecrits = [d["repere"] for d in r["reperes"] if d.get("ecrit_pendant_absence")]
    print(
        f"{r['essai']} : {r['enonces']} énoncés ; repères stricts {len(r['reperes_stricts'])}/10 {r['reperes_stricts']} ; "
        f"par phrase {len(r['reperes_par_phrase'])}/10 ; dits pendant l'absence {absence} ; écrits pendant l'absence {ecrits} ; "
        f"délai médian {r['delai_median_s']} s (absence {r['delai_median_absence_s']} s"
        + (
            f", {r.get('rapport_delai_absence_sur_temoin')} x témoin"
            if "temoin" in r
            else ""
        )
        + f") ; rapport médian {r['rapport_median']} (max {r['rapport_max']}) ; PID {r['pids']} ; "
        f"PSS repos {r['pss_repos_ko']} ko, max {r['pss_max_ko']} ko ; silencing {r['lignes_silencing']} ; HAL I/O {r['lignes_hal_io_error']}"
    )
    for d in r["reperes"]:
        if not d["strict"]:
            print(
                f"  repère {d['repere']} absent du comptage strict : {d.get('texte', '(aucune phrase)')}"
            )


if __name__ == "__main__":
    main()
