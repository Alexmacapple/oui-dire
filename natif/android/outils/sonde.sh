#!/bin/bash
# Sonde courte : relance le micro hôte de l'émulateur, enregistre 8 s de parole,
# affiche les dernières secondes du journal. Usage : sonde.sh <fichier-audio>
set -u
ADB="$HOME/Library/Android/sdk/platform-tools/adb"
A() { "$ADB" -s emulator-5556 "$@"; }
D="$(cd "$(dirname "$0")" && pwd)"
L=/private/tmp/claude-501/s/803046726393/scratchpad/android/audio.lock
A emu avd hostmicoff; sleep 1; A emu avd hostmicon
A shell am start -W -n fr.ouidire.natif/.MainActivity >/dev/null; sleep 1
bash "$D/ui.sh" toucher "Démarrer l.enregistrement"; sleep 2
until mkdir "$L" 2>/dev/null; do sleep 2; done
sox -q "$1" -t coreaudio "BlackHole 2ch" vol 0.5 trim 0 8
rmdir "$L"
sleep 1; bash "$D/ui.sh" toucher "Arrêter l.enregistrement"; sleep 2
S=$(A shell run-as fr.ouidire.natif cat files/seances/derniere.txt | tr -d '\r')
A exec-out run-as fr.ouidire.natif cat "files/seances/$S/journal.jsonl" | tail -12
