# Product

<!-- impeccable:product-schema 1 -->

> Cette fiche reprend la [spécification initiale](https://github.com/Alexmacapple/oui-dire/issues/1). Le [suivi des essais](docs/suivi.md) précise les résultats sur téléphone et les limites encore à vérifier.

## Platform

web

## Stack

HTML et CSS statiques, TypeScript compilé fichier pour fichier par `tsc`, sans bundler ni framework. Publié sur GitHub
Pages. Les polices du système sont complétées par Barlow Condensed, livrée avec l’application.

## Users

Alex, seule utilisatrice visée par la première version. Elle pose son téléphone sur la table en réunion professionnelle
et veut repartir avec le texte de ce qui s'est dit, sans prendre de notes à la main. Pendant la réunion elle ne regarde
l'écran que par coups d'œil, à bout de bras, souvent de biais ; avant et après, elle le tient en main.

## Product Purpose

Enregistrer une réunion sur le téléphone et en rendre le texte hors connexion. L’objectif est de pouvoir passer dans Notes sans perdre de paroles. En cas de coupure, conserver le son déjà reçu, signaler les passages incertains et permettre la reprise dans la même séance. Le texte peut ensuite être copié ou partagé.

## Positioning

Ni l'audio ni le texte ne quittent le téléphone : la transcription tourne dans le navigateur, hors connexion après le
premier téléchargement du modèle. Le téléphone suffit, sans serveur ni compte.

## Operating Context

- Appareil de référence : iPhone 12 Pro Max, Safari, app ajoutée à l'écran d'accueil. Chrome sur Android doit
  fonctionner aussi.
- Salle de réunion, éclairage de bureau, téléphone à plat sur la table, écran maintenu allumé pendant l'enregistrement.
- À la première ouverture ou après effacement du modèle, prévoir une connexion pour télécharger environ 308 Mo. Wi-Fi conseillé.
- Le navigateur peut effacer les données d'une web app : en fin de réunion, l'app rappelle de partager le texte.

## Capabilities and Constraints

Vocabulaire à employer tel quel : séance, morceau, coupure, reprise, rattrapage, dictée.

- Une séance est « en cours », « interrompue » ou « terminée ». On ne reprend qu'une séance interrompue.
- Pendant l'enregistrement : durée écoulée, texte qui arrive au fil de l'eau, retard de la transcription sur la parole.
- Pour arrêter, toucher « Arrêter », puis « Oui, arrêter ». Le micro reste actif pendant la confirmation. « Continuer » ramène à la prise en cours.
- À l’arrêt, la progression du rattrapage indique ce qui reste à transcrire.
- La copie de secours facultative enregistre une seconde piste avec le même micro. Si le système coupe les deux pistes, les paroles manquantes sont irrécupérables. Transcrire la copie crée une séance distincte.
- Liste des séances : date, durée, début du texte. Séance : texte complet, repères de coupure, réécoute de l'audio,
  copie, partage, suppression de l'audio seul ou de la séance (avec confirmation), espace occupé.
- Dictée courte : une séance ordinaire, simplement courte. Import d'un fichier audio ou vidéo, avec avancement.
- Réglages minimaux : langue (français par défaut), identification des locuteurs (désactivée par défaut, masquée
  derrière un drapeau tant que la mesure sur l'iPhone n'est pas faite).
- Hors périmètre : enregistrement écran verrouillé, exports en fichiers, résumé automatique, comptes, synchronisation.

## Brand Commitments

- Nom : Ouï-dire, avec son tréma et son trait d'union.
- Interface en français, vouvoiement absent : formulations à l'infinitif ou impersonnelles (déduit des libellés de la
  spec : « Démarrer », « Reprendre », « Partager »).
- Style « propre et sobre », pas de DSFR (décision de la spec).

## Evidence on Hand

- Transcriptions réelles obtenues par les tests sur des extraits FLEURS (`tests/fixtures/audio/references.json`).
- Icônes de l'app dans `app/assets/icons/` (`icone.svg` et ses déclinaisons PNG) ; charte visuelle dans `DESIGN.md`.
- Sur iPhone, une prise de cinq minutes a été retrouvée après plusieurs changements d’app et un rattrapage. La [transcription pendant l’absence](docs/suivi.md#essais-en-arrière-plan) reste à établir.
- Vitesse sur l'iPhone de référence mesurée une fois (ticket #5, iOS 27.2.1, page de diagnostic dans Safari) : 5,07 s pour un extrait de 10,52 s, soit un rapport de 0,48. Mesure unique, sur un extrait court, non refaite dans l'app de l'écran d'accueil : ne pas l'annoncer dans l'interface.

## Product Principles

1. L'état de l'enregistrement se lit d'un coup d'œil, sans doute possible.
2. Sauvegarder en priorité le son reçu et signaler toute perte possible.
3. Rien ne sort du téléphone sans un geste explicite.
4. Une réunion ne se coupe pas par erreur.
5. Le cas ordinaire ne demande aucun réglage.

## Accessibility & Inclusion

- L'état « enregistrement en cours » ne repose jamais sur la seule couleur.
- Contrastes de texte au niveau AA des WCAG 2.2 au minimum ; cibles tactiles d'au moins 44 px.
- Mouvement réduit respecté (`prefers-reduced-motion`) ; statuts annoncés aux lecteurs d'écran.
