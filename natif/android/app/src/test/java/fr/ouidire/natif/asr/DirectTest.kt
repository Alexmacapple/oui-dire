package fr.ouidire.natif.asr

import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import org.junit.Assert.*
import org.junit.Test

class DirectTest {
    @Test fun libererApresLaDerniereTacheMemeSiLeDelaiExpire() {
        val started = CountDownLatch(1)
        val release = CountDownLatch(1)
        val closed = CountDownLatch(1)
        val direct = Direct({ error("Aucun énoncé attendu") }, {}, { _, _ -> })
        direct.avantTout {
            started.countDown()
            release.await(10, TimeUnit.SECONDS)
        }
        try {
            assertTrue(started.await(2, TimeUnit.SECONDS))
            assertTrue(direct.arreter(2000) { closed.countDown() })
            direct.fermer(10)
            assertEquals(1L, closed.count)
        } finally {
            release.countDown()
        }
        assertTrue(closed.await(2, TimeUnit.SECONDS))
    }

    @Test fun deuxEchecsNeValidentPasLaTranscription() {
        var calls = 0
        val direct = Direct({ calls++; error("Panne simulée") }, {}, { _, _ -> })
        direct.ingerer(FloatArray(16000))
        direct.ingerer(FloatArray(16000) { 0.2f })
        assertFalse(direct.arreter(2000))
        direct.fermer(2000)
        assertEquals(2, calls)
        assertNotNull(direct.echecDepuis)
    }
}
