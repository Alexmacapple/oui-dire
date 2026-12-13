package fr.ouidire.natif

import android.Manifest
import android.app.Activity
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Bundle
import android.view.Gravity
import android.view.View
import android.view.WindowInsets
import android.widget.Button
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView

/** Écran unique : Démarrer / Arrêter, état annoncé aux lecteurs d'écran. */
class MainActivity : Activity() {

    private lateinit var etat: TextView
    private lateinit var demarrer: Button
    private lateinit var arreter: Button
    private lateinit var texte: TextView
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
            addView(titre); addView(etat); addView(texte)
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

    private fun rafraichir() {
        val actif = CaptureService.instance != null
        val message = getString(when {
            actif -> R.string.etat_actif
            microphoneDenied -> R.string.permission_refusee
            else -> R.string.etat_arret
        })
        if (etat.text.toString() != message) etat.text = message
        demarrer.isEnabled = !actif
        arreter.isEnabled = actif
        val derniers = CaptureService.instance?.derniers.orEmpty()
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
        startForegroundService(Intent(this, CaptureService::class.java).setAction(CaptureService.ACTION_START))
        etat.postDelayed({ rafraichir() }, 500)
    }
}
