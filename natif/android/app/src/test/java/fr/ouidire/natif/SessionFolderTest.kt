package fr.ouidire.natif

import java.io.File
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.TimeZone
import org.junit.Assert.*
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

class SessionFolderTest {
    @get:Rule val temp = TemporaryFolder()

    @Test fun deuxPrisesALaMemeHeureLocaleRestentDistinctes() {
        val clock = SimpleDateFormat("yyyyMMdd-HHmmss", Locale.ROOT).apply {
            timeZone = TimeZone.getTimeZone("Europe/Paris")
        }
        // Retour à l’heure d’hiver, le 25 octobre 2026 à 00 h 30 et 01 h 30 UTC.
        val firstTime = clock.format(Date(1792888200000L))
        val nextTime = clock.format(Date(1792891800000L))
        assertEquals("20261025-023000", firstTime)
        assertEquals(firstTime, nextTime)
        val root = File(temp.root, "seances")
        val first = reserveSessionFolder(root, firstTime)
        File(first, "audio.pcm").writeText("première prise")
        File(first, "journal.jsonl").writeText("premier journal")
        val next = reserveSessionFolder(root, nextTime)
        File(next, "audio.pcm").writeText("seconde prise")
        assertEquals("première prise", File(first, "audio.pcm").readText())
        assertFalse(File(next, "journal.jsonl").exists())
        assertEquals(firstTime, first.name)
        assertEquals("$firstTime-1", next.name)
        assertEquals("$firstTime-2", reserveSessionFolder(root, firstTime).name)
    }
}
