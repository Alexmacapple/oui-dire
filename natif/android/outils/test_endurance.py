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
            if "files/seances/derniere.txt" in str(args):
                return previous
            return ""

        with (
            patch.object(essai_endurance, "shell", side_effect=fake_shell) as shell,
            patch.object(essai_endurance, "tap"),
            patch.object(essai_endurance.time, "sleep"),
            patch.object(
                essai_endurance, "adb", return_value=b"oui-dire-natif\n"
            ) as adb,
            self.assertRaises(RuntimeError),
        ):
            essai_endurance.run(self.folder, 1, b"")
        self.assertNotIn(previous, str(adb.call_args_list) + str(shell.call_args_list))
        self.assertFalse((self.folder / "audio.pcm").exists())

    def complete_report(self):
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
        return lines

    def test_continuite_complete_puis_perte_de_preuve(self):
        lines = self.complete_report()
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

    def test_une_panne_adb_ne_donne_pas_acces_a_la_prise_precedente(self):
        old = "20261213-121212"

        def command(*args):
            if "deep" in args:
                return "ACTIVE"
            if "pidof" in args:
                return "42"
            if "services" in args or "am" in args:
                return ""
            if "ls" in args:
                return "seances"
            if not getattr(command, "failed", False):
                command.failed = True
                raise essai_endurance.subprocess.CalledProcessError(1, ["adb"])
            return old

        def device(*args, **kwargs):
            if "exec-out" in args:
                return b'{"evt":"arret"}\n{"evt":"file_videe","complet":true}\n'
            return b"oui-dire-natif\n"

        with (
            patch.object(essai_endurance, "shell", side_effect=command),
            patch.object(essai_endurance, "tap") as tap,
            patch.object(essai_endurance.time, "sleep"),
            patch.object(essai_endurance, "adb", side_effect=device) as adb,
            self.assertRaises(
                (essai_endurance.subprocess.CalledProcessError, RuntimeError)
            ),
        ):
            essai_endurance.run(self.folder, 1, b"")
        self.assertNotIn(old, str(adb.call_args_list))
        self.assertFalse((self.folder / "audio.pcm").exists())
        tap.assert_not_called()

    def test_une_minute_ne_valide_pas_une_prise_de_deux_minutes(self):
        self.complete_report()
        self.assertTrue(summarize(self.folder, 2)["continuite_verifiee"])
        self.assertFalse(summarize(self.folder, 1)["continuite_verifiee"])

    def test_une_ligne_vide_ne_remplace_pas_un_repere(self):
        lines = self.complete_report()
        (self.folder / "segments.jsonl").write_text("\n" + "".join(lines))
        (self.folder / "minute-01.jsonl").write_text("\n" + "".join(lines[:8]))
        report = summarize(self.folder, 2)
        self.assertNotIn(9, report["minutes"][0]["relus"])

    def test_journal_discontinu_ou_incomplet(self):
        self.complete_report()
        original = self.journal.read_text()
        for old, new in [
            ('"t": 110000', '"t": 119000'),
            ('"muet_systeme": false', '"muet_systeme": null'),
            ('"complet":true', '"complet":true,"arriere_depuis_s":40'),
        ]:
            with self.subTest(champ=old):
                self.journal.write_text(original.replace(old, new, 1))
                self.assertFalse(summarize(self.folder, 2)["continuite_verifiee"])

    def test_repere_entame_avant_la_veille(self):
        lines = self.complete_report()
        item = json.loads(lines[3])
        item["debut_s"] = 14
        lines[3] = json.dumps(item) + "\n"
        for name, count in [
            ("segments", 20),
            ("minute-01", 9),
            ("minute-02", 17),
            ("avant-retour", 17),
        ]:
            (self.folder / f"{name}.jsonl").write_text("".join(lines[:count]))
        self.assertFalse(summarize(self.folder, 2)["continuite_verifiee"])

    def test_premiere_prise_et_prise_suivante(self):
        for previous in ["initial", "20261212-131415"]:
            with self.subTest(previous=previous):
                current = "20261213-121212" if previous == "initial" else "20261213-121212-1"
                identifiers = iter([previous, current])

                def device(*args, identifiers=identifiers):
                    if "deep" in args:
                        return "ACTIVE"
                    if "pidof" in args:
                        return "42"
                    if "derniere.txt" in str(args):
                        return next(identifiers)
                    return ""

                def read(session, name, current=current):
                    self.assertEqual(session, current)
                    return {
                        "journal.jsonl": b'{"evt":"moteur_pret"}\n{"rms":0.1}\n{"evt":"file_videe","complet":true}\n',
                        "audio.pcm": b"son",
                        "segments.jsonl": b"{}\n",
                    }[name]

                with (
                    patch.object(essai_endurance, "shell", side_effect=device),
                    patch.object(essai_endurance, "tap") as tap,
                    patch.object(essai_endurance, "read_session", side_effect=read),
                    patch.object(
                        essai_endurance, "adb", return_value=b"oui-dire-natif\n"
                    ),
                    patch.object(essai_endurance.subprocess, "Popen") as process,
                    patch.object(essai_endurance.time, "sleep"),
                    patch("builtins.print"),
                ):
                    process.return_value.poll.return_value = None
                    process.return_value.wait.return_value = 0
                    essai_endurance.run(self.folder, 1, b"")
                self.assertEqual((self.folder / "audio.pcm").read_bytes(), b"son")
                self.assertEqual(
                    [call.args[0] for call in tap.call_args_list],
                    [
                        "Démarrer l.enregistrement",
                        "Arrêter l.enregistrement",
                    ],
                )

    def test_pas_de_collecte_avant_vidage(self):
        with (
            patch.object(essai_endurance, "tap"),
            patch.object(
                essai_endurance, "read_session", return_value=b'{"evt":"arret"}\n'
            ),
            patch.object(essai_endurance.time, "sleep"),
            self.assertRaisesRegex(RuntimeError, "inachevée"),
        ):
            essai_endurance.stop_and_collect(self.folder, "20261213-121212")
        self.assertFalse((self.folder / "audio.pcm").exists())

    def test_vidage_a_la_derniere_seconde(self):
        journals = iter([b'{"evt":"arret"}\n'] * 120 + [b'{"evt":"file_videe","complet":true}\n'])

        def read(session, name):
            return next(journals) if name == "journal.jsonl" else b"preuve"

        with (
            patch.object(essai_endurance, "tap"),
            patch.object(essai_endurance, "read_session", side_effect=read),
            patch.object(essai_endurance.time, "sleep") as sleep,
        ):
            essai_endurance.stop_and_collect(self.folder, "20261213-121212-1")
        self.assertEqual(sleep.call_count, 120)
        self.assertEqual((self.folder / "audio.pcm").read_bytes(), b"preuve")

    def test_fin_incomplete(self):
        with (
            patch.object(essai_endurance, "tap"),
            patch.object(
                essai_endurance, "read_session",
                return_value=b'{"evt":"file_videe","complet":false}\n',
            ),
            self.assertRaisesRegex(RuntimeError, "inachevée"),
        ):
            essai_endurance.stop_and_collect(self.folder, "20261213-121212")
        self.assertFalse((self.folder / "audio.pcm").exists())

    def test_derniere_ligne_partielle(self):
        self.assertEqual(essai_endurance.complete_rows(b'{"s":1}\n{"s":2'), [{"s": 1}])

    def test_remise_en_etat_meme_si_la_sortie_de_veille_echoue(self):
        with (
            patch.object(
                essai_endurance,
                "shell",
                side_effect=[RuntimeError("veille"), "", "", "", ""],
            ) as shell,
            self.assertRaisesRegex(RuntimeError, "veille"),
        ):
            essai_endurance.wake()
        self.assertIn(
            ("dumpsys", "battery", "reset"),
            [call.args for call in shell.call_args_list],
        )
        self.assertIn(
            ("input", "keyevent", "KEYCODE_WAKEUP"),
            [call.args for call in shell.call_args_list],
        )

    def test_arret_sans_lire_si_la_prise_demarre_sans_identifiant(self):
        with (
            patch.object(essai_endurance, "shell", return_value="isForeground=true"),
            patch.object(essai_endurance, "tap") as tap,
            patch.object(essai_endurance, "read_session") as read,
        ):
            essai_endurance.stop_and_collect(self.folder, None)
        tap.assert_called_once_with("Arrêter l.enregistrement")
        read.assert_not_called()
