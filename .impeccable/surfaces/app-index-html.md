---
version: 1
slug: "app-index-html"
primary_target: "app/index.html"
related_targets: []
---

# Écrans de l'app Ouï-dire

Portée : les écrans de l'app (accueil et liste des séances, enregistrement en cours, séance, premier lancement).
Mode : Operate. Largeur de référence : 428 px (iPhone 12 Pro Max), app lancée depuis l'écran d'accueil.

Public, tâche, contraintes : voir PRODUCT.md. Tâche de cet ensemble d'écrans : démarrer un enregistrement d'un geste,
lire son état d'un coup d'œil téléphone posé à plat, l'arrêter sans erreur, retrouver et sortir le texte.

Direction retenue sans réponse de l'utilisatrice (mandat de livraison autonome) : direction attribuée par le tirage,
relevée par les mains déclinées. Aucune page de décision n'a été servie ; un nouveau tirage reste possible.

## Direction contract

THESIS : l'éphéméride de bureau. Chaque séance est une feuille datée ; l'heure et la durée se lisent en chiffres
géants avant tout le reste. Refuse la page par défaut de la catégorie : fond gris, point rouge et forme d'onde.

OWN-WORLD : papier blanc froid, encre noire, carton vert bouteille pour l'en-tête et les actions, vermillon réservé à
l'enregistrement en cours (le « jour marqué »). Chiffres en Barlow Condensed demi-gras à largeur fixe, texte courant
dans la police du système. Filets fins, aucune ombre décorative, coins presque droits comme du papier coupé.

STORY : j'ouvre, je vois si l'app est prête et mes dernières séances ; je démarre d'un geste ; pendant la réunion un
coup d'œil me dit « ça enregistre, depuis tant » ; je touche « Arrêter », puis « Oui, arrêter » ; je partage le texte.

FIRST VIEWPORT : en-tête vert avec le nom, puis le bloc-date du jour ; liste des séances, chacune avec son bloc-date à
gauche (jour, mois), durée, état et début du texte ; en bas, sur toute la largeur et dans la zone du pouce, le grand
bouton « Démarrer l'enregistrement ». En enregistrement : bandeau vermillon plein « Enregistrement en cours » avec
pictogramme, minuteur en chiffres de 6 rem, texte qui arrive, bouton « Arrêter » qui propose ensuite
« Oui, arrêter » et « Continuer ».

Geste signature : le bloc-date et le minuteur en chiffres à cases fixes, qui ne bougent jamais d'un pixel.

Relevés des mains déclinées :
- tableau à palettes de gare : chiffres en cases fixes, la mise en page ne saute pas quand le temps avance ;
- pochette de billets d'avion : rien ne disparaît, tout s'oblitère ; une coupure reste un repère visible dans le texte ;
- planche botanique : même échelle, même ligne de base pour chaque ligne de séance ;
- page produit monochrome : l'accent ne sert qu'à un seul sens, le vermillon ne dit que « ça enregistre » ;
- atlas céleste : la hiérarchie passe par la taille du signe avant la graisse ;
- catalogue de convention : densité assumée de la liste, pas de cartes.

FORM : éphéméride de bureau, position 7 de la liste ordonnée ; seed:86bf471822669dda.

FINISH : unreviewed and undocumented is unfinished; this build ends with the finish review, the verdict, DESIGN.md, and every shipping raster carrying its provenance
