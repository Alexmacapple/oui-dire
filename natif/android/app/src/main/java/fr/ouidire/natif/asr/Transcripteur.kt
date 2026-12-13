package fr.ouidire.natif.asr

import ai.onnxruntime.OnnxTensor
import ai.onnxruntime.OrtEnvironment
import ai.onnxruntime.OrtLoggingLevel
import ai.onnxruntime.OrtSession
import android.os.SystemClock
import org.json.JSONObject
import java.io.File
import java.nio.FloatBuffer
import java.nio.IntBuffer
import java.nio.LongBuffer
import java.security.MessageDigest

/**
 * Cohere Transcribe 2 Nano sur ONNX Runtime Android (CPU), portage de transcribeChunk de src/engine/asr.ts
 * sans horodatage des mots. Un seul fil doit l'appeler à la fois (le service lui en dédie un).
 */
class Transcripteur private constructor(
    private val env: OrtEnvironment,
    private val encodeur: OrtSession,
    private val decodeur: OrtSession,
    private val traits: Traits,
    val jetons: Jetons,
    val fils: Int,
) : AutoCloseable {

    companion object {
        private const val DEBUT_DECODEUR = 13764 // « ▁ »
        private const val EOS = 3
        private const val LONGUEUR_MAX = 512
        private const val COUCHES = 4
        private const val TETES_KV = 4
        private const val DIM_TETE = 128
        /** Fichiers utiles à la transcription ; align.onnx (horodatage des mots) n'est pas chargé. */
        val FICHIERS = listOf("encoder.onnx", "encoder.onnx.data", "decoder.onnx", "decoder.onnx.data")

        /**
         * Contrôle chaque fichier du modèle contre le manifeste (taille et sha256), puis crée les sessions.
         * [journal] reçoit les étapes et leurs durées.
         */
        fun charger(
            dossier: File, manifeste: String, filtresMel: ByteArray, tokenizer: String,
            fils: Int, journal: (String, Map<String, Any>) -> Unit,
        ): Transcripteur {
            val fichiers = JSONObject(manifeste).getJSONObject("files")
            var t0 = SystemClock.elapsedRealtime()
            for (nom in FICHIERS) {
                val f = File(dossier, nom)
                val attendu = fichiers.getJSONObject(nom)
                require(f.isFile) { "fichier du modèle absent : $f" }
                require(f.length() == attendu.getLong("size")) { "$nom : taille ${f.length()} au lieu de ${attendu.getLong("size")}" }
                val h = sha256(f)
                require(h == attendu.getString("sha256")) { "$nom : sha256 $h différent du manifeste" }
            }
            journal("modele_verifie", mapOf("ms" to SystemClock.elapsedRealtime() - t0, "fichiers" to FICHIERS.size))

            t0 = SystemClock.elapsedRealtime()
            val env = OrtEnvironment.getEnvironment()
            val options = OrtSession.SessionOptions().apply {
                setIntraOpNumThreads(fils)
                setOptimizationLevel(OrtSession.SessionOptions.OptLevel.ALL_OPT)
                // erreurs seulement : les graphes portent des avertissements sans conséquence
                setSessionLogLevel(OrtLoggingLevel.ORT_LOGGING_LEVEL_ERROR)
            }
            // Les poids externes (<nom>.data) sont trouvés par ONNX Runtime à côté du graphe.
            val enc = env.createSession(File(dossier, "encoder.onnx").path, options)
            val dec = env.createSession(File(dossier, "decoder.onnx").path, options)
            options.close()
            journal("sessions_creees", mapOf("ms" to SystemClock.elapsedRealtime() - t0, "fils" to fils, "ort" to OrtEnvironment.getEnvironment().version))
            return Transcripteur(env, enc, dec, Traits(Traits.lireFiltres(filtresMel)), Jetons(tokenizer), fils)
        }

        private fun sha256(f: File): String {
            val md = MessageDigest.getInstance("SHA-256")
            val tampon = ByteArray(1 shl 20)
            f.inputStream().use { e -> while (true) { val n = e.read(tampon); if (n < 0) break; md.update(tampon, 0, n) } }
            return md.digest().joinToString("") { "%02x".format(it) }
        }

        private const val MORCEAU_S = 35
        private const val RECOUVREMENT_S = 5
        private const val FEN_ENERGIE = 1600

        /** Coupe un audio long à la fenêtre de 0,1 s la plus calme des 5 dernières secondes de chaque morceau de 35 s (asr.ts:73-96). */
        fun decouper(audio: FloatArray): List<Pair<Int, FloatArray>> {
            val taille = MORCEAU_S * Traits.TAUX
            val ctx = RECOUVREMENT_S * Traits.TAUX
            if (audio.size <= (MORCEAU_S - RECOUVREMENT_S) * Traits.TAUX) return listOf(0 to audio)
            val morceaux = mutableListOf<Pair<Int, Int>>()
            var idx = 0
            while (idx < audio.size) {
                if (idx + taille >= audio.size) { morceaux += idx to audio.size; break }
                val s = maxOf(idx, idx + taille - ctx)
                val e = minOf(idx + taille, audio.size)
                var coupe = (s + e) / 2
                if (e - s > FEN_ENERGIE) {
                    var mieux = Double.POSITIVE_INFINITY
                    var i = s
                    while (i < e - FEN_ENERGIE) {
                        var en = 0.0
                        for (j in i until i + FEN_ENERGIE) en += audio[j].toDouble() * audio[j]
                        if (en < mieux) { mieux = en; coupe = i }
                        i += FEN_ENERGIE
                    }
                }
                coupe = maxOf(idx + 1, minOf(coupe, audio.size))
                morceaux += idx to coupe
                idx = coupe
            }
            return morceaux.map { (a, b) -> a to audio.copyOfRange(a, b) }
        }
    }

    class Resultat(
        val texte: String,
        val langue: String?,
        val jetons: Int,
        val msTraits: Long,
        val msEncodeur: Long,
        val msDecodeur: Long,
    ) {
        val msTotal get() = msTraits + msEncodeur + msDecodeur
    }

    private fun invite(langue: String?): List<Int> = buildList {
        add(DEBUT_DECODEUR)
        add(jetons.id("<|startofcontext|>"))
        add(jetons.id("<|startoftranscript|>"))
        add(jetons.id("<|pnc|>"))
        add(jetons.id("<|verbatim|>"))
        if (langue != null) add(jetons.id("<|$langue|>"))
    }

    private fun vide() = OnnxTensor.createTensor(env, FloatBuffer.allocate(0), longArrayOf(1, TETES_KV.toLong(), 0, DIM_TETE.toLong()))

    /** Transcrit un morceau de 35 s au plus (16 kHz mono). */
    fun transcrireMorceau(audio: FloatArray, langue: String? = "fr"): Resultat {
        var t0 = SystemClock.elapsedRealtime()
        val r = traits.logMel(audio)
        val msTraits = SystemClock.elapsedRealtime() - t0

        t0 = SystemClock.elapsedRealtime()
        val sortie = ArrayList<Int>()
        val invite = invite(langue)
        val msEncodeur: Long
        OnnxTensor.createTensor(env, FloatBuffer.wrap(r.donnees), longArrayOf(1, r.trames.toLong(), Traits.N_MELS.toLong())).use { feats ->
            encodeur.run(mapOf("features" to feats), setOf("cross_k", "cross_v")).use { enc ->
                msEncodeur = SystemClock.elapsedRealtime() - t0
                t0 = SystemClock.elapsedRealtime()
                val crossK = enc.get("cross_k").get() as OnnxTensor
                val crossV = enc.get("cross_v").get() as OnnxTensor
                // Cache par couche : vide au départ, puis les present_* d'un pas deviennent les past_* du suivant.
                // Le résultat du pas précédent reste ouvert tant que ses tenseurs servent, puis il est fermé.
                val vides = List(2 * COUCHES) { vide() }
                var cache: Map<String, OnnxTensor> = (0 until COUCHES).flatMap { i ->
                    listOf("past_k_$i" to vides[2 * i], "past_v_$i" to vides[2 * i + 1])
                }.toMap()
                var precedent: OrtSession.Result? = null
                var ids = invite
                var passe = 0
                try {
                    while (invite.size + sortie.size < LONGUEUR_MAX) {
                        val entree = OnnxTensor.createTensor(env, LongBuffer.wrap(ids.map { it.toLong() }.toLongArray()), longArrayOf(1, ids.size.toLong()))
                        val seqlens = OnnxTensor.createTensor(env, IntBuffer.wrap(intArrayOf(passe + ids.size - 1)), longArrayOf(1))
                        val total = OnnxTensor.createTensor(env, IntBuffer.wrap(intArrayOf(passe + ids.size)), longArrayOf())
                        val res = try {
                            decodeur.run(cache + mapOf("input_ids" to entree, "cross_k" to crossK, "cross_v" to crossV, "seqlens_k" to seqlens, "total_seq_len" to total))
                        } finally {
                            entree.close(); seqlens.close(); total.close()
                        }
                        passe += ids.size
                        precedent?.close()
                        precedent = res
                        cache = cache.keys.associateWith { res.get(it.replace("past", "present")).get() as OnnxTensor }
                        val logits = (res.get("logits").get() as OnnxTensor).floatBuffer
                        var meilleur = 0
                        var max = logits.get(0)
                        for (i in 1 until logits.capacity()) { val v = logits.get(i); if (v > max) { max = v; meilleur = i } }
                        if (meilleur == EOS) break
                        sortie += meilleur
                        ids = listOf(meilleur)
                    }
                } finally {
                    precedent?.close()
                    vides.forEach { it.close() }
                }
            }
        }
        val msDecodeur = SystemClock.elapsedRealtime() - t0
        val (entendue, utiles) = if (langue != null) null to sortie else jetons.entendue(sortie)
        return Resultat(jetons.decoder(utiles).trim(), langue ?: entendue, sortie.size, msTraits, msEncodeur, msDecodeur)
    }

    /** Transcrit un audio de toute longueur, morceau par morceau ; rend le texte joint par des espaces. */
    fun transcrire(audio: FloatArray, langue: String? = "fr"): String =
        decouper(audio).joinToString(" ") { (_, a) -> transcrireMorceau(a, langue).texte }.trim()

    override fun close() {
        encodeur.close(); decodeur.close()
    }
}
