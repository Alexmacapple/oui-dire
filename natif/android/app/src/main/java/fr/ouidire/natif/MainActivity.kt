package fr.ouidire.natif

import android.Manifest
import android.app.Activity
import android.content.Intent
import android.content.pm.PackageManager
import android.net.ConnectivityManager
import android.os.Bundle
import android.view.Gravity
import android.view.View
import android.view.WindowInsets
import android.widget.Button
import android.widget.LinearLayout
import android.widget.ProgressBar
import android.widget.ScrollView
import android.widget.TextView
import fr.ouidire.natif.modele.Modele

/**
 * Écran unique : état du modèle (téléchargement à la demande), puis Démarrer / Arrêter ;
 * états annoncés aux lecteurs d'écran. L'enregistrement reste indisponible tant que le modèle n'est pas complet.
 */
class MainActivity : Activity() {

    private lateinit var etat: TextView
    private lateinit var demarrer: Button
    private lateinit var arreter: Button
    private lateinit var texte: TextView
    private lateinit var modele: TextView
    private lateinit var reseau: TextView
    private lateinit var telecharger: Button
    private lateinit var barre: ProgressBar
    private var microphoneDenied = false
    private val minuteur = object : Runnable {
        override fun run() {
            rafraichir()
            etat.postDelayed(this, 1000)
        }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        microphoneDenied = savedInstanceState?.getBoolean("microphoneDenied") ?: false
        val marge = (24 * resources.displayMetrics.density).toInt()
        etat = TextView(this).apply {
            textSize = 18f
            accessibilityLiveRegion = View.ACCESSIBILITY_LIVE_REGION_POLITE
            setPadding(0, 0, 0, marge)
        }
        modele = TextView(this).apply {
            textSize = 16f
            accessibilityLiveRegion = View.ACCESSIBILITY_LIVE_REGION_POLITE
        }
        reseau = TextView(this).apply { textSize = 14f }
        barre = ProgressBar(this, null, android.R.attr.progressBarStyleHorizontal).apply { max = 1000 }
        telecharger = Button(this).apply {
            setOnClickListener {
                Modele.telecharger(this@MainActivity)
                rafraichir()
            }
        }
        demarrer = Button(this).apply {
            setText(R.string.demarrer)
            setOnClickListener { demanderEtDemarrer() }
        }
        arreter = Button(this).apply {
            setText(R.string.arreter)
            setOnClickListener {
                startService(Intent(this@MainActivity, CaptureService::class.java).setAction(CaptureService.ACTION_STOP))
                etat.postDelayed({ rafraichir() }, 500)
            }
        }
        texte = TextView(this).apply {
            textSize = 16f
            setPadding(0, marge, 0, 0)
            contentDescription = null
        }
        val titre = TextView(this).apply {
            setText(R.string.app_name)
            textSize = 24f
            isAccessibilityHeading = true
            setPadding(0, 0, 0, marge)
        }
        // Le titre, l’état et les derniers énoncés peuvent défiler. Les commandes gardent
        // leur hauteur, y compris en paysage avec la taille de police maximale.
        val content = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER_HORIZONTAL
            addView(titre); addView(etat); addView(modele); addView(reseau)
            addView(barre); addView(telecharger); addView(texte)
        }
        val racine = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            addView(ScrollView(context).apply { addView(content) },
                LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, 0, 1f))
            addView(demarrer)
            addView(arreter)
        }
        // Affichage bord à bord imposé (targetSdk 35+) : écarter le contenu des barres système.
        racine.setOnApplyWindowInsetsListener { v, insets ->
            val b = insets.getInsets(WindowInsets.Type.systemBars() or WindowInsets.Type.displayCutout())
            v.setPadding(marge + b.left, marge + b.top, marge + b.right, marge + b.bottom)
            insets
        }
        setContentView(racine)
    }

    override fun onSaveInstanceState(outState: Bundle) {
        outState.putBoolean("microphoneDenied", microphoneDenied)
        super.onSaveInstanceState(outState)
    }

    override fun onStart() {
        super.onStart()
        if (checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED) {
            microphoneDenied = false
        }
        CaptureService.evenement("premier_plan")
        minuteur.run()
    }

    override fun onStop() {
        etat.removeCallbacks(minuteur)
        CaptureService.evenement("arriere_plan")
        super.onStop()
    }

    private fun mo(octets: Long) = (octets / 1_000_000).toString()
    /** Reste à télécharger, arrondi au Mo supérieur : jamais « 0 Mo » tant qu'il manque un octet. */
    private fun moRestant(octets: Long) = ((octets + 999_999) / 1_000_000).toString()

    /** Affiche l'état du modèle ; rend vrai s'il est complet. */
    private fun rafraichirModele(): Boolean {
        val e = Modele.etat(this)
        val pret = e is Modele.Etat.Pret
        val manquant = e as? Modele.Etat.Manquant
        val m = when (e) {
            is Modele.Etat.Pret -> getString(R.string.modele_pret)
            is Modele.Etat.EnCours ->
                if (e.verification != null) getString(R.string.modele_verification, e.verification)
                else getString(R.string.modele_en_cours, mo(e.enPlace), mo(e.total), (100 * e.enPlace / e.total).toInt())
            is Modele.Etat.Manquant -> buildString {
                append(getString(if (e.enPlace > 0) R.string.modele_partiel else R.string.modele_absent, moRestant(e.total - e.enPlace), mo(e.total)))
                if (e.erreur != null) append("\n").append(getString(R.string.modele_erreur, e.erreur))
            }
        }
        if (modele.text.toString() != m) modele.text = m
        val enCours = e as? Modele.Etat.EnCours
        barre.visibility = if (enCours != null) View.VISIBLE else View.GONE
        if (enCours != null) barre.progress = (1000 * enCours.enPlace / enCours.total).toInt()
        telecharger.visibility = if (manquant != null) View.VISIBLE else View.GONE
        if (manquant != null) {
            telecharger.text = if (manquant.enPlace > 0) getString(R.string.reprendre, moRestant(manquant.total - manquant.enPlace))
            else getString(R.string.telecharger, mo(manquant.total))
        }
        // Réseau mobile ou limité : seulement conseillé, le geste reste possible.
        val r = if (pret) "" else {
            val cm = getSystemService(ConnectivityManager::class.java)
            when {
                cm.activeNetwork == null -> getString(R.string.reseau_absent)
                cm.isActiveNetworkMetered -> getString(R.string.reseau_limite)
                else -> ""
            }
        }
        reseau.text = r
        reseau.visibility = if (r.isEmpty()) View.GONE else View.VISIBLE
        return pret
    }

    private fun rafraichir() {
        val service = CaptureService.instance
        val actif = service != null && !service.arretEnCours
        val pret = rafraichirModele()
        val message = getString(when {
            actif -> R.string.etat_actif
            service != null -> R.string.etat_fin
            !pret -> R.string.etat_sans_modele
            microphoneDenied -> R.string.permission_refusee
            else -> R.string.etat_arret
        })
        if (etat.text.toString() != message) etat.text = message
        demarrer.isEnabled = service == null && pret
        arreter.isEnabled = actif
        val derniers = service?.derniers.orEmpty()
        val t = if (derniers.isEmpty()) "" else getString(R.string.transcription) + "\n" + derniers.joinToString("\n")
        if (texte.text.toString() != t) texte.text = t
    }

    private fun demanderEtDemarrer() {
        val manquantes = arrayOf(Manifest.permission.RECORD_AUDIO, Manifest.permission.POST_NOTIFICATIONS)
            .filter { checkSelfPermission(it) != PackageManager.PERMISSION_GRANTED }
        if (manquantes.isEmpty()) lancer() else requestPermissions(manquantes.toTypedArray(), 1)
    }

    override fun onRequestPermissionsResult(requestCode: Int, permissions: Array<out String>, grantResults: IntArray) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults)
        if (checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED) {
            lancer() // la notification est souhaitée mais pas bloquante
        } else {
            microphoneDenied = true
            rafraichir()
        }
    }

    private fun lancer() {
        microphoneDenied = false
        if (Modele.etat(this) !is Modele.Etat.Pret) { rafraichir(); return }
        startForegroundService(Intent(this, CaptureService::class.java).setAction(CaptureService.ACTION_START))
        etat.postDelayed({ rafraichir() }, 500)
    }
}
