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
import android.os.IBinder
import android.os.SystemClock
import android.util.Log
import java.io.BufferedOutputStream
import java.io.File
import java.io.FileOutputStream
import java.io.FileWriter
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import kotlin.math.log10
import kotlin.math.sqrt

/**
 * Service au premier plan de type microphone : capture 16 kHz mono 16 bits,
 * écrit le PCM brut et un journal JSON par seconde dans le stockage privé de l'app.
 * Rien ne quitte l'appareil (l'app ne déclare pas la permission INTERNET).
 */
class CaptureService : Service() {

    companion object {
        const val ACTION_START = "fr.ouidire.natif.START"
        const val ACTION_STOP = "fr.ouidire.natif.STOP"
        private const val TAG = "OuiDireNatif"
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
        if (actif) return
        creerCanal()
        // Doit être appelé pendant que l'activité est visible (règle « while-in-use » du micro).
        startForeground(NOTIF_ID, notification(), ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE)

        val horo = SimpleDateFormat("yyyyMMdd-HHmmss", Locale.ROOT).format(Date())
        val dossier = File(filesDir, "seances/$horo").apply { mkdirs() }
        File(filesDir, "seances/derniere.txt").writeText(horo)
        journal = FileWriter(File(dossier, "journal.jsonl"), true)
        t0 = SystemClock.elapsedRealtime()
        instance = this
        actif = true
        journaliser("debut", "\"dossier\":\"$horo\"")

        registerReceiver(ecran, IntentFilter().apply {
            addAction(Intent.ACTION_SCREEN_OFF)
            addAction(Intent.ACTION_SCREEN_ON)
            addAction(Intent.ACTION_USER_PRESENT)
        })

        thread = Thread({ boucle(File(dossier, "audio.pcm")) }, "capture").apply { start() }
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
                }
                pcm.write(octets, 0, lus * 2)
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

    private fun arreter(raison: String) {
        if (actif) {
            actif = false
            thread?.join(2000)
            journaliser("arret", "\"raison\":\"$raison\"")
            runCatching { unregisterReceiver(ecran) }
        }
        synchronized(verrou) { journal?.close(); journal = null }
        instance = null
        stopForeground(STOP_FOREGROUND_REMOVE)
        stopSelf()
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
            .setContentTitle(getString(R.string.notif_titre))
            .setContentText(getString(R.string.notif_texte))
            .setContentIntent(ouvrir)
            .setOngoing(true)
            .setForegroundServiceBehavior(Notification.FOREGROUND_SERVICE_IMMEDIATE)
            .addAction(Notification.Action.Builder(null, getString(R.string.arreter), stop).build())
            .build()
    }
}
