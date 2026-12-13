#!/bin/bash
# Essai d'absence du prototype natif, avec parole jouée dans BlackHole (entrée micro de l'émulateur).
# Usage : [VOLET=0|1] essai.sh <nom> <temoin|b1|b3|doze> <fichier-audio>
# VOLET=1 ouvre le volet des notifications pendant l'absence (défaut : en b1 seulement).
# Déroulé : démarrage depuis l'écran visible, attente du moteur de transcription, parole à t=0,
# départ à t=15 s, retour à t=45 s, arrêt après la fin de la parole, attente de la file du moteur.
# L’entrée du Mac passe sur BlackHole sous verrou partagé, puis retrouve sa source initiale.
# Sorties dans ../essais/<nom>/ (journal, segments transcrits, PSS, PID, logcat).
set -uo pipefail
umask 077
[ "$#" -eq 3 ] || { echo "Nom, scénario et fichier audio attendus." >&2; exit 1; }
NOM="$1"; CAS="$2"; AUDIO="$3"
case "$CAS" in temoin|b1|b3|doze) ;; *) echo "Scénario inconnu." >&2; exit 1 ;; esac
[ -s "$AUDIO" ] || { echo "Fichier audio absent ou vide." >&2; exit 1; }
D="$(cd "$(dirname "$0")" && pwd)" || exit 1
export ADB="${ANDROID_HOME:-$HOME/Library/Android/sdk}/platform-tools/adb"
export SERIE=emulator-5556
A() { "$ADB" -s "$SERIE" "$@"; }
PKG=fr.ouidire.natif
VERROU="${TMPDIR:-/tmp}/oui-dire-audio-$UID.lock"
OUT="$D/../essais/$NOM"
mkdir -p "$D/../essais" && mkdir "$OUT" || exit 1
UI() { bash "$D/ui.sh" "$@"; }
ms() { python3 -c 'import time;print(int(time.time()*1000))'; }
t0=$(date +%s)
horo() { echo "[$(date +%H:%M:%S)] +$(( $(date +%s) - t0 ))s $*" | tee -a "$OUT/deroule.txt"; }

nom_avd=$(A emu avd name) || exit 1
[ "${nom_avd%%$'\n'*}" = "oui-dire-natif" ] || { echo "Émulateur inattendu." >&2; exit 1; }
services=$(A shell dumpsys activity services "$PKG") || exit 1
[[ "$services" != *"isForeground=true"* ]] || { echo "Prise en cours." >&2; exit 1; }
mkdir "$VERROU" || { echo "Verrou audio indisponible : $VERROU" >&2; exit 1; }
MICRO_MAC="$(SwitchAudioSource -c -t input)" || { rmdir "$VERROU"; exit 1; }
MEM=""; LECTURE=""; PRISE=0; VEILLE=0
reveiller() {
  local erreur=0
  if [ "$CAS" = doze ]; then
    A shell dumpsys deviceidle unforce >/dev/null || erreur=1
    A shell dumpsys battery reset || erreur=1
  fi
  A shell input keyevent KEYCODE_WAKEUP || erreur=1
  sleep 1
  A shell wm dismiss-keyguard || erreur=1
  sleep 1
  A shell am start -n "$PKG/.MainActivity" >/dev/null || erreur=1
  return "$erreur"
}
liberer() {
  local code=$? source
  trap - EXIT
  [ -z "$MEM" ] || kill "$MEM" 2>/dev/null || :
  [ -z "$LECTURE" ] || kill "$LECTURE" 2>/dev/null || :
  if [ "$VEILLE" = 1 ]; then reveiller || code=1; fi
  if [ "$PRISE" = 1 ]; then UI toucher "Arrêter l.enregistrement" || code=1; fi
  A emu avd hostmicoff >/dev/null || code=1
  source=$(SwitchAudioSource -c -t input) || code=1
  if [ "$source" = "BlackHole 2ch" ]; then
    SwitchAudioSource -t input -s "$MICRO_MAC" >/dev/null || code=1
    [ "$(SwitchAudioSource -c -t input)" = "$MICRO_MAC" ] || code=1
  fi
  rmdir "$VERROU" || code=1
  if [ "$code" != 0 ]; then echo "Essai incomplet. Vérifier la prise et l’entrée audio." >&2; fi
  exit "$code"
}
trap liberer EXIT
trap 'exit 1' INT TERM HUP
SwitchAudioSource -t input -s "BlackHole 2ch" >/dev/null || exit 1
[ "$(SwitchAudioSource -c -t input)" = "BlackHole 2ch" ] || exit 1
horo "entrée du Mac : $(SwitchAudioSource -c -t input)"
pid() { A shell pidof $PKG | tr -d '\r'; }
A logcat -b all -c || exit 1
# Sons des touches coupés : la mise en veille de la sortie audio après un son de touche fait tomber
# l'entrée de l'émulateur (pcm_readi I/O error, zéros), constaté le 13 décembre 2026.
A shell settings put system sound_effects_enabled 0
# Sans ce basculement, l'entrée hôte peut rester muette après le démarrage (zéros insérés par le HAL).
sleep 1; A emu avd hostmicoff >/dev/null || exit 1; sleep 2; A emu avd hostmicon >/dev/null || exit 1; sleep 1
A shell input keyevent KEYCODE_WAKEUP; A shell wm dismiss-keyguard; sleep 1
A shell am start -W -n "$PKG/.MainActivity" >/dev/null || exit 1
sleep 2
PRECEDENTE=$(A shell -T run-as "$PKG" sh -c "'if [ -d files/seances ]; then cat files/seances/derniere.txt; else echo initial; fi'") || exit 1
[[ "$PRECEDENTE" = initial || "$PRECEDENTE" =~ ^[0-9]{8}-[0-9]{6}$ ]] || exit 1
UI toucher "Démarrer l.enregistrement" || { horo "bouton Démarrer introuvable"; UI capture "$OUT/echec.png"; exit 1; }
PRISE=1
sleep 2
# Demandes de permission au premier lancement (micro, puis notifications).
for _ in 1 2; do
  if UI textes | grep -qE "^(Allow|While using the app|Only this time)"; then
    UI toucher "While using the app" 2>/dev/null || UI toucher "Allow"; sleep 2
  fi
done
sleep 1
UI textes | grep -q "Enregistrement en cours" || { horo "enregistrement non démarré"; UI capture "$OUT/echec.png"; exit 1; }
SEANCE=$(A shell -T run-as "$PKG" cat files/seances/derniere.txt) || exit 1
[[ "$SEANCE" != "$PRECEDENTE" && "$SEANCE" =~ ^[0-9]{8}-[0-9]{6}$ ]] || { horo "Identifiant de séance illisible"; exit 1; }
lire() { A shell -T run-as "$PKG" cat "files/seances/$SEANCE/$1"; }
J() { lire journal.jsonl; }
for _ in $(seq 60); do J | grep -qE '"evt":"moteur_(pret|erreur)"' && break; sleep 1; done
J | grep -E '"evt":"(modele_verifie|sessions_creees|moteur_pret|moteur_erreur)"' | tee -a "$OUT/deroule.txt"
J | grep -q '"evt":"moteur_pret"' || { horo "moteur non prêt"; exit 1; }
# PSS toutes les 2 s pendant l'essai (repos avant la parole, puis transcription).
# MEMOIRE=0 désactive l'échantillonnage.
if [ "${MEMOIRE:-1}" = 1 ]; then
  ( while :; do echo "$(ms) $(A shell dumpsys meminfo $PKG | grep -E 'TOTAL PSS' | tr -s ' ' | tr -d '\r')"; sleep 2; done ) > "$OUT/memoire.txt" &
  MEM=$!
fi
sleep 4
t0=$(date +%s)
horo "pid $(pid)"
T0MS=$(ms)
horo "essai $NOM, cas $CAS ; parole epoch_ms $T0MS"
sox -q "$AUDIO" -t coreaudio "BlackHole 2ch" vol 0.5 &
LECTURE=$!
# Départ et retour calés sur l'horloge de la parole (t=15 s et t=45 s), pas sur des sommes de pauses.
jusqua() { while [ $(( $(ms) - T0MS )) -lt $(( $1 * 1000 )) ]; do sleep 0.2; done; }
sleep 3; UI capture "$OUT/1-avant.png"
jusqua 15
if [ "$CAS" != temoin ]; then VEILLE=1; fi
case "$CAS" in
  b1) horo "depart epoch_ms $(ms) : Réglages"; A shell am start -a android.settings.SETTINGS >/dev/null || exit 1 ;;
  b3|doze) horo "depart epoch_ms $(ms) : écran éteint"; A shell input keyevent KEYCODE_SLEEP || exit 1
    if [ "$CAS" = doze ]; then
      A shell dumpsys battery unplug || exit 1; sleep 2
      veille=$(A shell -T dumpsys deviceidle force-idle) || exit 1
      horo "force-idle : $veille"
    fi ;;
  temoin) horo "depart epoch_ms $(ms) : aucun, reste au premier plan" ;;
esac
sleep 5
horo "pid pendant l'absence $(pid)"
if [ "${VOLET:-$([ "$CAS" = b1 ] && echo 1 || echo 0)}" = 1 ]; then
  A shell cmd statusbar expand-notifications; sleep 2; UI capture "$OUT/2-absence-notification.png"
  UI textes > "$OUT/2-absence-textes.txt"; A shell cmd statusbar collapse
else
  UI capture "$OUT/2-absence.png"
fi
# La preuve ne conserve que les métadonnées des notifications de cette application.
A shell dumpsys notification | awk -v pkg="pkg=$PKG " 'index($0, pkg)' > "$OUT/2-absence-notification-dumpsys.txt" || exit 1
A shell dumpsys activity services $PKG | grep -E "isForeground|foregroundServiceType|ServiceRecord" > "$OUT/2-absence-service.txt"
# Lire le fichier avant de réveiller l’appareil, indépendamment du bilan final.
jusqua 44
if A shell -T run-as "$PKG" cat "files/seances/$SEANCE/segments.jsonl" > "$OUT/avant-retour.jsonl"; then
  horo "lecture du disque avant retour $(ms)"
else
  horo "lecture impossible avant le retour"
fi
jusqua 45
if [ "$CAS" = doze ]; then
  veille=$(A shell -T dumpsys deviceidle get deep) || exit 1
  horo "deep avant réveil : $veille"
fi
horo "retour epoch_ms $(ms)"
if [ "$VEILLE" = 1 ]; then
  reveiller || exit 1
  VEILLE=0
fi
sleep 3; UI capture "$OUT/3-retour.png"
wait "$LECTURE" || { LECTURE=""; horo "Échec de la lecture audio"; exit 1; }
LECTURE=""
horo "fin de la parole epoch_ms $(ms)"
A emu avd hostmicoff >/dev/null || exit 1
sleep 3
UI capture "$OUT/4-avant-arret.png"
horo "pid avant l'arrêt $(pid)"
UI toucher "Arrêter l.enregistrement" || exit 1
PRISE=0
sleep 1
horo "arrêt"
for _ in $(seq 120); do J | grep -q '"evt":"file_videe"' && break; sleep 1; done
for fichier in journal.jsonl segments.jsonl audio.pcm; do
  lire "$fichier" > "$OUT/$fichier.part" || exit 1
  [ -s "$OUT/$fichier.part" ] && mv "$OUT/$fichier.part" "$OUT/$fichier" || exit 1
done
grep -q '"evt":"file_videe"' "$OUT/journal.jsonl" || exit 1
A logcat -b all -d > "$OUT/logcat.txt" || exit 1
# Toutes les lignes, quel que soit le paquet : l'app est la seule à enregistrer pendant l'essai.
grep -E "silencing record|App op 27" "$OUT/logcat.txt" > "$OUT/logcat-silence.txt"
grep -E "pcm_readi|I/O error" "$OUT/logcat.txt" > "$OUT/logcat-hal.txt"
grep -E "OUIDIRE_SEG" "$OUT/logcat.txt" > "$OUT/logcat-seg.txt"
grep -E "Process $PKG|Start proc [0-9]+:$PKG|Killing [0-9]+:$PKG" "$OUT/logcat.txt" > "$OUT/logcat-processus.txt"
horo "séance $SEANCE ; lignes « silencing » : $(wc -l < "$OUT/logcat-silence.txt" | tr -d ' ') (dont paquet : $(grep -c "$PKG" "$OUT/logcat-silence.txt")) ; énoncés : $(wc -l < "$OUT/segments.jsonl" | tr -d ' ') ; lignes HAL en erreur : $(wc -l < "$OUT/logcat-hal.txt" | tr -d ' ')"
