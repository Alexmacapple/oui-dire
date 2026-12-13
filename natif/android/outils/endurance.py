"""Mesurer une prise répétant les dix repères chaque minute sur l’émulateur.

Le critère de continuité porte sur la présence des repères et le passage
sur disque pendant la veille. Il ne valide ni le mot à mot ni un téléphone.
"""

import argparse
import json
import re
import statistics
from itertools import pairwise
from pathlib import Path

from analyse_asr import (
    charger,
    complete_lines,
    confirmed_segments,
    horloge,
    markers,
    percentile95,
)


def zero_runs(rows):
    """Intervalles de secondes entièrement nulles, borne droite exclue."""
    runs = []
    for row in rows:
        if row["zeros"] != 1:
            continue
        second = row["s"]
        if runs and second == runs[-1][1]:
            runs[-1][1] += 1
        else:
            runs.append([second, second + 1])
    return runs


def read_snapshot(folder, minute, log, final, start, departure, wake):
    """Le texte final seul ne permet pas de confirmer une écriture en veille."""
    match = re.search(rf"^releve {minute} (\d+) (\d+) (\d+) IDLE$", log, re.MULTILINE)
    path = folder / f"minute-{minute:02}.jsonl"
    if not match or not path.is_file():
        return None
    timestamp, count, _ = map(int, match.groups())
    data = path.read_bytes()
    if not (
        departure <= timestamp < wake
        and (timestamp - start) // 60000 == minute - 1
        and final.startswith(data)
        and count == len(data.splitlines())
    ):
        return None
    # Ne pas compter une dernière ligne dont l’écriture se poursuit.
    return timestamp, complete_lines(data)


def summarize(folder, duration):
    log, epoch, journal, segments = charger(folder)
    start, departure, wake = epoch("parole"), epoch("depart"), epoch("retour")
    rows = [r for r in journal if "s" in r]
    clock = horloge(journal)
    final = (folder / "segments.jsonl").read_bytes()
    confirmed = confirmed_segments(folder, log, segments, departure, wake)
    # Classer par instant de parole, même si le texte a été produit en retard.
    buckets = [[] for _ in range(duration)]
    for index, segment in enumerate(segments if rows else []):
        middle = clock((segment["debut_s"] + segment["fin_s"]) / 2)
        minute = int((middle - start) // 60000)
        if 0 <= minute < duration:
            buckets[minute].append((index, segment))

    details = []
    verified = set()
    expected_live = set()
    for minute, bucket in enumerate(buckets, 1):
        snapshot = read_snapshot(folder, minute, log, final, start, departure, wake)
        keywords, numbers, endings_seen, seen = set(), set(), set(), set()
        for index, segment in bucket:
            for number, has_end, exact in markers(segment["texte"]):
                if exact:
                    numbers.add(number)
                keywords.add(number)
                if has_end:
                    endings_seen.add(number)
                if not (
                    departure
                    <= clock(segment["debut_s"])
                    <= clock(segment["fin_s"])
                    <= wake
                ):
                    continue
                if (
                    snapshot
                    and index < snapshot[1]
                    and departure <= segment["t"] <= snapshot[0]
                ):
                    seen.add(number)
                if confirmed is not None and segment in confirmed:
                    verified.add((minute, number))
        # Le repère 3 chevauche le départ, le repère 8 le retour. Les
        # minutes intermédiaires sont entièrement en veille. Relevé à 57 s
        # (43 s la dernière minute), avant la fin de la dixième phrase.
        first = 4 if minute == 1 else 1
        last = 7 if minute == duration else 10
        expected_live.update((minute, i) for i in range(first, last + 1))
        required = set(range(first, min(last, 9) + 1))
        details.append(
            {
                "minute": minute,
                "mots_cles": sorted(keywords),
                "numeros_exacts": sorted(numbers & set(range(1, 11))),
                "fins_a_verifier": sorted(keywords - endings_seen),
                "relus": sorted(seen) if snapshot else None,
                "releve_complet": snapshot is not None and required <= seen,
            }
        )

    pids = set(re.findall(r"^pid[^\d\n]*(\d+)", log, re.MULTILINE))
    pids.update(re.findall(r"^releve \d+ \d+ \d+ (\d+)", log, re.MULTILINE))
    pids.update(str(x["pid"]) for x in journal + segments if "pid" in x)
    memory = [int(x) for x in re.findall(r"TOTAL PSS:\s+(\d+)", log)]
    delays = [s["delai_s"] for s in segments if departure <= s["t"] < wake]
    # L’essai éteint l’écran à 15 s et le rallume 15 s avant la fin.
    # Les bornes de la minute excluent un recalcul tronqué à une durée plus courte.
    window_matches = (
        start < departure < wake
        and (wake - start) // 60000 == duration - 1
        and (departure - start) // 60000 == 0
    )
    complete = (
        bool(rows)
        and rows[0]["t"] - 1000 <= start
        and rows[-1]["t"] >= start + duration * 60000
        and all(r["s"] == i for i, r in enumerate(rows))
        and all(0 < right["t"] - left["t"] < 2000 for left, right in pairwise(rows))
    )
    final_states = [x for x in journal if x.get("evt") == "file_videe"]
    drained = (
        bool(final_states)
        and final_states[-1].get("complet") is True
        and final_states[-1].get("arriere_depuis_s") is None
    )
    zeros = zero_runs(rows)
    muted = (
        sum(r["muet_systeme"] is True for r in rows)
        if rows and all(isinstance(r.get("muet_systeme"), bool) for r in rows)
        else None
    )
    count = sum(len(m["mots_cles"]) for m in details)
    end_ok = not any(m["fins_a_verifier"] for m in details)
    injection_ok = "injection 0" in log.splitlines()
    idle_at_end = "veille avant retour IDLE" in log.splitlines()
    text_ok = (
        count == duration * 10
        and end_ok
        and expected_live <= verified
        and all(m["releve_complet"] for m in details)
    )
    return {
        "attendus": duration * 10,
        "mots_cles": count,
        "numeros_exacts": sum(len(m["numeros_exacts"]) for m in details),
        "relus_avant_retour": len(verified) if confirmed is not None else None,
        "attendus_entierement_en_veille": len(expected_live),
        "manquants_en_veille": sorted(expected_live - verified)
        if confirmed is not None
        else None,
        "journal_complet": complete,
        "duree_coherente": window_matches,
        "file_videe": drained,
        "injection_reussie": injection_ok,
        "veille_avant_retour": idle_at_end,
        "reperes_confirmes": text_ok,
        "processus": sorted(pids),
        "secondes_muettes_systeme": muted,
        "plages_nulles_s": zeros,
        "secondes_journal": len(rows),
        "delai_median_veille_s": round(statistics.median(delays), 2)
        if delays
        else None,
        "delai_p95_veille_s": percentile95(delays),
        "pss_ko": memory,
        "minutes": details,
        "continuite_verifiee": all(
            (
                complete,
                drained,
                injection_ok,
                len(pids) == 1,
                not zeros,
                muted == 0,
                window_matches,
                idle_at_end,
                text_ok,
            )
        ),
    }


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("folder", type=Path)
    parser.add_argument("minutes", type=int)
    args = parser.parse_args()
    if not 1 <= args.minutes <= 60:
        parser.error("Durée attendue de 1 à 60 minutes")
    result = summarize(args.folder, args.minutes)
    print(json.dumps(result, ensure_ascii=False, indent=2))
    raise SystemExit(0 if result["continuite_verifiee"] else 1)
