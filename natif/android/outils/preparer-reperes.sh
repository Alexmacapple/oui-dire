#!/bin/bash
# Prépare la parole des essais : les dix repères dits par la voix Thomas, 16 kHz mono 16 bits,
# séparés par 2 s de silence (environ 60 s ; le repère 4 commence après le départ à 15 s,
# le repère 7 finit avant le retour à 45 s). Usage : preparer-reperes.sh <sortie.wav>
set -euo pipefail
D="$(cd "$(dirname "$0")" && pwd)"
T="$(mktemp -d)"; trap 'rm -rf "$T"' EXIT
i=0
while IFS= read -r ligne; do
  [ -z "$ligne" ] && continue
  i=$((i + 1))
  printf '%s\n' "$ligne" > "$T/l.txt"
  say -v Thomas -f "$T/l.txt" -o "$T/$i.wav" --data-format=LEI16@16000
  if [ $i -lt 10 ]; then sox "$T/$i.wav" "$T/p$i.wav" pad 0 2; else cp "$T/$i.wav" "$T/p$i.wav"; fi
done < "$D/reperes.txt"
sox $(for n in $(seq 1 $i); do echo "$T/p$n.wav"; done) "$1"
soxi -D "$1"
