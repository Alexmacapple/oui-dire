# Mesure et activation des locuteurs sur l'iPhone

Protocole du ticket #16, à exécuter par Alex sur l'iPhone 12 Pro Max. Il dit si l'identification des locuteurs tient en mémoire sur le téléphone et si son étiquetage vaut d'être montré. Tant qu'il n'a pas conclu, la fonction reste masquée.

Compter vingt minutes, en Wi-Fi, téléphone branché.

## Ce que fait la fonction

Sur l'écran d'une séance terminée, « Identifier les locuteurs » télécharge une fois le modèle de voix (27 Mo), écoute l'audio gardé de la séance, puis découpe le texte en « Locuteur 1 », « Locuteur 2 », à renommer. Elle travaille après coup, pas pendant l'enregistrement, et demande que l'audio de la séance n'ait pas été supprimé.

Limites connues avant mesure :

- un énoncé est attribué en entier à une seule voix ; si deux personnes se répondent sans pause, la plus longue l'emporte ;
- pour un fichier importé, le texte arrive par blocs d'environ 30 secondes : l'étiquetage y est donc grossier ;
- les seuils de ressemblance viennent d'Earshot (mesurés sur VoxConverse, en anglais surtout) et n'ont pas été remesurés en français, téléphone posé sur une table.

## Étapes

1. Dans Safari, ouvrir `https://alexmacapple.github.io/oui-dire/?locuteurs=1`. Le drapeau est alors allumé sur ce téléphone, dans Safari, et le reste. L'app ajoutée à l'écran d'accueil a son propre stockage : elle ne voit pas ce drapeau, le protocole se fait donc dans Safari.
2. Attendre « Prête, hors connexion ».
3. Enregistrer une conversation à deux voix d'environ cinq minutes, téléphone posé sur la table. Toucher « Arrêter », puis « Oui, arrêter ».
4. Attendre que tout le texte soit transcrit (la section « Transcription de l'audio sauvegardé » disparaît).
5. Dans la section « Locuteurs », toucher « Identifier les locuteurs ». Relever la durée du téléchargement du modèle, puis celle de l'écoute des voix.
6. Relire le texte : combien de voix distinguées, et les paragraphes sont-ils attribués à la bonne personne ?
7. Renommer un locuteur, puis « Copier » et coller dans Notes : le nom doit y figurer.
8. Mesure d'une séance longue : refaire les étapes 3 à 5 avec une séance d'une heure (une réunion réelle, ou le téléphone posé près d'une émission parlée). Pendant l'étape 5, garder l'app au premier plan et noter si la page se recharge seule ou si Safari affiche « Un problème est survenu avec cette page ».

## Risque mémoire connu

L'identification lit d'un bloc l'audio de chaque morceau de la séance : environ 115 Mo de PCM 16 bits pour une heure d'un seul tenant, auxquels s'ajoutent le modèle de voix (27 Mo sur disque, davantage une fois chargé), le modèle de transcription déjà en mémoire, et un court extrait converti pour chaque énoncé. Avant correction, chaque morceau était aussi converti en entier en nombres à virgule (230 Mo de plus pour une heure) ; ce n'est plus le cas, mais la lecture d'un bloc demeure, faute d'une lecture par tranches dans `src/store.ts`.

Ce qu'il faut observer à l'étape 8 :

- un rechargement spontané de la page ou un plantage de Safari pendant « Écoute des voix » : signe que la mémoire ne suffit pas ;
- l'écoute arrive-t-elle au bout (« N voix distinguées ») et en combien de temps ;
- si la séance d'une heure échoue, essayer trente minutes pour situer la limite, et le consigner.

Si la séance d'une heure ne tient pas, il faudra lire l'audio par tranches (une fonction de lecture par plage de tranches dans `src/store.ts`) avant toute activation.

## À consigner dans le ticket #16

- version d'iOS ;
- la page s'est-elle rechargée seule ou l'app a-t-elle planté pendant l'étape 5 ou l'étape 8 (signe d'un manque de mémoire) ;
- durées relevées à l'étape 5, et à l'étape 8 pour la séance d'une heure ;
- nombre de voix distinguées, pour deux personnes réelles ;
- part des paragraphes bien attribués, à l'estime, et les erreurs typiques ;
- une capture de l'écran de la séance étiquetée ;
- la décision : activer pour tous, ou garder masqué, avec la raison.

## Éteindre le drapeau

Un seul lien `?locuteurs=1` suffit à allumer le drapeau sur un appareil, durablement : il est gardé dans le stockage de Safari pour ce site, et la fonction reste visible à chaque ouverture, même par une adresse sans paramètre, jusqu'à ce qu'on l'éteigne. Pour l'éteindre, ouvrir `https://alexmacapple.github.io/oui-dire/?locuteurs=0`. Effacer les données du site dans Safari l'éteint aussi, mais efface en même temps les séances et le modèle.

## Si la décision est d'activer

Le demander à un agent : le drapeau est la constante `speakersEnabled` de `src/config.ts`, et le test « drapeau inactif » de `tests/e2e/locuteurs.spec.ts` devra changer avec elle.
