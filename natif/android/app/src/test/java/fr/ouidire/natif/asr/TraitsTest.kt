package fr.ouidire.natif.asr

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File
import java.nio.ByteBuffer
import java.nio.ByteOrder

/**
 * Parité des log-mel Kotlin avec la référence numpy (outils/reference_logmel.py), sur fr-courte.wav.
 * La référence se génère par :
 *   python3 outils/reference_logmel.py ../../app/assets/reference/fr-courte.wav app/build/reference/fr-courte-logmel.f32
 */
class TraitsTest {

    private val annexes = File(System.getProperty("annexes")!!)

    private fun lirePcmWav(f: File): FloatArray {
        val o = f.readBytes()
        // en-tête RIFF : chercher le bloc « data »
        var i = 12
        while (String(o, i, 4, Charsets.US_ASCII) != "data") {
            i += 8 + ByteBuffer.wrap(o, i + 4, 4).order(ByteOrder.LITTLE_ENDIAN).int
        }
        val n = ByteBuffer.wrap(o, i + 4, 4).order(ByteOrder.LITTLE_ENDIAN).int / 2
        val b = ByteBuffer.wrap(o, i + 8, n * 2).order(ByteOrder.LITTLE_ENDIAN).asShortBuffer()
        return FloatArray(n) { b.get(it) / 32768f }
    }

    @Test
    fun logMelEgalReferenceNumpy() {
        val ref = File(System.getProperty("referenceLogmel")!!)
        assertTrue("référence absente : lancer outils/reference_logmel.py (voir l'en-tête du test)", ref.isFile)
        val attendu = FloatArray(ref.length().toInt() / 4)
        ByteBuffer.wrap(ref.readBytes()).order(ByteOrder.LITTLE_ENDIAN).asFloatBuffer().get(attendu)

        val traits = Traits(Traits.lireFiltres(File(annexes, "mel_filters.bin").readBytes()))
        val r = traits.logMel(lirePcmWav(File(annexes, "reference/fr-courte.wav")))

        assertEquals("nombre de trames", attendu.size / Traits.N_MELS, r.trames)
        var ecart = 0.0
        for (i in attendu.indices) ecart = maxOf(ecart, Math.abs((attendu[i] - r.donnees[i]).toDouble()))
        println("log-mel : ${r.trames} trames, écart max avec numpy = $ecart")
        assertTrue("écart max $ecart >= 1e-3", ecart < 1e-3)
    }
}
