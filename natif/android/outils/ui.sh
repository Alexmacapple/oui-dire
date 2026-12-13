#!/bin/bash
# Outils d'interface pour l'émulateur du prototype natif (toujours emulator-5556).
# Adapté de l'outil des essais web ; usage : ui.sh textes | toucher "motif" | capture fichier.png
ADB="${ADB:-$HOME/Library/Android/sdk/platform-tools/adb}"
SERIE="${SERIE:-emulator-5556}"
DIR="$(cd "$(dirname "$0")" && pwd)"

dump() {
  "$ADB" -s "$SERIE" shell uiautomator dump /sdcard/ui.xml >/dev/null 2>&1 || return 1
  "$ADB" -s "$SERIE" exec-out cat /sdcard/ui.xml > "$DIR/ui.xml"
}

textes() {
  dump || return 1
  grep -oE '(text|content-desc)="[^"]+"' "$DIR/ui.xml" | sed -E 's/^(text|content-desc)="//; s/"$//' | sort -u
}

# Touche le premier nœud dont text ou content-desc correspond au motif (regex étendue).
toucher() {
  dump || return 1
  local ligne x1 y1 x2 y2
  ligne="$(grep -oE '<node [^>]*>' "$DIR/ui.xml" | grep -E "(text|content-desc)=\"$1\"" | head -1)"
  if [ -z "$ligne" ]; then echo "introuvable : $1" >&2; return 1; fi
  read -r x1 y1 x2 y2 < <(echo "$ligne" | grep -oE 'bounds="\[[0-9]+,[0-9]+\]\[[0-9]+,[0-9]+\]"' | grep -oE '[0-9]+' | tr '\n' ' ')
  "$ADB" -s "$SERIE" shell input tap $(( (x1 + x2) / 2 )) $(( (y1 + y2) / 2 ))
}

capture() {
  "$ADB" -s "$SERIE" exec-out screencap -p > "$1"
}

"$@"
