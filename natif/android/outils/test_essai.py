"""Parcours court avec émulateur, son et horloge simulés. Aucune commande hôte réelle."""

import os
import subprocess
import tempfile
import unittest
from pathlib import Path


class ShortTrial(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.out = self.root / "essais" / "test"
        self.tools = self.root / "outils"
        self.tools.mkdir()
        self.lock = self.root / f"oui-dire-audio-{os.getuid()}.lock"
        self.script = self.tools / "essai.sh"
        self.script.write_bytes(Path(__file__).with_name("essai.sh").read_bytes())
        self.install(
            "ui.sh",
            """
echo "ui $SERIE $*" >>"$HOME/calls"
case "$*" in
  textes) echo "Enregistrement en cours"; echo "NOTIFICATION_TIERS" ;;
  *2-absence-notification.png) echo NOTIFICATION_TIERS > "$2" ;;
  capture*) [ "$FAIL" != capture ] ;;
  *Arrêter*) [ "$FAIL" != stop ] ;;
esac
""",
        )
        self.install("sleep", "exit 0")
        self.install(
            "python3",
            """
i=$(cat "$HOME/counter")
echo $((i + 60000)) >"$HOME/counter"
echo "$i"
""",
        )
        self.install("sox", 'echo "sox $*" >>"$HOME/calls"; test "$FAIL" != sox')
        self.install(
            "SwitchAudioSource",
            """
if [ "$1" = -c ]; then cat "$HOME/input"; else
  if [ "$FAIL" = restore ] && [ "$4" = initial ]; then exit 1; fi
  echo "$4" >"$HOME/input"
fi
""",
        )
        self.install(
            "Library/Android/sdk/platform-tools/adb",
            """
echo "adb $*" >>"$HOME/calls"
case "$*" in
  *"avd name"*) echo oui-dire-natif ;;
  *hostmicon*) touch "$HOME/mic" ;;
  *hostmicoff*) [ "$FAIL" != off ] || [ ! -f "$HOME/mic" ] || exit 1 ;;
  *"activity services"*) echo ServiceRecord ;;
  *"if [ -d files/seances"*) echo initial ;;
  *"derniere.txt"*) [ "$FAIL" != pointer ] || exit 1; echo 20261213-100000-1 ;;
  *"journal.jsonl"*) echo '{"evt":"moteur_pret"}'
    if [ "$FAIL" = incomplet ]; then echo '{"evt":"file_videe","complet":false}'
    else echo '{"evt":"file_videe","complet":true}'; fi ;;
  *"audio.pcm"*) [ "$FAIL" != audio ] || exit 1; echo pcm ;;
  *"segments.jsonl"*) echo '{}' ;;
  *"logcat -b all -d"*) [ "$FAIL" != logcat ] || exit 1 ;;
  *"dumpsys notification"*)
    echo "NotificationRecord(pkg=fr.ouidire.natif id=1)"
    echo "NotificationRecord(pkg=tiers id=2)"
    echo "android.title=texte étranger" ;;
  *"pidof"*) [ "$FAIL" != pid ] || exit 1; echo 42 ;;
  *"push "*) [ "$FAIL" != push ] ;;
  *"shell run-as "*" cp "*) [ "$FAIL" != cp ] ;;
  *"instrument -w"*) echo "verdict=PASSED" ;;
esac
""",
        )
        for name, value in [
            ("input", "initial"),
            ("counter", "1000"),
            ("calls", ""),
            ("fichier.wav", "audio"),
        ]:
            (self.root / name).write_text(value)

    def install(self, name, content):
        path = self.tools / name if name == "ui.sh" else self.root / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text("#!/bin/bash\n" + content + "\n")
        path.chmod(0o700)

    def launch(self, fail="", mode="doze"):
        args = [self.script, "test", mode, self.root / "fichier.wav"]
        if mode == "sonde":
            probe = self.tools / "sonde.sh"
            probe.write_bytes(Path(__file__).with_name("sonde.sh").read_bytes())
            args = [probe, self.root / "fichier.wav"]
        if mode == "asr":
            script = self.root / "natif/android/outils/essai-asr.sh"
            script.parent.mkdir(parents=True, exist_ok=True)
            script.write_bytes(Path(__file__).with_name(script.name).read_bytes())
            fixtures = self.root / "tests/fixtures/audio"
            fixtures.mkdir(parents=True, exist_ok=True)
            (fixtures / "extrait.wav").write_bytes(b"son")
            (fixtures / "references.json").write_text("{}")
            args = [script]
        return subprocess.run(
            ["bash", *args],
            env={
                "PATH": f"{self.root}:/usr/bin:/bin",
                "HOME": str(self.root),
                "TMPDIR": str(self.root),
                "FAIL": fail,
                "MEMOIRE": "0",
                "SERIE": "autre",
            },
            text=True,
            capture_output=True,
            timeout=15,
            check=False,
        )

    def test_parcours_complet_et_nom_deja_utilise(self):
        result = self.launch()
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual((self.out / "audio.pcm").read_text(), "pcm\n")
        calls = (self.root / "calls").read_text()
        self.assertEqual(calls.count("toucher Démarrer"), 1)
        self.assertEqual(calls.count("toucher Arrêter"), 1)
        self.assertIn("sox -q", calls)
        self.assertIn("pkg=fr.ouidire.natif ", (self.out / "2-absence-notification-dumpsys.txt").read_text())
        self.assertNotIn("ui autre", (self.root / "calls").read_text())
        self.assertEqual((self.root / "input").read_text().strip(), "initial")
        self.assertNotEqual(self.launch().returncode, 0)
        self.assertNotIn(
            "texte étranger", "".join(f.read_text() for f in self.out.glob("*.txt"))
        )

    def test_cas_inconnu(self):
        self.assertNotEqual(self.launch(mode="inconnu").returncode, 0)
        self.assertFalse((self.root / "calls").read_text())

    def test_verrou_existant_preserve_sans_changement_de_micro(self):
        self.lock.mkdir()
        self.assertNotEqual(self.launch().returncode, 0)
        self.assertTrue(self.lock.is_dir())
        self.assertNotIn("hostmic", (self.root / "calls").read_text())
        self.assertEqual((self.root / "input").read_text(), "initial")

    def test_volet_ouvert_sans_contenu_etranger(self):
        result = self.launch(mode="b1")
        self.assertEqual(result.returncode, 0, result.stderr)
        calls = (self.root / "calls").read_text()
        self.assertIn("expand-notifications", calls)
        self.assertIn("statusbar collapse", calls)
        proof = (self.out / "2-absence-notification-dumpsys.txt").read_text()
        self.assertIn("pkg=fr.ouidire.natif ", proof)
        self.assertNotIn("pkg=tiers", proof)
        self.assertEqual(
            [p.name for p in self.out.iterdir() if b"NOTIFICATION_TIERS" in p.read_bytes()],
            [],
        )

    def test_entree_reelle_protegee_si_le_micro_virtuel_reste_actif(self):
        result = self.launch("off")
        self.assertNotEqual(result.returncode, 0)
        self.assertEqual((self.root / "input").read_text().strip(), "BlackHole 2ch")
        self.assertIn("BlackHole", result.stderr)
        self.assertFalse(self.lock.exists())

    def test_sonde_avec_verrou(self):
        self.lock.mkdir()
        self.assertNotEqual(self.launch(mode="sonde").returncode, 0)
        self.assertNotIn("hostmicon", (self.root / "calls").read_text())

    def test_sonde(self):
        result = self.launch(mode="sonde")
        self.assertEqual(result.returncode, 0, result.stderr)
        calls = (self.root / "calls").read_text()
        self.assertIn("trim 0 8", calls)
        self.assertIn("hostmicoff", calls.split("hostmicon")[-1])
        self.assertIn("file_videe", result.stdout)
        self.assertEqual((self.root / "input").read_text().strip(), "initial")
        self.assertFalse(self.lock.exists())

    def test_sonde_si_lecture_impossible(self):
        result = self.launch("sox", mode="sonde")
        self.assertNotEqual(result.returncode, 0)
        calls = (self.root / "calls").read_text()
        self.assertIn("ui emulator-5556 toucher Arrêter", calls)
        self.assertIn("hostmicoff", calls.split("hostmicon")[-1])
        self.assertNotIn("file_videe", result.stdout)
        self.assertFalse(self.lock.exists())

    def test_asr(self):
        for fault in ["push", "cp"]:
            with self.subTest(panne=fault):
                result = self.launch(fault, mode="asr")
                self.assertNotIn("instrument -w", (self.root / "calls").read_text())
                self.assertNotEqual(result.returncode, 0)
        result = self.launch(mode="asr")
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn("verdict=PASSED", result.stdout)

    def test_pannes(self):
        for fault in ["pointer", "audio", "logcat", "sox", "stop", "restore", "incomplet", "pid", "capture"]:
            with self.subTest(panne=fault):
                if self.out.exists():
                    self.out.rename(self.root / ("sortie-" + fault))
                (self.root / "calls").write_text("")
                result = self.launch(fault)
                self.assertNotEqual(result.returncode, 0, result.stdout)
                self.assertIn("Arrêter", (self.root / "calls").read_text())
                self.assertFalse(self.lock.exists())
                if fault == "logcat":
                    self.assertFalse((self.out / "logcat-hal.txt").exists())
