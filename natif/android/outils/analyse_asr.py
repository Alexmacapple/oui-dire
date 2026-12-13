#!/usr/bin/env python3
"""Analyse de la transcription en direct d'un essai du prototype natif (étape 2).

Usage : analyse_asr.py <dossier-essai> [<dossier-temoin>]

Lit deroule.txt (départ, retour, PID), segments.jsonl (énoncés validés : heure de production,
audio reçu, texte), journal.jsonl (secondes d'audio datées), memoire.txt (PSS), logcat-silence.txt
et logcat-hal.txt. Vérifie le relevé avant-retour.jsonl s’il existe.
Écrit analyse-asr.json et affiche un résumé. Bibliothèque standard seule.

Repères : comptage strict « Repère N » (N en lettres ou en chiffres), et comptage par phrase
(un mot propre à chaque repère), donnés séparément. Délai parole -> texte écrit : audio reçu au
moment de l'écriture moins la fin de l'énoncé, en secondes d'audio (indépendant des horloges).
"""

import json
import math
import re
import statistics
import sys
from itertools import pairwise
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


LAST_WORDS = [
    re.findall(r"\w+", line.casefold())[-1]
    for line in Path(__file__).with_name("reperes.txt").read_text().splitlines()
]


def markers(text):
    """Associer mot-clé, numéro et fin sans traverser le repère suivant."""
    matches = list(STRICT.finditer(text))
    boundaries = [0, *(m.start() for m in matches), len(text)]
    for start, end in pairwise(boundaries):
        label = STRICT.match(text, start)
        for sentence in re.split(r"[.!?]", text[start:end]):
            words = re.findall(r"\w+", sentence.casefold())
            for number, keyword in enumerate(MOTS_CLES, 1):
                if keyword in words:
                    tail = words[words.index(keyword) + 1 :]
                    yield (
                        number,
                        LAST_WORDS[number - 1] in tail,
                        bool(label and numero(label[1]) == number),
                    )


def complete_lines(data):
    """Seulement les enregistrements JSONL terminés et non vides."""
    return sum(bool(line.strip()) for line in data.split(b"\n")[:-1])


def charger(dossier):
    deroule = (dossier / "deroule.txt").read_text()

    def epoch(key):
        match = re.search(rf"\b{key} epoch_ms (\d+)", deroule)
        if not match:
            raise ValueError(f"Horodatage manquant dans deroule.txt ({key})")
        return int(match[1])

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
        if not pts:
            return None
        for (a, ta), (b, tb) in pairwise(pts):
            if a <= sec <= b:
                return ta + (tb - ta) * (sec - a) / (b - a)
        a, ta = pts[0] if sec < pts[0][0] else pts[-1]
        return ta + (sec - a) * 1000

    return f


def percentile95(values):
    """Valeur au rang supérieur, sans extrapolation sur les séries courtes."""
    if not values:
        return None
    return round(sorted(values)[math.ceil(len(values) * 0.95) - 1], 2)


def confirmed_segments(folder, log, segments, departure, return_time):
    """Seul un préfixe du fichier final lu avant le retour atteste une écriture."""
    snapshot = folder / "avant-retour.jsonl"
    match = re.search(r"lecture du disque avant retour (\d+)", log)
    if not match or not snapshot.is_file():
        return None
    read_at = int(match.group(1))
    if not departure <= read_at < return_time:
        return None
    data = snapshot.read_bytes()
    if not (folder / "segments.jsonl").read_bytes().startswith(data):
        return None
    # La dernière ligne peut être en cours d’écriture au moment de la lecture.
    complete = complete_lines(data)
    return [s for s in segments[:complete] if departure <= s["t"] <= read_at]


def analyser(dossier):
    deroule, epoch, lignes, segs = charger(dossier)
    t_depart, t_retour = epoch("depart"), epoch("retour")
    confirmed = confirmed_segments(dossier, deroule, segs, t_depart, t_retour)
    mur = horloge(lignes)
    reperes = {}
    for s in segs:
        for m in STRICT.finditer(s["texte"]):
            n = numero(m.group(1))
            if 1 <= n <= 10:
                reperes.setdefault(n, s)
    par_phrase = {}
    endings_to_check = []
    for segment in segs:
        for index, complete, _ in markers(segment["texte"]):
            if index not in par_phrase:
                par_phrase[index] = segment
                if not complete:
                    endings_to_check.append(index)
    endings_to_check.sort()
    detail = []
    for n in range(1, 11):
        s = par_phrase.get(n) or reperes.get(n)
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
                "dit_pendant_absence": None
                if dit_deb is None
                else dit_deb >= t_depart and dit_fin <= t_retour,
                "ecrit_pendant_absence": t_depart <= s["t"] < t_retour,
                "relu_pendant_absence": s in confirmed
                if confirmed is not None
                else None,
                "ecrit_apres_depart_s": round((s["t"] - t_depart) / 1000, 1),
                "ecrit_avant_retour_s": round((t_retour - s["t"]) / 1000, 1),
                "delai_s": round(s["delai_s"], 2),
            }
        )
    absents = [s for s in segs if t_depart <= s["t"] < t_retour]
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

    def count_lines(name, pattern):
        path = dossier / name
        if not path.is_file():
            return None
        return sum(
            pattern in line for line in path.read_text().splitlines() if line.strip()
        )

    evts = [x["evt"] for x in lignes if "evt" in x]
    return {
        "essai": dossier.name,
        "enonces": len(segs),
        "reperes_stricts": sorted(reperes),
        "reperes_par_phrase": sorted(par_phrase),
        "fins_a_verifier": endings_to_check,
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
        "delai_p95_s": percentile95([s["delai_s"] for s in segs]),
        "delai_p95_absence_s": percentile95([s["delai_s"] for s in absents]),
        "enonces_ecrits_pendant_absence": len(absents),
        "enonces_relus_pendant_absence": len(confirmed)
        if confirmed is not None
        else None,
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
        "lignes_silencing": count_lines("logcat-silence.txt", ""),
        "lignes_hal_io_error": count_lines("logcat-hal.txt", "I/O error"),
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
            "delai_p95_fenetre_s": t["delai_p95_absence_s"],
        }
        if r["delai_median_absence_s"] is not None and t["delai_median_absence_s"]:
            r["rapport_delai_absence_sur_temoin"] = round(
                r["delai_median_absence_s"] / t["delai_median_absence_s"], 2
            )
    (dossier / "analyse-asr.json").write_text(
        json.dumps(r, ensure_ascii=False, indent=1)
    )
    absence = [d["repere"] for d in r["reperes"] if d.get("dit_pendant_absence")]
    ecrits = [d["repere"] for d in r["reperes"] if d.get("ecrit_pendant_absence")]
    print(
        f"{r['essai']} : {r['enonces']} énoncés ; repères stricts {len(r['reperes_stricts'])}/10 {r['reperes_stricts']} ; "
        f"par mot-clé {len(r['reperes_par_phrase'])}/10 ; dits pendant l'absence {absence} ; écrits pendant l'absence {ecrits} ; "
        f"délai médian {r['delai_median_s']} s (absence {r['delai_median_absence_s']} s"
        + (
            f", {r.get('rapport_delai_absence_sur_temoin')} x témoin"
            if "rapport_delai_absence_sur_temoin" in r
            else ""
        )
        + f") ; rapport médian {r['rapport_median']} (max {r['rapport_max']}) ; PID {r['pids']} ; "
        f"PSS repos {r['pss_repos_ko']} ko, max {r['pss_max_ko']} ko ; silencing {r['lignes_silencing']} ; HAL I/O {r['lignes_hal_io_error']}"
    )
    count = r["enonces_relus_pendant_absence"]
    markers = [d["repere"] for d in r["reperes"] if d.get("relu_pendant_absence")]
    p95 = r["delai_p95_absence_s"]
    print(
        "  énoncés relus sur disque pendant la fenêtre : "
        + ("non mesuré" if count is None else f"{count}, repères {markers}")
        + " ; 95e centile du délai dans la fenêtre : "
        + ("non mesuré" if p95 is None else f"{p95} s")
    )
    if r["fins_a_verifier"]:
        print(
            f"  dernier mot absent de l’énoncé, fins à vérifier : {r['fins_a_verifier']}"
        )
    for d in r["reperes"]:
        if not d["strict"]:
            print(
                f"  repère {d['repere']} absent du comptage strict : {d.get('texte', '(aucune phrase)')}"
            )


if __name__ == "__main__":
    main()
