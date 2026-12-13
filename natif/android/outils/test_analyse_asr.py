"""Contrôles du relevé de transcription lu avant le retour au premier plan."""

import json
import tempfile
import unittest
from pathlib import Path

from analyse_asr import analyser, percentile95


class MesureDirect(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.root = Path(folder.name)
        self.log = self.root / "deroule.txt"
        self.log.write_text(
            "parole epoch_ms 1000\ndepart epoch_ms 3000\n"
            "lecture du disque avant retour 6000\nretour epoch_ms 7000\n"
        )
        (self.root / "journal.jsonl").write_text(
            '{"s": 0, "t": 2000}\n{"s": 1, "t": 3000}\n'
        )
        self.file = self.root / "segments.jsonl"
        self.snapshot = self.root / "avant-retour.jsonl"
        self.lines = [
            json.dumps(
                {
                    "t": t,
                    "debut_s": i,
                    "fin_s": i + 0.5,
                    "texte": f"Repère {i}",
                    "pid": 1,
                    "rapport": 0.1,
                    "delai_s": i / 10,
                }
            )
            + "\n"
            for i, t in [(1, 2000), (3, 4400), (4, 5700), (5, 7000)]
        ]
        self.file.write_text("".join(self.lines))

    def test_lecture_partielle_ne_credite_ni_le_debut_ni_les_ajouts(self):
        self.snapshot.write_text("".join(self.lines[:2]) + self.lines[2][:20])
        result = analyser(self.root)
        self.assertEqual(result["enonces_ecrits_pendant_absence"], 2)
        self.assertEqual(result["enonces_relus_pendant_absence"], 1)
        self.assertTrue(result["reperes"][2]["relu_pendant_absence"])
        self.assertFalse(result["reperes"][3]["relu_pendant_absence"])
        self.assertIsNone(result["lignes_hal_io_error"])
        self.assertEqual(result["delai_p95_absence_s"], 0.4)
        self.assertEqual(result["delai_p95_s"], 0.5)

    def test_releve_vide_distinct_de_la_mesure_absente(self):
        self.assertIsNone(analyser(self.root)["enonces_relus_pendant_absence"])
        self.assertIsNone(analyser(self.root)["reperes"][2]["relu_pendant_absence"])
        self.snapshot.write_text("")
        self.assertEqual(analyser(self.root)["enonces_relus_pendant_absence"], 0)

    def test_releve_complet_et_journal_sans_erreur(self):
        self.snapshot.write_text("".join(self.lines[:3]))
        (self.root / "logcat-hal.txt").write_text("")
        result = analyser(self.root)
        self.assertEqual(result["enonces_relus_pendant_absence"], 2)
        self.assertEqual(result["lignes_hal_io_error"], 0)
        self.assertFalse(result["reperes"][0]["relu_pendant_absence"])
        self.assertTrue(result["reperes"][3]["relu_pendant_absence"])
        self.assertFalse(result["reperes"][4]["ecrit_pendant_absence"])

    def test_releve_tardif_ou_divergent_ne_prouve_rien(self):
        self.snapshot.write_text(self.lines[1])
        self.assertIsNone(analyser(self.root)["enonces_relus_pendant_absence"])
        self.snapshot.write_text("".join(self.lines[:2]))
        self.log.write_text(self.log.read_text().replace("6000", "7001"))
        self.assertIsNone(analyser(self.root)["enonces_relus_pendant_absence"])

    def test_centile_au_rang_superieur_sans_interpolation(self):
        self.assertIsNone(percentile95([]))
        self.assertEqual(percentile95([0.75]), 0.75)
        self.assertEqual(percentile95(list(range(20, 0, -1))), 19)

    def test_mot_cle_present_mais_fin_de_phrase_a_verifier(self):
        segment = json.loads(self.lines[0])
        segment["texte"] = "Repère dix. La réunion en"
        self.file.write_text(json.dumps(segment) + "\n")
        result = analyser(self.root)
        self.assertEqual(result["reperes_par_phrase"], [10])
        self.assertEqual(result["fins_a_verifier"], [10])
        segment["texte"] = (
            "Repère 10. La réunion se termine par un café sur la terrasse."
        )
        self.file.write_text(json.dumps(segment) + "\n")
        self.assertEqual(analyser(self.root)["fins_a_verifier"], [])

    def test_mot_entier_et_fin_dans_la_meme_phrase(self):
        data = json.loads(self.lines[0])
        data["texte"] = (
            "La réunionnaire attend le facteur. Repère deux. Bienvenue à la mairie."
        )
        self.file.write_text(json.dumps(data) + "\n")
        result = analyser(self.root)
        self.assertEqual(result["reperes_par_phrase"], [1])
        self.assertEqual(result["fins_a_verifier"], [1])

    def test_la_phrase_prime_sur_le_numero_isole(self):
        data = json.loads(self.lines[3])
        data["texte"] = "Le boulanger vend des croissants aux amandes le mardi."
        self.file.write_text(self.lines[1] + json.dumps(data) + "\n")
        self.snapshot.write_text(self.lines[1])
        self.assertFalse(analyser(self.root)["reperes"][2]["relu_pendant_absence"])

    def test_horloge_sans_seconde(self):
        (self.root / "journal.jsonl").write_text("")
        self.assertIsNone(analyser(self.root)["reperes"][0]["dit_pendant_absence"])

    def test_absence_du_retour_explicite(self):
        self.log.write_text("depart epoch_ms 1000\n")
        with self.assertRaisesRegex(ValueError, "retour"):
            analyser(self.root)
