package fr.ouidire.natif

import android.app.Activity
import android.app.Instrumentation
import android.os.Bundle
import android.util.Log
import fr.ouidire.natif.asr.Transcripteur
import org.json.JSONObject
import java.io.File
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.text.Normalizer

/**
 * Essai instrumenté sur l'appareil (variante debug), sans bibliothèque de test :
 *   adb shell am instrument -w fr.ouidire.natif/.EssaiTranscription
 * Prérequis (outils/essai-asr.sh) : le modèle dans files/models/nano-q4, les WAV et references.json
 * dans files/essais-asr. Vérifie que fr-courte.wav donne exactement la phrase de référence et que chaque
 * fixture a un WER d'au plus 15 % (le seuil de la web app). Verdict dans la clé « verdict ».
 */
class EssaiTranscription : Instrumentation() {

    companion object {
        private const val TAG = "OuiDireEssai"
        const val WER_MAX = 0.15
        const val ATTENDU_COURTE = "La principale religion en Moldavie est le christianisme orthodoxe."

        /** Mots normalisés comme tests/support/wer.ts : NFKC, minuscules, sans ponctuation. */
        fun mots(t: String): List<String> =
            Normalizer.normalize(t, Normalizer.Form.NFKC).lowercase()
                .replace(Regex("[^\\p{L}\\p{N}]+"), " ").trim().split(" ").filter { it.isNotEmpty() }

        fun wer(reference: String, hypothese: String): Double {
            val a = mots(reference); val b = mots(hypothese)
            require(a.isNotEmpty())
            var prec = IntArray(b.size + 1) { it }
            for (i in 1..a.size) {
                val cour = IntArray(b.size + 1); cour[0] = i
                for (j in 1..b.size) {
                    cour[j] = minOf(prec[j - 1] + if (a[i - 1] == b[j - 1]) 0 else 1, prec[j] + 1, cour[j - 1] + 1)
                }
                prec = cour
            }
            return prec[b.size].toDouble() / a.size
        }

        fun lireWav(f: File): FloatArray {
            val o = f.readBytes()
            var i = 12
            while (String(o, i, 4, Charsets.US_ASCII) != "data") {
                i += 8 + ByteBuffer.wrap(o, i + 4, 4).order(ByteOrder.LITTLE_ENDIAN).int
            }
            val n = ByteBuffer.wrap(o, i + 4, 4).order(ByteOrder.LITTLE_ENDIAN).int / 2
            val b = ByteBuffer.wrap(o, i + 8, n * 2).order(ByteOrder.LITTLE_ENDIAN).asShortBuffer()
            return FloatArray(n) { b.get(it) / 32768f }
        }
    }

    override fun onCreate(arguments: Bundle?) {
        super.onCreate(arguments)
        start()
    }

    private fun etat(cle: String, valeur: String) {
        Log.i(TAG, "$cle : $valeur")
        sendStatus(0, Bundle().apply { putString(cle, valeur) })
    }

    override fun onStart() {
        super.onStart()
        val ctx = targetContext
        val resultat = Bundle()
        val echecs = mutableListOf<String>()
        try {
            val journal = StringBuilder()
            val t = Transcripteur.charger(
                File(ctx.filesDir, CaptureService.DOSSIER_MODELE),
                ctx.assets.open("model.json").use { String(it.readBytes()) },
                ctx.assets.open("mel_filters.bin").use { it.readBytes() },
                ctx.assets.open("tokenizer.json").use { String(it.readBytes()) },
                4,
            ) { nom, champs -> journal.append("$nom $champs; ") }
            etat("chargement", journal.toString())
            t.use {
                val dossier = File(ctx.filesDir, "essais-asr")
                val refs = JSONObject(File(dossier, "references.json").readText())

                // 1. Extrait de référence : texte exact.
                val courte = lireWav(File(dossier, "fr-courte.wav"))
                val r = t.transcrireMorceau(courte, CaptureService.LANGUE)
                val rapport = r.msTotal / 1000.0 / (courte.size / 16000.0)
                etat("fr-courte", "« ${r.texte} » (${r.jetons} jetons, traits ${r.msTraits} ms, encodeur ${r.msEncodeur} ms, décodeur ${r.msDecodeur} ms, rapport ${"%.3f".format(rapport)})")
                if (r.texte != ATTENDU_COURTE) echecs += "fr-courte : « ${r.texte} » au lieu de « $ATTENDU_COURTE »"

                // 2. Fixtures : WER d'au plus 15 %.
                for (nom in refs.keys().asSequence().sorted()) {
                    val audio = lireWav(File(dossier, nom))
                    val debut = System.nanoTime()
                    val texte = t.transcrire(audio, CaptureService.LANGUE)
                    val ms = (System.nanoTime() - debut) / 1_000_000
                    val taux = wer(refs.getJSONObject(nom).getString("text"), texte)
                    etat("wer $nom", "${"%.1f".format(taux * 100)} % en $ms ms ; texte : $texte")
                    if (taux > WER_MAX) echecs += "$nom : WER ${"%.1f".format(taux * 100)} % > 15 %"
                }
            }
        } catch (e: Throwable) {
            Log.e(TAG, "essai", e)
            echecs += "exception : $e"
        }
        val verdict = if (echecs.isEmpty()) "PASSED" else "FAILED : " + echecs.joinToString(" | ")
        Log.i(TAG, "verdict $verdict")
        resultat.putString("verdict", verdict)
        finish(if (echecs.isEmpty()) Activity.RESULT_OK else Activity.RESULT_CANCELED, resultat)
    }
}
