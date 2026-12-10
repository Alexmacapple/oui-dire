---
name: Ouï-dire
description: Une éphéméride de bureau pour transcrire les réunions sur le téléphone, papier froid, encre noire, carton vert et un seul vermillon qui dit « ça enregistre ».
colors:
  paper: "#fbfcfb"
  paper-shade: "#edf1ee"
  ink: "#14201b"
  ink-soft: "#4a5a53"
  rule: "#c5cfc9"
  board: "#0f4a38"
  board-deep: "#0a3528"
  on-board: "#f3f7f4"
  on-board-soft: "#bcd3c8"
  mark: "#c8321e"
  mark-deep: "#9f2514"
  mark-wash: "#fbe9e5"
  on-mark: "#ffffff"
typography:
  clock:
    fontFamily: "Barlow Condensed, Arial Narrow, system-ui, sans-serif"
    fontSize: "clamp(4.5rem, 23.5vw, 6rem)"
    fontWeight: 600
    lineHeight: 1
    letterSpacing: "0.01em"
    fontFeature: "tnum, lnum"
  leaf-day:
    fontFamily: "Barlow Condensed, Arial Narrow, system-ui, sans-serif"
    fontSize: "5.5rem"
    fontWeight: 600
    lineHeight: 1
    fontFeature: "tnum, lnum"
  figure:
    fontFamily: "Barlow Condensed, Arial Narrow, system-ui, sans-serif"
    fontSize: "2.75rem"
    fontWeight: 600
    lineHeight: 1
    fontFeature: "tnum, lnum"
  wordmark:
    fontFamily: "Barlow Condensed, Arial Narrow, system-ui, sans-serif"
    fontSize: "1.75rem"
    fontWeight: 600
    lineHeight: 1
    letterSpacing: "0.01em"
  headline:
    fontFamily: "system-ui, -apple-system, Segoe UI, Roboto, sans-serif"
    fontSize: "1.75rem"
    fontWeight: 700
    lineHeight: 1.15
  title:
    fontFamily: "system-ui, -apple-system, Segoe UI, Roboto, sans-serif"
    fontSize: "1.25rem"
    fontWeight: 700
    lineHeight: 1.15
  body:
    fontFamily: "system-ui, -apple-system, Segoe UI, Roboto, sans-serif"
    fontSize: "1.0625rem"
    fontWeight: 400
    lineHeight: 1.5
  transcript:
    fontFamily: "system-ui, -apple-system, Segoe UI, Roboto, sans-serif"
    fontSize: "1.1875rem"
    fontWeight: 400
    lineHeight: 1.55
  label:
    fontFamily: "system-ui, -apple-system, Segoe UI, Roboto, sans-serif"
    fontSize: "0.9375rem"
    fontWeight: 700
    lineHeight: 1.5
  small:
    fontFamily: "system-ui, -apple-system, Segoe UI, Roboto, sans-serif"
    fontSize: "0.8125rem"
    fontWeight: 700
    lineHeight: 1.5
rounded:
  paper-cut: "3px"
spacing:
  space-1: "0.25rem"
  space-2: "0.5rem"
  space-3: "0.75rem"
  space-4: "1rem"
  space-5: "1.5rem"
  space-6: "2rem"
  space-7: "3rem"
  gutter: "1.25rem"
components:
  app-header:
    backgroundColor: "{colors.board}"
    textColor: "{colors.on-board}"
    padding: "0.75rem 1.25rem"
  recording-band:
    backgroundColor: "{colors.mark}"
    textColor: "{colors.on-mark}"
    padding: "0.75rem 1.25rem"
  button-secondary:
    backgroundColor: "{colors.paper}"
    textColor: "{colors.board}"
    rounded: "{rounded.paper-cut}"
    padding: "0.5rem 1.5rem"
    height: "3rem"
  button-secondary-active:
    backgroundColor: "{colors.paper-shade}"
  button-primary:
    backgroundColor: "{colors.board}"
    textColor: "{colors.on-board}"
    rounded: "{rounded.paper-cut}"
    padding: "0.5rem 1.5rem"
    height: "3rem"
  button-primary-active:
    backgroundColor: "{colors.board-deep}"
  button-danger:
    backgroundColor: "{colors.paper}"
    textColor: "{colors.ink}"
    rounded: "{rounded.paper-cut}"
    padding: "0.5rem 1.5rem"
    height: "3rem"
  button-disabled:
    backgroundColor: "{colors.paper-shade}"
    textColor: "{colors.ink-soft}"
    rounded: "{rounded.paper-cut}"
    height: "3rem"
  record-button:
    backgroundColor: "{colors.board}"
    textColor: "{colors.on-board}"
    typography: "{typography.title}"
    rounded: "{rounded.paper-cut}"
    padding: "0.5rem 1.5rem"
    height: "5.5rem"
  record-button-active:
    backgroundColor: "{colors.board-deep}"
  record-button-stop:
    backgroundColor: "{colors.paper}"
    textColor: "{colors.mark-deep}"
    typography: "{typography.title}"
    rounded: "{rounded.paper-cut}"
    height: "5.5rem"
  record-button-stop-fill:
    backgroundColor: "{colors.mark-wash}"
  session-date:
    textColor: "{colors.ink}"
    rounded: "{rounded.paper-cut}"
    padding: "0.25rem 0 0.5rem"
    width: "3.5rem"
  state-interrupted:
    backgroundColor: "{colors.paper-shade}"
    textColor: "{colors.ink}"
    typography: "{typography.small}"
    rounded: "{rounded.paper-cut}"
    padding: "1px 0.5rem 1px 0.25rem"
  notice:
    backgroundColor: "{colors.paper-shade}"
    textColor: "{colors.ink}"
    rounded: "{rounded.paper-cut}"
    padding: "1rem"
---

# Design System: Ouï-dire

Ce fichier consigne après coup ce qui a été construit dans `app/style.css` et dans les quatre maquettes de `docs/maquettes/`. Là où le contrat de direction (`.impeccable/surfaces/app-index-html.md`) et le code divergent, le code fait foi. Le vocabulaire qualitatif (nom de la métaphore, mots d'ambiance) n'a pas été demandé à l'utilisatrice, faute d'interlocuteur dans cette session : il est tiré du contrat de direction.

## Overview

**Creative North Star: "L'éphéméride de bureau"**

Chaque séance est une feuille datée, arrachée d'un bloc de bureau : le jour et la durée se lisent en chiffres géants avant tout le reste. Le système tient en peu de matières : un papier blanc froid, une encre presque noire, un carton vert bouteille pour l'en-tête et les actions, et un vermillon réservé à un seul sens, « ça enregistre » (le « jour marqué » de l'éphéméride). Les filets sont fins, les coins presque droits comme du papier coupé, et rien n'est ombré.

L'app se lit à deux distances. Pendant la réunion, le téléphone est à plat sur la table et l'écran n'est regardé que par coups d'œil, de biais : l'état de l'enregistrement doit se lire sans doute possible, en grand, sans reposer sur la seule couleur. Avant et après, l'écran est tenu en main, et la densité d'une liste de séances est assumée, sans cartes.

Le thème est clair seul. Le contexte d'usage est une salle de réunion éclairée, le téléphone à plat sur une table : un fond clair y reste lisible de biais, alors qu'un thème sombre y deviendrait un miroir et ferait de l'écran allumé un point lumineux dans la salle. La feuille déclare `color-scheme: light`.

**Key Characteristics:**
- Chiffres en cases fixes (Barlow Condensed demi-gras, chiffres tabulaires) : la mise en page ne saute pas quand le temps avance. C'est le geste signature.
- Vermillon réservé à l'enregistrement, sous ses trois valeurs ; vert bouteille pour l'action, encre pour tout le reste, erreurs et suppressions comprises.
- Aucune ombre, aucun dégradé, aucune carte : la profondeur vient des filets et des à-plats.
- Coins à 3 px, filets de 1 px (liste) et 2 px (encre) ; pictogrammes au trait de 2 px.
- Une seule colonne, 30 rem au plus, action principale dans la zone du pouce.
- Aucune ressource chargée depuis un CDN : la seule police embarquée est hébergée dans `app/assets/fonts`.

## Colors

Une palette de papier et d'encre, avec un carton vert pour l'action et un vermillon rare pour le jour marqué. Les neutres sont légèrement teintés vers le vert (même teinte que le carton) ; aucun blanc ni noir pur, sauf le blanc du texte sur vermillon.

### Primary
- **Vert bouteille, le carton** (`#0f4a38`, `board`) : en-tête de l'app, bouton principal, bouton « Démarrer l'enregistrement », liens, bordure et texte des boutons secondaires, remplissage de la barre de progression, sélection de texte, `accent-color` et `caret-color`.
- **Vert profond, carton pressé** (`#0a3528`, `board-deep`) : fond des boutons verts pendant l'appui (`:active`). Il ne sert qu'à cet état.

### Secondary
- **Vermillon, le jour marqué** (`#c8321e`, `mark`) : fond du bandeau « Enregistrement en cours », cerne de 3 px du bouton d'arrêt et bord de tête de son remplissage. Rien d'autre ne prend cette teinte pleine.
- **Vermillon profond** (`#9f2514`, `mark-deep`) : libellé et pictogramme du bouton d'arrêt, et rien d'autre. Plus sombre que `mark` pour tenir un contraste de texte sur papier.
- **Vermillon lavé** (`#fbe9e5`, `mark-wash`) : voile qui remplit le bouton d'arrêt pendant l'appui, et rien d'autre.

### Neutral
- **Papier blanc froid** (`#fbfcfb`, `paper`) : fond de page, du quai du bas, des boutons secondaires et des champs.
- **Papier ombré** (`#edf1ee`, `paper-shade`) : retour au toucher des lignes et des boutons, bloc d'avis, étiquette d'état « Interrompue », message d'échec, bouton désactivé.
- **Encre** (`#14201b`, `ink`) : texte courant, filets forts de 2 px, contour de focus sur papier, bordures des blocs-dates et des champs, étiquette « Interrompue », boutons de suppression, message d'échec.
- **Encre atténuée** (`#4a5a53`, `ink-soft`) : texte secondaire (extraits, légendes, indications), repère de coupure, texte encore provisoire de la transcription, texte du bouton désactivé.
- **Filet** (`#c5cfc9`, `rule`) : filets de 1 px entre les lignes, bordure du bouton désactivé. Jamais porteur d'information.
- **Blanc carton** (`#f3f7f4`, `on-board`) : texte et pictogrammes sur vert ; contour de focus dans l'en-tête et le bandeau.
- **Vert pâle** (`#bcd3c8`, `on-board-soft`) : texte secondaire sur vert (état de l'en-tête).
- **Blanc pur** (`#ffffff`, `on-mark`) : texte et pictogramme sur vermillon plein.

### Contrastes

Rapports calculés avec la formule de luminance relative des WCAG 2.x sur les valeurs exactes de `app/style.css`, arrondis à une décimale. Le script qui les produit n'est pas versionné : il est à relancer si la palette change.

Texte, seuil 4,5:1 (3:1 pour le texte large, à partir de 24 px, ou 18,66 px en gras) :
- Encre sur papier : 16,3:1 (texte courant, titres).
- Encre sur papier ombré : 14,7:1 (bloc d'avis, état « Interrompue », message d'échec).
- Encre atténuée sur papier : 7,1:1 (extraits, légendes, repère de coupure, texte provisoire).
- Encre atténuée sur papier ombré : 6,4:1 (bouton désactivé, légendes sur fond ombré).
- Vert bouteille sur papier : 9,9:1 (liens, boutons secondaires).
- Vert bouteille sur papier ombré : 9,0:1 (bouton secondaire pendant l'appui).
- Blanc carton sur vert bouteille : 9,4:1 (en-tête, boutons verts).
- Blanc carton sur vert profond : 12,5:1 (boutons verts pendant l'appui).
- Vert pâle sur vert bouteille : 6,5:1 (état de l'en-tête).
- Blanc pur sur vermillon : 5,3:1 (bandeau d'enregistrement).
- Vermillon profond sur papier : 7,4:1 (libellé du bouton d'arrêt).
- Vermillon profond sur vermillon lavé : 6,5:1 (libellé du bouton d'arrêt pendant le remplissage).

Composants graphiques et contours de focus, seuil 3:1 :
- Vermillon sur papier : 5,2:1 (cerne de 3 px du bouton d'arrêt).
- Vermillon sur vermillon lavé : 4,6:1 (bord de tête du remplissage).
- Blanc carton sur vermillon : 4,9:1 (contour de focus dans le bandeau).
- Encre sur papier : 16,3:1 (contour de focus ailleurs, voir plus haut).

Hors seuil, constaté et assumé : le filet sur papier fait 1,6:1, ce qui est acceptable parce qu'il ne porte jamais d'information seul (séparateur entre des lignes déjà distinguées par leur contenu) ; la bordure du bouton désactivé a le même rapport, un composant désactivé étant exempté par les WCAG.

### Named Rules
**La Règle du jour marqué.** Le vermillon, sous ses trois valeurs, ne dit qu'une chose : « ça enregistre ». Il n'existe que sur l'écran d'enregistrement : bandeau et bouton d'arrêt. Une séance interrompue, une coupure, une suppression ou une erreur s'écrivent à l'encre, avec un mot et un pictogramme : vu de loin, rien d'autre qu'un enregistrement ne doit être rouge.

**La Règle de la double lecture.** Aucun état ne passe par la seule couleur : chaque état porte un mot et un pictogramme, la couleur vient en plus.

## Typography

**Display Font:** Barlow Condensed demi-gras 600 (licence SIL OFL 1.1), hébergée dans `app/assets/fonts/barlow-condensed-600-latin.woff2`, avec `Arial Narrow` puis la police du système en repli. `font-display: swap`.
**Body Font:** la police du système (`system-ui, -apple-system, "Segoe UI", Roboto, sans-serif`), pour tout le texte courant.
**Label/Mono Font:** aucune ; seul le champ de diagnostic emploie la monospace du système, à 13 px.

**Character:** une condensée de signalétique pour les chiffres et le nom, une police système neutre pour tout ce qui se lit en phrases. La condensée est réservée aux chiffres (date, durée, minuteur, taille de téléchargement) et au nom « Ouï-dire » : jamais pour un titre de phrase ni un libellé de bouton. Les chiffres sont tabulaires et alignés sur la ligne (`tabular-nums lining-nums`).

### Hierarchy
- **Minuteur** (Barlow 600, `clamp(4.5rem, 23.5vw, 6rem)`, interligne 1) : durée écoulée de l'enregistrement. Il atteint 6 rem à partir de 409 px de large, donc sur l'iPhone de référence, et se réduit sur un téléphone plus étroit pour que « 00:00:00 » tienne sur une ligne.
- **Jour de la feuille** (Barlow 600, 5,5 rem, interligne 1) : le jour du mois dans le bloc-date de l'accueil et de la séance.
- **Chiffre** (Barlow 600, 2,75 rem) : jour du bloc-date de chaque ligne de séance, taille du téléchargement. Sous-échelle à 1,375 rem pour les durées dans la liste et le résumé de séance.
- **Titre de page** (système 700, 1,75 rem, interligne 1,15, `text-wrap: balance`) : `h1`.
- **Titre de section et lead** (système 700, 1,25 rem) : `h2`, libellé du bandeau d'enregistrement, libellé du bouton d'enregistrement.
- **Corps** (système 400, 1,0625 rem, interligne 1,5, 68 caractères au plus par ligne) : texte courant.
- **Transcription** (système 400, 1,1875 rem, interligne 1,55) : le texte des séances, un cran au-dessus du corps.
- **Méta** (système, 0,9375 rem ; 700 pour les valeurs, 400 pour les légendes) : heure, état de l'en-tête, indications, légendes.
- **Petit** (système 700, 0,8125 rem ; capitales espacées de 0,06 em pour le mois abrégé des blocs-dates de la liste) : étiquettes d'état, mois des blocs-dates.
- **Nom** (Barlow 600, 1,75 rem, espacement 0,01 em) : « Ouï-dire » dans l'en-tête.

### Named Rules
**La Règle des chiffres fixes.** Tout nombre qui change ou se compare (durée, jour, taille) est en Barlow Condensed tabulaire : la mise en page ne bouge pas d'un pixel quand le temps avance.

**La Règle de la condensée réservée.** Barlow Condensed ne compose que des chiffres et le nom. Tout le reste est dans la police du système.

## Layout

Une seule colonne centrée, de 30 rem au plus (27,5 rem pour le contenu des barres d'en-tête et du quai), pensée pour 428 px de large. Marges latérales de 1,25 rem (`--gutter`), relevées par les zones sûres de l'appareil (`env(safe-area-inset-*)`) en haut, en bas et sur les côtés. Le corps est un flex en colonne sur toute la hauteur de la fenêtre (`100dvh`) : l'en-tête en haut, le contenu qui s'étire, le quai en bas.

Rythme vertical sur une échelle de sept pas : 0,25, 0,5, 0,75, 1, 1,5, 2 et 3 rem (`--space-1` à `--space-7`). Les sections se séparent par 2 rem au-dessus du `h2`. La liste des séances est une ligne par feuille, chaque ligne en deux colonnes (bloc-date de 3,5 rem, puis le contenu) ; la même anatomie sert partout. Densité assumée, sans cartes.

Cibles tactiles : 3 rem (48 px) pour les boutons, 5,5 rem (88 px) pour le bouton d'enregistrement, 2,75 rem (44 px) au minimum pour les liens de navigation, la ligne de l'en-tête, les liens de pied de page et le curseur du lecteur audio.

L'action principale vit dans le quai du bas (`position: sticky`, `bottom: 0`), filet de 2 px d'encre au-dessus, dans la zone du pouce ; elle est accompagnée d'une ligne d'indication centrée.

Le mouvement est minimal : le seul mouvement continu est le clignotement du pictogramme du bandeau d'enregistrement (opacité à 0,35 une moitié du cycle de 2 s, par paliers), supprimé sous `prefers-reduced-motion: reduce`. Le remplissage du bouton d'arrêt est un retour d'appui, décrit dans Components.

## Elevation & Depth

Aucune ombre : le système est plat par principe, la profondeur est celle d'une pile de feuilles. Elle vient des filets (1 px entre les lignes, 2 px d'encre sous les blocs-dates et au-dessus du quai), de l'à-plat vert de l'en-tête et du liseré épais de 5 px en tête des blocs-dates, comme l'onglet d'une feuille d'éphéméride. L'état d'appui se lit par un changement de fond (papier ombré, vert profond), jamais par une ombre.

### Named Rules
**La Règle du plat.** Pas de `box-shadow`, pas de dégradé, pas de flou. Si deux zones doivent se distinguer, un filet ou un à-plat suffit.

## Shapes

Coins presque droits, comme du papier coupé : un seul rayon, 3 px (`--radius`), pour boutons, blocs-dates, étiquettes d'état, avis, champs et barre de progression. Aucune forme en pilule, aucun cercle de fond.

Bordures : 2 px pour les boutons ; 3 px pour le bouton d'arrêt ; 1 px pour les blocs-dates, avis et champs, avec un liseré supérieur de 5 px sur le bloc-date. Pictogrammes : SVG écrits à la main dans une grille de 24, trait de 2 px, extrémités et jointures rondes, `currentColor`, taille 1,5 rem (1 rem dans une étiquette d'état, 2,5 rem dans le bouton d'enregistrement). Le plein (`.solid`) ne sert que pour le rond et le carré de l'enregistrement. Pas de police d'icônes, pas de bibliothèque d'icônes.

La forme porte le sens de l'enregistrement : rond (cercle cerné avec point plein) pour « démarrer », carré plein pour « arrêter ».

## Components

### Boutons
- **Forme :** coins à 3 px, hauteur minimale 3 rem, bordure de 2 px, libellé en 700.
- **Secondaire (par défaut) :** fond papier, texte et bordure vert bouteille. Appui : fond papier ombré.
- **Principal :** fond vert bouteille, texte blanc carton. Appui : vert profond.
- **Discret :** sans bordure visible, libellé en 400 souligné (1 px, décalé de 0,2 em), pour les actions annexes (« Importer un fichier »).
- **Suppression :** bordure et texte à l'encre sur fond papier (suppression de l'audio, de la séance). Le danger tient au mot « Supprimer » et à la confirmation demandée ensuite, pas à la couleur.
- **Désactivé :** fond papier ombré, bordure filet, texte encre atténuée, curseur par défaut. Il ne perd pas son libellé : le motif est dit dans l'indication du quai (« Disponible dès la fin du téléchargement »).
- **Focus :** contour de 3 px d'encre, décalé de 2 px ; blanc carton dans l'en-tête et le bandeau (`.on-board`, `.on-mark`). Valable pour tous les contrôles.
- Actions groupées : rangée qui passe à la ligne, chaque bouton à 9 rem au moins, le bouton principal sur toute la largeur.

### Bouton d'enregistrement (composant signature)

Un seul grand bouton de 5,5 rem de haut dans le quai, pictogramme de 2,5 rem et libellé de 1,25 rem. Il porte deux états et deux sens ; ils sont distingués sans la couleur.

- **Arrêté (« Démarrer l'enregistrement ») :** fond vert bouteille, texte blanc carton, pictogramme du rond (cercle cerné avec point plein). Pendant l'appui, fond vert profond. C'est un lien vers l'écran d'enregistrement dans la maquette, un bouton dans l'app.
- **En cours, bouton d'arrêt (classe `record-button--stop`, « Maintenir pour arrêter ») :** fond papier, bordure vermillon de 3 px, texte vermillon profond, pictogramme du carré plein. Il n'est plus plein : il change de nature, d'un bouton « marche » à un bouton « arrêt » qu'il faut mériter.
- **Pendant l'appui (remplissage) :** un voile en vermillon lavé, bordé à droite d'un trait vermillon de 3 px, traverse le bouton de gauche à droite. Au repos il est hors du bouton (`translateX(-101%)`, retour en 0,15 s) ; pendant l'appui il avance en `linear` sur `--hold-duration` (1 s). Le fond du bouton reste papier : seul le voile progresse. Le libellé et le pictogramme restent au-dessus du voile.
- **Désactivé :** les règles de bouton désactivé l'emportent (papier ombré, bordure filet, texte encre atténuée), sur toute la largeur et à 5,5 rem. Vu à l'écran de premier lancement tant que le modèle n'est pas téléchargé.
- **Focus :** contour de 3 px d'encre, décalé de 2 px hors du bouton, donc sur le papier du quai. Le contour n'est pas rogné malgré `overflow: hidden`, puisqu'il est tracé hors de la boîte.

Ce qui distingue « en cours » de « arrêté » sans la couleur, ensemble et jamais isolément :
- le bandeau en haut de l'écran, avec le texte « Enregistrement en cours » et un pictogramme de rond qui clignote (`role="status"`) ;
- la forme du pictogramme du bouton : rond pour démarrer, carré pour arrêter ;
- le libellé : « Démarrer l'enregistrement » contre « Maintenir pour arrêter » ;
- le minuteur de 6 rem qui avance, avec son nom accessible (`role="timer"`) ;
- l'indication sous le bouton, reliée à lui par `aria-describedby` : « Un appui bref ne fait rien : maintenir une seconde. »

Ce qui relève de la maquette, et ce que le code de l'app doit garantir :
- La maquette n'a que le remplissage en CSS pur sur `:active`, avec la classe `.is-holding` prévue pour le piloter depuis le script. Elle ne déclenche rien.
- L'app doit n'arrêter l'enregistrement qu'après un appui maintenu pendant toute la durée `--hold-duration`. Un appui bref, ou un relâchement avant la fin, ne fait rien et le voile se retire.
- L'appui s'arme sur `pointerdown` et pose la classe `.is-holding` ; ne pas compter sur `:active` seul, que Safari sur iOS n'applique pas toujours sans écouteur tactile.
- L'appui s'annule, sans arrêter, sur `pointerup` avant la fin, sur `pointercancel`, si le doigt glisse de plus de 10 px ou si un second contact apparaît pendant l'appui. Ces annulations couvrent la paume ou la main qui saisit le téléphone posé sur la table, qu'une simple durée ne protège pas.
- L'app offre deux alternatives, absentes de la maquette. Au clavier, tenir Entrée ou Espace une seconde vaut l'appui maintenu. Pour qui ne peut pas maintenir un appui (lecteur d'écran, commande vocale, difficulté motrice), un bouton discret « Arrêter sans maintenir », sous l'indication du quai, ouvre une confirmation (« Oui, arrêter », « Continuer ») : deux gestes à deux endroits, donc pas d'arrêt par effleurement. Un bouton masqué à la vue a été écarté : placé sous le bouton d'arrêt, il ne reçoit pas l'activation d'un lecteur d'écran, qui simule un toucher au centre de l'élément.
- La durée annoncée dans l'indication du quai doit rester égale à `--hold-duration` : une seconde aujourd'hui.

### Bandeau d'enregistrement
Fond vermillon plein, texte blanc pur de 1,25 rem en 700, pictogramme du rond à gauche, 2,75 rem de haut au moins, zone sûre du haut respectée. Il remplace l'en-tête vert pendant l'enregistrement : le haut de l'écran change de couleur et de mot. Le pictogramme clignote par paliers sur 2 s (supprimé en mouvement réduit) ; le texte ne clignote jamais.

### En-tête
Carton vert, nom « Ouï-dire » en Barlow 600 (lien vers l'accueil) et, en face, un seul lien de navigation de 2,75 rem de haut avec pictogramme : « Réglages et mentions » sur l'accueil, « Séances » avec chevron sur l'écran d'une séance. Au premier lancement, où il n'y a nulle part où aller, la place porte l'état (« Première ouverture »). Aucun lien de navigation ne vit en bas de page : le quai collant le recouvrirait.

### Bloc-date et liste des séances
- **Bloc-date de la liste :** 3,5 rem de large, bordure d'encre de 1 px, liseré supérieur de 5 px, coins à 3 px ; le jour en Barlow 2,75 rem, le mois en capitales espacées de 0,8125 rem.
- **Bloc-date de la page (la feuille) :** le jour de la semaine en 1,25 rem, sans capitales ni graisse, puis le jour de 5,5 rem et le mois en toutes lettres : « Jeudi / 10 / décembre 2026 » se lit comme une seule date, pas comme une étiquette posée sur un chiffre. Filet d'encre de 2 px dessous.
- **Ligne de séance :** heure, durée en chiffres fixes, étiquette d'état éventuelle, puis extrait limité à deux lignes en encre atténuée. Séparée de la suivante par un filet de 1 px ; pendant l'appui, fond papier ombré.
- **Étiquette d'état :** mot et pictogramme (triangle d'alerte pour « Interrompue »), bordure et texte à l'encre, fond papier ombré. Une séance terminée n'a pas d'étiquette.

### Transcription
Texte de 1,1875 rem. Le texte encore provisoire passe en encre atténuée. Une coupure s'écrit dans le texte : une ligne « Coupure de 14 h 21 à 14 h 26 » en encre atténuée et en gras, flanquée de filets en tirets de chaque côté. Rien ne disparaît.

### Avis et message d'échec
- **Avis :** fond papier ombré, bordure d'encre de 1 px, pictogramme et texte.
- **Échec :** fond papier ombré, bordure d'encre de 2 px, texte en 700. Il se distingue de l'avis par l'épaisseur du trait et la graisse.

### Lecteur audio
Pas de lecteur natif du navigateur, dont la pastille grise sort de la palette et tombe sous 3:1 : un bouton « Lire » (puis « Pause ») au style des boutons, un curseur `input type="range"` de 2,75 rem de haut teinté par `accent-color`, et la position et la durée en chiffres fixes sous le curseur. L'élément `audio`, sans `controls`, reste la source.

### Progression et champs
Barre de 0,75 rem, bordure d'encre de 1 px, remplissage vert bouteille, accompagnée toujours d'un libellé en mots et d'un pourcentage écrit. Champ de texte : bordure d'encre de 1 px, fond papier, libellé visible en 700 au-dessus.

## Do's and Don'ts

### Do:
- **Do** garder le vermillon plein (`#c8321e`) pour l'enregistrement en cours : bandeau et cerne du bouton d'arrêt.
- **Do** doubler chaque état d'un mot et d'un pictogramme ; la couleur n'est qu'un renfort.
- **Do** composer tout nombre qui change en Barlow Condensed 600 à chiffres tabulaires.
- **Do** tracer les pictogrammes à la main en SVG, trait de 2 px, extrémités rondes, `currentColor`, `aria-hidden="true"` avec le libellé à côté.
- **Do** mettre l'action principale dans le quai du bas, à 48 px de haut au moins (88 px pour l'enregistrement).
- **Do** distinguer les niveaux par un filet ou un à-plat (1 px, 2 px, liseré de 5 px).
- **Do** tenir 4,5:1 pour tout texte et 3:1 pour les bordures et pictogrammes porteurs de sens ; recalculer les rapports quand une valeur de la palette change.
- **Do** héberger toute police et toute ressource dans le dépôt : aucun appel à un CDN.
- **Do** écrire les libellés à l'infinitif ou à la forme impersonnelle : « Démarrer », « Reprendre », « Partager ».

### Don't:
- **Don't** utiliser le vermillon, plein, profond ou lavé, pour une erreur, une séance interrompue, une coupure, une suppression, un lien ou une décoration.
- **Don't** poser une petite étiquette en capitales au-dessus d'un titre ou d'un chiffre.
- **Don't** afficher le lecteur audio natif du navigateur.
- **Don't** introduire un thème sombre : le contexte est une salle éclairée, téléphone à plat.
- **Don't** ajouter d'ombre, de dégradé, de flou ni de carte autour des séances.
- **Don't** composer un libellé de bouton ou un titre de phrase en Barlow Condensed.
- **Don't** arrondir au-delà de 3 px ni passer les boutons en pilule.
- **Don't** employer une police d'icônes ou une bibliothèque d'icônes ; pas de glyphes de texte comme pictogrammes.
- **Don't** reprendre la page par défaut de la catégorie : fond gris, point rouge, forme d'onde.
- **Don't** laisser l'arrêt de l'enregistrement se déclencher sur un appui bref.
- **Don't** annoncer une vitesse de transcription : elle n'est pas mesurée sur l'iPhone de référence.
