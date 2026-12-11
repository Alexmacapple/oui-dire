#!/bin/bash
# Essai d'absence du prototype natif, avec parole jouée dans BlackHole (entrée micro de l'émulateur).
# Usage : [VOLET=0|1] essai.sh <nom> <temoin|b1|b3|doze> <fichier-audio>
# VOLET=1 ouvre le volet des notifications pendant l'absence (défaut : en b1 seulement).
# Déroulé : démarrage depuis l'écran visible, parole à t=0, départ à t=15 s,
# retour à t=45 s, arrêt après la fin de la parole. Sorties dans ../essais/<nom>/.
set -u
NOM="$1"; CAS="$2"; AUDIO="$3"
D="$(cd "$(dirname "$0")" && pwd)"
ADB="$HOME/Library/Android/sdk/platform-tools/adb"
A() { "$ADB" -s emulator-5556 "$@"; }
PKG=fr.ouidire.natif
VERROU=/private/tmp/claude-501/s/803046726393/scratchpad/android/audio.lock
OUT="$D/../essais/$NOM"; mkdir -p "$OUT"
UI() { bash "$D/ui.sh" "$@"; }
ms() { python3 -c 'import time;print(int(time.time()*1000))'; }
t0=$(date +%s)
horo() { echo "[$(date +%H:%M:%S)] +$(( $(date +%s) - t0 ))s $*" | tee -a "$OUT/deroule.txt"; }

: > "$OUT/deroule.txt"
A logcat -c
# Sans ce basculement, l'entrée hôte peut rester muette après le démarrage (zéros insérés par le HAL).
A emu avd hostmicoff >/dev/null; sleep 1; A emu avd hostmicon >/dev/null
A shell input keyevent KEYCODE_WAKEUP; A shell wm dismiss-keyguard; sleep 1
A shell am start -W -n $PKG/.MainActivity >/dev/null; sleep 2
UI toucher "Démarrer l.enregistrement" || { horo "bouton Démarrer introuvable"; UI capture "$OUT/echec.png"; exit 1; }
sleep 2
# Demandes de permission au premier lancement (micro, puis notifications).
for _ in 1 2; do
  if UI textes | grep -qE "^(Allow|While using the app|Only this time)"; then
    UI toucher "While using the app" 2>/dev/null || UI toucher "Allow"; sleep 2
  fi
done
sleep 1
UI textes | grep -q "Enregistrement en cours" || { horo "enregistrement non démarré"; UI capture "$OUT/echec.png"; exit 1; }

until mkdir "$VERROU" 2>/dev/null; do sleep 2; done
trap 'rmdir "$VERROU" 2>/dev/null' EXIT
t0=$(date +%s)
horo "essai $NOM, cas $CAS ; parole epoch_ms $(ms)"
sox -q "$AUDIO" -t coreaudio "BlackHole 2ch" vol 0.5 &
LECTURE=$!
sleep 3; UI capture "$OUT/1-avant.png"
sleep 12
case "$CAS" in
  b1) horo "depart epoch_ms $(ms) : Réglages"; A shell am start -a android.settings.SETTINGS >/dev/null ;;
  b3|doze) horo "depart epoch_ms $(ms) : écran éteint"; A shell input keyevent KEYCODE_SLEEP
    if [ "$CAS" = doze ]; then
      A shell dumpsys battery unplug; sleep 2
      horo "force-idle : $(A shell dumpsys deviceidle force-idle | tr -d '\r')"
    fi ;;
  temoin) horo "depart epoch_ms $(ms) : aucun, reste au premier plan" ;;
esac
sleep 5
if [ "${VOLET:-$([ "$CAS" = b1 ] && echo 1 || echo 0)}" = 1 ]; then
  A shell cmd statusbar expand-notifications; sleep 2; UI capture "$OUT/2-absence-notification.png"
  UI textes > "$OUT/2-absence-textes.txt"; A shell cmd statusbar collapse
else
  UI capture "$OUT/2-absence.png"
fi
A shell dumpsys notification --noredact | grep -E "pkg=$PKG|android.title=|android.text=" > "$OUT/2-absence-notification-dumpsys.txt"
A shell dumpsys activity services $PKG | grep -E "isForeground|foregroundServiceType|ServiceRecord" > "$OUT/2-absence-service.txt"
sleep 21
if [ "$CAS" = doze ]; then
  horo "deep avant réveil : $(A shell dumpsys deviceidle get deep | tr -d '\r')"
  A shell dumpsys deviceidle unforce >/dev/null; A shell dumpsys battery reset
fi
horo "retour epoch_ms $(ms)"
if [ "$CAS" != temoin ]; then
  A shell input keyevent KEYCODE_WAKEUP; sleep 1; A shell wm dismiss-keyguard; sleep 1
  A shell am start -n $PKG/.MainActivity >/dev/null
fi
sleep 3; UI capture "$OUT/3-retour.png"
wait $LECTURE
rmdir "$VERROU"; trap - EXIT
horo "fin de la parole epoch_ms $(ms)"
sleep 2
UI toucher "Arrêter l.enregistrement"; sleep 2
horo "arrêt"
UI capture "$OUT/4-arret.png"
SEANCE=$(A shell run-as $PKG cat files/seances/derniere.txt | tr -d '\r')
A exec-out run-as $PKG cat files/seances/$SEANCE/journal.jsonl > "$OUT/journal.jsonl"
A exec-out run-as $PKG cat files/seances/$SEANCE/audio.pcm > "$OUT/audio.pcm"
A logcat -d > "$OUT/logcat.txt"
grep -E "silencing record|App op 27" "$OUT/logcat.txt" > "$OUT/logcat-silence.txt"
horo "séance $SEANCE ; lignes « silencing » dans logcat : $(wc -l < "$OUT/logcat-silence.txt" | tr -d ' ')"
