#!/bin/bash
# Essai instrumenté de la transcription sur emulator-5556 : texte exact de fr-courte.wav et WER des fixtures.
# Prérequis : APK debug installé, modèle poussé (pousser-modele.sh). Usage : essai-asr.sh [sortie.txt]
set -euo pipefail
D="$(cd "$(dirname "$0")" && pwd)"
R="$(cd "$D/../../.." && pwd)"
ADB="$HOME/Library/Android/sdk/platform-tools/adb"
A() { "$ADB" -s "${SERIE:-emulator-5556}" "$@"; }
PKG=fr.ouidire.natif
umask 077
A shell mkdir -p /data/local/tmp/ouidire-essais
A shell run-as $PKG mkdir -p files/essais-asr
for f in "$R"/tests/fixtures/audio/*.wav "$R"/tests/fixtures/audio/references.json; do
  n=$(basename "$f")
  A push "$f" /data/local/tmp/ouidire-essais/ >/dev/null
  A shell run-as $PKG cp "/data/local/tmp/ouidire-essais/$n" "files/essais-asr/$n"
done
A shell rm -r /data/local/tmp/ouidire-essais
resultat=$(A shell am instrument -w $PKG/.EssaiTranscription | tr -d '\r')
if [ "$#" -gt 0 ]; then
  printf '%s\n' "$resultat" > "$1"
else
  printf '%s\n' "$resultat"
fi
grep -qE '(^|[[:space:]])verdict=PASSED$' <<< "$resultat"
