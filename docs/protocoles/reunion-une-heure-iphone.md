# Protocole : réunion réelle d'une heure sur l'iPhone de référence

Ticket : [#15](https://github.com/Alexmacapple/oui-dire/issues/15). Exécuté par Alex sur l'iPhone 12 Pro Max, app ajoutée à l'écran d'accueil.
Durée : une réunion d'environ une heure, plus 20 minutes de relevés.

Ce protocole constate en conditions réelles ce que les tests automatisés ne peuvent que simuler : l'écran maintenu allumé, la tenue sur une heure, la coupure par un appel, le mode avion, et la qualité du texte.

## Avant la réunion

1. Avoir exécuté le protocole du ticket #5 (`premieres-mesures-iphone.md`) : l'app est sur l'écran d'accueil et son modèle est téléchargé.
2. iPhone chargé à 100 %, débranché. Noter le pourcentage de batterie.
3. Ouvrir l'app depuis l'écran d'accueil, attendre « Prête, hors connexion. ».
4. Noter la ligne « Espace occupé » de l'accueil (ou « Aucune séance »).
5. Si l'accueil affiche « Ce navigateur n'a pas garanti la conservation des données », le noter.
6. Prévenir les participants que la réunion est enregistrée et transcrite sur le téléphone, sans envoi.
7. Prévoir un second téléphone pour appeler l'iPhone vers la demi-heure.

## Pendant la réunion

1. Poser le téléphone sur la table, écran vers le haut. Toucher « Démarrer l'enregistrement » et autoriser le micro.
2. Vérifier sous le minuteur la mention « Écran maintenu allumé ». Si elle dit « L'écran peut s'éteindre », le noter et continuer.
3. Ne pas toucher le téléphone. Toutes les dix minutes environ, d'un coup d'œil : l'écran est-il toujours allumé, le minuteur avance-t-il, une ligne « Transcription en retard de … s » est-elle affichée ? Noter l'heure et le retard affiché.
4. Vers 30 minutes : appeler l'iPhone depuis le second téléphone, décrocher, raccrocher après dix secondes. Noter l'heure de l'appel et le minuteur juste avant.
5. Revenir à l'app (toucher son icône si elle n'est plus à l'écran). Faire une capture de ce qu'elle affiche.
   - Si l'enregistrement continue : le noter, il n'y a pas eu de coupure.
   - Si la séance est « Interrompue » : l'ouvrir, attendre la fin de « Transcription de l'audio sauvegardé » si elle s'affiche, puis toucher « Reprendre l'enregistrement ».
6. En fin de réunion : maintenir « Maintenir pour arrêter » une seconde. Si « Fin de la transcription » s'affiche, noter le nombre de secondes restant au départ et le temps réel jusqu'à l'écran de la séance.
7. Noter aussitôt : le pourcentage de batterie, et la chauffe ressentie au dos du téléphone (froid, tiède, chaud, brûlant).

## Après la réunion

1. Sur l'écran de la séance, faire une capture du haut (durée) et du bas (« Cette séance occupe … Mo, dont … Mo d'audio »).
2. Coupure : dans le texte, repérer « Coupure de … à … ». Comparer l'heure de début de la coupure au moment de l'appel : l'écart doit être inférieur à 5 secondes d'enregistrement perdu. Noter la dernière phrase avant la coupure et la première après.
3. Réécoute : toucher « Lire », déplacer le curseur vers la fin. Noter le temps d'attente avant le son, et tout plantage.
4. Partage : toucher « Partager le texte », l'envoyer à soi-même (Notes ou Mail). Vérifier que le texte reçu est complet et porte le repère de coupure.
5. Qualité : choisir deux minutes de la réunion dont on se souvient bien, les réécouter en lisant le texte. Compter les mots faux, manquants ou inventés sur environ 300 mots, et noter les types d'erreurs (noms propres, chiffres, chevauchements de voix).
6. Mode avion : fermer l'app (balayer vers le haut dans le sélecteur d'apps), activer le mode avion, couper le Wi-Fi. Rouvrir l'app depuis l'écran d'accueil : elle doit afficher « Prête, hors connexion. ». Dicter une phrase de dix secondes, arrêter, vérifier le texte. Faire une capture. Désactiver le mode avion.
7. Suppression : sur la séance d'une heure, « Supprimer l'audio », confirmer. Vérifier que le texte reste et que l'accueil affiche un espace réduit.

## Si un téléphone Android est disponible

Ouvrir <https://alexmacapple.github.io/oui-dire/> dans Chrome, attendre « Prête », dicter trente secondes, arrêter. Noter le modèle du téléphone, si le texte est juste, et tout message d'erreur.

## Compte rendu à coller dans le ticket #15

- Version d'iOS, date, durée de la réunion, nombre de participants.
- Écran resté allumé toute la réunion : oui ou non, et la mention affichée sous le minuteur.
- Retards relevés toutes les dix minutes ; retard à l'arrêt et durée réelle de « Fin de la transcription ».
- Batterie avant et après ; chauffe ressentie.
- Espace occupé par la séance (les deux nombres de l'écran de séance).
- Coupure par l'appel : ce que l'app affichait au retour, secondes perdues, reprise faite ou non.
- Mode avion : statut affiché, texte de la dictée.
- Qualité : nombre d'erreurs sur l'extrait, types d'erreurs, jugement (utilisable tel quel, utilisable après relecture, inutilisable).
- Réécoute : délai avant le son, plantage éventuel.
- Captures : retour d'appel, haut et bas de la séance, mode avion.

## Ce que chaque résultat décide

- Écran éteint en cours de réunion : l'enregistrement s'arrête sur iOS quand l'écran se verrouille ; c'est un défaut bloquant, à rouvrir en ticket.
- Plus de 5 secondes perdues à la coupure : la sauvegarde au fil de l'eau ne tient pas sa promesse sur le téléphone ; ticket.
- Rattrapage de plus de dix minutes à l'arrêt : le moteur ne suit pas la parole sur ce téléphone ; reporter le rapport mesuré par le ticket #5 et décider si c'est acceptable.
- Plantage à la réécoute : l'audio d'une heure est chargé en entier en mémoire (115 Mo) ; ticket pour une lecture par morceaux.
- Espace très différent de 115 Mo par heure : le signaler, la mesure de `docs/adr/0001-format-audio.md` est à revoir.
