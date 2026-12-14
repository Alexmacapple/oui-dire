#!/bin/bash
# Sonde courte, avec les mêmes contrôles et la même remise en état que les essais longs.
set -eu
[ "$#" -eq 1 ] || { echo "Un fichier audio est attendu." >&2; exit 1; }
D="$(cd "$(dirname "$0")" && pwd)"
exec bash "$D/essai.sh" "sonde-$(date +%Y%m%d-%H%M%S)-$$" sonde "$1"
