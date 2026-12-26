# Recréer les émulateurs Android supprimés

Le 26 décembre 2026, deux émulateurs du Mac Studio ont été supprimés pour libérer de la place. Ils servaient à essayer la version web dans Chrome. Lus avant la suppression, ils ne contenaient ni compte, ni fichier, ni application ajoutée, à part le raccourci vers Ouï-dire sur `oui-dire-pixel`.

- `oui-dire-pixel` : Pixel 7, Android 16 (API 36), Chrome 133.0.6943.137. Essais des tickets [#20](https://github.com/Alexmacapple/oui-dire/issues/20) et [#28](https://github.com/Alexmacapple/oui-dire/issues/28).
- `oui-dire-37` : Pixel 7, Android 17 (image 37.2, pages de 16 Ko), Chrome 149.0.7827.5. Contre-essai du ticket #20.

`oui-dire-natif` est conservé : les scripts de `natif/android/outils/` l’exigent par son nom.

## Quand les recréer

- `oui-dire-pixel` : rejouer sur la version web la reprise après l’économiseur d’énergie (#28).
- `oui-dire-37` : comparer avec Android 17 ou un Chrome plus récent.

Les autres essais Android en attente demandent un vrai téléphone.

## Commandes

```bash
export ANDROID_HOME="$HOME/Library/Android/sdk"
export JAVA_HOME=/opt/homebrew/opt/openjdk@21
OUTILS="$ANDROID_HOME/cmdline-tools/latest/bin"

# Au choix : Android 16
NOM=oui-dire-pixel
IMAGE="system-images;android-36;google_apis_playstore;arm64-v8a"
# ou Android 17
NOM=oui-dire-37
IMAGE="system-images;android-37.2;google_apis_playstore_ps16k;arm64-v8a"

"$OUTILS/sdkmanager" "$IMAGE"    # télécharge l’image si elle manque
echo no | "$OUTILS/avdmanager" create avd -n "$NOM" -k "$IMAGE" -d pixel_7 -c 512M
sed -i '' 's/^hw.ramSize=.*/hw.ramSize=6G/' "$HOME/.android/avd/$NOM.avd/config.ini"
"$ANDROID_HOME/emulator/emulator" -avd "$NOM" -port 5584 &
```

Sur `oui-dire-pixel`, ouvrir ensuite <https://alexmacapple.github.io/oui-dire/> dans Chrome et l’ajouter à l’écran d’accueil. Sur Android 17, cette installation n’avait pas abouti.

## Vérifié le 26 décembre 2026

- Android 16 : un émulateur d’essai créé ainsi a démarré avec Android 16 et Chrome 133.0.6943.137, puis a été supprimé.
- Android 17 : la création passait avec l’image en révision 7, supprimée ensuite (8,2 Go). Google propose désormais la révision 8 : la version de Chrome peut différer de 149.0.7827.5. Le téléchargement et le démarrage d’un émulateur recréé n’ont pas été essayés.
