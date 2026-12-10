# Protocole : premières mesures sur l'iPhone de référence

Ticket : [#5](https://github.com/Alexmacapple/oui-dire/issues/5). Exécuté par Alex sur l'iPhone 12 Pro Max, dans Safari.
Durée : environ 20 minutes, dont le téléchargement du modèle (308 Mo, en Wi-Fi).

Ce protocole établit quatre faits dont dépend la suite : la page est-elle isolée, combien de fils le moteur utilise,
à quelle vitesse il transcrit, et tient-il cinq minutes sans planter.

## Avant de commencer

- iPhone branché ou chargé à plus de 50 %, en Wi-Fi.
- Relever la version d'iOS : Réglages, Général, Informations, ligne « Version d'iOS ».
- Fermer les autres onglets de Safari.

## Étape 1 : la page de diagnostic

1. Ouvrir <https://alexmacapple.github.io/oui-dire/diagnostic.html> dans Safari.
2. La page se recharge une fois toute seule (le service worker s'installe), puis télécharge le modèle. Attendre le
   statut « Prêt pour la mesure ».
3. Toucher « Lancer la mesure ». Attendre « Mesure terminée ».
4. Relancer la mesure deux fois : la première inclut la mise en route du moteur. Garder la troisième.
5. Faire une capture d'écran de la page.
6. Toucher « Copier les résultats » et coller le texte dans un commentaire du ticket #5.

Valeurs attendues dans le résumé copié :

- `crossOriginIsolated` : oui ou non ;
- Fils utilisés : nombre ;
- Cœurs annoncés ;
- Temps de transcription de l'extrait (10,5 s de parole) ;
- Rapport temps de transcription / durée de parole ;
- Texte transcrit, à comparer à : « La principale religion en Moldavie est le christianisme orthodoxe. »

## Étape 2 : lire le rapport

- Rapport inférieur à 1 : la transcription va plus vite que la parole. Rien à faire.
- Rapport supérieur à 1 : la transcription prend du retard. Pour une heure de réunion, le rattrapage après l'arrêt
  dure environ (rapport - 1) x 60 minutes. Exemple : un rapport de 1,5 donne 30 minutes de rattrapage.

Écrire ce calcul dans le commentaire du ticket.

## Étape 3 : si `crossOriginIsolated` vaut « non »

1. Recharger la page une fois à la main et relire la valeur.
2. Si elle reste à « non », relever aussi la ligne « Service worker actif » et le noter : l'app fonctionne alors à un
   seul fil, ce qui est prévu, mais la vitesse mesurée est celle d'un seul fil.

## Étape 4 : cinq minutes de dictée continue

1. Ouvrir <https://alexmacapple.github.io/oui-dire/>.
2. Attendre le statut « Prête » sous la date, toucher « Démarrer l'enregistrement », autoriser le micro.
3. Parler ou lire un texte à voix haute pendant cinq minutes, écran allumé, sans quitter Safari.
4. Maintenir « Maintenir pour arrêter » une seconde, et attendre l'écran de la séance.
5. Noter : la page a-t-elle planté ou s'est-elle rechargée ? le texte est-il allé jusqu'au bout ? le téléphone
   a-t-il chauffé ? Faire une capture d'écran du texte final.

## Étape 5 : la même mesure depuis l'écran d'accueil

L'app ajoutée à l'écran d'accueil a un stockage distinct de Safari : elle retélécharge le modèle une fois.

1. Dans Safari, sur <https://alexmacapple.github.io/oui-dire/>, toucher Partager puis « Sur l'écran d'accueil ».
   Vérifier que l'icône de Ouï-dire (une feuille d'éphéméride sur fond vert) apparaît, avec le nom « Ouï-dire » ;
   en faire une capture d'écran.
2. Ouvrir l'app depuis l'écran d'accueil, toucher « Réglages » puis « Diagnostic du moteur ».
3. Refaire l'étape 1 et relever en plus la ligne « Lancée depuis l'écran d'accueil », qui doit valoir « oui ».

## Ce qu'il faut consigner dans le ticket #5

- Version d'iOS.
- Le résumé copié de la page de diagnostic (troisième mesure) et sa capture.
- Le rapport et, s'il dépasse 1, la durée de rattrapage estimée pour une heure.
- Le résultat des cinq minutes de dictée, avec la capture.
