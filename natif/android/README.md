# Prototype Android natif d'Ouï-dire

## Pourquoi

La web app Ouï-dire transcrit une réunion hors connexion dans le navigateur. Sur Android, Chrome coupe le micro quelques secondes après le passage de la page à l'arrière-plan (autre app, écran éteint) : les paroles dites pendant l'absence sont perdues ([#20](https://github.com/Alexmacapple/oui-dire/issues/20)), et le journal d'essai web ne le voyait pas toujours ([#27](https://github.com/Alexmacapple/oui-dire/issues/27)). Ce prototype Kotlin vérifie qu'une app native garde le micro, puis la transcription, pendant l'absence.

## Ce qu'il fait

- Un écran unique « Démarrer / Arrêter l'enregistrement », qui affiche les derniers énoncés transcrits.
- Un service de premier plan de type `microphone`, lancé depuis l'écran visible, capte en 16 kHz mono 16 bits (`AudioRecord`, source `VOICE_RECOGNITION`) : étape 1.
- Le même service transcrit en direct (étape 2, [étude](docs/etude-transcription-native.md)) : modèle Cohere Transcribe 2 Nano de la web app, ONNX Runtime Android 1.32.0 sur CPU (4 fils), dans un fil dédié du service, jamais dans l'activité. Portage Kotlin de `features.ts`, `asr.ts` (sans horodatage des mots), `tokenizer.ts` et de la file de `live.ts` (validations définitives seulement, file bornée à 120 s, délai moteur de 180 s, une relance). Langue imposée : français.
- Par séance, dans le stockage privé (`files/seances/<horodatage>/`) : `audio.pcm`, `journal.jsonl` (une ligne par seconde et les événements, dont le chargement du moteur) et `segments.jsonl` (un énoncé validé par ligne : début, fin, texte, heure d'écriture, audio reçu à cet instant, délai, temps de calcul). Chaque énoncé est aussi écrit dans logcat sous l'étiquette `OUIDIRE_SEG`.
- Aucune permission `INTERNET` : rien ne quitte l'appareil. Le modèle n'est pas dans l'APK.

## Construire, installer, pousser le modèle

Prérequis : JDK 21, SDK Android dans `~/Library/Android/sdk` (`local.properties`, non versionné), le modèle dans `models/nano-q4/` du dépôt principal (non versionné, 308 Mo).

```bash
cd natif/android
JAVA_HOME=/opt/homebrew/opt/openjdk@21 ./gradlew assembleDebug
~/Library/Android/sdk/emulator/emulator -avd oui-dire-natif -port 5556 -allow-host-audio &
adb -s emulator-5556 install -r app/build/outputs/apk/debug/app-debug.apk
outils/pousser-modele.sh   # encodeur et décodeur, contrôlés au chargement contre app/assets/model.json
```

L'AVD `oui-dire-natif` est un Pixel 7 sous Android 16 (API 36, arm64). Les annexes (`model.json`, `tokenizer.json`, `mel_filters.bin`) sont copiées de `app/assets/` à la construction.

## Tests

- Refuser l’accès au micro, attendre au moins deux secondes et tourner l’écran. Le message doit rester lisible et indiquer comment rétablir l’accès. Autoriser ensuite le micro et démarrer un enregistrement. Le message doit disparaître.
- Pendant un enregistrement, passer en paysage sur un petit écran (essai à 1 540 × 840 pixels, 420 ppp). Agrandir le texte à 200 % et vérifier en thème clair et sombre que le bouton « Arrêter l’enregistrement » reste accessible sans défilement. Le toucher sans changer d’orientation et vérifier que l’état passe à « Enregistrement arrêté ».
- Parité des log-mel (JVM) : `python3 outils/reference_logmel.py ../../app/assets/reference/fr-courte.wav app/build/reference/fr-courte-logmel.f32`, puis `./gradlew testDebugUnitTest`. Référence numpy écrite à part et contrôlée par ONNX Runtime pour Python.
- Transcription sur l'émulateur : `outils/essai-asr.sh <sortie.txt>` lance un essai instrumenté (variante debug, sans bibliothèque de test). `fr-courte.wav` doit donner exactement la phrase de référence, et chaque fixture de `tests/fixtures/audio/` un WER d'au plus 15 %.

## Jouer un essai d'absence

1. `outils/preparer-reperes.sh reperes.wav` : les dix repères du protocole dits par la voix Thomas, séparés par 2 s (58 s).
2. `outils/essai.sh <nom> <temoin|b1|b3|doze> reperes.wav` : verrou audio partagé, entrée du Mac sur BlackHole 2ch, attente du moteur, parole à t = 0, départ à 15 s (Réglages pour `b1`, écran éteint pour `b3`, Doze forcé pour `doze`), retour à 45 s, arrêt, puis entrée remise sur le RØDE. Sorties dans `essais/<nom>/` (ignoré par Git).
3. `outils/analyse_asr.py essais/<nom> essais/<témoin>` (repères, heures d'écriture, délais, PID, PSS) et `outils/analyse.py essais/<nom> reperes.wav` (niveau capté par phrase).

Pannes de l'émulateur : l'entrée hôte tombe (`pcm_readi failed ... I/O error`, audio tout à zéro) quand la sortie audio se met en veille ; `essai.sh` coupe donc les sons des touches. Un essai « sourd » ne conclut rien : relancer et rejouer.

## Preuves et résultats

`preuves/` garde, par essai, le déroulé, le journal, les énoncés, les analyses, des extraits de logcat et des captures réduites, sans audio. Étape 1 : `temoin`, `b1-final`, `b3-r2`, `doze-r2`. Étape 2 : `asr/` (tests, mesures, synthèse), `temoin-asr`, `b1-asr-1`, `b1-asr-2`, `b3-asr-2`, `b3-asr-3`, et `sourd-b3-asr-1`, écarté.

Étape 2, sur émulateur ([synthèse](preuves/asr/synthese-essais.txt), [mesures](preuves/asr/mesures.txt)) :

- log-mel : écart maximal de 0,0 avec numpy ; texte exact sur `fr-courte.wav` ; WER de 0 %, 7,1 % et 13,8 % sur les fixtures.
- Départ vers Réglages et écran éteint, deux fois chacun : repères 4 à 7 tous transcrits et dits pendant l'absence, repères 3 à 7 écrits pendant l'absence, délai médian à l'arrière-plan de 0,94 à 1,11 fois celui du témoin (0,35 s), PID constant, aucune ligne `silencing`.
- **Critère « 10 repères sur 10 » non atteint au comptage strict** : 7 ou 8 sur 10 selon l'essai, 10 sur 10 par phrase. Les manques portent hors de l'absence : « Repère de » (deux) et « Repères neuf », que le modèle écrit aussi sur l'audio propre, décodé par ONNX Runtime pour Python, et « Repair 1 » sur l'audio capté.
- Rapport temps de calcul / parole : médiane d'environ 0,075. PSS : 300 à 311 Mo au repos, modèle chargé, et 461 à 484 Mo en pic. APK : 39 Mo, dont 36 Mo pour `libonnxruntime.so`, stocké sans compression.

## Ce qui n'est pas prouvé

- Tout a été mesuré sur émulateur, jamais sur un vrai téléphone : ni économiseurs d'énergie de constructeur, ni petits cœurs, ni chauffe, ni batterie. C'est l'étape 8 de l'étude, restante : un Android de milieu de gamme, 10 min puis 1 h.
- L'émulateur tourne sur les cœurs du Mac : aucun chiffre de débit ou de durée n'y vaut pour un téléphone.
- Les essais durent une minute : ni fuite de mémoire sur une heure, ni arriéré sur un appareil lent n'ont été observés. Après sept séances, le processus garde environ 48 Mo de plus qu'à son ouverture.
- L'essai Doze n'a pas été rejoué avec la transcription.
- Non portés : relectures provisoires, horodatage des mots, locuteurs, rattrapage de l'arriéré après l'arrêt.
