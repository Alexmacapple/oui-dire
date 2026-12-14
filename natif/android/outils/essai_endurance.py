"""Faire une prise sur l’AVD de test oui-dire-natif sans ouvrir le micro hôte."""

import argparse
import json
import os
import re
import subprocess
import tempfile
import time
import wave
from contextlib import ExitStack
from pathlib import Path

from analyse import enveloppe, lire_wav, phrases
from endurance import summarize

HERE = Path(__file__).resolve().parent
PACKAGE = "fr.ouidire.natif"
SERIAL = "emulator-5556"
ADB = (
    Path(os.environ.get("ANDROID_HOME", Path.home() / "Library/Android/sdk"))
    / "platform-tools/adb"
)


def adb(*args, timeout=15):
    return subprocess.check_output([ADB, "-s", SERIAL, *args], timeout=timeout)


def shell(*args):
    return adb("shell", *args).decode().strip()


def tap(label):
    subprocess.run(
        ["bash", HERE / "ui.sh", "toucher", label],
        check=True,
        env={**os.environ, "SERIE": SERIAL, "ADB": str(ADB)},
        timeout=15,
    )


def prepare(path):
    with wave.open(str(path)) as wav:
        if (wav.getnchannels(), wav.getsampwidth(), wav.getframerate()) != (
            1,
            2,
            16000,
        ):
            raise ValueError("Référence attendue en WAV mono 16 bits à 16 kHz")
    samples, rate = lire_wav(path)
    if (
        not 55 * rate <= len(samples) <= 60 * rate
        or len(phrases(enveloppe(samples, rate))) != 10
    ):
        raise ValueError(
            "Fichier attendu de 55 à 60 secondes contenant les dix repères"
        )
    data = subprocess.check_output(
        [
            "sox",
            path,
            "-r",
            "48000",
            "-c",
            "1",
            "-b",
            "16",
            "-e",
            "signed-integer",
            "-L",
            "-t",
            "raw",
            "-",
            "gain",
            "-3",
        ],
        timeout=15,
    )
    return data.ljust(60 * 96000, b"\0")


def now():
    return time.time_ns() // 1_000_000


def latest():
    """Seule une absence constatée équivaut à un premier lancement."""
    value = shell(
        "run-as",
        PACKAGE,
        "sh",
        "-c",
        "'if [ -d files/seances ]; then cat files/seances/derniere.txt; else echo initial; fi'",
    )
    if value == "initial":
        return None
    if not re.fullmatch(r"[0-9]{8}-[0-9]{6}(?:-[1-9][0-9]*)?", value):
        raise RuntimeError("Identifiant de séance illisible")
    return value


def stop_and_collect(folder, session):
    # La cible dédiée était inactive avant le démarrage. Même sans identifiant,
    # arrêter une prise apparue depuis, sans lire les données d'une autre séance.
    if session is None:
        if "isForeground=true" in shell("dumpsys", "activity", "services", PACKAGE):
            tap("Arrêter l.enregistrement")
        return
    tap("Arrêter l.enregistrement")
    for attempt in range(121):
        if attempt:
            time.sleep(1)
        journal = read_session(session, "journal.jsonl")
        end = next((row for row in complete_rows(journal) if row.get("evt") == "file_videe"), None)
        if end is not None:
            if end.get("complet") is not True:
                raise RuntimeError("Transcription inachevée, fin de traitement non confirmée")
            break
    else:
        raise RuntimeError("Transcription inachevée, collecte finale suspendue")
    (folder / "journal.jsonl").write_bytes(journal)
    for name in ["segments.jsonl", "audio.pcm"]:
        (folder / name).write_bytes(read_session(session, name))


def read_session(session, name):
    return adb(
        "shell",
        "-T",
        "run-as",
        PACKAGE,
        "cat",
        f"files/seances/{session}/{name}",
        timeout=60,
    )


def complete_rows(data):
    # La dernière ligne peut être en cours d’écriture, y compris au milieu d’un caractère.
    return [json.loads(line) for line in data.split(b"\n")[:-1] if line.strip()]


def stop_player(player):
    if player.poll() is None:
        player.kill()
        player.wait()


def run(folder, minutes, audio):
    if adb("emu", "avd", "name").splitlines()[:1] != [b"oui-dire-natif"]:
        raise RuntimeError("Émulateur oui-dire-natif attendu")
    if shell("dumpsys", "deviceidle", "get", "deep") != "ACTIVE":
        raise RuntimeError("Démarrer sur un émulateur de test éveillé")
    if "isForeground=true" in shell("dumpsys", "activity", "services", PACKAGE):
        raise RuntimeError("Prise déjà en cours")
    adb("emu", "avd", "hostmicoff")
    shell("am", "start", "-W", "-n", PACKAGE + "/.MainActivity")

    def log(message):
        with (folder / "deroule.txt").open("a") as out:
            print(message, file=out)
        print(message, flush=True)

    def pid():
        return shell("pidof", PACKAGE)

    def wait_until(seconds):
        time.sleep(max(0, start + seconds - time.monotonic()))
        if player.poll() not in (None, 0):
            raise RuntimeError("Injection audio interrompue")

    log("pid " + pid())
    previous = latest()
    session = None
    with ExitStack() as cleanup:
        cleanup.callback(lambda: stop_and_collect(folder, session))
        tap("Démarrer l.enregistrement")
        time.sleep(2)
        current = latest()
        if not current or current == previous:
            raise RuntimeError("Aucune nouvelle séance identifiable")
        session = current
        for _ in range(60):
            journal = read_session(session, "journal.jsonl")
            if b'"evt":"arret"' in journal or b'"evt":"moteur_erreur"' in journal:
                raise RuntimeError("Nouvelle prise indisponible")
            if b'"evt":"moteur_pret"' in journal:
                break
            time.sleep(1)
        else:
            raise RuntimeError("Le moteur ne répond pas")
        start = time.monotonic()
        log(f"parole epoch_ms {now()}")
        with tempfile.TemporaryFile() as source:
            source.write(audio)
            source.seek(0)
            player = subprocess.Popen(
                ["node", HERE / "injecter.mjs", str(minutes)], stdin=source
            )
        cleanup.callback(stop_player, player)
        wait_until(10)
        rows = complete_rows(read_session(session, "journal.jsonl"))
        if not any(row.get("rms", 0) > 0.01 for row in rows[-4:]):
            raise RuntimeError("Entrée muette avant le départ, essai non concluant")
        (folder / "avant.png").write_bytes(adb("exec-out", "screencap", "-p"))
        wait_until(15)
        log(f"depart epoch_ms {now()}")
        sleep_state = cleanup.enter_context(ExitStack())
        sleep_state.callback(wake)
        shell("input", "keyevent", "KEYCODE_SLEEP")
        shell("dumpsys", "battery", "unplug")
        time.sleep(2)
        log(shell("dumpsys deviceidle force-idle"))
        for minute in range(1, minutes + 1):
            wait_until(minute * 60 - (17 if minute == minutes else 3))
            data = read_session(session, "segments.jsonl")
            timestamp = now()
            (folder / f"minute-{minute:02}.jsonl").write_bytes(data)
            state = shell("dumpsys deviceidle get deep")
            log(f"releve {minute} {timestamp} {len(data.splitlines())} {pid()} {state}")
            log("mémoire " + shell(f"dumpsys meminfo {PACKAGE} | grep 'TOTAL PSS'"))
        wait_until(minutes * 60 - 16)
        (folder / "avant-retour.jsonl").write_bytes(
            read_session(session, "segments.jsonl")
        )
        log(f"lecture du disque avant retour {now()}")
        log("veille avant retour " + shell("dumpsys deviceidle get deep"))
        wait_until(minutes * 60 - 15)
        log(f"retour epoch_ms {now()}")
        sleep_state.close()
        wait_until(minutes * 60 - 12)
        (folder / "retour.png").write_bytes(adb("exec-out", "screencap", "-p"))
        log(f"injection {player.wait(timeout=25)}")
        wait_until(minutes * 60 + 4)
        log("pid avant l'arrêt " + pid())


def wake():
    # Toutes les étapes de remise en état doivent être tentées, même après un refus.
    with ExitStack() as cleanup:
        cleanup.callback(shell, "am", "start", "-n", PACKAGE + "/.MainActivity")
        cleanup.callback(shell, "wm", "dismiss-keyguard")
        cleanup.callback(shell, "input", "keyevent", "KEYCODE_WAKEUP")
        cleanup.callback(shell, "dumpsys", "battery", "reset")
        shell("dumpsys", "deviceidle", "unforce")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("minutes", type=int)
    parser.add_argument("audio", type=Path)
    args = parser.parse_args()
    if not 1 <= args.minutes <= 60:
        parser.error("Durée attendue de 1 à 60 minutes")
    reference = prepare(args.audio)
    output = HERE.parent / "essais" / time.strftime("endurance-%Y%m%d-%H%M%S")
    output.mkdir(parents=True, mode=0o700)
    print(output, flush=True)
    run(output, args.minutes, reference)
    result = summarize(output, args.minutes)
    (output / "endurance.json").write_text(
        json.dumps(result, ensure_ascii=False, indent=2) + "\n"
    )
    print(
        f"{result['mots_cles']}/{result['attendus']} mots-clés, continuité vérifiée : {result['continuite_verifiee']}"
    )
    raise SystemExit(0 if result["continuite_verifiee"] else 1)
