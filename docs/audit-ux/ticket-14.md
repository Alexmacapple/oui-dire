# Audit UX de l'interface rendue, ticket #14 : rapport de synthèse

Date : 10 décembre 2026.

## Méthode

- Skill `ux-checklist`, mode complet, sur captures réelles de l'interface rendue (pas sur le code seul).
- Grilles appliquées : anti-patterns UX, parcours-écran, structure UX (sections utiles selon l'écran), psychologie de décision (lignes applicables seulement).
- Rendu WebKit en émulation iPhone 12 Pro Max, viewport 428 × 746, facteur ×3. Service worker bloqué pendant les captures.
- Cas directeur : téléphone à plat sur la table, regardé par coups d'œil à bout de bras.

Rapports détaillés par groupe d'écrans :

- [Premier lancement et pannes de l'accueil (PL-*)](ticket-14-premier-lancement.md)
- [Accueil et enregistrement (EN-*)](ticket-14-enregistrement.md)
- [Écran d'une séance (SE-*)](ticket-14-seance.md)

Correctifs : commit `87f98f7` ; captures « après » : commit `f3c47cf`.

## Verdict

- Avant : À corriger (1 bloquant, 8 majeurs, 18 mineurs). Le texte en direct sortait de l'écran, l'écran pouvait s'éteindre sans alerte lisible, la consigne décisive du premier lancement était coupée, et une action masquait des données sans retour possible.
- Après : les 9 constats bloquants et majeurs sont corrigés, vus sur capture et, pour 5 d'entre eux, couverts par un test (voir tableau). 2 mineurs corrigés, 1 corrigé en partie, 15 non corrigés et justifiés ci-dessous. Aucune régression vue sur les paires comparées.

## Bloquants et majeurs

Les noms de captures sont dans `docs/preuves/`, préfixés `ticket-14-avant-` ou `ticket-14-apres-`. « Test » : e2e Playwright (`tests/e2e/`) ou unitaire (`tests/unit/`).

| Id | Gravité | Constat | Correction faite | Preuve (test) | Avant | Après |
|---|---|---|---|---|---|---|
| SE-1 | bloquant | « Ne plus afficher les locuteurs » : un appui sans confirmation, et sans audio les noms ne pouvaient plus être réaffichés | Bouton « Afficher les locuteurs », sans réidentification | `audit-ux.spec.ts` (« SE-1 ») ; `locuteurs-seance.test.ts` (« Afficher les locuteurs » proposé seulement pour des voix masquées) | [avant](../preuves/ticket-14-avant-locuteurs-renommage.png) | [après](../preuves/ticket-14-apres-locuteurs-masques.png) |
| SE-2 | majeur | Séance interrompue : la reprise était un bouton secondaire en demi-largeur sur deux lignes, sous « Partager » | « Reprendre l'enregistrement » en action principale pleine largeur, « Partager » en secondaire | Aucun test : vérifié sur capture seulement | [avant](../preuves/ticket-14-avant-seance-interrompue.png) | [après](../preuves/ticket-14-apres-seance-interrompue.png) |
| SE-3 | majeur | Aucun repère de ce que dit chaque voix près du champ de nom | Nombre de paragraphes et début du premier sous chaque champ | `audit-ux.spec.ts` (« SE-3 ») ; `locuteurs-seance.test.ts` (extrait d'une voix) | [avant](../preuves/ticket-14-avant-locuteurs-renommage-page.png) | [après](../preuves/ticket-14-apres-locuteurs-renommage-page.png) |
| EN-1 | majeur | Pendant l'enregistrement, le texte sortait de l'écran après environ 40 s ; défiler faisait sortir bandeau et minuteur | Bandeau collant en haut, zone de texte de hauteur fixe montrant les dernières lignes | Aucun test : vérifié sur capture seulement | [avant](../preuves/ticket-14-avant-enregistrement-en-cours.png) (30 s, voir limites) | [après](../preuves/ticket-14-apres-enregistrement-long.png) |
| EN-2 | majeur | « L'écran peut s'éteindre » en légende grise de 15 px alors qu'un verrouillage coupe l'enregistrement | Alerte encadrée, en gras, avec pictogramme et l'action à faire | `audit-ux.spec.ts` (3 tests « EN-2 » : pas de Wake Lock, refusé, relâché puis repris) | [avant](../preuves/ticket-14-avant-enregistrement-en-cours.png) | [après](../preuves/ticket-14-apres-enregistrement-ecran-non-maintenu.png) |
| PL-1 | majeur | Consigne « Garder l'app ouverte » en 3e position, coupée par le dock ; aucun Wake Lock pendant le téléchargement de 308 Mo | Wake Lock pendant le téléchargement, consigne sous la barre de progression | `audit-ux.spec.ts` (« PL-1 » : verrou pris, annoncé, puis rendu) | [avant](../preuves/ticket-14-avant-premier-lancement.png) | [après](../preuves/ticket-14-apres-premier-lancement-ecran-allume.png) |
| PL-3 | majeur | Aide « micro refusé » : neuf lignes en gras, chemin « bouton à gauche de l'adresse » absent de l'app ajoutée à l'écran d'accueil | Cause en une phrase, quatre étapes numérotées, chemin choisi selon `display-mode: standalone` | `premier-lancement.spec.ts` : « micro refusé » (étapes Safari) et « micro refusé, app ajoutée à l'écran d'accueil » (étapes par les Réglages de l'iPhone), commit `f5cfea6` | [avant](../preuves/ticket-14-avant-micro-refuse.png) | [après](../preuves/ticket-14-apres-micro-refuse.png) |
| PL-4 | majeur | Avertissement « séances effaçables » en bas de page, sous le dock | Encadré déplacé en haut de l'accueil | `espace.spec.ts` (« le refus du stockage persistant est signalé à l'écran ; son accord ne l'est pas ») : présence et texte de l'avis ; sa position en haut est vérifiée sur capture seulement | [avant](../preuves/ticket-14-avant-accueil-stockage-refuse.png) | [après](../preuves/ticket-14-apres-accueil-stockage-refuse.png) |
| PL-5 | majeur | « L'app fonctionne » visible, « ne s'ouvrira pas hors connexion » caché | Conséquence en titre gras, action chiffrée (environ 400 Mo) | `premier-lancement.spec.ts` (« modèle impossible à conserver ») | [avant](../preuves/ticket-14-avant-accueil-modele-non-conserve.png) | [après](../preuves/ticket-14-apres-accueil-modele-non-conserve.png) |

Ce que j'ai vu moi-même sur les paires ouvertes (toutes les lignes ci-dessus sauf SE-2/SE-3 ouvertes aussi) :

- EN-1 : la capture « avant » est à 30 s et le texte tient encore dans l'écran ; elle ne montre donc pas le débordement, établi par le rapport. La capture « après » est à 42 s : bandeau en haut, minuteur, sept lignes de texte au-dessus du dock.
- EN-2 : l'alerte est en gras dans un encadré avec pictogramme. La légende grise « L'écran peut s'éteindre · sauvegardé il y a 0 s » reste en dessous : doublon de l'alerte, sans conséquence grave (voir limites).
- PL-1 : « Garder l'app ouverte » est en tête, sous la barre à 22 %, sans défilement. La capture s'appelle « écran allumé » mais affiche le message de repli « L'écran n'a pas pu être maintenu allumé » (Wake Lock absent du WebKit de test) : elle prouve la place de la consigne, pas l'état « verrou obtenu ». Cet état est couvert par le test e2e.
- SE-1 : « Afficher les locuteurs » apparaît avec la mention « Les locuteurs ne sont plus affichés », audio supprimé.

## Mineurs

Le mandat n'autorise pas la création d'issues : aucun mineur n'est « listé en ticket séparé ». Chaque mineur non corrigé est justifié ici. Les justifications sont mon jugement sur les rapports, pas une mesure sur l'appareil.

| Id | Constat | Statut | Justification |
|---|---|---|---|
| PL-8 | `select` des réglages d'environ 25 px de haut | corrigé | Environ 70 px sur la capture `apres-reglages` ; à confirmer sur iPhone. |
| SE-5 | « Supprimer l'audio » en vert comme une action sûre | corrigé | Classe `button--danger` ajoutée ; sur capture, « Supprimer l'audio » n'est plus vert mais au même contour noir que « Supprimer la séance ». Voir contradiction signalée plus bas. |
| SE-6 | « Supprimer l'audio », « Supprimer la séance », « Oui, supprimer » coupés sur deux lignes | corrigé en partie | Paires de suppression empilées en pleine largeur, une ligne (`apres-seance-interrompue`). « Partager le texte » reste sur deux lignes à côté de « Copier » sur la séance interrompue : cible grande et lisible, libellé complet. |
| PL-2 | Conseil Wi-Fi lu après le début du téléchargement | non corrigé | Sur l'écran de premier lancement, le Wi-Fi est désormais sous « Garder l'app ouverte », hors de la vue initiale. L'impact reste faible : le chiffre de 308 Mo est visible en tête. |
| PL-6 | « une seule fois » contredit après effacement ; en-tête « Première ouverture » | non corrigé | Texte inexact dans un cas rare (données effacées par le navigateur). Ne bloque aucune tâche. |
| PL-7 | Deux encadrés pour une même cause (stockage) | non corrigé | Les deux encadrés restent visibles sur `apres-accueil-modele-non-conserve` : redondance, pas de perte d'information. Cas de panne cumulée, rare. |
| PL-9 | Retour de « À propos » vers « Séances » au lieu de « Réglages » | non corrigé | Page secondaire, atteinte rarement ; le retour mène à un écran valide. |
| PL-10 | Vouvoiement (« vos gestes », « touchez ») | non corrigé | Question de style éditorial, sans effet sur la réussite de la tâche. Les nouvelles étapes de PL-3 vouvoient aussi, par cohérence avec le reste. |
| PL-11 | « Aucune séance » répété, trois rassurances de confidentialité | non corrigé | Répétition visible sur l'accueil vide ; coût : quelques lignes de plus, sans erreur possible. |
| EN-3 | Date du jour sur environ 40 % de l'écran à l'accueil | non corrigé | La feuille datée est un choix de conception du produit (`DESIGN.md`) ; réduire la date est une décision de design à prendre avec Alex, pas un correctif. Les séances restent atteignables par défilement. |
| EN-4 | Barre de rattrapage vide, sans pourcentage | non corrigé | État transitoire après l'arrêt ; non capturé après correctif. À reprendre si le retard mesuré sur iPhone est long. |
| EN-5 | Sauvegarde et retard en 15 px, retard en secondes brutes | non corrigé | Le cas directeur dit « lisible à bout de bras » pour le bandeau et le minuteur, qui sont conformes ; la légende est secondaire. À reprendre après mesure sur iPhone. |
| EN-6 | Minuteur géant et « sauvegardé il y a 2 s » figés après l'arrêt | non corrigé | Dure le temps du rattrapage seulement ; la conséquence est une indication obsolète, pas une perte de données. |
| EN-7 | « Partager le texte » en action principale sur un texte partiel | non corrigé | Le rappel de partage en fin de séance reste utile ; le risque est de partager un texte incomplet, signalé par la progression du rattrapage. À reprendre si un retour utilisateur le confirme. |
| SE-4 | Curseur de réécoute natif, gris clair sur blanc | non corrigé | Le curseur reste gris clair sur `apres-seance-interrompue`. Le bouton « Lire » et les durées sont lisibles ; le curseur n'est pas nécessaire pour lire le texte. |
| SE-7 | Guillemet fermant seul en début de ligne (extraits) | non corrigé | Espaces insécables ajoutés aux extraits de SE-3 ; le cas de `locuteurs-avant` n'a pas été recapturé. Non vérifié. |
| SE-8 | « Début 8 h 10 » ambigu pour un fichier importé | non corrigé | Aucun changement constaté dans le diff lu ; ambiguïté limitée aux séances importées. |
| SE-9 | « Oui, supprimer » ne nomme pas l'objet supprimé | non corrigé | La question de confirmation nomme l'objet juste au-dessus, d'après le rapport ; le bouton reste ambigu hors contexte. |

Bilan mineurs : 18 relevés, 2 corrigés, 1 corrigé en partie, 15 non corrigés. Pour SE-7, SE-8 et SE-9, je n'ai pas trouvé de trace d'un correctif ; si un changement existe hors des fichiers lus, ce tableau est à corriger.

## Constats infirmés à la vérification

- PL : « Wi-Fi conseillé » et « Rien ne quitte ce téléphone » coupés par le dock : infirmé. Ces blocs sont entiers ; le dock coupe le troisième, ce qui devient PL-1. Les chevauchements des `-page.png` viennent du dock collant peint au milieu d'une capture pleine page.
- PL : ligne « Autoriser » isolée dans l'aide du micro refusé : infirmé (retour à la ligne ordinaire, pas de mot orphelin) ; le vrai défaut est PL-3.
- EN : séance masquée en permanence par le dock : infirmé comme masquage permanent ; le dock est `position: sticky`, un défilement la découvre. Déduit du code, non capturé en défilement.
- SE : défilement et en-tête hors cadre après un clic sur une suppression : infirmé comme défaut (artefact de Playwright et défilement préalable d'Alex).
- SE : notice du haut absente de la séance interrompue : infirmé comme défaut du parcours (la capture arrive par `page.goto` d'une séance à l'autre, sans remise à zéro du défilement). Défaut latent signalé, sans parcours ordinaire qui le déclenche.

## Limites

- Rendu WebKit sur Mac, pas Safari sur iPhone : hauteur réelle du `select`, comportement du dock avec la barre d'adresse Safari et en mode écran d'accueil, étapes de réglage du micro (variante « écran d'accueil » de PL-3 testée, non capturée), et Wake Lock réel d'iOS non vérifiés.
- La capture « avant » d'EN-1 ne montre pas le débordement : seule la comparaison avec la capture « après » à 42 s et l'analyse du rapport l'établissent.
- États non capturés : téléchargement interrompu, quota dépassé, intégrité refusée, fin de téléchargement, micro occupé, retard d'au moins 5 s, suppression verrouillée pendant un enregistrement, reprise masquée pendant le rattrapage.
- Aucune lecture VoiceOver ni test avec un utilisateur réel ; l'audit porte sur la lisibilité et la hiérarchie des écrans, pas sur l'accessibilité RGAA.
- Les justifications des mineurs sont un jugement sur le cas directeur, pas des mesures.
- Les tests cités vérifient des comportements (Wake Lock, locuteurs, messages), pas le rendu visuel ; le rendu repose sur les captures.
