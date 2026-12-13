package fr.ouidire.natif.reseau

import fr.ouidire.natif.modele.Integrite
import fr.ouidire.natif.modele.IntegriteErreur
import java.io.File
import java.io.FileOutputStream
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URL
import java.nio.file.Files
import java.nio.file.StandardCopyOption

/**
 * Seul composant réseau de l'app : télécharge les fichiers du modèle, une fois, depuis Hugging Face
 * (transposition de src/engine/modelstore.ts). Requêtes GET seulement, sans cookie ni identifiant :
 * User-Agent générique, aucune donnée de l'appareil, aucun audio, aucun texte.
 *
 * Chaque fichier est écrit dans `<nom>.part`, repris par en-tête Range après une coupure (repli au début si le
 * serveur répond 200), puis contrôlé (taille et sha256, [Integrite]) avant d'être renommé d'un coup en `<nom>` :
 * un fichier au nom final est donc toujours complet et vérifié. Un fichier faux est supprimé.
 * Les redirections sont suivies à la main : chaque destination est contrôlée par la [PolitiqueReseau] avant
 * qu'aucune requête ne parte vers elle.
 */
class Telechargeur internal constructor(
    private val politique: PolitiqueReseau,
    private val inactiviteMs: Int = INACTIVITE_MS,
    private val tentativesMax: Int = TENTATIVES_MAX,
    private val pauseMs: Long = PAUSE_MS,
    /** Reçoit les hôtes contactés, les statuts et les redirections, sans autre donnée (pour logcat). */
    private val journal: (String) -> Unit = {},
) {
    companion object {
        /** Sans aucun octet reçu pendant ce délai (connexion ou lecture), la tentative est tenue pour bloquée. */
        const val INACTIVITE_MS = 60_000
        /** Tentatives supplémentaires au plus par fichier, chacune après une tentative qui a reçu des octets. */
        const val TENTATIVES_MAX = 5
        const val SAUTS_MAX = 5
        const val PAUSE_MS = 2_000L
        const val AGENT = "OuiDire-natif"

        fun production(repo: String, revision: String, journal: (String) -> Unit) =
            Telechargeur(PolitiqueReseau.production(repo, revision), journal = journal)

        /** Les fichiers absents du dossier sous leur nom final, à la taille du manifeste. Aucun accès réseau. */
        fun manquants(fichiers: List<Fichier>, dossier: File): List<Fichier> =
            fichiers.filter { File(dossier, it.nom).let { f -> !f.isFile || f.length() != it.taille } }

        /** Octets déjà en place : fichiers complets et parties déjà reçues. Aucun accès réseau. */
        fun enPlace(fichiers: List<Fichier>, dossier: File): Long = fichiers.sumOf {
            val f = File(dossier, it.nom)
            if (f.isFile && f.length() == it.taille) it.taille
            else File(dossier, "${it.nom}.part").length().coerceAtMost(it.taille)
        }
    }

    /** Un fichier du manifeste. */
    data class Fichier(val nom: String, val taille: Long, val sha256: String)

    /** Où en est un fichier : octets dans le `.part`, total attendu ; [verification] pendant le sha256 final. */
    data class Progression(val fichier: String, val octets: Long, val taille: Long, val verification: Boolean)

    /** Bilan d'un fichier : octets déjà présents au départ, reçus par le réseau, nombre de requêtes HTTP. */
    data class Bilan(val dejaPresents: Long, val recus: Long, val requetes: Int)

    /** Adresse ou redirection refusée par la politique réseau, ou trop de redirections. */
    class Refus(message: String) : IOException(message)

    /** Le serveur n'a pas repris au bon octet : repartir du début. */
    private class RepriseRefusee : IOException("la reprise du téléchargement a été refusée")

    private class Etat(var recu: Long) {
        var frais = 0L
        var recusTotal = 0L
        var requetes = 0
    }

    /** Télécharge ce qui manque parmi [fichiers] (voir [manquants]) ; ne contacte rien si tout est en place. */
    fun telechargerTout(fichiers: List<Fichier>, dossier: File, progression: (Progression) -> Unit = {}): Map<String, Bilan> =
        manquants(fichiers, dossier).associate { it.nom to telecharger(it, dossier, progression) }

    /** Télécharge un fichier dans [dossier], vérifié, en reprenant un `.part` laissé par une coupure. */
    fun telecharger(f: Fichier, dossier: File, progression: (Progression) -> Unit = {}): Bilan {
        dossier.mkdirs()
        val url = politique.urlFichier(f.nom)
        if (!politique.initialeAutorisee(url)) throw Refus("adresse refusée : ${url.protocol}://${url.host}")
        val part = File(dossier, "${f.nom}.part")
        if (part.length() > f.taille) part.delete()
        val etat = Etat(part.length())
        val deja = etat.recu
        if (deja > 0) journal("${f.nom} : reprise à $deja octets sur ${f.taille}")
        var avecRange = true
        var essais = 0
        while (etat.recu < f.taille) {
            try {
                tentative(url, f, part, etat, avecRange, progression)
            } catch (e: IntegriteErreur) {
                part.delete(); throw e
            } catch (e: Refus) {
                throw e
            } catch (e: RepriseRefusee) {
                if (++essais > tentativesMax) throw IOException("${f.nom} : reprise refusée à chaque tentative", e)
                journal("${f.nom} : reprise refusée, retour au début")
                avecRange = false; part.delete(); etat.recu = 0
            } catch (e: IOException) {
                // Aucun octet reçu à cette tentative : réseau absent ou hôte injoignable, inutile d'insister.
                // Le .part reste : le prochain geste de l'utilisateur reprendra au même octet.
                if (etat.frais == 0L || ++essais > tentativesMax) throw IOException(messageClair(e, f, etat), e)
                journal("${f.nom} : coupure après ${etat.recu} octets, nouvelle tentative")
                Thread.sleep(pauseMs)
            }
        }
        progression(Progression(f.nom, etat.recu, f.taille, true))
        try {
            Integrite.verifier(part, f.nom, f.taille, f.sha256)
        } catch (e: IntegriteErreur) {
            part.delete(); throw e
        }
        Files.move(part.toPath(), File(dossier, f.nom).toPath(), StandardCopyOption.ATOMIC_MOVE, StandardCopyOption.REPLACE_EXISTING)
        journal("${f.nom} : vérifié (taille et sha256), ${etat.recusTotal} octets reçus, ${etat.requetes} requêtes")
        return Bilan(deja, etat.recusTotal, etat.requetes)
    }

    private fun messageClair(e: IOException, f: Fichier, etat: Etat): String {
        val cause = when (e) {
            is java.net.UnknownHostException -> "hôte injoignable (pas de réseau ?)"
            is java.net.SocketTimeoutException -> "aucune donnée reçue depuis ${inactiviteMs / 1000} s"
            else -> e.message ?: e.javaClass.simpleName
        }
        return "${f.nom} : téléchargement interrompu à ${etat.recu} octets sur ${f.taille} ($cause)"
    }

    /** Une tentative : suit les redirections permises, puis écrit la suite du fichier dans [part]. */
    private fun tentative(depart: URL, f: Fichier, part: File, etat: Etat, avecRange: Boolean, progression: (Progression) -> Unit) {
        etat.frais = 0
        var url = depart
        var sauts = 0
        while (true) {
            val depuis = etat.recu
            val range = avecRange && depuis > 0
            val c = url.openConnection() as HttpURLConnection
            try {
                c.instanceFollowRedirects = false
                c.useCaches = false
                c.connectTimeout = inactiviteMs
                c.readTimeout = inactiviteMs
                c.setRequestProperty("User-Agent", AGENT)
                c.setRequestProperty("Accept-Encoding", "identity")
                if (range) c.setRequestProperty("Range", "bytes=$depuis-")
                etat.requetes++
                val code = c.responseCode
                journal("GET ${url.host} ${f.nom} -> $code" + if (range) " (Range depuis $depuis)" else "")
                if (code in 300..399) {
                    val lieu = c.getHeaderField("Location") ?: throw IOException("${url.host} : redirection sans destination")
                    val suivante = URL(url, lieu)
                    if (++sauts > SAUTS_MAX) throw Refus("${f.nom} : plus de $SAUTS_MAX redirections")
                    if (!politique.sautAutorise(suivante)) {
                        journal("redirection refusée vers ${suivante.protocol}://${suivante.host}")
                        throw Refus("redirection refusée vers ${suivante.protocol}://${suivante.host}")
                    }
                    journal("redirection vers ${suivante.host}")
                    url = suivante
                    continue
                }
                val ajout = when {
                    range && code == 206 -> {
                        val cr = c.getHeaderField("Content-Range")?.let { Regex("bytes (\\d+)-\\d+/(\\d+|\\*)").matchEntire(it.trim()) }
                        if (cr != null) {
                            if (cr.groupValues[2] != "*" && cr.groupValues[2].toLong() != f.taille)
                                throw IntegriteErreur("${f.nom} : taille annoncée ${cr.groupValues[2]} au lieu de ${f.taille}")
                            if (cr.groupValues[1].toLong() != depuis) throw RepriseRefusee()
                        }
                        true
                    }
                    code == 200 -> {
                        // Réponse complète, même à une demande de reprise : on réécrit depuis le début.
                        if (c.contentLengthLong >= 0 && c.contentLengthLong != f.taille)
                            throw IntegriteErreur("${f.nom} : taille annoncée ${c.contentLengthLong} au lieu de ${f.taille}")
                        etat.recu = 0
                        false
                    }
                    code == 416 -> throw RepriseRefusee()
                    else -> throw IOException("${url.host} a répondu $code")
                }
                c.inputStream.use { entree ->
                    FileOutputStream(part, ajout).use { sortie ->
                        val tampon = ByteArray(64 * 1024)
                        while (true) {
                            val n = entree.read(tampon)
                            if (n < 0) break
                            if (etat.recu + n > f.taille) throw IntegriteErreur("${f.nom} : plus de ${f.taille} octets reçus")
                            sortie.write(tampon, 0, n)
                            etat.recu += n; etat.frais += n; etat.recusTotal += n
                            progression(Progression(f.nom, etat.recu, f.taille, false))
                        }
                        sortie.fd.sync()
                    }
                }
                if (etat.recu != f.taille) throw IOException("${url.host} : flux terminé à ${etat.recu} octets sur ${f.taille}")
                return
            } finally {
                c.disconnect()
            }
        }
    }
}
