package fr.ouidire.natif.reseau

import com.sun.net.httpserver.HttpExchange
import com.sun.net.httpserver.HttpServer
import fr.ouidire.natif.modele.IntegriteErreur
import org.junit.After
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Before
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import java.io.IOException
import java.net.InetSocketAddress
import java.security.MessageDigest
import java.util.Collections
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicInteger
import kotlin.random.Random

/**
 * Téléchargeur contre des serveurs HTTP locaux (JDK), la politique pointant sur eux (constructeur interne).
 * Le serveur « origine » sert /repo/resolve/rev/<fichier> ; le serveur « autre » compte les requêtes reçues.
 */
class TelechargeurTest {

    @get:Rule val tmp = TemporaryFolder()

    private val donnees = Random(42).nextBytes(300_000)
    private val sha = MessageDigest.getInstance("SHA-256").digest(donnees).joinToString("") { "%02x".format(it) }
    private val fichier get() = Telechargeur.Fichier("f.bin", donnees.size.toLong(), sha)

    /** Une requête reçue : chemin, en-tête Range, User-Agent, octets du corps envoyés. */
    data class Requete(val chemin: String, val range: String?, val agent: String?, var envoyes: Int = 0)

    private val requetes: MutableList<Requete> = Collections.synchronizedList(mutableListOf())
    private val autres = AtomicInteger()
    private lateinit var origine: HttpServer
    private lateinit var autre: HttpServer

    /** Comportement du serveur origine, réglé par chaque test : rend la réponse à la requête n (0, 1, …). */
    private var reponse: (HttpExchange, Int, Requete) -> Unit = { ex, _, r -> servir(ex, r, donnees) }

    @Before fun demarrer() {
        origine = HttpServer.create(InetSocketAddress("127.0.0.1", 0), 0).apply {
            executor = Executors.newCachedThreadPool()
            createContext("/") { ex ->
                val r = Requete(ex.requestURI.path, ex.requestHeaders.getFirst("Range"), ex.requestHeaders.getFirst("User-Agent"))
                val n = synchronized(requetes) { requetes += r; requetes.size - 1 }
                try { reponse(ex, n, r) } catch (_: IOException) { } finally { runCatching { ex.close() } }
            }
            start()
        }
        autre = HttpServer.create(InetSocketAddress("127.0.0.1", 0), 0).apply {
            createContext("/") { ex -> autres.incrementAndGet(); servir(ex, Requete(ex.requestURI.path, null, null), donnees); ex.close() }
            start()
        }
    }

    @After fun arreter() { origine.stop(0); autre.stop(0) }

    private val portOrigine get() = origine.address.port
    private val portAutre get() = autre.address.port

    /** Politique de test : origine locale en HTTP ; le serveur « autre » est le CDN seulement si [autreAdmis]. */
    private fun politique(autreAdmis: Boolean = false) =
        PolitiqueReseau("http", "127.0.0.1:$portOrigine", "/repo/resolve/rev/") { autreAdmis && it == "127.0.0.1:$portAutre" }

    private fun telechargeur(autreAdmis: Boolean = false, inactiviteMs: Int = 5_000, tentatives: Int = Telechargeur.TENTATIVES_MAX) =
        Telechargeur(politique(autreAdmis), inactiviteMs = inactiviteMs, tentativesMax = tentatives, pauseMs = 0)

    /** Sert [corps], ou sa suite si Range est demandé (206), jusqu'à [coupeA] octets du corps puis coupure. */
    private fun servir(ex: HttpExchange, r: Requete, corps: ByteArray, range: Boolean = true, coupeA: Int? = null) {
        var debut = 0
        val demande = r.range?.let { Regex("bytes=(\\d+)-").matchEntire(it) }?.groupValues?.get(1)?.toInt()
        if (range && demande != null) {
            if (demande >= corps.size) { ex.sendResponseHeaders(416, -1); return }
            debut = demande
            ex.responseHeaders.add("Content-Range", "bytes $debut-${corps.size - 1}/${corps.size}")
            ex.sendResponseHeaders(206, (corps.size - debut).toLong())
        } else {
            ex.sendResponseHeaders(200, corps.size.toLong())
        }
        val fin = if (coupeA != null) minOf(corps.size, debut + coupeA) else corps.size
        ex.responseBody.write(corps, debut, fin - debut)
        ex.responseBody.flush()
        r.envoyes = fin - debut
        if (fin < corps.size) {
            Thread.sleep(50) // laisser le client lire ce qui est parti, puis couper la connexion
            throw IOException("coupure simulée")
        }
    }

    private fun rediriger(ex: HttpExchange, vers: String) {
        ex.responseHeaders.add("Location", vers)
        ex.sendResponseHeaders(302, -1)
    }

    private val dossier get() = tmp.root.resolve("models/nano-q4")
    private val final get() = dossier.resolve("f.bin")
    private val part get() = dossier.resolve("f.bin.part")

    @Test fun telechargementCompletVerifie() {
        val bilan = telechargeur().telecharger(fichier, dossier)
        assertArrayEquals(donnees, final.readBytes())
        assertFalse(part.exists())
        assertEquals(1, requetes.size)
        assertEquals("/repo/resolve/rev/f.bin", requetes[0].chemin)
        assertNull(requetes[0].range)
        assertEquals(Telechargeur.Bilan(0, donnees.size.toLong(), 1), bilan)
    }

    @Test fun userAgentGeneriqueSansDonneeDeLAppareil() {
        telechargeur().telecharger(fichier, dossier)
        assertEquals("OuiDire-natif", requetes[0].agent)
    }

    @Test fun coupureAuMilieuPuisRepriseParRange() {
        reponse = { ex, n, r -> servir(ex, r, donnees, coupeA = if (n == 0) 120_000 else null) }
        val bilan = telechargeur().telecharger(fichier, dossier)
        assertArrayEquals(donnees, final.readBytes())
        assertEquals(2, requetes.size)
        assertNull(requetes[0].range)
        assertEquals(120_000, requetes[0].envoyes)
        assertEquals("bytes=120000-", requetes[1].range)
        // aucun octet téléchargé deux fois
        assertEquals(donnees.size, requetes.sumOf { it.envoyes })
        assertEquals(donnees.size.toLong(), bilan.recus)
    }

    @Test fun reouvertureRepriseLePartLaisse() {
        dossier.mkdirs()
        part.writeBytes(donnees.copyOf(100_000))
        val bilan = telechargeur().telecharger(fichier, dossier)
        assertArrayEquals(donnees, final.readBytes())
        assertEquals(1, requetes.size)
        assertEquals("bytes=100000-", requetes[0].range)
        assertEquals(200_000, requetes[0].envoyes)
        assertEquals(Telechargeur.Bilan(100_000, 200_000, 1), bilan)
    }

    @Test fun rangeRefuseRepliAuDebut() {
        dossier.mkdirs()
        part.writeBytes(donnees.copyOf(100_000))
        reponse = { ex, _, r -> servir(ex, r, donnees, range = false) }
        telechargeur().telecharger(fichier, dossier)
        assertArrayEquals(donnees, final.readBytes())
        assertEquals("bytes=100000-", requetes[0].range)
        assertEquals(donnees.size, requetes[0].envoyes)
    }

    @Test fun sha256FauxFichierSupprime() {
        val faux = donnees.copyOf().also { it[1234] = (it[1234] + 1).toByte() }
        reponse = { ex, _, r -> servir(ex, r, faux) }
        try {
            telechargeur().telecharger(fichier, dossier); fail("fichier faux accepté")
        } catch (e: IntegriteErreur) {
            assertTrue(e.message, e.message!!.contains("sha256"))
        }
        assertFalse(final.exists())
        assertFalse(part.exists())
    }

    @Test fun tailleFausseFichierSupprime() {
        val court = donnees.copyOf(250_000)
        reponse = { ex, _, r -> servir(ex, r, court) }
        try {
            telechargeur().telecharger(fichier, dossier); fail("taille fausse acceptée")
        } catch (e: IntegriteErreur) {
            assertTrue(e.message, e.message!!.contains("taille"))
        }
        assertFalse(final.exists())
        assertFalse(part.exists())
    }

    @Test fun redirectionVersCdnAdmisSuivie() {
        reponse = { ex, _, _ -> rediriger(ex, "http://127.0.0.1:$portAutre/xet/abc") }
        telechargeur(autreAdmis = true).telecharger(fichier, dossier)
        assertArrayEquals(donnees, final.readBytes())
        assertEquals(1, autres.get())
    }

    @Test fun redirectionVersHoteNonAutoriseRefuseeSansRequete() {
        reponse = { ex, _, _ -> rediriger(ex, "http://127.0.0.1:$portAutre/xet/abc") }
        try {
            telechargeur(autreAdmis = false).telecharger(fichier, dossier); fail("redirection acceptée")
        } catch (e: Telechargeur.Refus) {
            assertTrue(e.message, e.message!!.contains("redirection refusée"))
        }
        assertEquals(0, autres.get())
        assertFalse(final.exists())
    }

    @Test fun redirectionHorsPrefixeRefusee() {
        reponse = { ex, _, _ -> rediriger(ex, "/api/autre/f.bin") }
        try {
            telechargeur().telecharger(fichier, dossier); fail("redirection hors préfixe acceptée")
        } catch (_: Telechargeur.Refus) { }
        assertEquals(1, requetes.size)
    }

    @Test fun nombreDeSautsBorne() {
        reponse = { ex, n, _ -> rediriger(ex, "/repo/resolve/rev/f.bin?n=$n") }
        try {
            telechargeur().telecharger(fichier, dossier); fail("boucle de redirections acceptée")
        } catch (e: Telechargeur.Refus) {
            assertTrue(e.message, e.message!!.contains("redirections"))
        }
        assertEquals(Telechargeur.SAUTS_MAX + 1, requetes.size)
    }

    @Test fun tentativesBornees() {
        reponse = { ex, _, r -> servir(ex, r, donnees, coupeA = 1_000) }
        try {
            telechargeur(tentatives = 3).telecharger(fichier, dossier); fail("téléchargement sans fin")
        } catch (e: IOException) {
            assertTrue(e.message, e.message!!.contains("interrompu"))
        }
        assertEquals(4, requetes.size)
        assertTrue("le .part doit rester pour la reprise", part.length() == 4_000L)
    }

    @Test fun delaiDInactiviteRelance() {
        reponse = { ex, n, r ->
            if (n == 0) {
                ex.sendResponseHeaders(200, donnees.size.toLong())
                ex.responseBody.write(donnees, 0, 50_000); ex.responseBody.flush(); r.envoyes = 50_000
                Thread.sleep(5_000) // plus rien : le client doit abandonner au délai d'inactivité
            } else servir(ex, r, donnees)
        }
        val t0 = System.currentTimeMillis()
        telechargeur(inactiviteMs = 300).telecharger(fichier, dossier)
        assertTrue("attente ${System.currentTimeMillis() - t0} ms", System.currentTimeMillis() - t0 < 3_000)
        assertArrayEquals(donnees, final.readBytes())
        assertEquals("bytes=50000-", requetes[1].range)
    }

    @Test fun aucunReseauSansOctetRecuErreurClaireEtPartGarde() {
        dossier.mkdirs()
        part.writeBytes(donnees.copyOf(10_000))
        origine.stop(0)
        try {
            telechargeur().telecharger(fichier, dossier); fail("aucune erreur sans serveur")
        } catch (e: IOException) {
            assertTrue(e.message, e.message!!.contains("interrompu à 10000 octets"))
        }
        assertEquals(10_000L, part.length())
    }

    @Test fun modeleEnPlaceAucuneRequete() {
        dossier.mkdirs()
        final.writeBytes(donnees)
        val bilans = telechargeur().telechargerTout(listOf(fichier), dossier)
        assertTrue(bilans.isEmpty())
        assertEquals(0, requetes.size)
    }
}
