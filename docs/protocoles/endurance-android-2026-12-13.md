# Essai d’endurance du prototype Android le 13 décembre 2026

**La prise de dix minutes échoue au réveil.** Les 94 repères prononcés entièrement pendant l’absence ont laissé une trace sur disque avant le retour. Le repère 98, commencé autour du réveil, est tronqué. Les deux suivants manquent. Garder la recommandation de laisser Ouï-dire visible et l’écran allumé pour une réunion. La web app et le prototype natif ont des mécanismes de capture différents.

## Conditions de l’essai

Le [ticket #20](https://github.com/Alexmacapple/oui-dire/issues/20) porte sur la continuité de la prise et de la transcription quand Ouï-dire quitte le premier plan. Cet essai concerne le prototype natif sur un Pixel 7 émulé sous Android 16, avec le modèle embarqué sur l’appareil de test. L’APK de débogage construit à partir de `da2ee28` est inchangé dans `500f465`. L’essai utilise le protocole de collecte expérimental ensuite repris dans [l’outil d’endurance](../../natif/android/README.md#endurance-en-veille-profonde-sur-émulateur).

La voix Thomas lit les [dix repères](../../natif/android/outils/reperes.txt) en 57,74 s. On complète chaque série jusqu’à 60 s par du silence. L’émulateur reçoit les dix séries par son entrée audio de test, en PCM mono 48 kHz. L’écran s’éteint à 15 s. La commande de veille profonde intervient deux secondes plus tard. Le réveil est programmé à 9 min 45 s. Les fichiers contiennent uniquement des phrases fictives.

La lecture avant le réveil contrôle les mots-clés dans les lignes complètes du fichier de transcription. Chaque relevé doit correspondre au début du fichier final. Les dix mots-clés sont comptés au plus une fois par minute. La reconnaissance des numéros et la présence du dernier mot sont vérifiées séparément. Ces contrôles ne mesurent pas la fidélité mot à mot.

## Ce que montre la prise de dix minutes

| Mesure | Résultat |
|---|---|
| [Lectures en veille](../../natif/android/preuves/endurance/dix-minutes/deroule.txt) | 9, 19, 29, 39, 49, 59, 69, 79, 89 puis 97 énoncés déjà écrits. État `IDLE` à chaque relevé et PID 2024 inchangé. |
| [Juste avant le réveil](../../natif/android/preuves/endurance/dix-minutes/avant-retour.jsonl) | Sur 97 énoncés, 95 ont été écrits après le départ. Le troisième chevauche le départ. Les 94 suivants sont entièrement dans la fenêtre. |
| Délai entre la fin de parole et l’écriture | Médiane de 0,39 s et 95ᵉ centile de 0,51 s pendant l’absence, en secondes d’audio reçu. |
| [Texte final](../../natif/android/preuves/endurance/dix-minutes/segments.jsonl) | 98 mots-clés sur 100, dont un dans la phrase tronquée. Le moteur reconnaît 76 numéros exacts sur 100. |
| Mémoire du processus | PSS de 461 250 Ko au premier relevé, 489 410 Ko au dernier et 491 065 Ko au maximum des dix relevés. |

Le [journal](../../natif/android/preuves/endurance/dix-minutes/journal.jsonl) comporte une seconde entièrement nulle pendant la pause ajoutée entre les deux premières séries. Aucun repère ne manque à cet endroit. Le second intervalle de zéros dure 18 secondes, jusqu’à l’arrêt. Il commence après le retour au premier plan. Le système n’a jamais signalé la mise en sourdine du micro.

L’écran s’est rallumé à 17 h 42 min 06,282 s. La [première erreur de lecture audio](../../natif/android/preuves/endurance/dix-minutes/premiere-erreur.txt) apparaît 786 ms plus tard. Le processus reste vivant, l’injection se termine normalement et le moteur vide sa file. La transcription s’arrête à « Le concert de jazz commence après. ». Le défaut est déjà présent dans le son reçu.

La [comparaison audio](../../natif/android/preuves/endurance/dix-minutes/audio.csv) utilise les enveloppes de niveau sur des tranches de 100 ms. Pour chaque minute, le décalage choisi maximise la corrélation avec la série de référence dans une marge de 1,5 s. Les 94 repères de l’absence ont des niveaux médians compris entre −16 et −12,8 dBFS. Les deux derniers sont au plancher de −120 dBFS. La corrélation mesure la ressemblance du signal, sans prouver le mot à mot.

Les [captures avant](../../natif/android/preuves/endurance/dix-minutes/avant.png) et [au retour](../../natif/android/preuves/endurance/dix-minutes/retour.png) montrent l’interface de test. L’enregistrement brut reste hors du dépôt. Les relevés permettent de refaire l’analyse depuis `natif/android`.

```bash
python3 outils/endurance.py preuves/endurance/dix-minutes 10
```

Le code de sortie attendu est 1. Le résultat indique `manquants_en_veille: []`, mais aussi `continuite_verifiee: false`. La dernière minute comporte une fin à vérifier au repère 8.

## Contre-essai avec l’outil final

Sur le même émulateur, le script de la révision `6d359b2` a rejoué une minute de bout en bout avec le même fichier WAV. Les quatre repères de l’absence sont déjà écrits avant le réveil. La [première erreur audio](../../natif/android/preuves/endurance/une-minute/premiere-erreur.txt) intervient 471 ms après le [rallumage de l’écran](../../natif/android/preuves/endurance/une-minute/journal.jsonl). La fin du huitième repère est erronée et les deux derniers sont absents. L’outil renvoie 1 et conserve le [bilan détaillé](../../natif/android/preuves/endurance/une-minute/endurance.json).

À la révision `500f465`, le décompte sur un seul passage des dix phrases ne distinguait pas deux répétitions du même numéro. Le nouvel outil compte les repères par minute et exige les relevés intermédiaires. Pour reproduire la collecte puis relire les preuves de ce contre-essai, utiliser les [préparatifs de l’émulateur](../../natif/android/README.md#endurance-en-veille-profonde-sur-émulateur) puis ces commandes.

```bash
python3 outils/essai_endurance.py 1 essais/reperes.wav
python3 outils/endurance.py preuves/endurance/une-minute 1
```

## Origine des pertes audio

| Essai | Ce que montre le journal | Ce que l’on peut conclure |
|---|---|---|
| [Deux premières tentatives](../../natif/android/preuves/endurance/demarrages.txt) | Erreur de lecture du pilote audio après 1,57 s puis 6,49 s. Les échantillons deviennent nuls avant le départ prévu à 15 s. | La panne de l’entrée de l’émulateur peut survenir dès le premier plan. Les deux essais ont été arrêtés. |
| [Essai court avec BlackHole](../../natif/android/preuves/veille/mesure-doze/analyse.json) | 29 secondes entièrement nulles pendant l’absence. La première erreur suit l’extinction et précède la veille forcée. | Le micro virtuel peut perdre le son alors que le processus reste actif. |
| [Deuxième veille courte](../../natif/android/preuves/veille/doze-repetition/analyse.json) | Après le réveil, le niveau médian de la dixième phrase tombe à −120 dBFS, plancher de l’analyse. La corrélation avec la référence tombe à −0,02. | La prise elle-même est tronquée. Le mot « réunion » ne suffit pas à valider la phrase. |

Aucun de ces constats n’isole la cause sur téléphone réel. Avant le nouvel essai, l’entrée virtuelle a été réinitialisée avec BlackHole et coupée côté Mac. Un essai complet après cette opération ne démontre pas qu’elle corrige la panne.

La prochaine vérification utile sur un Android physique est de continuer à parler pendant les quinze secondes qui suivent le réveil et d’écouter la fin de la piste. Répéter avec et sans économiseur. La tenue sur une heure, la chauffe et la consommation restent à mesurer après réussite de l’essai court.
