# ADR 0001 : format de stockage de l'audio des séances

Date : 10 décembre 2026. Statut : accepté. Ticket : #10.

## Contexte

L'audio d'une séance est sauvegardé pendant l'enregistrement, par tranches de 5 secondes, chacune validée par sa propre transaction (ticket #7). Trois usages en dépendent :

- la reprise après coupure : chaque tranche déjà écrite doit rester lisible sans les autres ;
- le rattrapage : l'audio sauvegardé mais pas encore transcrit est redonné au modèle, qui attend du PCM à 16 kHz ;
- la réécoute.

Le téléphone de référence est un iPhone 12 Pro Max, dans Safari. Une réunion dure une heure.

## Mesure

Commande : `node scripts/measure-audio-formats.mjs`. Le fichier `tests/fixtures/audio/fr-deux-voix.wav` (35,9 s de parole française lue, deux voix) est joué en temps réel et découpé en tranches de 5 secondes, dans Chromium 159 et WebKit 27.2 pilotés par Playwright. Résultats du 10 décembre 2026, en mégaoctets par heure :

- PCM 16 bits, 16 kHz, mono : 115,2 Mo par heure. Sans perte. Chaque tranche se lit seule.
- Le même PCM, chaque tranche compressée sans perte (deflate) : 65,6 Mo par heure sur ce fichier. Sans perte. Chaque tranche se lit seule.
- Loi µ, 8 bits, 16 kHz, mono : 57,6 Mo par heure (calculé). Avec perte. Chaque tranche se lit seule.
- Encodeur du navigateur (MediaRecorder), Chromium, WebM Opus : 49 Mo par heure au débit par défaut, 12,1 Mo par heure à 32 kbit/s. Avec perte. Une tranche prise seule ne se décode pas.
- Encodeur du navigateur (MediaRecorder), WebKit, MP4 AAC : 52,6 Mo par heure, que l'on demande 32 kbit/s ou non. Avec perte. Une tranche prise seule ne se décode pas.

## Décision

L'audio reste en PCM 16 bits, 16 kHz, mono : 32 ko par seconde, 115 Mo par heure. Le format ne change pas ; aucune migration n'est nécessaire.

## Raisons

- L'encodeur du navigateur est écarté par la mesure : ses tranches ne se décodent pas seules (seule la première porte l'en-tête). Une coupure laisserait un fichier dont la lisibilité dépend du conteneur, alors que la promesse du ticket #8 est de ne perdre que la tranche en cours. Sur le moteur de Safari, le gain n'est en plus que d'un facteur 2,2, et le débit demandé n'est pas suivi.
- La loi µ divise l'espace par deux mais dégrade l'audio redonné au modèle pendant le rattrapage. Son effet sur la qualité de transcription n'a pas été mesuré : hypothèse à vérifier, non retenue.
- La compression sans perte par tranche garde toutes les propriétés du PCM et gagne 43 % sur le fichier de référence. Ce gain n'est pas transposable tel quel : le fichier est une lecture propre, avec des silences numériques ; le bruit de fond d'une salle se compresse beaucoup moins bien. Gain sur une vraie réunion : hypothèse à vérifier sur l'enregistrement d'une heure du ticket #15.
- 115 Mo pour une heure restent supportables sur le téléphone visé, et l'app permet de supprimer l'audio d'une séance en gardant son texte.

## Conséquences

- L'espace affiché par séance se calcule sans lire l'audio : durée sauvegardée multipliée par 32 ko.
- La réécoute charge tout l'audio de la séance en mémoire (115 Mo pour une heure) ; à juger sur le téléphone par le ticket #15.
- Si la mesure d'une vraie réunion montre un gain net de la compression sans perte, elle pourra être ajoutée par une migration du format des tranches (`SCHEMA_VERSION`), sans toucher au reste.

## Limites de la mesure

- Navigateurs pilotés sur un Mac, pas Safari sur iPhone : l'encodeur AAC d'iOS peut donner un autre débit.
- Un seul fichier, de 35,9 secondes, extrapolé à l'heure.
