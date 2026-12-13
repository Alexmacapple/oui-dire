package fr.ouidire.natif.asr

import java.nio.ByteBuffer
import java.nio.ByteOrder
import kotlin.math.PI
import kotlin.math.cos
import kotlin.math.ln
import kotlin.math.sin
import kotlin.math.sqrt

/**
 * Traits log-mel du modèle Cohere Transcribe 2 Nano, portage de src/engine/features.ts (lui-même repris
 * d'Earshot, Robert Wittams, licence Apache-2.0 ; voir NOTICE à la racine du dépôt).
 * Entrée : audio 16 kHz mono en float. Sortie : [trames × 128] ligne par ligne.
 */
class Traits(filtresMel: FloatArray) {

    companion object {
        const val TAUX = 16_000
        const val N_MELS = 128
        private const val N_FFT = 512
        private const val FEN = 400
        private const val PAS = 160
        private const val N_BINS = N_FFT / 2 + 1
        private const val PREACCENT = 0.97f
        private val GARDE_LOG = Math.pow(2.0, -24.0)
        private const val EPS = 1e-5
        private const val M = N_FFT / 2
        private const val DECALAGE_FEN = (N_FFT - FEN) / 2

        /** Lit mel_filters.bin : 128 × 257 float32 petit-boutiste. */
        fun lireFiltres(octets: ByteArray): FloatArray {
            require(octets.size == N_MELS * N_BINS * 4) { "mel_filters.bin : taille ${octets.size} inattendue" }
            val f = FloatArray(N_MELS * N_BINS)
            ByteBuffer.wrap(octets).order(ByteOrder.LITTLE_ENDIAN).asFloatBuffer().get(f)
            return f
        }

        // Fenêtre de Hann symétrique (torch periodic=False), centrée dans la trame de 512.
        private val fenetre = DoubleArray(N_FFT).also { w ->
            for (i in 0 until FEN) w[DECALAGE_FEN + i] = (0.5 - 0.5 * cos(2 * PI * i / (FEN - 1))).toFloat().toDouble()
        }
        private val inv = IntArray(M).also { r ->
            val bits = Integer.numberOfTrailingZeros(M)
            for (i in 0 until M) {
                var v = 0
                for (b in 0 until bits) v = v or (((i shr b) and 1) shl (bits - 1 - b))
                r[i] = v
            }
        }
        private val cosM = DoubleArray(M / 2) { cos(2 * PI * it / M) }
        private val sinM = DoubleArray(M / 2) { -sin(2 * PI * it / M) }
        private val cosN = DoubleArray(M + 1) { cos(2 * PI * it / N_FFT) }
        private val sinN = DoubleArray(M + 1) { -sin(2 * PI * it / N_FFT) }
    }

    /** Filtres mel creux : seule la portée non nulle de chaque ligne est gardée. */
    private val debuts = IntArray(N_MELS)
    private val poids = arrayOfNulls<DoubleArray>(N_MELS)

    init {
        require(filtresMel.size == N_MELS * N_BINS)
        for (m in 0 until N_MELS) {
            val o = m * N_BINS
            var lo = 0
            var hi = N_BINS
            while (lo < N_BINS && filtresMel[o + lo] == 0f) lo++
            while (hi > lo && filtresMel[o + hi - 1] == 0f) hi--
            debuts[m] = lo
            poids[m] = DoubleArray(hi - lo) { filtresMel[o + lo + it].toDouble() }
        }
    }

    class Resultat(val donnees: FloatArray, val trames: Int)

    private fun fft(re: DoubleArray, im: DoubleArray) {
        for (i in 0 until M) {
            val j = inv[i]
            if (j > i) {
                var t = re[i]; re[i] = re[j]; re[j] = t
                t = im[i]; im[i] = im[j]; im[j] = t
            }
        }
        var taille = 2
        while (taille <= M) {
            val moitie = taille shr 1
            val pas = M / taille
            var debut = 0
            while (debut < M) {
                var t = 0
                for (k in 0 until moitie) {
                    val c = cosM[t]; val s = sinM[t]
                    val a = debut + k; val b = a + moitie
                    val tr = re[b] * c - im[b] * s
                    val ti = re[b] * s + im[b] * c
                    re[b] = re[a] - tr; im[b] = im[a] - ti
                    re[a] += tr; im[a] += ti
                    t += pas
                }
                debut += taille
            }
            taille = taille shl 1
        }
    }

    /** |X[k]|² pour k = 0..256 d'une trame réelle de 512 points (FFT complexe de 256 puis démêlage). */
    private fun spectre(trame: DoubleArray, re: DoubleArray, im: DoubleArray, puissance: DoubleArray) {
        for (n in 0 until M) { re[n] = trame[2 * n]; im[n] = trame[2 * n + 1] }
        fft(re, im)
        for (k in 0..M) {
            val a = k % M; val b = (M - k) % M
            val ar = re[a]; val ai = im[a]; val br = re[b]; val bi = im[b]
            val er = (ar + br) / 2; val ei = (ai - bi) / 2
            val or = (ai + bi) / 2; val oi = (br - ar) / 2
            val c = cosN[k]; val s = sinN[k]
            val xr = er + c * or - s * oi
            val xi = ei + c * oi + s * or
            puissance[k] = xr * xr + xi * xi
        }
    }

    fun logMel(audio: FloatArray): Resultat {
        val t = audio.size
        val trames = t / PAS
        require(trames >= 2) { "audio trop court" }
        // préaccentuation, en float comme la web app
        val x = FloatArray(t)
        x[0] = audio[0]
        for (i in 1 until t) x[i] = audio[i] - PREACCENT * audio[i - 1]

        val sortie = FloatArray(trames * N_MELS)
        val trame = DoubleArray(N_FFT)
        val re = DoubleArray(M); val im = DoubleArray(M)
        val puissance = DoubleArray(N_BINS)
        for (f in 0 until trames) {
            val debut = f * PAS - N_FFT / 2 + DECALAGE_FEN // centre=True, bourrage de zéros
            for (k in 0 until FEN) {
                val idx = debut + k
                trame[DECALAGE_FEN + k] = if (idx in 0 until t) x[idx] * fenetre[DECALAGE_FEN + k] else 0.0
            }
            spectre(trame, re, im, puissance)
            val o = f * N_MELS
            for (m in 0 until N_MELS) {
                val w = poids[m]!!
                val lo = debuts[m]
                var s = 0.0
                for (j in w.indices) s += w[j] * puissance[lo + j]
                sortie[o + m] = ln(s + GARDE_LOG).toFloat()
            }
        }

        // normalisation par bande dans le temps (écart-type non biaisé)
        val moy = DoubleArray(N_MELS); val carres = DoubleArray(N_MELS)
        for (f in 0 until trames) for (m in 0 until N_MELS) moy[m] += sortie[f * N_MELS + m]
        for (m in 0 until N_MELS) moy[m] /= trames.toDouble()
        for (f in 0 until trames) for (m in 0 until N_MELS) {
            val d = sortie[f * N_MELS + m] - moy[m]; carres[m] += d * d
        }
        val invEt = DoubleArray(N_MELS) { 1 / (sqrt(carres[it] / (trames - 1)) + EPS) }
        for (f in 0 until trames) for (m in 0 until N_MELS) {
            val i = f * N_MELS + m
            sortie[i] = ((sortie[i] - moy[m]) * invEt[m]).toFloat()
        }
        return Resultat(sortie, trames)
    }
}
