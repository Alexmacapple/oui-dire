# Prototype Android natif d'Ouï-dire

## Pourquoi

La web app Ouï-dire transcrit une réunion hors connexion dans le navigateur. Sur Android, Chrome coupe le micro quelques secondes après le passage de la page à l'arrière-plan (autre app, écran éteint) : les paroles dites pendant l'absence sont perdues ([#20](https://github.com/Alexmacapple/oui-dire/issues/20)), et le journal d'essai web ne le voyait pas toujours ([#27](https://github.com/Alexmacapple/oui-dire/issues/27)). Ce prototype Kotlin vérifie qu'une app native garde le micro, puis la transcription, pendant l'absence.

## Ce qu'il fait

- Un écran unique « Démarrer / Arrêter l'enregistrement », qui affiche les derniers énoncés transcrits.
- Un service de premier plan de type `microphone`, lancé depuis l'écran visible, capte en 16 kHz mono 16 bits (`AudioRecord`, source `VOICE_RECOGNITION`) : étape 1.
- Le même service transcrit en direct (étape 2, [étude](docs/etude-transcription-native.md)) : modèle Cohere Transcribe 2 Nano de la web app, ONNX Runtime Android 1.32.0 sur CPU (4 fils), dans un fil dédié du service, jamais dans l'activité. Portage Kotlin de `features.ts`, `asr.ts` (sans horodatage des mots), `tokenizer.ts` et de la file de `live.ts` (validations définitives seulement, file bornée à 120 s, délai moteur de 180 s, une relance). Langue imposée : français.
- Par séance, dans le stockage privé (`files/seances/<horodatage>/`) : `audio.pcm`, `journal.jsonl` (une ligne par seconde et les événements, dont le chargement du moteur) et `segments.jsonl` (un énoncé validé par ligne : début, fin, texte, heure d'écriture, audio reçu à cet instant, délai, temps de calcul). Chaque énoncé est aussi écrit dans logcat sous l'étiquette `OUIDIRE_SEG`.
- L’APK ne contient pas le modèle. L’utilisateur peut le télécharger à la demande ou le transférer par câble. Après effacement, il faudra le réinstaller.

## Réseau : le téléchargement du modèle, et rien d'autre

La permission `INTERNET` existe pour un seul usage : télécharger les quatre fichiers utiles du modèle (`encoder.onnx`, `encoder.onnx.data`, `decoder.onnx`, `decoder.onnx.data`, 293 336 602 octets ; pas `align.*`), avec la même garantie que la web app. `ACCESS_NETWORK_STATE` sert seulement à signaler un réseau mobile ou limité.

- **Ce qui sort de l'appareil** : des requêtes `GET` vers `https://huggingface.co/<repo>/resolve/<révision>/<fichier>` (dépôt et révision épinglée de `app/assets/model.json`), puis vers le CDN où Hugging Face redirige (`us.aws.cdn.hf.co`, mesuré). Ces serveurs voient l'adresse IP, l'heure, les fichiers demandés, les en-têtes `Range` et le User-Agent générique `OuiDire-natif` : ni modèle d'appareil, ni identifiant, ni cookie. Jamais d'audio, de texte ni de télémétrie.
- **Politique dans le code**, en un seul composant (`reseau/`) : HTTPS seulement ; requête initiale exactement sous `huggingface.co/<repo>/resolve/<révision>/` ; redirections suivies à la main, chaque destination contrôlée avant toute requête vers elle (le même préfixe, ou un hôte se terminant par `.hf.co`), cinq sauts au plus. `network_security_config` interdit le trafic en clair.
- **Robustesse** : chaque fichier s'écrit dans `<nom>.part` ; une coupure après des octets reçus relance au même octet par en-tête `Range` (cinq fois au plus), une réponse 200 à la place de 206 fait repartir du début, 60 s sans octet reçu valent coupure. Taille puis sha256 sont contrôlés avant le renommage vers `files/models/nano-q4/<nom>` : un fichier faux est supprimé avec une erreur. Le moteur recontrôle taille et sha256 à chaque chargement, comme avant.
- **Premier lancement** : l'écran dit que le modèle manque et propose « Télécharger le modèle (≈ 293 Mo) » ; rien ne part sans ce geste. Sur un réseau mobile ou limité, il conseille le Wi-Fi. Il montre la progression, puis les erreurs en français. « Démarrer l'enregistrement » reste grisé tant que les quatre fichiers ne sont pas tous en place. Si l'app est fermée en cours de route, le `.part` reste : l'écran propose « Reprendre le téléchargement (N Mo restants) » et repart du même octet.
- **Ensuite** : une fois les fichiers en place, aucune requête n'est faite (le téléchargeur saute les fichiers présents, et aucune autre classe n'emploie d'API réseau : `AucuneAutreConnexionTest`).
- `outils/pousser-modele.sh` écrit dans le même dossier. L’écran indique « Modèle disponible sur cet appareil » après avoir contrôlé la présence et la taille des fichiers. Pour les fichiers transférés par câble, le moteur vérifie l’empreinte SHA-256 au chargement.

## Construire, installer, pousser le modèle

Prérequis : JDK 21, SDK Android dans `~/Library/Android/sdk` (`local.properties`, non versionné) ; pour le pousser par câble plutôt que le télécharger, le modèle dans `models/nano-q4/` du dépôt principal (non versionné, 308 Mo avec `align.*`).

```bash
cd natif/android
JAVA_HOME=/opt/homebrew/opt/openjdk@21 ./gradlew assembleDebug
~/Library/Android/sdk/emulator/emulator -avd oui-dire-natif -port 5556 -allow-host-audio &
adb -s emulator-5556 install -r app/build/outputs/apk/debug/app-debug.apk
outils/pousser-modele.sh   # facultatif : sinon, toucher « Télécharger le modèle » dans l'app
```

L'AVD `oui-dire-natif` est un Pixel 7 sous Android 16 (API 36, arm64). Pour les deux émulateurs de la version web, supprimés, voir [comment les recréer](../../docs/protocoles/recreer-emulateurs-android.md). Les annexes (`model.json`, `tokenizer.json`, `mel_filters.bin`) sont copiées de `app/assets/` à la construction.

## Tests

- Refuser l’accès au micro, attendre au moins deux secondes et tourner l’écran. Le message doit rester lisible et indiquer comment rétablir l’accès. Autoriser ensuite le micro et démarrer un enregistrement. Le message doit disparaître.
- Pendant un enregistrement, passer en paysage sur un petit écran (essai à 1 540 × 840 pixels, 420 ppp). Agrandir le texte à 200 % et vérifier en thème clair et sombre que le bouton « Arrêter l’enregistrement » reste accessible sans défilement. Le toucher sans changer d’orientation et vérifier que l’état passe à « Enregistrement arrêté ».
- Téléchargement (JVM, `reseau/TelechargeurTest`, `reseau/PolitiqueReseauTest`) : serveurs HTTP locaux du JDK, politique pointée sur eux par le constructeur interne ; téléchargement vérifié, coupure puis reprise par `Range`, `.part` repris à la réouverture, `Range` refusé puis repli, sha256 ou taille faux (fichier supprimé), redirection admise ou refusée sans requête vers l'hôte refusé, sauts et tentatives bornés, délai d'inactivité, modèle en place sans requête ; politique de production (hors préfixe, `xx.hf.co`, `hf.co.evil.com`, `http://`). `AucuneAutreConnexionTest` garde le composant réseau unique et l'absence de dépendance réseau. Preuves : `preuves/telechargement/`.
- Parité des log-mel (JVM) : `python3 outils/reference_logmel.py ../../app/assets/reference/fr-courte.wav app/build/reference/fr-courte-logmel.f32`, puis `./gradlew testDebugUnitTest`. Référence numpy écrite à part et contrôlée par ONNX Runtime pour Python.
- Transcription sur l'émulateur : `outils/essai-asr.sh <sortie.txt>` lance un essai instrumenté (variante debug, sans bibliothèque de test). `fr-courte.wav` doit donner exactement la phrase de référence, et chaque fixture de `tests/fixtures/audio/` un WER d'au plus 15 %.

## Jouer un essai d'absence

Chaque prise réserve un dossier neuf. Deux prises à la même seconde locale, par exemple lors du passage à l’heure d’hiver, ont des noms distincts grâce à un suffixe numérique (`-1`, `-2`…). Pendant la fin de la transcription, les commandes de démarrage et d’arrêt restent désactivées. Le texte des énoncés est conservé dans la séance et ne figure plus dans le journal système.

1. `outils/preparer-reperes.sh reperes.wav` : les dix repères du protocole dits par la voix Thomas, séparés par 2 s (58 s).
2. Lancer `bash outils/essai.sh <nom> <temoin|b1|b3|doze> reperes.wav`. Le script réserve l’entrée audio du Mac, sélectionne BlackHole 2ch, attend le moteur et lance la parole. À 15 s, il ouvre les Réglages (`b1`), éteint l’écran (`b3`) ou force la veille profonde (`doze`). Il lit le fichier de transcription à 44 s, avant le retour à 45 s. Il coupe ensuite l’entrée hôte de l’émulateur et rétablit la source initiale du Mac. Les résultats restent dans `essais/<nom>/`, ignoré par Git.
3. Lancer `python3 outils/analyse_asr.py essais/<nom> essais/<témoin>` et `python3 outils/analyse.py essais/<nom> reperes.wav`. Comparer les délais sur la même fenêtre. Un relevé absent, tardif ou incompatible avec le fichier final donne « non mesuré ». Seules les lignes complètes du relevé comptent. Voir les [essais en veille profonde](../../docs/protocoles/continuite-android-2026-12-13.md).

Choisir un nom de dossier inédit pour chaque essai. Si le verrou audio est occupé, le script s’arrête sans modifier le micro. Une lecture ADB en échec invalide l’identification de la prise. La collecte exige un nouvel identifiant et une fin de traitement complète. En cas d’interruption, vérifier les messages de remise en état avant de recommencer.

La sonde courte `bash outils/sonde.sh reperes.wav` utilise le même verrou et limite la lecture à huit secondes. Si la coupure du micro hôte échoue, l’entrée reste sur BlackHole 2ch. Arrêter l’émulateur avant de rétablir l’entrée initiale. En mode `b1`, le volet est ouvert puis refermé sans capture de son contenu. Seules les métadonnées des notifications d’Ouï-dire sont relevées.

Pour tester les analyses et les scripts de prise avec des doubles d’ADB et des outils audio, exécuter `python3 -m unittest discover -s outils` depuis `natif/android`.

## Endurance en veille profonde sur émulateur

L’[essai automatisé](outils/essai_endurance.py) répète les dix phrases fictives chaque minute, sans ouvrir le micro du Mac. Il accepte une durée entière de 1 à 60 minutes. Commencer par une minute. L’essai utilise ADB, Python 3.12, SoX et Node.js. La préparation des phrases utilise la voix Thomas de macOS.

Utiliser une instance de test dédiée à la place de l’émulateur décrit plus haut. La configuration gRPC autorise uniquement l’injection audio sans jeton sur le port local 18656. Ne pas exposer ce port. L’option `-read-only` abandonne les changements de l’instance à sa fermeture. Garder les ports 5556 et 18656 pour ce seul essai.

```bash
# Depuis natif/android, avec le SDK et l’APK de débogage déjà construits
export ANDROID_HOME="$HOME/Library/Android/sdk"
export PATH="$ANDROID_HOME/platform-tools:$PATH"
mkdir -p essais
bash outils/preparer-reperes.sh essais/reperes.wav
"$ANDROID_HOME/emulator/emulator" -avd oui-dire-natif -port 5556 \
  -read-only -no-snapshot -no-boot-anim -no-window -gpu auto \
  -grpc 18656 -grpc-use-jwt -grpc-allowlist "$PWD/outils/audio-emulateur.json" &
adb -s emulator-5556 wait-for-device
until [ "$(adb -s emulator-5556 shell getprop sys.boot_completed | tr -d '\r')" = 1 ]; do sleep 2; done
adb -s emulator-5556 install -r app/build/outputs/apk/debug/app-debug.apk
adb -s emulator-5556 shell pm grant fr.ouidire.natif android.permission.RECORD_AUDIO
adb -s emulator-5556 shell pm grant fr.ouidire.natif android.permission.POST_NOTIFICATIONS
adb -s emulator-5556 shell settings put system sound_effects_enabled 0
adb -s emulator-5556 shell settings put system lockscreen_sounds_enabled 0
# Si le modèle manque sur l’AVD, lancer ici bash outils/pousser-modele.sh.
python3 outils/essai_endurance.py 1 essais/reperes.wav
python3 outils/essai_endurance.py 10 essais/reperes.wav
adb -s emulator-5556 emu kill
```

Le programme affiche le dossier de sortie dans `essais/`. Il éteint l’écran à 15 s, force la veille profonde, lit le fichier de transcription chaque minute et réveille l’émulateur 15 s avant la fin. Le relevé à 57 s attend les neuf premiers repères de la minute. Pour la dernière minute, il intervient à 43 s et attend les sept premiers. La première minute exclut les trois repères commencés avant le départ du contrôle en veille.

Pour recalculer le bilan sans relancer l’émulateur, utiliser `python3 outils/endurance.py <dossier> <minutes>`. Le code de sortie vaut 1 dès qu’un contrôle de continuité échoue. Examiner les plages nulles, les fins de phrase, la mémoire et les relevés. Un mot-clé ne prouve pas l’exactitude de toute une phrase. Une seconde entièrement nulle peut aussi correspondre au silence ajouté entre deux séries. L’analyse conserve ce signal même dans ce cas. Le décompte des numéros exacts reste distinct.

Les fichiers de travail contiennent la voix de référence et le texte synthétique. Ne jamais utiliser un enregistrement de réunion. Voir le [bilan des essais d’endurance](../../docs/protocoles/endurance-android-2026-12-13.md).

Pannes de l'émulateur : l'entrée hôte tombe (`pcm_readi failed ... I/O error`, audio tout à zéro) quand la sortie audio se met en veille ; `essai.sh` coupe donc les sons des touches. Un essai « sourd » ne conclut rien : relancer et rejouer.

## Preuves et résultats

`preuves/` garde, par essai, le déroulé, le journal, les énoncés, les analyses, des extraits de logcat et des captures réduites, sans audio. Étape 1 : `temoin`, `b1-final`, `b3-r2`, `doze-r2`. Étape 2 : `asr/` (tests, mesures, synthèse), `temoin-asr`, `b1-asr-1`, `b1-asr-2`, `b3-asr-2`, `b3-asr-3`, et `sourd-b3-asr-1`, écarté.

Étape 2, sur émulateur ([synthèse](preuves/asr/synthese-essais.txt), [mesures](preuves/asr/mesures.txt)) :

- log-mel : écart maximal de 0,0 avec numpy ; texte exact sur `fr-courte.wav` ; WER de 0 %, 7,1 % et 13,8 % sur les fixtures.
- Départ vers Réglages et écran éteint, deux fois chacun : repères 4 à 7 tous transcrits et dits pendant l'absence, repères 3 à 7 écrits pendant l'absence, délai médian à l'arrière-plan de 0,94 à 1,11 fois celui du témoin (0,35 s), PID constant, aucune ligne `silencing`.
- **Critère « 10 repères sur 10 » non atteint au comptage strict** : 7 ou 8 sur 10 selon l'essai, 10 sur 10 par phrase. Les manques portent hors de l'absence : « Repère de » (deux) et « Repères neuf », que le modèle écrit aussi sur l'audio propre, décodé par ONNX Runtime pour Python, et « Repair 1 » sur l'audio capté.
- Rapport temps de calcul / parole : médiane d'environ 0,075. PSS : 300 à 311 Mo au repos, modèle chargé, et 461 à 484 Mo en pic. APK : 39 Mo, dont 36 Mo pour `libonnxruntime.so`, stocké sans compression.

## Ce qui n'est pas prouvé

- Le téléchargement tourne dans un fil du processus, pas dans un service de premier plan : si Android tue l'app à l'arrière-plan, il s'arrête, et la reprise attend un nouveau geste. Il n'a été essayé que sur l'émulateur, sur le Wi-Fi du Mac, jamais sur un vrai réseau mobile.
- `AucuneAutreConnexionTest` lit les sources : il ne verrait pas une connexion ouverte par réflexion ou par une bibliothèque native (ONNX Runtime n'en ouvre pas à notre connaissance, non mesuré). L'absence de requête après l'installation du modèle n'a été mesurée (compteurs `netstats` de l'UID de l'app inchangés, aucune ligne `OuiDireReseau`) que pendant une réouverture et une transcription sur l'émulateur, pas pendant une séance d'enregistrement ni sur la durée.

- Tout a été mesuré sur émulateur, jamais sur un vrai téléphone : ni économiseurs d'énergie de constructeur, ni petits cœurs, ni chauffe, ni batterie. C'est l'étape 8 de l'étude, restante : un Android de milieu de gamme, 10 min puis 1 h.
- L'émulateur tourne sur les cœurs du Mac : aucun chiffre de débit ou de durée n'y vaut pour un téléphone.
- Les essais durent une minute : ni fuite de mémoire sur une heure, ni arriéré sur un appareil lent n'ont été observés. Après sept séances, le processus garde environ 48 Mo de plus qu'à son ouverture.
- L'essai Doze n'a pas été rejoué avec la transcription.
- Non portés : relectures provisoires, horodatage des mots, locuteurs, rattrapage de l'arriéré après l'arrêt.
