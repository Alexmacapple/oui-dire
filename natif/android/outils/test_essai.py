"""Parcours court avec émulateur, son et horloge simulés. Aucune commande hôte réelle."""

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
        runner = Path(__file__).with_name("essai.sh").read_text()
        # Isoler aussi le verrou historique quand ce test est rejoué avant correction.
        runner = "\n".join(
            'VERROU="$HOME/audio.lock"' if line.startswith("VERROU=") else line
            for line in runner.splitlines()
        )
        self.script = self.tools / "essai.sh"
        self.script.write_text(runner)
        self.install(
            "ui.sh",
            """
echo "ui $SERIE $*" >>"$HOME/calls"
case "$*" in
  textes) echo "Enregistrement en cours" ;;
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
        self.install("sox", 'test "$FAIL" != sox')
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
  *"activity services"*) echo ServiceRecord ;;
  *"if [ -d files/seances"*) echo initial ;;
  *"derniere.txt"*) [ "$FAIL" != pointer ] || exit 1; echo 20261213-100000 ;;
  *"journal.jsonl"*) echo '{"evt":"moteur_pret"}'; echo '{"evt":"file_videe","complet":true}' ;;
  *"audio.pcm"*) [ "$FAIL" != audio ] || exit 1; echo pcm ;;
  *"segments.jsonl"*) echo '{}' ;;
  *"logcat -b all -d"*) [ "$FAIL" != logcat ] || exit 1 ;;
  *"notification"*) echo "android.title=texte étranger" ;;
  *"pidof"*) echo 42 ;;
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
        return subprocess.run(
            ["bash", self.script, "test", mode, self.root / "fichier.wav"],
            env={
                "PATH": f"{self.root}:/usr/bin:/bin",
                "HOME": str(self.root),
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
        self.assertNotIn("ui autre", (self.root / "calls").read_text())
        self.assertEqual((self.root / "input").read_text().strip(), "initial")
        self.assertNotEqual(self.launch().returncode, 0)
        self.assertNotIn(
            "texte étranger", "".join(f.read_text() for f in self.out.glob("*.txt"))
        )

    def test_cas_inconnu(self):
        self.assertNotEqual(self.launch(mode="inconnu").returncode, 0)
        self.assertFalse((self.root / "calls").read_text())

    def test_pannes(self):
        for fault in ["pointer", "audio", "logcat", "sox", "stop", "restore"]:
            with self.subTest(panne=fault):
                if self.out.exists():
                    self.out.rename(self.root / ("sortie-" + fault))
                (self.root / "calls").write_text("")
                result = self.launch(fault)
                self.assertNotEqual(result.returncode, 0, result.stdout)
                self.assertIn("Arrêter", (self.root / "calls").read_text())
                self.assertFalse((self.root / "audio.lock").exists())
                if fault == "logcat":
                    self.assertFalse((self.out / "logcat-hal.txt").exists())
