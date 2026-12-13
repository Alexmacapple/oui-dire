#!/bin/bash
# Pousse le modèle (non versionné) dans le stockage privé de l'app installée, sur emulator-5556 par défaut.
# Usage : pousser-modele.sh [dossier-modele]   (défaut : models/nano-q4 du dépôt principal)
# Seuls les fichiers de la transcription sont poussés (pas align.onnx). L'app contrôle taille et sha256
# contre app/assets/model.json au chargement.
set -euo pipefail
SRC="${1:-$HOME/Claude/git-hors-workflow/oui-dire/models/nano-q4}"
ADB="$HOME/Library/Android/sdk/platform-tools/adb"
A() { "$ADB" -s "${SERIE:-emulator-5556}" "$@"; }
PKG=fr.ouidire.natif
A shell mkdir -p /data/local/tmp/ouidire-modele
A shell run-as $PKG mkdir -p files/models/nano-q4
for f in encoder.onnx encoder.onnx.data decoder.onnx decoder.onnx.data; do
  A push "$SRC/$f" /data/local/tmp/ouidire-modele/ >/dev/null
  A shell run-as $PKG cp /data/local/tmp/ouidire-modele/$f files/models/nano-q4/$f
  A shell rm /data/local/tmp/ouidire-modele/$f
  echo "$f : $(A shell run-as $PKG stat -c %s files/models/nano-q4/$f | tr -d '\r') octets"
done
