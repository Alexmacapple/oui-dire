package fr.ouidire.natif.reseau

import java.net.URL

/**
 * Les seules adresses que l'app peut contacter, comme la CSP de la web app (app/index.html) :
 * - requête initiale : exactement `https://huggingface.co/<repo>/resolve/<révision>/<fichier>` ;
 * - après redirection : cette même forme, ou un hôte HTTPS se terminant par `.hf.co` (le CDN, mesuré :
 *   `us.aws.cdn.hf.co`), sans port ni identifiants.
 * Tout le reste est refusé avant toute requête. La politique de production est fixe ([production]) ;
 * le constructeur n'est visible que du module, pour que les tests la pointent sur un serveur local.
 */
class PolitiqueReseau internal constructor(
    private val schema: String,
    /** Autorité exacte (hôte, et port s'il y en a un) de la requête initiale. */
    private val origine: String,
    /** Chemin sous lequel se trouvent les fichiers : `/<repo>/resolve/<révision>/`. */
    val prefixe: String,
    /** Autorités admises après une redirection, en plus de l'origine, avec le même schéma (HTTPS en production). */
    private val cdn: (String) -> Boolean,
) {
    companion object {
        const val HOTE = "huggingface.co"
        private val SEGMENT = Regex("[A-Za-z0-9][A-Za-z0-9._-]*")
        private val REVISION = Regex("[0-9a-f]{40}")
        /** Un hôte du CDN : des étiquettes DNS, puis `.hf.co`. Ni port, ni `@`, ni autre suffixe. */
        private val HOTE_CDN = Regex("([a-z0-9]([a-z0-9-]*[a-z0-9])?\\.)+hf\\.co")

        /** La politique de l'app : Hugging Face à la révision épinglée du manifeste, et son CDN. */
        fun production(repo: String, revision: String): PolitiqueReseau {
            val parties = repo.split("/")
            require(parties.size == 2 && parties.all { SEGMENT.matches(it) && !it.contains("..") }) { "dépôt invalide : $repo" }
            require(REVISION.matches(revision)) { "révision non épinglée : $revision" }
            return PolitiqueReseau("https", HOTE, "/$repo/resolve/$revision/") { HOTE_CDN.matches(it) }
        }
    }

    /** L'adresse d'un fichier du modèle. */
    fun urlFichier(nom: String): URL {
        require(SEGMENT.matches(nom) && !nom.contains("..")) { "nom de fichier invalide : $nom" }
        return URL("$schema://$origine$prefixe$nom")
    }

    private fun surOrigine(url: URL): Boolean {
        if (url.protocol != schema || url.authority != origine || url.ref != null) return false
        val chemin = url.path
        if (!chemin.startsWith(prefixe)) return false
        val nom = chemin.substring(prefixe.length)
        return SEGMENT.matches(nom) && !nom.contains("..")
    }

    /** Requête initiale : l'origine, sous le préfixe, sans paramètres. */
    fun initialeAutorisee(url: URL): Boolean = surOrigine(url) && url.query == null

    /** Destination d'une redirection : l'origine sous le préfixe, ou le CDN, avec le même schéma. */
    fun sautAutorise(url: URL): Boolean =
        surOrigine(url) || (url.protocol == schema && url.ref == null && cdn(url.authority ?: ""))
}
