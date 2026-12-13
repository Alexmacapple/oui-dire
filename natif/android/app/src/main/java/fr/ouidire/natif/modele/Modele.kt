package fr.ouidire.natif.modele

import android.content.Context
import android.util.Log
import fr.ouidire.natif.CaptureService
import fr.ouidire.natif.asr.Transcripteur
import fr.ouidire.natif.reseau.Telechargeur
import org.json.JSONObject
import java.io.File

/**
 * État du modèle sur l'appareil et téléchargement à la demande, pour l'écran. Le téléchargement ne démarre
 * que par [telecharger], appelé par un geste de l'utilisateur ; il tourne dans un fil du processus, sans service
 * de premier plan : si l'app est fermée, le `.part` reste et le prochain geste reprend au même octet.
 */
object Modele {

    private const val TAG = "OuiDireReseau"

    sealed interface Etat {
        /** Fichiers absents ou incomplets : [enPlace] octets sur [total] (parties reçues comprises). */
        data class Manquant(val enPlace: Long, val total: Long, val erreur: String?) : Etat
        data class EnCours(val enPlace: Long, val total: Long, val verification: String?) : Etat
        /** Les fichiers sont tous là à la bonne taille ; chacun a été vérifié avant son renommage (ou le sera au chargement). */
        data object Pret : Etat
    }

    private class Manifeste(val repo: String, val revision: String, val fichiers: List<Telechargeur.Fichier>)

    @Volatile private var manifeste: Manifeste? = null
    @Volatile private var enCours: Etat.EnCours? = null
    @Volatile private var derniereErreur: String? = null

    private fun manifeste(ctx: Context): Manifeste = manifeste ?: run {
        val o = JSONObject(ctx.assets.open("model.json").use { String(it.readBytes()) })
        val f = o.getJSONObject("files")
        Manifeste(o.getString("repo"), o.getString("revision"), Transcripteur.FICHIERS.map {
            val m = f.getJSONObject(it)
            Telechargeur.Fichier(it, m.getLong("size"), m.getString("sha256"))
        }).also { manifeste = it }
    }

    private fun dossier(ctx: Context) = File(ctx.filesDir, CaptureService.DOSSIER_MODELE)

    /** Taille totale des fichiers utiles (≈ 293 Mo). */
    fun total(ctx: Context): Long = manifeste(ctx).fichiers.sumOf { it.taille }

    /** État courant ; quelques appels à stat, sans lecture des fichiers ni réseau. */
    fun etat(ctx: Context): Etat {
        enCours?.let { return it }
        val m = manifeste(ctx)
        val d = dossier(ctx)
        if (Telechargeur.manquants(m.fichiers, d).isEmpty()) return Etat.Pret
        return Etat.Manquant(Telechargeur.enPlace(m.fichiers, d), total(ctx), derniereErreur)
    }

    /** Lance le téléchargement de ce qui manque. Sans effet s'il tourne déjà ou si le modèle est en place. */
    @Synchronized
    fun telecharger(ctx: Context) {
        if (enCours != null) return
        val app = ctx.applicationContext
        val m = manifeste(app)
        val d = dossier(app)
        val manque = Telechargeur.manquants(m.fichiers, d)
        if (manque.isEmpty()) return
        val total = total(app)
        val restant = total - Telechargeur.enPlace(m.fichiers, d)
        d.mkdirs()
        if (d.usableSpace < restant + 50_000_000L) {
            derniereErreur = "espace insuffisant : il faut au moins ${(restant + 50_000_000L) / 1_000_000} Mo libres"
            return
        }
        derniereErreur = null
        enCours = Etat.EnCours(total - restant, total, null)
        Thread({
            val t0 = System.currentTimeMillis()
            try {
                val tele = Telechargeur.production(m.repo, m.revision) { Log.i(TAG, it) }
                val complets = m.fichiers.filter { it !in manque }.sumOf { it.taille }
                var avant = 0L
                for (f in manque) {
                    tele.telecharger(f, d) { p ->
                        enCours = Etat.EnCours(complets + avant + p.octets, total, if (p.verification) p.fichier else null)
                    }
                    avant += f.taille
                }
                Log.i(TAG, "modèle complet en ${(System.currentTimeMillis() - t0) / 1000} s")
            } catch (e: Exception) {
                Log.w(TAG, "téléchargement : ${e.message}")
                derniereErreur = e.message ?: e.toString()
            } finally {
                enCours = null
            }
        }, "telechargement").start()
    }
}
