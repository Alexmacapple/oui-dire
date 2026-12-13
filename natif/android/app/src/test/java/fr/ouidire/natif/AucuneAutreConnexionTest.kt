package fr.ouidire.natif

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

/**
 * Garde « aucune autre connexion » : hors du composant réseau (fr/ouidire/natif/reseau/), aucune source de l'app
 * (main et debug) n'utilise d'API réseau, et aucune bibliothèque réseau n'est ajoutée aux dépendances.
 * Contrôle des sources : il ne voit pas une API réseau appelée par réflexion ou dans une bibliothèque native.
 */
class AucuneAutreConnexionTest {

    private val sources = File(System.getProperty("sourcesApp")!!)
    private val composantReseau = "fr/ouidire/natif/reseau/"

    private val interdits = listOf(
        "java.net", "javax.net", "URLConnection", "HttpURLConnection", "HttpsURLConnection", "Socket",
        "okhttp", "OkHttp", "retrofit", "ktor", "Cronet", "cronet", "Volley", "android.net.http", "WebView",
        "DownloadManager", "android.net.Uri.parse(\"http", "URL(",
    )

    private fun fichiers(dossier: String) = File(sources, dossier).walkTopDown()
        .filter { it.isFile && (it.extension == "kt" || it.extension == "java") }.toList()

    @Test fun aucuneApiReseauHorsDuComposantReseau() {
        val tous = fichiers("main/java") + fichiers("debug/java")
        assertTrue("sources introuvables sous $sources", tous.size >= 8)
        val fautes = tous.filter { !it.invariantSeparatorsPath.contains(composantReseau) }.flatMap { f ->
            f.readLines().withIndex().flatMap { (i, ligne) ->
                interdits.filter { ligne.contains(it) }.map { "${f.name}:${i + 1} : $it" }
            }
        }
        assertEquals("API réseau hors du composant réseau", emptyList<String>(), fautes)
    }

    @Test fun leComposantReseauExisteEtUtiliseHttpUrlConnection() {
        // Le garde ci-dessus doit viser le bon dossier : s'il était renommé, ce test échouerait.
        val reseau = fichiers("main/java").filter { it.invariantSeparatorsPath.contains(composantReseau) }
        assertTrue(reseau.any { it.readText().contains("HttpURLConnection") })
    }

    @Test fun aucuneDependanceReseau() {
        val build = File(System.getProperty("buildApp")!!).readLines()
        val dependances = build.map { it.trim() }.filter { Regex("^(implementation|api|runtimeOnly|debugImplementation|releaseImplementation)\\(").containsMatchIn(it) }
        assertEquals(listOf("implementation(\"com.microsoft.onnxruntime:onnxruntime-android:1.32.0\")"), dependances)
    }
}
