package fr.ouidire.natif.modele

import java.io.File
import java.security.MessageDigest

/** Un fichier du modèle ne correspond pas au manifeste (absent, taille ou sha256 différents). */
class IntegriteErreur(message: String) : Exception(message)

/**
 * Contrôle d'un fichier du modèle contre le manifeste (app/assets/model.json) : taille puis sha256.
 * Seule implémentation, partagée par le chargement (Transcripteur) et le téléchargement (Telechargeur).
 */
object Integrite {

    fun sha256(f: File): String {
        val md = MessageDigest.getInstance("SHA-256")
        val tampon = ByteArray(1 shl 20)
        f.inputStream().use { e -> while (true) { val n = e.read(tampon); if (n < 0) break; md.update(tampon, 0, n) } }
        return md.digest().joinToString("") { "%02x".format(it) }
    }

    /** Lève [IntegriteErreur] si [f] est absent, ou si sa taille ou son sha256 diffère du manifeste. */
    fun verifier(f: File, nom: String, taille: Long, empreinte: String) {
        if (!f.isFile) throw IntegriteErreur("fichier du modèle absent : $f")
        if (f.length() != taille) throw IntegriteErreur("$nom : taille ${f.length()} au lieu de $taille")
        val h = sha256(f)
        if (h != empreinte.lowercase()) throw IntegriteErreur("$nom : sha256 $h différent du manifeste")
    }
}
