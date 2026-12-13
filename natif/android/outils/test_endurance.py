"""Vérification de la mesure répétée, y compris les preuves absentes."""

import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import essai_endurance
from endurance import summarize, zero_runs


class Endurance(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.folder = Path(temp.name)
        self.log = self.folder / "deroule.txt"
        self.log.write_text(
            "pid 42\nparole epoch_ms 100000\ndepart epoch_ms 115000\n"
            "releve 1 157000 2 42 IDLE\nreleve 2 203000 3 42 IDLE\n"
            "lecture du disque avant retour 204000\nveille avant retour IDLE\nretour epoch_ms 205000\n"
            "injection 0\npid avant l'arrêt 42\n"
        )
        self.journal = self.folder / "journal.jsonl"
        self.journal.write_text(
            "".join(
                json.dumps(
                    {"s": i, "t": 101000 + i * 1000, "zeros": 0, "muet_systeme": False}
                )
                + "\n"
                for i in range(120)
            )
            + '{"evt":"file_videe","complet":true}\n'
        )
        lines = [
            json.dumps(
                {
                    "debut_s": i,
                    "fin_s": i + 1,
                    "t": 101500 + i * 1000,
                    "texte": text,
                    "delai_s": 0.5,
                    "pid": 42,
                }
            )
            + "\n"
            for i, text in [
                (18, "Repère 4. La bibliothèque ferme à dix-huit heures trente."),
                (22, "Repère 4. Bibliothèque trente."),
                (79, "Repère 4. La bibliothèque ferme à dix-huit heures trente."),
                (115, "Repère 10. La réunion en"),
            ]
        ]
        self.snapshot = self.folder / "avant-retour.jsonl"
        (self.folder / "segments.jsonl").write_text("".join(lines))
        self.snapshot.write_text("".join(lines[:3]))
        for i in [1, 2]:
            (self.folder / f"minute-{i:02}.jsonl").write_text("".join(lines[: i + 1]))

    def test_un_repere_par_minute_meme_si_repete(self):
        report = summarize(self.folder, 2)
        self.assertEqual(report["mots_cles"], 3)
        self.assertEqual(report["relus_avant_retour"], 2)
        self.assertEqual(report["attendus"], 20)
        self.assertEqual(report["minutes"][1]["fins_a_verifier"], [10])
        self.assertEqual(report["minutes"][0]["relus"], [4])
        self.assertFalse(report["continuite_verifiee"])

    def test_pas_de_preuve_avec_le_seul_texte_final(self):
        self.snapshot.unlink()
        self.assertIsNone(summarize(self.folder, 2)["relus_avant_retour"])

    def test_releve_tardif_ou_divergent(self):
        self.log.write_text(self.log.read_text().replace("157000", "207000"))
        (self.folder / "minute-02.jsonl").write_text("autre séance\n")
        self.assertEqual(
            [m["relus"] for m in summarize(self.folder, 2)["minutes"]], [None, None]
        )

    def test_zeros_distincts_des_trous_de_journal(self):
        rows = [
            {"s": n, "zeros": v} for n, v in [(0, 1), (1, 1), (3, 1), (4, 0.5), (5, 1)]
        ]
        self.assertEqual(zero_runs(rows), [[0, 2], [3, 4], [5, 6]])

    def test_capture_tronquee(self):
        self.journal.write_text(self.journal.read_text().splitlines()[0] + "\n")
        report = summarize(self.folder, 2)
        self.assertFalse(report["journal_complet"])
        self.assertFalse(report["file_videe"])
        self.journal.write_text("")
        self.assertFalse(summarize(self.folder, 2)["continuite_verifiee"])

    def test_refus_si_une_prise_est_en_cours(self):
        with (
            patch.object(
                essai_endurance, "adb", return_value=b"oui-dire-natif\n"
            ) as adb,
            patch.object(
                essai_endurance,
                "shell",
                side_effect=["ACTIVE", "isForeground=true", "isForeground=true"],
            ),
            self.assertRaises(RuntimeError),
        ):
            essai_endurance.run(self.folder, 1, b"")
        adb.assert_called_once_with("emu", "avd", "name")

    def test_aucune_lecture_des_prises_precedentes(self):
        previous = "20261213-121212"

        def fake_shell(*args):
            if "deep" in args:
                return "ACTIVE"
            if "files/seances/derniere.txt" in args:
                return previous
            return ""

        with (
            patch.object(essai_endurance, "shell", side_effect=fake_shell),
            patch.object(essai_endurance, "tap"),
            patch.object(essai_endurance.time, "sleep"),
            patch.object(
                essai_endurance, "adb", return_value=b"oui-dire-natif\n"
            ) as adb,
            self.assertRaises(RuntimeError),
        ):
            essai_endurance.run(self.folder, 1, b"")
        self.assertNotIn(previous, str(adb.call_args_list))
        self.assertFalse((self.folder / "audio.pcm").exists())

    def test_continuite_complete_puis_perte_de_preuve(self):
        sentences = Path(__file__).with_name("reperes.txt").read_text().splitlines()
        lines = []
        for i in range(20):
            start = i * 6
            lines.append(
                json.dumps(
                    {
                        "debut_s": start,
                        "fin_s": start + 3,
                        "t": 103500 + start * 1000,
                        "texte": sentences[i % 10],
                        "delai_s": 0.5,
                        "pid": 42,
                    }
                )
                + "\n"
            )
        (self.folder / "segments.jsonl").write_text("".join(lines))
        (self.folder / "minute-01.jsonl").write_text("".join(lines[:9]))
        (self.folder / "minute-02.jsonl").write_text("".join(lines[:17]))
        self.snapshot.write_text("".join(lines[:17]))
        self.log.write_text(
            self.log.read_text()
            .replace("157000 2", "157000 9")
            .replace("203000 3", "203000 17")
        )
        self.assertTrue(summarize(self.folder, 2)["continuite_verifiee"])
        self.log.write_text(
            self.log.read_text().replace("retour IDLE", "retour ACTIVE")
        )
        self.assertFalse(summarize(self.folder, 2)["continuite_verifiee"])
        self.log.write_text(
            self.log.read_text().replace("retour ACTIVE", "retour IDLE")
        )
        original = self.journal.read_text()
        self.journal.write_text(original.replace('"zeros": 0', '"zeros": 1', 1))
        self.assertFalse(summarize(self.folder, 2)["continuite_verifiee"])
        self.journal.write_text(original)
        self.log.write_text(self.log.read_text().replace("injection 0", "injection 1"))
        self.assertFalse(summarize(self.folder, 2)["continuite_verifiee"])
        self.log.write_text(self.log.read_text().replace("injection 1", "injection 0"))
        self.snapshot.write_text("".join(lines[:16]))
        self.assertFalse(summarize(self.folder, 2)["continuite_verifiee"])
        self.snapshot.write_text("".join(lines[:17]))
        (self.folder / "minute-01.jsonl").unlink()
        self.assertFalse(summarize(self.folder, 2)["continuite_verifiee"])
