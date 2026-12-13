# Prototype Android natif d'Ouï-dire

## Pourquoi

La web app Ouï-dire transcrit une réunion hors connexion dans le navigateur. Sur Android, Chrome coupe le micro quelques secondes après le passage de la page à l'arrière-plan (autre app, écran éteint) : les paroles dites pendant l'absence sont perdues ([#20](https://github.com/Alexmacapple/oui-dire/issues/20)), et le journal d'essai web ne le voyait pas toujours ([#27](https://github.com/Alexmacapple/oui-dire/issues/27)). Ce prototype Kotlin vérifie qu'une app native garde le micro, puis la transcription, pendant l'absence.

## Ce qu'il fait aujourd'hui (étape 1)

- Un écran unique « Démarrer / Arrêter l'enregistrement ».
- Un service de premier plan de type `microphone`, lancé depuis l'écran visible, capte en 16 kHz mono 16 bits (`AudioRecord`, source `VOICE_RECOGNITION`).
- Il écrit dans le stockage privé de l'app, par séance (`files/seances/<horodatage>/`) : le PCM brut (`audio.pcm`) et un journal JSON par seconde (`journal.jsonl` : RMS, part de zéros, silence imposé par le système, événements de premier plan, d'arrière-plan et d'écran).
- Aucune permission `INTERNET` : rien ne quitte l'appareil.

La transcription native (étape 2) est étudiée dans [docs/etude-transcription-native.md](docs/etude-transcription-native.md).

## Construire et installer

Prérequis : JDK 21, SDK Android dans `~/Library/Android/sdk` (`local.properties` pointe dessus, non versionné).

```bash
cd natif/android
JAVA_HOME=/opt/homebrew/opt/openjdk@21 ./gradlew assembleDebug
adb -s emulator-5556 install -r app/build/outputs/apk/debug/app-debug.apk
```

Les essais utilisent l'AVD `oui-dire-natif` (Pixel 7, Android 16, API 36, arm64), lancé sur le port 5556 :

```bash
~/Library/Android/sdk/emulator/emulator -avd oui-dire-natif -port 5556 -allow-host-audio &
```

## Jouer un essai

L'entrée micro de l'émulateur est l'entrée audio du Mac ; la parole y est envoyée par BlackHole 2ch.

1. Préparer la parole : `say -v Thomas -f outils/reperes.txt -o reperes.wav --data-format=LEI16@16000` (les dix repères du protocole `docs/protocoles/arriere-plan-telephone.md`).
2. Basculer l'entrée du Mac : `SwitchAudioSource -t input -s "BlackHole 2ch"`.
3. Lancer `outils/essai.sh <nom> <temoin|b1|b3|doze> reperes.wav` : démarrage, parole à t = 0, départ à 15 s (Réglages pour `b1`, écran éteint pour `b3`, Doze forcé pour `doze`), retour à 45 s, arrêt. Sorties dans `essais/<nom>/` (ignoré par Git).
4. Analyser : `outils/analyse.py essais/<nom> reperes.wav` (niveau capté par phrase repère, secondes nulles, silence imposé).
5. Remettre l'entrée du Mac sur le micro habituel.

`outils/sonde.sh` fait une capture courte de contrôle ; `outils/ui.sh` lit et touche l'écran de l'émulateur.

Panne connue : le HAL audio de l'émulateur peut tomber (`pcm_readi failed ... I/O error` dans logcat) et ne rendre que des zéros. Un essai « sourd » ne conclut rien : relancer `adb emu avd hostmicon` ou l'émulateur, puis rejouer.

## Preuves

`preuves/` garde, par essai, le déroulé, le journal, l'analyse, les extraits de logcat et des captures d'écran (sans audio). Essais retenus : `temoin`, `b1-final`, `b3-r2`, `doze-r2`, sans seconde nulle ni ligne `silencing record` pendant l'absence. `preuves/sons-concurrents.txt` documente un essai pollué par un son étranger dans BlackHole.

## Ce qui n'est pas prouvé

- Tout a été mesuré sur émulateur, jamais sur un vrai téléphone : ni économiseurs d'énergie de constructeur, ni petits cœurs, ni chauffe, ni batterie.
- L'émulateur tourne sur les cœurs du Mac : aucune mesure de débit ou de durée n'y vaut pour un téléphone.
- Les essais durent environ une minute ; une réunion d'une heure n'a pas été jouée.
