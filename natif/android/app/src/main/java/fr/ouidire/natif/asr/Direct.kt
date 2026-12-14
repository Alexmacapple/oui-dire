package fr.ouidire.natif.asr

import java.util.concurrent.ExecutionException
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import java.util.concurrent.TimeoutException
import kotlin.math.ceil
import kotlin.math.roundToInt
import kotlin.math.sqrt

/**
 * Transcription en direct, portage de src/engine/live.ts (repris d'Earshot, Apache-2.0) avec les validations
 * définitives seulement, sans relectures provisoires. Une détection de parole par énergie découpe l'audio en
 * énoncés, validés après 1 s de silence ou coupés d'office à 20 s. Règles gardées de la web app : file bornée
 * à 120 s d'audio, délai moteur de 180 s, une seule relance ; au-delà, le reste devient de l'arriéré.
 *
 * [ingerer] est appelé par le fil de capture ; le moteur tourne dans un fil unique dédié, jamais sur le fil
 * principal. [surEnonce] et [surEvenement] sont appelés depuis le fil de la file.
 */
class Direct(
    private val moteur: (FloatArray) -> Transcripteur.Resultat,
    private val surEnonce: (Enonce) -> Unit,
    private val surEvenement: (String, Map<String, Any>) -> Unit,
    private val delaiMoteurMs: Long = DELAI_MOTEUR_MS,
) {
    companion object {
        const val TAUX = Traits.TAUX
        private const val TRAME = 480 // 30 ms
        private const val PREROLL = 17 // ~0,5 s gardée avant la parole
        private val FIN_SILENCE = (1.0 / 0.03).roundToInt()
        private val PAROLE_MIN = ceil(0.25 / 0.03).toInt()
        private const val ENONCE_MAX = 20 * TAUX
        private val RECHERCHE_COUPE = intArrayOf(5 * TAUX, 2 * TAUX)
        private const val HISTORIQUE_BRUIT = 100
        private const val RMS_MIN = 0.002
        const val FILE_MAX_S = 120
        const val DELAI_MOTEUR_MS = 180_000L

        private val finDePhrase = Regex("[.!?。！？][\"'”’)\\]]*$")
        fun termineUnePhrase(t: String) = finDePhrase.containsMatchIn(t.trim())
        private val majuscule = Regex("^(\\P{L}*)(\\p{Lu})(\\p{Ll})")
        fun sansMajuscule(t: String) = majuscule.replace(t) { m -> m.groupValues[1] + m.groupValues[2].lowercase() + m.groupValues[3] }

        private fun rms(x: FloatArray, a: Int = 0, b: Int = x.size): Double {
            var s = 0.0
            for (i in a until b) s += x[i].toDouble() * x[i]
            return sqrt(s / maxOf(1, b - a))
        }

        private fun concat(parts: List<FloatArray>): FloatArray {
            val out = FloatArray(parts.sumOf { it.size })
            var o = 0
            for (p in parts) { p.copyInto(out, o); o += p.size }
            return out
        }
    }

    /** Un énoncé validé, temps en secondes de séance ; [recu] : secondes d'audio reçues quand le texte est écrit. */
    class Enonce(val debut: Double, val fin: Double, val texte: String, val recu: Double, val resultat: Transcripteur.Resultat)

    private class Ouvert(val trames: MutableList<FloatArray>, val debut: Int, var parole: Int, var silence: Int)
    private class EnFile(val audio: FloatArray, val debut: Int, val force: Boolean)

    // État de la détection de parole : fil de capture seulement.
    private var reste = FloatArray(0)
    private val preroll = ArrayDeque<FloatArray>()
    private val bruit = ArrayDeque<Double>()
    private var ouvert: Ouvert? = null

    /** Échantillons reçus (lu par le fil de la file pour dater l'écriture). */
    @Volatile var total = 0L
        private set

    // File : partagée entre capture et moteur, gardée par `this`.
    private val file = ArrayDeque<EnFile>()
    private var enCours: EnFile? = null
    /** début (échantillons) du premier énoncé non transcrit en direct, ou null tant que le direct tient */
    @Volatile var echecDepuis: Long? = null
        private set
    private var arret = false
    private var continue_ = false

    private val moteurFil = Executors.newSingleThreadExecutor { Thread(it, "moteur-asr") }
    private val fileFil = Thread({ boucle() }, "file-asr").apply { start() }

    fun ingerer(pcm: FloatArray) {
        val data = if (reste.isEmpty()) pcm else concat(listOf(reste, pcm))
        var o = 0
        while (o + TRAME <= data.size) { trame(data.copyOfRange(o, o + TRAME)); o += TRAME }
        reste = data.copyOfRange(o, data.size)
        val s = ouvert
        if (s != null && s.trames.size * TRAME >= ENONCE_MAX) couperDOffice(s)
    }

    private fun trame(f: FloatArray) {
        val e = rms(f)
        bruit.addLast(e)
        if (bruit.size > HISTORIQUE_BRUIT) bruit.removeFirst()
        val plancher = bruit.sorted()[(bruit.size * 0.1).toInt()]
        val parole = e > maxOf(RMS_MIN, 3 * plancher)
        val pos = total.toInt()
        total += TRAME
        val s = ouvert
        if (s == null) {
            if (parole) {
                val trames = ArrayList(preroll).apply { add(f) }
                ouvert = Ouvert(trames, pos + TRAME - trames.size * TRAME, 1, 0)
                preroll.clear()
            } else {
                preroll.addLast(f)
                if (preroll.size > PREROLL) preroll.removeFirst()
            }
            return
        }
        s.trames.add(f)
        if (parole) { s.parole++; s.silence = 0 } else if (++s.silence >= FIN_SILENCE) finirEnonce()
    }

    private fun finirEnonce() {
        val s = ouvert ?: return
        ouvert = null
        if (s.parole >= PAROLE_MIN) mettreEnFile(EnFile(concat(s.trames), s.debut, false))
    }

    /** Énoncé trop long : valider jusqu'à la fenêtre de 0,1 s la plus calme entre 5 s et 2 s avant la fin. */
    private fun couperDOffice(s: Ouvert) {
        val audio = concat(s.trames)
        val fen = 1600
        var mieux = Double.POSITIVE_INFINITY
        var coupe = audio.size - RECHERCHE_COUPE[1]
        var i = audio.size - RECHERCHE_COUPE[0]
        while (i + fen <= audio.size - RECHERCHE_COUPE[1]) {
            val e = rms(audio, i, i + fen)
            if (e < mieux) { mieux = e; coupe = i + fen / 2 }
            i += 160
        }
        coupe = coupe / TRAME * TRAME
        mettreEnFile(EnFile(audio.copyOfRange(0, coupe), s.debut, true))
        val suite = s.trames.subList(coupe / TRAME, s.trames.size).toMutableList()
        ouvert = Ouvert(suite, s.debut + coupe, suite.size, 0)
    }

    private fun enAttente(): Long = (enCours?.audio?.size ?: 0).toLong() + file.sumOf { it.audio.size.toLong() }

    private fun mettreEnFile(u: EnFile) = synchronized(this) {
        if (echecDepuis != null) return
        file.addLast(u)
        if (enAttente() > FILE_MAX_S.toLong() * TAUX) {
            arriere((enCours ?: file.first()).debut.toLong())
            surEvenement("direct_arriere", mapOf("raison" to "plus de $FILE_MAX_S s de retard", "depuis_s" to echecDepuis!! / TAUX.toDouble()))
        }
        (this as Object).notifyAll()
    }

    private fun arriere(depuis: Long) {
        echecDepuis = minOf(echecDepuis ?: depuis, depuis)
        file.clear()
    }

    /** Un appel au moteur dans son fil, abandonné s'il ne répond pas dans le délai de garde. */
    private fun appeler(audio: FloatArray): Transcripteur.Resultat {
        val f = moteurFil.submit<Transcripteur.Resultat> { moteur(audio) }
        try {
            return f.get(delaiMoteurMs, TimeUnit.MILLISECONDS)
        } catch (e: ExecutionException) {
            throw e.cause ?: e
        }
    }

    /** Fait passer une tâche par le fil du moteur (chargement du modèle), dans l'ordre de la file. */
    fun avantTout(tache: () -> Unit) { moteurFil.submit(tache) }

    private fun boucle() {
        while (true) {
            val u = synchronized(this) {
                while (file.isEmpty() && !arret) (this as Object).wait()
                if (file.isEmpty()) null else file.removeFirst().also { enCours = it }
            } ?: break
            val r = try {
                try {
                    appeler(u.audio)
                } catch (e: TimeoutException) {
                    throw e
                } catch (e: Throwable) {
                    surEvenement("moteur_relance", mapOf("message" to (e.message ?: e.toString())))
                    appeler(u.audio)
                }
            } catch (e: Throwable) {
                synchronized(this) { arriere(u.debut.toLong()); enCours = null }
                val m = if (e is TimeoutException) "le moteur n'a pas répondu en ${delaiMoteurMs / 1000} s" else (e.message ?: e.toString())
                surEvenement("direct_arriere", mapOf("raison" to m, "depuis_s" to u.debut / TAUX.toDouble()))
                continue
            }
            val recu = total / TAUX.toDouble()
            synchronized(this) { enCours = null }
            if (echecDepuis != null || r.texte.isEmpty()) continue
            val texte = if (continue_) sansMajuscule(r.texte) else r.texte
            continue_ = u.force && !termineUnePhrase(texte)
            val debut = u.debut / TAUX.toDouble()
            surEnonce(Enonce(debut, debut + u.audio.size / TAUX.toDouble(), texte, recu, r))
        }
    }

    /**
     * Arrête l'écoute : l'énoncé ouvert est validé, puis la file est vidée par le moteur. Attend au plus
     * [attenteMs] ; rend vrai si tout a été transcrit. À appeler une fois la capture arrêtée.
     */
    fun arreter(attenteMs: Long, liberer: () -> Unit = {}): Boolean {
        if (ouvert != null) finirEnonce()
        synchronized(this) { arret = true; (this as Object).notifyAll() }
        fileFil.join(attenteMs)
        val fini = !fileFil.isAlive && echecDepuis == null
        // Une inférence native peut survivre au délai. La fermeture attend son tour
        // sur le même fil, même si le service cesse d'attendre avant son retour.
        moteurFil.execute(liberer)
        moteurFil.shutdown()
        return fini
    }

    /** Libère le fil du moteur après [arreter] (attend la fin d'un appel en cours). */
    fun fermer(attenteMs: Long) {
        moteurFil.awaitTermination(attenteMs, TimeUnit.MILLISECONDS)
    }
}
