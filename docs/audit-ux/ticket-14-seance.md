# Audit UX : écran d'une séance (ticket #14)

Méthode : skill `ux-checklist`, mode complet, avec `anti-patterns-ux.md`, `grille-parcours-ecran.md`, `grille-structure-ux.md` (section Formulaire, pour le renommage des locuteurs) et `grille-psychologie-decision.md` (pour les confirmations de suppression). Audit fait sur les captures réelles WebKit (viewport 428 × 746, rendu × 3) de `docs/preuves/`. Le code (`app/index.html`, `app/style.css`, `src/main.ts`, `src/sessions.ts`, `src/speakers.ts`, `tests/captures/captures.spec.ts`) a seulement été lu, pour expliquer un comportement ou situer une correction. Aucun fichier de l'app n'a été modifié.

Type d'interface : page mixte. C'est une étape d'un parcours multi-écrans (accueil, séance, reprise), qui contient deux décisions (supprimer l'audio, supprimer la séance) et un petit formulaire (noms des locuteurs). Grilles ignorées : tableau de bord, KPI, tableau de données et visualisation de données, sans objet ici.

Captures auditées (fichier `.png` = cadre visible, `-page.png` = page entière) :

| Capture | État |
|---|---|
| `ticket-14-avant-seance-terminee` | séance terminée, audio présent |
| `ticket-14-avant-confirmation-suppression-audio` | confirmation de suppression de l'audio |
| `ticket-14-avant-confirmation-suppression-seance` | confirmation de suppression de la séance |
| `ticket-14-avant-seance-interrompue` | séance interrompue, reprise possible |
| `ticket-14-avant-seance-reprise` | séance reprise après une coupure, avec son repère |
| `ticket-14-avant-seance-importee` | séance issue d'un fichier importé |
| `ticket-14-avant-locuteurs-avant` | section Locuteurs avant identification (drapeau `?locuteurs=1`) |
| `ticket-14-avant-locuteurs-etiquete` | texte étiqueté, audio supprimé (drapeau) |
| `ticket-14-avant-locuteurs-renommage` | locuteur 2 renommé « Camille » (drapeau) |

La section Locuteurs n'existe qu'avec le drapeau de test `?locuteurs=1` : en production, la fonction est masquée. Elle est auditée quand même, et chaque constat qui la concerne porte la mention « fonction masquée ».

---

```
Verdict global : À corriger
Verdict structure UX : À corriger
Verdict parcours-écran : À corriger
Verdict psychologie de décision : À corriger
Top 3 problèmes :
1. Locuteurs (fonction masquée) : « Ne plus afficher les locuteurs » efface d'un seul geste, sans confirmation ni retour possible, les étiquettes et les noms donnés quand l'audio a été supprimé (SE-1, bloquant en périmètre drapeau).
2. Séance interrompue : « Reprendre l'enregistrement » est un bouton secondaire en demi-largeur, au libellé coupé sur deux lignes, placé sous « Partager le texte », qui porte seul le poids visuel ; la notice ne dit pas qu'on peut reprendre (SE-2, majeur).
3. Locuteurs (fonction masquée) : les champs « Nom du locuteur N » ne montrent rien de ce que la voix a dit ; sur une réunion d'une heure, il faut remonter tout le texte pour savoir qui est « Locuteur 1 », d'où un risque d'erreur de nom qui se retrouve dans le texte partagé (SE-3, majeur).
Première correction : séance interrompue, faire de « Reprendre l'enregistrement » le bouton principal pleine largeur placé en tête des actions, passer « Partager le texte » en secondaire, et compléter la notice (SE-2).
Limites et preuves manquantes :
- Les captures n'ont pas été prises sur iPhone : WebKit sur Mac, au gabarit de l'iPhone 12 Pro Max. Les retours au toucher, la feuille de partage et la sortie de « Copier » (`#session-feedback`) ne sont pas capturés : non vérifiés.
- Texte de test très court : la longueur réelle d'une heure de transcription, et donc la distance jusqu'à « Locuteurs » et « Espace et suppression », est estimée, pas observée.
- État « rattrapage en cours » (`#session-catch-up`) et avertissement d'arriéré non transcrit (`#delete-warning`) : absents des captures de ce groupe, donc non vérifiés.
- Les cadres visibles de `seance-interrompue`, `seance-reprise` et `seance-importee` arrivent déjà défilés. C'est un artefact de capture et non un défaut du parcours : voir « Constats relevés à la capture ».
```

---

## Constats relevés à la capture : confirmation ou infirmation

| Constat annoncé | Verdict sur image | Preuve |
|---|---|---|
| « Oui, supprimer » coupé sur deux lignes | **Confirmé** | Dans les deux captures de confirmation, on lit « Oui, » puis « supprimer » sur deux lignes. Même chose pour « Supprimer l'audio » et « Supprimer la séance » dans toutes les captures de séance. Cause : `.actions > * { flex: 1 1 9rem }` combiné à `padding: 0.5rem 1.5rem` (`app/style.css` l. 370-432). Il reste environ 136 px de texte par bouton en demi-largeur. Classé mineur (SE-6), car les cibles restent grandes et lisibles. |
| « Reprendre l'enregistrement » coupé sur deux lignes | **Confirmé** | Capture `seance-interrompue` : « Reprendre » puis « l'enregistrement », à côté de « Copier ». Intégré à SE-2, qui traite la place de ce bouton dans la hiérarchie. |
| Après un clic sur une suppression, la page défile et l'en-tête sort du cadre | **Confirmé sur image, infirmé comme défaut** | Le défilement vient de deux choses. D'abord, Playwright fait défiler jusqu'au bouton avant de cliquer. Ensuite, `askDeletion` appelle `title.focus()` sans `preventScroll` (`src/main.ts` l. 550). Sur le téléphone, Alex a déjà fait défiler la page pour atteindre « Espace et suppression » : l'en-tête est donc hors cadre avant même le geste. Dans le cadre visible, la question et ses deux choix apparaissent en entier, avec les boutons déclencheurs juste au-dessus. Aucune information utile à la décision n'est perdue. Pas de KO. |
| Sur la séance interrompue, la notice du haut n'est pas visible dans le cadre | **Confirmé sur image, infirmé comme défaut du parcours** | La capture arrive en `page.goto('#seance/coupee')` depuis une autre séance (`tests/captures/captures.spec.ts` l. 183). `show()` ne remet le défilement à zéro que si l'écran change (`src/main.ts` l. 141-142). D'une séance à l'autre, on garde donc le défilement de la confirmation précédente. Dans l'app, on passe toujours par l'accueil pour aller d'une séance à une autre, et l'écran change : la page `-page.png` montre la notice sous le bloc-date. Il reste un défaut latent, sans parcours ordinaire qui le déclenche : remettre aussi le défilement à zéro quand l'identifiant de séance change. Il est signalé en limite et ne compte pas comme KO. |

---

## Checklist détaillée

### Parcours-écran (`grille-parcours-ecran.md`)

| Dimension | Terminée | Interrompue | Reprise | Importée | Justification si KO |
|---|---|---|---|---|---|
| `position` | OK | OK | OK | OK | Lien « Séances » avec chevron dans l'en-tête, feuille datée en titre. |
| `contexte` | OK | **KO** | OK | OK | Interrompue : la séance a pu être coupée par un appel en pleine réunion. Alex revient téléphone en main, pressée de relancer, mais l'écran met en avant le partage, une action de fin de réunion (SE-2). |
| `objectif` | OK | **KO** | OK | OK | Terminée : sortir le texte, et « Partager le texte » est bien le bouton principal. Interrompue : l'objectif probable, reprendre, n'a pas l'action principale (SE-2). |
| `signal de succès` | non vérifié | OK | OK | OK | Le retour de « Copier » n'est pas capturé. Interrompue : la notice dit ce qui est conservé. Reprise : le repère « Coupure de 10 h 22 à 10 h 40 » montre la continuité dans le texte. |
| `continuité` | OK | **KO** | OK | OK | La notice « Séance interrompue à 9 h 52. Tout ce qui a été enregistré jusque-là est conservé. » n'annonce pas la suite possible (reprendre dans la même séance) (SE-2). |
| `éléments critiques` | OK | OK | OK | **KO mineur** | Importée : « Début 8 h 10 » est ambigu, entre l'heure de l'import et celle de la réunion enregistrée (SE-8). |
| `états` | OK | non vérifié | OK | OK | Avec un arriéré, le bouton de reprise est masqué pendant le rattrapage (`src/main.ts` l. 456). Cet état n'est pas capturé. Audio supprimé : la phrase « Son audio a été supprimé : il ne peut pas être réécouté » remplace le lecteur (`locuteurs-etiquete`). C'est bien un état propre à la tâche. |
| `cas limites` | OK | OK | OK | OK | Suppression verrouillée pendant un enregistrement (`#manage-locked`) : vue dans le code, pas capturée. |
| `preuve` | OK | OK | OK | OK | Les choix suivent `DESIGN.md`, sauf l'écart de SE-5. |

### Structure UX (`grille-structure-ux.md`, section Formulaire : renommage des locuteurs, fonction masquée)

| Point | Verdict | Justification |
|---|---|---|
| La soumission informe de l'attente et évite les doubles envois | OK | Enregistrement au `change`, puis un message d'état : « Le locuteur 2 s'appelle maintenant « Camille ». » (`locuteurs-renommage`). |
| Erreurs de validation en ligne | N/A | Tout nom est accepté ; un nom vide rend « Locuteur N » (`src/speakers.ts` l. 54-59). |
| Données de référence contextuelles en ligne | **KO** | Aucun extrait de ce qu'a dit la voix près de chaque champ (SE-3). |
| Valeurs par défaut pré-remplies | OK | Le texte indicatif « Locuteur N » correspond au nom en vigueur. |

Hiérarchie et charge cognitive, pour tout l'écran :

| Point | Verdict | Justification |
|---|---|---|
| Éléments interactifs distincts des non interactifs | OK | Boutons bordés de 2 px, texte courant sans bordure. |
| Poids visuel cohérent avec l'importance | **KO** | Séance interrompue : SE-2. Suppression de l'audio en vert, comme les actions sûres : SE-5. |
| Lisibilité des libellés sur téléphone | **KO mineur** | Libellés coupés (SE-6), guillemet orphelin (SE-7). |
| Lecteur audio repérable | **KO mineur** | Curseur natif WebKit : rail gris très clair et pouce blanc sur papier blanc, à peine visibles (SE-4). |

### Psychologie de décision (`grille-psychologie-decision.md`) : confirmations de suppression et « Ne plus afficher les locuteurs »

| Mot conducteur | Verdict | Justification |
|---|---|---|
| `recommandation` | **KO mineur** | « Oui, supprimer » ne nomme pas l'objet. Le libellé du bouton pourrait reprendre l'action précise (SE-9). |
| `élan` | N/A | Pas de progression. |
| `preuve de valeur` | N/A | Aucune demande en échange d'une valeur. |
| `propriété` | N/A | Sans objet pour une suppression. |
| `perte réelle` | OK pour les deux suppressions ; **KO** pour « Ne plus afficher les locuteurs » | Les suppressions nomment une perte réelle et proportionnée : « Le texte est gardé, la réécoute ne sera plus possible », « Rien ne permettra de les retrouver ». À l'inverse, « Ne plus afficher » ne dit pas qu'une fois l'audio supprimé, les étiquettes et les noms ne pourront plus revenir (SE-1). |
| `étalon` | OK | L'espace occupé est affiché juste avant la décision : « Cette séance occupe 36 Mo, dont 36 Mo d'audio. » |

## Anti-patterns détectés (`anti-patterns-ux.md`)

| ID | Verdict | Trace |
|---|---|---|
| 1 Abus de tabs | Absent | Une seule page en sections. |
| 2 Inflation du tableau de bord | N/A | |
| 3 Poids visuel égal | **Présent** | Séance interrompue : « Reprendre l'enregistrement » a le même poids que « Copier » (SE-2). « Supprimer l'audio » a le même style vert que « Copier » et « Lire » (SE-5). |
| 4 Changement de contexte | **Présent (fonction masquée)** | Pour nommer un locuteur, il faut remonter au texte puis revenir au champ (SE-3). |
| 5 Tableau réflexe | N/A | |
| 6 à 12 (comportementaux) | Absents, sauf le 9 | 9 Perte artificielle : non. Les pertes annoncées sont réelles. Le problème inverse existe toutefois, une perte réelle non annoncée (SE-1). |
| IA1 Surtitres redondants | Absent | Les titres « Audio », « Texte », « Locuteurs » et « Espace et suppression » sont de vraies sections. |
| IA2 Jargon d'implémentation | **Limite (fonction masquée)** | « modèle WeSpeaker ResNet34 du projet WeSpeaker, sous licence CC BY 4.0 » : l'attribution est exigée par la licence (`AGENTS.md`) et reste un contre-exemple acceptable, car elle ne bloque aucune action. Pas de KO. |
| IA3 Fausse télémétrie | Absent | Durées et tailles viennent de la séance stockée. |
| IA4 Conteneurs superflus | Absent | Seuls l'avis et la confirmation sont encadrés, et chacun porte un rôle. |
| IA5 Discours promotionnel | Absent | |

## Corrections priorisées

### SE-1 (bloquant, fonction masquée) : « Ne plus afficher les locuteurs » fait perdre les étiquettes et les noms sans retour possible

- Étape : séance étiquetée dont l'audio a été supprimé (`locuteurs-etiquete`, `locuteurs-renommage`). Contexte : Alex a nommé les voix (« Camille »). Objectif : masquer les noms un moment, par exemple pour partager un texte brut.
- Signal KO : un seul appui. `hideSpeakers` met `speakers = false` (`src/speakers.ts` l. 48-52). Sans audio, « Identifier les locuteurs » devient désactivé (`speakersControls`, `src/sessions.ts` l. 186 et 202). Le test `tests/e2e/locuteurs.spec.ts` l. 154 le confirme : « l'audio de cette séance est supprimé : « Identifier » est désactivé ». Les noms donnés n'ont plus d'interface où réapparaître.
- Mot conducteur `perte réelle` : la perte existe, mais elle n'est pas dite. Le bouton est placé juste sous les champs, où un appui involontaire est plausible après la saisie.
- Correction :
  - **Conserver** : la possibilité d'obtenir un texte sans locuteurs.
  - **Éviter** : une action à sens unique présentée comme un simple affichage.
  - **Ajuster** : rendre l'action réversible par un bouton « Afficher les locuteurs » qui remet `speakers = true` sans réidentifier, puisque les segments gardent leur `speaker` et que `speakerNames` est conservé. Ce bouton reste disponible même sans audio (`src/sessions.ts`, `speakersControls` ; `src/main.ts` l. 410-421 ; `app/index.html` l. 200). À défaut, ouvrir une confirmation sur le modèle de `#delete-confirm` quand l'audio manque : « Les noms ne pourront plus être réaffichés : l'audio de cette séance a été supprimé. »

### SE-2 (majeur) : sur une séance interrompue, la reprise n'est pas l'action principale

- Étape : retour sur la séance après une coupure (`seance-interrompue`, `-page.png`). Contexte : cas directeur, réunion en cours, coupure par un appel ou un verrouillage. Alex revient vite, téléphone en main. Objectif : relancer l'enregistrement dans la même séance.
- Signal KO : « Partager le texte » occupe la pleine largeur en vert plein. « Reprendre l'enregistrement » vient en dessous, en demi-largeur et en contour, à côté de « Copier », avec un libellé sur deux lignes. La notice ne parle pas de reprendre. Anti-pattern 3, Poids visuel égal ; dimensions `objectif` et `continuité`.
- Risque : quelques secondes perdues à chercher pendant que la réunion continue sans être enregistrée, ou un appui sur « Partager » par réflexe sur le bouton plein.
- Correction :
  - **Conserver** : la notice encadrée, avec son pictogramme et l'heure de l'interruption ; le pictogramme rond de l'enregistrement.
  - **Éviter** : deux boutons verts pleins en concurrence.
  - **Ajuster** : quand `#resume` est visible, lui donner `.button--primary` en pleine largeur, le placer en premier dans `#session-actions` et retirer `.button--primary` de `#share` (`src/main.ts` l. 456, `app/index.html` l. 158-171). Compléter le texte de la notice (`src/main.ts` l. 447) : « … est conservé. « Reprendre l'enregistrement » continue dans cette même séance. »

### SE-3 (majeur, fonction masquée) : renommage sans repère de la voix

- Étape : section Locuteurs après identification (`locuteurs-etiquete-page`, `locuteurs-renommage`). Contexte : après la réunion, téléphone en main. Objectif : mettre un vrai nom sur « Locuteur 1 » et « Locuteur 2 ».
- Signal KO : les champs ne portent que « Nom du locuteur 1 » et « Nom du locuteur 2 ». Le texte se trouve au-dessus, et sur une heure il fait plusieurs milliers de pixels (estimation, texte de test court). Grille formulaire : « données de référence contextuelles en ligne ». Anti-pattern 4, Changement de contexte.
- Risque : erreur probable de nom, reportée « partout, y compris dans le texte copié ou partagé » d'après la phrase d'aide de la section.
- Correction : sous chaque libellé, afficher la première phrase prononcée par cette voix, en `ink-soft`, par exemple « Premier point : le calendrier. », et le nombre de paragraphes. Fichiers : `src/main.ts`, `renderSpeakers` l. 341-363 ; un sélecteur dans `src/sessions.ts`.

### SE-4 (mineur) : curseur de réécoute peu visible

- Trace : sur toutes les captures avec audio, le rail est gris très clair et le pouce blanc, sur le papier blanc. `accent-color` n'est pas appliqué au `range` par WebKit. `DESIGN.md` prévoit pourtant un curseur « teinté par `accent-color` ».
- Correction : styler `::-webkit-slider-runnable-track` (encre de 1 px, remplissage vert bouteille) et `::-webkit-slider-thumb` (vert bouteille, au moins 1,5 rem) dans `app/style.css` l. 631-635.

### SE-5 (mineur) : « Supprimer l'audio » a le style d'une action sûre

- Trace : « Supprimer l'audio » est en vert bouteille, comme « Copier » et « Lire », alors que « Supprimer la séance » est à l'encre. `DESIGN.md` demande pour les boutons de suppression une « bordure et texte à l'encre ». Principe : Gestalt similarité.
- Correction : ajouter `class="button--danger"` à `#delete-audio` (`app/index.html` l. 208).

### SE-6 (mineur) : libellés coupés sur deux lignes

- Trace : « Supprimer / l'audio », « Supprimer la / séance », « Oui, / supprimer » dans toutes les captures de séance et de confirmation. La coupure de « Oui, supprimer » sépare la réponse de son verbe.
- Correction : dans `.manage .actions` et `.delete-confirm .actions`, réduire `padding-inline` à `var(--space-3)` et poser `text-wrap: balance`. Autre option : empiler les boutons de suppression en pleine largeur (`flex-basis: 100%`) (`app/style.css` l. 424-436).

### SE-7 (mineur, fonction masquée) : guillemet fermant orphelin

- Trace : `locuteurs-avant-page`, « Locuteur 2 » en fin de ligne puis « »…, à renommer » à la ligne suivante.
- Correction : espaces insécables (` `) à l'intérieur des guillemets dans `src/sessions.ts` l. 198-199, et de même dans `src/main.ts` l. 358.

### SE-8 (mineur) : « Début » ambigu pour un fichier importé

- Trace : `seance-importee`, « Début 8 h 10 » avec « Fichier reunion-equipe.m4a ». On ne sait pas s'il s'agit de l'heure de la réunion ou de celle de l'import.
- Correction : pour une séance importée, libellé « Importée à » (`app/index.html` l. 139, renseigné dans `src/main.ts`).

### SE-9 (mineur) : bouton de confirmation générique

- Trace : « Oui, supprimer » est identique pour l'audio et pour la séance. Mot conducteur `recommandation` : le bouton ne nomme pas l'effet.
- Correction : libellé variable « Supprimer l'audio » ou « Supprimer la séance », posé dans `askDeletion` (`src/main.ts` l. 540-543). Cela règle aussi la coupure de SE-6 pour ce bouton.

---

## Constats

| id | Gravité | Capture | Constat | Correction | Fichier |
|---|---|---|---|---|---|
| SE-1 | Bloquant (fonction masquée) | `locuteurs-etiquete`, `locuteurs-renommage` | « Ne plus afficher les locuteurs » : un seul appui, sans confirmation. Sans audio, les étiquettes et les noms donnés ne peuvent plus être réaffichés. | Rendre l'action réversible (« Afficher les locuteurs » sans réidentifier) ou confirmer quand l'audio manque. | `src/sessions.ts`, `src/main.ts`, `app/index.html` |
| SE-2 | Majeur | `seance-interrompue` | La reprise est un bouton secondaire en demi-largeur, libellé sur deux lignes, sous « Partager » en principal. La notice n'annonce pas la reprise. | `#resume` en principal pleine largeur, en premier ; `#share` en secondaire ; notice complétée. | `src/main.ts`, `app/index.html` |
| SE-3 | Majeur (fonction masquée) | `locuteurs-etiquete`, `locuteurs-renommage` | Aucun repère de ce qu'a dit chaque voix près du champ de nom : risque d'erreur de nom, reportée dans le texte partagé. | Afficher la première phrase de la voix et son nombre de paragraphes sous chaque libellé. | `src/main.ts`, `src/sessions.ts` |
| SE-4 | Mineur | toutes les captures avec audio | Curseur de réécoute natif, gris clair sur blanc, peu visible. | Styler le rail et le pouce du `range` pour WebKit. | `app/style.css` |
| SE-5 | Mineur | `seance-terminee` et suivantes | « Supprimer l'audio » en vert comme les actions sûres, contre `DESIGN.md`. | Ajouter `button--danger` à `#delete-audio`. | `app/index.html` |
| SE-6 | Mineur | confirmations, toutes les séances | « Supprimer l'audio », « Supprimer la séance », « Oui, supprimer » coupés sur deux lignes. | Réduire `padding-inline` et équilibrer, ou empiler en pleine largeur. | `app/style.css` |
| SE-7 | Mineur (fonction masquée) | `locuteurs-avant` | Guillemet fermant rejeté seul en début de ligne. | Espaces insécables dans les guillemets. | `src/sessions.ts`, `src/main.ts` |
| SE-8 | Mineur | `seance-importee` | « Début 8 h 10 » ambigu pour un fichier importé. | Libellé « Importée à » pour les séances importées. | `app/index.html`, `src/main.ts` |
| SE-9 | Mineur | confirmations | « Oui, supprimer » ne nomme pas l'objet supprimé. | Libellé « Supprimer l'audio » ou « Supprimer la séance ». | `src/main.ts` |
