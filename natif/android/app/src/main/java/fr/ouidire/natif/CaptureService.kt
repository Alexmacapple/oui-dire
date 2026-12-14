package fr.ouidire.natif

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.ServiceInfo
import android.media.AudioFormat
import android.media.AudioManager
import android.media.AudioRecord
import android.media.MediaRecorder
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.Process
import android.os.SystemClock
import android.util.Log
import fr.ouidire.natif.asr.Direct
import fr.ouidire.natif.asr.Transcripteur
import org.json.JSONObject
import java.io.BufferedOutputStream
import java.io.File
import java.io.FileOutputStream
import java.io.FileWriter
import java.io.IOException
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import kotlin.math.log10
import kotlin.math.sqrt

/**
 * Service au premier plan de type microphone : capture 16 kHz mono 16 bits,
 * écrit le PCM brut et un journal JSON par seconde dans le stockage privé de l'app,
 * et transcrit en direct (moteur ONNX Runtime dans un fil dédié du service) :
 * chaque énoncé validé va dans segments.jsonl et dans logcat (étiquette OUIDIRE_SEG).
 * Le service ne contacte jamais le réseau : seul reseau/Telechargeur.kt le fait, pour le modèle.
 */
class CaptureService : Service() {

    companion object {
        const val ACTION_START = "fr.ouidire.natif.START"
        const val ACTION_STOP = "fr.ouidire.natif.STOP"
        private const val TAG = "OuiDireNatif"
        /** Dossier du modèle, rempli par le téléchargement (modele/Modele.kt) ou par adb (outils/pousser-modele.sh). */
        const val DOSSIER_MODELE = "models/nano-q4"
        const val LANGUE = "fr"
        private const val FILS = 4
        /** Délai d'arrêt : au-delà, ce qui reste en file n'est pas transcrit (comme STOP_TIMEOUT_MS de la web app). */
        private const val ATTENTE_ARRET_MS = 120_000L
        private const val CANAL = "enregistrement"
        private const val NOTIF_ID = 1
        const val TAUX = 16_000

        @Volatile
        var instance: CaptureService? = null
            private set

        /** Événement de cycle de vie venu de l'activité ; ignoré hors séance. */
        fun evenement(nom: String) {
            instance?.journaliser(nom)
        }
    }

    private var thread: Thread? = null
    @Volatile private var actif = false
    private var journal: FileWriter? = null
    private val verrou = Any()
    private var t0 = 0L
    private var direct: Direct? = null
    private var segments: FileWriter? = null
    @Volatile var arretEnCours = false
        private set

    /** Derniers énoncés transcrits, pour l'écran. */
    @Volatile var derniers: List<String> = emptyList()
        private set

    private val ecran = object : BroadcastReceiver() {
        override fun onReceive(context: Context, intent: Intent) {
            when (intent.action) {
                Intent.ACTION_SCREEN_OFF -> journaliser("ecran_eteint")
                Intent.ACTION_SCREEN_ON -> journaliser("ecran_allume")
                Intent.ACTION_USER_PRESENT -> journaliser("deverrouillage")
            }
        }
    }

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        when (intent?.action) {
            ACTION_STOP -> {
                arreter("bouton")
                return START_NOT_STICKY
            }
            else -> demarrer()
        }
        return START_NOT_STICKY
    }

    private fun demarrer() {
        if (actif || arretEnCours) return
        creerCanal()
        // Doit être appelé pendant que l'activité est visible (règle « while-in-use » du micro).
        startForeground(NOTIF_ID, notification(), ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE)

        val dossier: File
        try {
            val root = File(filesDir, "seances")
            dossier = reserveSessionFolder(root, SimpleDateFormat("yyyyMMdd-HHmmss", Locale.ROOT).format(Date()))
            journal = FileWriter(File(dossier, "journal.jsonl"))
            segments = FileWriter(File(dossier, "segments.jsonl"))
            val pointer = File(root, "derniere.tmp")
            pointer.writeText(dossier.name)
            if (!pointer.renameTo(File(root, "derniere.txt"))) throw IOException("Séance non référencée")
        } catch (error: IOException) {
            Log.e(TAG, "Impossible de préparer la séance", error)
            android.widget.Toast.makeText(this, "Enregistrement impossible. Vérifiez le stockage.", android.widget.Toast.LENGTH_LONG).show()
            arreter("stockage")
            return
        }
        val horo = dossier.name
        t0 = SystemClock.elapsedRealtime()
        instance = this
        actif = true
        derniers = emptyList()
        journaliser("debut", "\"dossier\":\"$horo\",\"pid\":${Process.myPid()}")
        demarrerMoteur()

        registerReceiver(ecran, IntentFilter().apply {
            addAction(Intent.ACTION_SCREEN_OFF)
            addAction(Intent.ACTION_SCREEN_ON)
            addAction(Intent.ACTION_USER_PRESENT)
        })

        thread = Thread({ boucle(File(dossier, "audio.pcm")) }, "capture").apply { start() }
    }

    private fun demarrerMoteur() {
        // Chaque moteur possède sa session, même si le précédent termine encore un appel.
        var transcripteur: Transcripteur? = null
        val d = Direct(
            moteur = { audio ->
                val t = transcripteur ?: error("moteur non chargé")
                t.transcrireMorceau(audio, LANGUE)
            },
            surEnonce = { e -> ecrireEnonce(e) },
            surEvenement = { nom, champs -> journaliser(nom, champsJson(champs)) },
        )
        direct = d
        libererMoteur = { transcripteur?.close() }
        // Premier travail du fil du moteur : contrôler et charger le modèle. Les énoncés attendent derrière.
        d.avantTout {
            val t1 = SystemClock.elapsedRealtime()
            try {
                journaliser("moteur_chargement")
                transcripteur = Transcripteur.charger(
                    File(filesDir, DOSSIER_MODELE),
                    assets.open("model.json").use { String(it.readBytes()) },
                    assets.open("mel_filters.bin").use { it.readBytes() },
                    assets.open("tokenizer.json").use { String(it.readBytes()) },
                    FILS,
                ) { nom, champs -> journaliser(nom, champsJson(champs)) }
                journaliser("moteur_pret", champsJson(mapOf("ms" to SystemClock.elapsedRealtime() - t1)))
            } catch (e: Throwable) {
                Log.e(TAG, "chargement du moteur", e)
                journaliser("moteur_erreur", champsJson(mapOf("message" to (e.message ?: e.toString()))))
            }
        }
    }

    private var libererMoteur: () -> Unit = {}

    private fun champsJson(champs: Map<String, Any>): String {
        val o = JSONObject(champs)
        return o.toString().removePrefix("{").removeSuffix("}")
    }

    private fun ecrireEnonce(e: Direct.Enonce) {
        val r = e.resultat
        val duree = e.fin - e.debut
        val o = JSONObject()
            .put("t", System.currentTimeMillis())
            .put("ms", SystemClock.elapsedRealtime() - t0)
            .put("debut_s", e.debut).put("fin_s", e.fin)
            .put("recu_s", e.recu).put("delai_s", e.recu - e.fin)
            .put("texte", e.texte)
            .put("jetons", r.jetons)
            .put("ms_traits", r.msTraits).put("ms_encodeur", r.msEncodeur).put("ms_decodeur", r.msDecodeur)
            .put("rapport", r.msTotal / 1000.0 / duree)
            .put("pid", Process.myPid())
        val ligne = o.toString()
        synchronized(verrou) { segments?.apply { write(ligne); write("\n"); flush() } }
        derniers = (derniers + e.texte).takeLast(6)
    }

    private fun boucle(sortie: File) {
        val min = AudioRecord.getMinBufferSize(TAUX, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT)
        // VOICE_RECOGNITION : source prévue pour la reconnaissance vocale, sans contrôle
        // automatique de gain ni traitement d'appel ; c'est le signal qu'attend une transcription.
        val rec = try {
            AudioRecord(
                MediaRecorder.AudioSource.VOICE_RECOGNITION, TAUX,
                AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT,
                maxOf(min, TAUX * 2)
            )
        } catch (e: SecurityException) {
            journaliser("erreur", "\"message\":\"permission micro absente\"")
            arreter("erreur"); return
        }
        if (rec.state != AudioRecord.STATE_INITIALIZED) {
            journaliser("erreur", "\"message\":\"AudioRecord non initialisé\"")
            rec.release(); arreter("erreur"); return
        }
        val am = getSystemService(AudioManager::class.java)
        val bloc = ShortArray(TAUX / 10)
        val octets = ByteArray(bloc.size * 2)
        val flottants = FloatArray(bloc.size)
        var somme = 0.0
        var zeros = 0
        var n = 0
        var seconde = 0
        BufferedOutputStream(FileOutputStream(sortie), 64 * 1024).use { pcm ->
            rec.startRecording()
            journaliser("capture_demarree", "\"source\":\"VOICE_RECOGNITION\"")
            while (actif) {
                val lus = rec.read(bloc, 0, bloc.size)
                if (lus <= 0) {
                    journaliser("erreur_lecture", "\"code\":$lus"); SystemClock.sleep(50); continue
                }
                for (i in 0 until lus) {
                    val s = bloc[i].toInt()
                    somme += (s * s).toDouble()
                    if (s == 0) zeros++
                    octets[2 * i] = (s and 0xff).toByte()
                    octets[2 * i + 1] = ((s shr 8) and 0xff).toByte()
                    flottants[i] = s / 32768f
                }
                pcm.write(octets, 0, lus * 2)
                direct?.ingerer(flottants.copyOf(lus))
                n += lus
                if (n >= TAUX) {
                    val rms = sqrt(somme / n) / 32768.0
                    val dbfs = if (rms > 0) 20 * log10(rms) else -200.0
                    val muet = am.activeRecordingConfigurations
                        .firstOrNull { it.clientAudioSessionId == rec.audioSessionId }?.isClientSilenced
                    ligne(
                        "{\"t\":${System.currentTimeMillis()},\"ms\":${SystemClock.elapsedRealtime() - t0}," +
                            "\"s\":$seconde,\"rms\":${"%.6f".format(Locale.ROOT, rms)}," +
                            "\"dbfs\":${"%.1f".format(Locale.ROOT, dbfs)}," +
                            "\"zeros\":${"%.4f".format(Locale.ROOT, zeros.toDouble() / n)}," +
                            "\"muet_systeme\":$muet}"
                    )
                    seconde++; somme = 0.0; zeros = 0; n = 0
                    pcm.flush()
                }
            }
            rec.stop()
        }
        rec.release()
    }

    private fun ligne(texte: String) = synchronized(verrou) {
        journal?.apply { write(texte); write("\n"); flush() }
    }

    fun journaliser(evt: String, extra: String = "") {
        val suite = if (extra.isEmpty()) "" else ",$extra"
        Log.i(TAG, "evenement $evt")
        ligne("{\"t\":${System.currentTimeMillis()},\"ms\":${SystemClock.elapsedRealtime() - t0},\"evt\":\"$evt\"$suite}")
    }

    /**
     * Arrête la capture, puis laisse le moteur finir la file (au plus ATTENTE_ARRET_MS) dans un fil à part :
     * le fil principal n'attend jamais le moteur.
     */
    @Synchronized private fun arreter(raison: String) {
        if (arretEnCours) return
        arretEnCours = true
        val etaitActif = actif
        actif = false
        if (etaitActif) {
            try {
                getSystemService(NotificationManager::class.java).notify(NOTIF_ID, notification())
            } catch (error: SecurityException) {
                Log.w(TAG, "Actualisation de la notification refusée", error)
            }
        }
        Thread({
            if (etaitActif) {
                thread?.join(2000)
                journaliser("arret", "\"raison\":\"$raison\"")
                runCatching { unregisterReceiver(ecran) }
            }
            val d = direct
            if (d != null) {
                val fini = d.arreter(ATTENTE_ARRET_MS, libererMoteur)
                journaliser("file_videe", champsJson(mapOf("complet" to fini, "arriere_depuis_s" to (d.echecDepuis?.let { it / 16000.0 } ?: JSONObject.NULL))))
                d.fermer(10_000)
            }
            libererMoteur = {}
            direct = null
            synchronized(verrou) {
                journal?.close(); journal = null
                segments?.close(); segments = null
            }
            Handler(Looper.getMainLooper()).post {
                instance = null
                arretEnCours = false
                stopForeground(STOP_FOREGROUND_REMOVE)
                stopSelf()
            }
        }, "arret").start()
    }

    override fun onDestroy() {
        if (actif) arreter("destruction")
        super.onDestroy()
    }

    private fun creerCanal() {
        val nm = getSystemService(NotificationManager::class.java)
        nm.createNotificationChannel(
            NotificationChannel(CANAL, getString(R.string.canal_nom), NotificationManager.IMPORTANCE_LOW)
        )
    }

    private fun notification(): Notification {
        val ouvrir = PendingIntent.getActivity(
            this, 0, Intent(this, MainActivity::class.java), PendingIntent.FLAG_IMMUTABLE
        )
        val stop = PendingIntent.getService(
            this, 1, Intent(this, CaptureService::class.java).setAction(ACTION_STOP), PendingIntent.FLAG_IMMUTABLE
        )
        return Notification.Builder(this, CANAL)
            .setSmallIcon(android.R.drawable.ic_btn_speak_now)
            .setContentTitle(getString(if (arretEnCours) R.string.app_name else R.string.notif_titre))
            .setContentText(getString(if (arretEnCours) R.string.etat_fin else R.string.notif_texte))
            .setContentIntent(ouvrir)
            .setOngoing(true)
            .setForegroundServiceBehavior(Notification.FOREGROUND_SERVICE_IMMEDIATE)
            .apply {
                if (!arretEnCours) addAction(Notification.Action.Builder(null, getString(R.string.arreter), stop).build())
            }
            .build()
    }
}
