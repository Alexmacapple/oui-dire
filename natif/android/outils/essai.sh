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
case "$CAS" in temoin|b1|b3|doze|sonde) ;; *) echo "Scénario inconnu." >&2; exit 1 ;; esac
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
MEM=""; LECTURE=""; PRISE=0; VEILLE=0; VOLET_OUVERT=0; MICRO_HOTE=0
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
  if [ "$VOLET_OUVERT" = 1 ]; then A shell cmd statusbar collapse || code=1; fi
  if [ "$VEILLE" = 1 ]; then reveiller || code=1; fi
  if [ "$PRISE" = 1 ]; then UI toucher "Arrêter l.enregistrement" || code=1; fi
  if [ "$MICRO_HOTE" = 1 ]; then
    if A emu avd hostmicoff >/dev/null; then MICRO_HOTE=0; else code=1; fi
  fi
  source=$(SwitchAudioSource -c -t input) || code=1
  if [ "$MICRO_HOTE" = 1 ]; then
    echo "Coupure du micro hôte non confirmée. Garder BlackHole 2ch et arrêter l’émulateur avant de rétablir l’entrée $MICRO_MAC." >&2
  elif [ "$source" = "BlackHole 2ch" ]; then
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
noter_pid() {
  local numero
  numero=$(A shell pidof "$PKG" | tr -d '\r') || return 1
  [[ "$numero" =~ ^[0-9]+$ ]] || return 1
  horo "$1 $numero"
}
if [ "$CAS" != sonde ]; then A logcat -b all -c || exit 1; fi
# Sons des touches coupés : la mise en veille de la sortie audio après un son de touche fait tomber
# l'entrée de l'émulateur (pcm_readi I/O error, zéros), constaté le 13 décembre 2026.
if [ "$CAS" != sonde ]; then A shell settings put system sound_effects_enabled 0 || exit 1; fi
# Sans ce basculement, l'entrée hôte peut rester muette après le démarrage (zéros insérés par le HAL).
sleep 1
MICRO_HOTE=1
A emu avd hostmicoff >/dev/null || exit 1
sleep 2
A emu avd hostmicon >/dev/null || exit 1
sleep 1
A shell input keyevent KEYCODE_WAKEUP; A shell wm dismiss-keyguard; sleep 1
A shell am start -W -n "$PKG/.MainActivity" >/dev/null || exit 1
sleep 2
PRECEDENTE=$(A shell -T run-as "$PKG" sh -c "'if [ -d files/seances ]; then cat files/seances/derniere.txt; else echo initial; fi'") || exit 1
ID_PATTERN='^[0-9]{8}-[0-9]{6}(-[1-9][0-9]*)?$'
[[ "$PRECEDENTE" = initial || "$PRECEDENTE" =~ $ID_PATTERN ]] || exit 1
UI toucher "Démarrer l.enregistrement" || { horo "bouton Démarrer introuvable"; UI capture "$OUT/echec.png"; exit 1; }
PRISE=1
sleep 2
# Demandes de permission au premier lancement (micro, puis notifications).
for _ in 1 2; do
  if UI textes | grep -E "^(Allow|While using the app|Only this time)" >/dev/null; then
    UI toucher "While using the app" 2>/dev/null || UI toucher "Allow"; sleep 2
  fi
done
sleep 1
UI textes | grep "Enregistrement en cours" >/dev/null || { horo "enregistrement non démarré"; UI capture "$OUT/echec.png"; exit 1; }
SEANCE=$(A shell -T run-as "$PKG" cat files/seances/derniere.txt) || exit 1
[[ "$SEANCE" != "$PRECEDENTE" && "$SEANCE" =~ $ID_PATTERN ]] || { horo "Identifiant de séance illisible"; exit 1; }
lire() { A shell -T run-as "$PKG" cat "files/seances/$SEANCE/$1"; }
J() { lire journal.jsonl; }
for _ in $(seq 60); do J | grep -E '"evt":"moteur_(pret|erreur)"' >/dev/null && break; sleep 1; done
J | grep -E '"evt":"(modele_verifie|sessions_creees|moteur_pret|moteur_erreur)"' | tee -a "$OUT/deroule.txt"
J | grep '"evt":"moteur_pret"' >/dev/null || { horo "moteur non prêt"; exit 1; }
# PSS toutes les 2 s pendant l'essai (repos avant la parole, puis transcription).
# MEMOIRE=0 désactive l'échantillonnage.
if [ "${MEMOIRE:-1}" = 1 ]; then
  ( while :; do echo "$(ms) $(A shell dumpsys meminfo $PKG | grep -E 'TOTAL PSS' | tr -s ' ' | tr -d '\r')"; sleep 2; done ) > "$OUT/memoire.txt" &
  MEM=$!
fi
sleep 4
t0=$(date +%s)
noter_pid "pid" || exit 1
T0MS=$(ms)
horo "essai $NOM, cas $CAS ; parole epoch_ms $T0MS"
options=(vol 0.5)
if [ "$CAS" = sonde ]; then options+=(trim 0 8); fi
sox -q "$AUDIO" -t coreaudio "BlackHole 2ch" "${options[@]}" &
LECTURE=$!
if [ "$CAS" != sonde ]; then
  # Départ et retour calés sur l'horloge de la parole (t=15 s et t=45 s), pas sur des sommes de pauses.
  jusqua() { while [ $(( $(ms) - T0MS )) -lt $(( $1 * 1000 )) ]; do sleep 0.2; done; }
  sleep 3; UI capture "$OUT/1-avant.png" || exit 1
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
  noter_pid "pid pendant l'absence" || exit 1
  if [ "${VOLET:-$([ "$CAS" = b1 ] && echo 1 || echo 0)}" = 1 ]; then
    # Exercer l’ouverture du volet sans archiver les notifications des autres applications.
    VOLET_OUVERT=1
    A shell cmd statusbar expand-notifications || exit 1
    sleep 2
    A shell cmd statusbar collapse || exit 1
    VOLET_OUVERT=0
  else
    UI capture "$OUT/2-absence.png" || exit 1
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
  sleep 3; UI capture "$OUT/3-retour.png" || exit 1
fi
wait "$LECTURE" || { LECTURE=""; horo "Échec de la lecture audio"; exit 1; }
LECTURE=""
horo "fin de la parole epoch_ms $(ms)"
A emu avd hostmicoff >/dev/null || exit 1
MICRO_HOTE=0
sleep 3
UI capture "$OUT/4-avant-arret.png" || exit 1
noter_pid "pid avant l'arrêt" || exit 1
UI toucher "Arrêter l.enregistrement" || exit 1
PRISE=0
sleep 1
horo "arrêt"
for _ in $(seq 120); do J | grep '"evt":"file_videe"' >/dev/null && break; sleep 1; done
for fichier in journal.jsonl segments.jsonl audio.pcm; do
  lire "$fichier" > "$OUT/$fichier.part" || exit 1
  [ -s "$OUT/$fichier.part" ] && mv "$OUT/$fichier.part" "$OUT/$fichier" || exit 1
done
grep '"evt":"file_videe"' "$OUT/journal.jsonl" | tail -1 | grep -q '"complet":true' || exit 1
if [ "$CAS" = sonde ]; then
  tail -12 "$OUT/journal.jsonl" || exit 1
  exit 0
fi
A logcat -b all -d > "$OUT/logcat.txt" || exit 1
# Toutes les lignes, quel que soit le paquet : l'app est la seule à enregistrer pendant l'essai.
grep -E "silencing record|App op 27" "$OUT/logcat.txt" > "$OUT/logcat-silence.txt"
grep -E "pcm_readi|I/O error" "$OUT/logcat.txt" > "$OUT/logcat-hal.txt"
grep -E "Process $PKG|Start proc [0-9]+:$PKG|Killing [0-9]+:$PKG" "$OUT/logcat.txt" > "$OUT/logcat-processus.txt"
horo "séance $SEANCE ; lignes « silencing » : $(wc -l < "$OUT/logcat-silence.txt" | tr -d ' ') (dont paquet : $(grep -c "$PKG" "$OUT/logcat-silence.txt")) ; énoncés : $(wc -l < "$OUT/segments.jsonl" | tr -d ' ') ; lignes HAL en erreur : $(wc -l < "$OUT/logcat-hal.txt" | tr -d ' ')"
