# Audit UX, ticket #14 : accueil et enregistrement

Méthode : skill `ux-checklist`, mode complet. Grilles chargées : `anti-patterns-ux.md`, `grille-parcours-ecran.md`, `grille-structure-ux.md` (sections Hiérarchie, États et Divulgation progressive seulement ; KPI, tableau et formulaire hors sujet), `grille-psychologie-decision.md` (ligne `perte réelle` seulement ; les autres lignes sont N/A, faute d'inscription, de prix ou d'offre).

Captures auditées (WebKit, viewport 428 × 746, rendu ×3), toutes dans `docs/preuves/` :

- `ticket-14-avant-accueil-vide.png` et `-page.png`
- `ticket-14-avant-accueil-seances.png` et `-page.png`
- `ticket-14-avant-enregistrement-en-cours.png`
- `ticket-14-avant-appui-maintenu.png`
- `ticket-14-avant-fin-enregistrement-rattrapage.png`
- `ticket-14-avant-fin-enregistrement-rappel-partage.png` et `-page.png`
- `ticket-14-avant-import-en-cours.png` et `-page.png`

Cas directeur : Alex, iPhone 12 Pro Max, téléphone à plat sur la table, écran regardé par coups d'œil à bout de bras (environ 60 cm), souvent de biais.

Repère de lisibilité utilisé plus bas : sur l'iPhone 12 Pro Max (458 ppp, rendu ×3), 1 px CSS mesure environ 0,17 mm. À 60 cm, un texte de 15 px a une hauteur d'x d'environ 1,3 mm, soit environ 7 minutes d'arc de face et environ 5 de biais, ce qui est à la limite de l'acuité. Le texte de 20 px en gras du bandeau atteint environ 10 minutes d'arc, et le minuteur de 96 px environ 60. Ce sont des calculs, pas une mesure sur l'appareil.

---

```
Verdict global : À corriger
Verdict structure UX : À corriger
Verdict parcours-écran : À corriger
Verdict psychologie de décision : Conforme (périmètre réduit à la ligne « perte réelle » ; les autres lignes sont N/A)
Top 3 problèmes :
  1. EN-1 (majeur) : pendant l'enregistrement, le texte qui arrive sort de l'écran au bout d'environ 40 s. Pour le voir, il faut faire défiler, et le bandeau rouge et le minuteur sortent alors de l'écran.
  2. EN-2 (majeur, déduit du code) : quand l'écran n'est pas maintenu allumé, la seule alerte est la légende grise de 15 px « L'écran peut s'éteindre ». Or un verrouillage coupe l'enregistrement.
  3. EN-3 (mineur) : à l'accueil, la date du jour prend environ 40 % de l'écran. Seules deux séances sont visibles et rien n'indique qu'il y en a une troisième.
Première correction : sur l'écran d'enregistrement, ancrer le bandeau en haut (position: sticky) et réduire la transcription aux dernières lignes, alignées en bas d'une zone de hauteur fixe au-dessus du quai (app/style.css, app/index.html).
Limites et preuves manquantes :
  - Aucune capture ne montre le retard affiché (il est masqué sous 5 s, et la capture en est à 0 s) ni l'état « L'écran peut s'éteindre ». EN-2 et le volet « retard » d'EN-5 sont déduits du code (src/main.ts, l. 702-707).
  - Aucune capture d'une séance longue. Le débordement d'EN-1 au-delà de 30 s est extrapolé de la capture à 00:00:30 et du code : rien ne fait défiler la transcription.
  - Les captures `-page.png` déforment le quai collant : WebKit le dessine à sa position dans la fenêtre initiale, ce qui masque une bande de contenu et laisse un blanc en bas de page. Elles ne prouvent donc ni un masquage permanent ni une page tronquée.
  - `accueil-seances-page.png` porte aussi l'avis « Le modèle n'a pas pu être conservé », qui relève de l'état de la fixture. Il n'est pas audité ici (groupe « modèle non conservé »).
  - Le message de panne « Plus de place sur ce téléphone… » pendant l'enregistrement (src/recorder.ts, l. 304) n'est pas capturé. Sa lisibilité à bout de bras n'est pas vérifiée.
  - Lisibilité de biais : calcul d'angle seulement, aucune mesure sur l'iPhone réel.
```

---

## Checklist détaillée

### Parcours-écran

Parcours audité : accueil → démarrage → enregistrement en cours → appui maintenu → rattrapage → séance terminée avec rappel de partage ; variante : import en cours.

| Étape | Dimension | Verdict | Justification |
|---|---|---|---|
| Accueil vide | position | OK | L'en-tête, la date du jour, « Aucune séance » et le quai avec « Démarrer l'enregistrement » situent l'écran sans ambiguïté. |
| Accueil vide | objectif | OK | Une action principale dans le quai (88 px), l'import en secondaire. |
| Accueil vide | états | OK | L'état vide explique ce qui apparaîtra, comment démarrer et la demande d'accès au micro. |
| Accueil vide | cas limites | OK | L'avis de conservation non garantie existe, mais sous le pli : voir EN-3. |
| Accueil avec séances | position / objectif | OK | « 3 séances » avec l'espace occupé, une ligne par séance, l'état « Interrompue » en mot et en pictogramme. |
| Accueil avec séances | éléments critiques | KO | La liste est réduite à deux lignes par la date géante, sans indice de défilement (EN-3). |
| Enregistrement en cours | position | OK | Bandeau vermillon « Enregistrement en cours », pictogramme clignotant, minuteur de 96 px, bouton d'arrêt cerné de rouge avec un carré. Lisible à bout de bras et ne repose pas sur la seule couleur. |
| Enregistrement en cours | signal de succès | KO | Le texte qui arrive, preuve que la transcription tourne, sort de l'écran après environ 40 s (EN-1). |
| Enregistrement en cours | contexte | KO | Les signaux de sûreté (écran maintenu, sauvegarde, retard) sont en 15 px gris, sous le seuil de lecture de biais à 60 cm (EN-2, EN-5). |
| Appui maintenu | continuité | OK | Le voile progresse de gauche à droite ; « Un appui bref ne fait rien : maintenir une seconde. » ; arrêt alternatif « Arrêter sans maintenir » en deux gestes. |
| Rattrapage | états | KO (mineur) | La barre est vide au moment de la capture. Constat confirmé, mais c'est l'état de départ légitime de la barre, qui mesure l'arriéré seul. Le défaut tient à la mesure choisie et à l'absence de pourcentage (EN-4). |
| Rattrapage | signal de succès | KO (mineur) | Le minuteur géant et la légende « sauvegardé il y a 2 s » restent figés alors que l'enregistrement est arrêté (EN-6). |
| Rattrapage | continuité | OK | « L'enregistrement est arrêté et sauvegardé » rassure ; la suite (l'écran de la séance) arrive seule. |
| Séance terminée, rappel de partage | signal de succès / continuité | OK | Avis coché « Séance terminée. Partagez le texte maintenant… », « Partager le texte » en principal juste dessous, « Copier » en secondaire. |
| Import en cours | états | OK | Barre remplie, durée restante en mots, « l'app peut rester ouverte sur un autre écran ». |
| Import en cours | éléments critiques | KO (mineur) | « Partager le texte » reste l'action principale alors que le texte est partiel (EN-7). |
| Toutes | preuve | OK | Les décisions visuelles suivent `DESIGN.md` ; aucune valeur inventée. |

### Structure UX (sections pertinentes)

| Point | Verdict | Justification |
|---|---|---|
| Hiérarchie : les signaux prioritaires sont repérables selon la tâche | KO | Accueil : la date du jour, non actionnable, domine la liste des séances (EN-3). Enregistrement : l'état est très lisible, mais la sûreté ne l'est pas (EN-2). |
| Éléments interactifs et non interactifs distincts | OK | Boutons bordés de 2 px, liens soulignés ; les lignes de séance ont une anatomie constante. |
| La couleur n'est pas le seul indicateur | OK | Mot, pictogramme et forme (rond ou carré) accompagnent chaque état. |
| État vide explicatif | OK | Accueil vide. |
| État de chargement cohérent | KO (mineur) | Rattrapage : la barre mesure l'arriéré seul et n'affiche pas de pourcentage (EN-4). |
| État d'erreur avec une action | non vérifié | Aucune capture d'erreur dans ce groupe. |
| La vue d'ensemble répond à « tout va bien ? » | KO | Pendant l'enregistrement, « tout va bien » se résume à « ça enregistre » ; « l'écran restera allumé » et « le texte suit » ne se lisent pas à distance (EN-1, EN-2). |

### Psychologie de décision

| Mot conducteur | Verdict | Justification |
|---|---|---|
| `perte réelle` | OK | Le rappel de partage nomme une perte réelle et vérifiable (le navigateur peut effacer les données), proportionnée, sans urgence inventée. |
| `recommandation`, `élan`, `preuve de valeur`, `propriété`, `étalon` | N/A | Pas d'inscription, d'offre ni de prix. |

---

## Anti-patterns

| ID | Statut | Trace | Constat |
|---|---|---|---|
| 1. Abus de tabs | Absent | Aucun onglet | – |
| 2. Inflation du tableau de bord | Absent | – | – |
| 3. Poids visuel égal | Absent (variante inverse relevée) | `accueil-seances.png` | Le défaut n'est pas l'égalité des poids, mais un poids maximal donné à un élément non actionnable (la date). Compté une seule fois, en EN-3. |
| 4. Changement de contexte | Présent | `enregistrement-en-cours.png` | Pour voir le texte récent, il faut défiler et quitter l'état (bandeau, minuteur) : EN-1. |
| 5. Tableau réflexe | Absent | – | – |
| 7. Départ à zéro | Présent, mineur | `fin-enregistrement-rattrapage.png` | Barre à 0 alors que 28 s sur 37 sont déjà transcrites : EN-4. |
| 9. Perte artificielle | Absent | `rappel-partage.png` | Perte réelle, voir plus haut. |
| 12. CTA de rupture | Absent | – | « Partager le texte » prolonge ce qui vient d'être fait. |
| IA1. Surtitres redondants | Absent | – | – |
| IA2. Jargon d'implémentation | Absent | – | « Écran maintenu allumé » reste compréhensible. |
| IA3. Fausse télémétrie | Présent, mineur | `fin-enregistrement-rattrapage.png` | « sauvegardé il y a 2 s » reste figé pendant tout le rattrapage : EN-6. |
| IA4. Conteneurs superflus | Absent | – | Avis et listes sans cartes superflues. |
| IA5. Discours promotionnel | Absent | « Rien ne quitte ce téléphone. » | Information utile (confidentialité), pas promotionnelle. |
| 6, 8, 10, 11 | N/A | – | Pas d'écran de décision produit. |

---

## Corrections priorisées

### EN-1 (majeur) : le texte en direct et l'état ne tiennent pas ensemble à l'écran

- **Étape** : enregistrement en cours (`ticket-14-avant-enregistrement-en-cours.png`).
- **Contexte** : téléphone à plat, coup d'œil à bout de bras, aucune main sur l'écran.
- **Objectif** : voir d'un coup d'œil que ça enregistre et que le texte suit.
- **Signal KO** : à 00:00:30, la transcription occupe déjà environ sept lignes de 19 px, soit presque tout l'espace entre la légende et le quai (environ 305 px CSS). `#transcript` est un seul paragraphe qui s'allonge vers le bas, et rien dans `renderRecording` (`src/main.ts`, l. 693-711) ne le fait défiler. Au-delà d'environ 40 s, les phrases nouvelles naissent derrière le quai, puis hors de la page. `.recording-band` n'est pas collant (`app/style.css`, l. 212) : si Alex fait défiler pour lire, le bandeau et le minuteur sortent de l'écran.
- **Rupture** : la preuve que la transcription fonctionne disparaît en moins d'une minute sur une réunion d'une heure. Le principe 1 (« l'état se lit d'un coup d'œil ») ne tient qu'en haut de page.
- **Correction** :
  - **Conserver** : le bandeau, le minuteur de 96 px et le bouton d'arrêt.
  - **Éviter** : une page qui défile pendant l'enregistrement.
  - **Ajuster** : sur `#view-recording`, donner à `.transcript` une zone de hauteur fixe qui remplit l'espace jusqu'au quai, avec `overflow: hidden` et un contenu calé en bas (`display: flex; flex-direction: column; justify-content: flex-end`), pour ne montrer que les dernières lignes. Passer `.recording-band` en `position: sticky; top: 0`. Le texte complet reste visible sur l'écran de la séance. Fichiers : `app/style.css`, éventuellement `app/index.html`.

### EN-2 (majeur, état non capturé, déduit du code) : écran non maintenu allumé, signalé en 15 px gris

- **Étape** : enregistrement en cours.
- **Contexte** : Screen Wake Lock non mesuré sur l'iPhone de référence (`AGENTS.md`). S'il n'est pas obtenu, le verrouillage automatique d'iOS coupe l'enregistrement, et ce qui se dit pendant le verrouillage n'est pas enregistré.
- **Signal KO** : le seul signal est le début de la légende, « L'écran peut s'éteindre · … » (`src/main.ts`, l. 703), dans le même style que la légende normale visible sur la capture (`.clock-caption`, 15 px, encre atténuée), donc illisible de biais à 60 cm.
- **Rupture** : Alex ne voit pas qu'il faut agir avant la coupure, ce qui va contre le principe 2 (« rien ne se perd »).
- **Correction** : quand `view.screenHeld` est faux, afficher sous le bandeau un message au style « échec » (encre, bordure de 2 px, texte en 700, pictogramme d'alerte, jamais de vermillon selon `DESIGN.md`) : « L'écran peut s'éteindre et couper l'enregistrement. Toucher l'écran de temps en temps, ou régler Verrouillage automatique sur Jamais. » Fichiers : `src/main.ts` (`renderRecording`), `app/index.html` (emplacement du message). Fournir une capture de cet état.

### EN-3 (mineur) : la date du jour écrase la liste des séances

- **Étape** : accueil (`ticket-14-avant-accueil-seances.png`, `ticket-14-avant-accueil-vide.png`).
- **Constat relevé à la capture** :
  - *Confirmé* sur l'écran initial : la troisième séance n'est pas visible. La deuxième ligne s'arrête net sur le filet du quai, si bien qu'aucune ligne coupée n'invite à défiler.
  - *Infirmé* comme masquage permanent : le quai est en `position: sticky` dans le flux (`app/style.css`, l. 440), donc un défilement découvre la séance. Les `-page.png` ne le montrent pas à cause de l'artefact du quai collant (voir Limites). Ce point est déduit du code et non capturé en défilement.
  - Sur l'accueil vide, l'aide de l'import est coupée par le quai et l'avis « Ce navigateur n'a pas garanti la conservation des données » est sous le pli.
- **Principe** : hiérarchie. Le bloc « Jeudi / 10 / décembre 2026 » (environ 290 px CSS sur 746) est l'élément le plus lourd de l'écran sans être actionnable.
- **Risque** : Alex, téléphone en main après la réunion, ne voit que deux séances et peut croire qu'il n'y en a pas d'autre, malgré « 3 séances ». L'avertissement de conservation passe inaperçu.
- **Correction** : sur l'accueil seulement, réduire `.leaf__day` (par exemple à 2,75 rem, sur une ligne « Jeudi 10 décembre 2026 »), ou n'afficher la grande feuille que sur l'accueil vide. Fichier : `app/style.css` (sélecteur limité à la vue d'accueil), éventuellement `app/index.html`.

### EN-4 (mineur) : la barre de rattrapage part de zéro et n'écrit pas de pourcentage

- **Étape** : rattrapage (`ticket-14-avant-fin-enregistrement-rattrapage.png`).
- **Constat relevé à la capture** : barre vide, *confirmé*. L'état est légitime au premier rappel (`bar.value = total - remaining = 0`, `src/main.ts`, l. 713-719), mais la barre ne mesure que l'arriéré (9 s), pas les 37 s de la séance dont 28 sont déjà transcrites. `DESIGN.md` promet un pourcentage écrit, absent ici.
- **Anti-pattern** : 7, départ à zéro.
- **Risque** : sur une réunion d'une heure, l'écran de fin donne l'impression de repartir de rien et Alex ne peut pas estimer l'attente.
- **Correction** : `bar.max` égal à la durée enregistrée, `bar.value` égal à la durée déjà transcrite, et un libellé « 76 % · il reste 9 s d'audio à transcrire ». Fichier : `src/main.ts` (`renderCatchUp`, en passant la durée totale de la séance).

### EN-5 (mineur, retard non capturé) : retard et sauvegarde trop petits pour la distance de lecture

- **Étape** : enregistrement en cours.
- **Trace** : la légende « Écran maintenu allumé · sauvegardé il y a 0 s » est visible en 15 px, encre atténuée. Le retard (`.lag`, l. 533 de `app/style.css`) a la même taille, 15 px en 700, et ne s'affiche qu'à partir de 5 s (`src/main.ts`, l. 61 et 706). Il est absent des captures. Il s'écrit en secondes brutes (« en retard de 312 s »).
- **Risque** : PRODUCT demande le retard pendant l'enregistrement, mais il ne se lit qu'en prenant le téléphone en main.
- **Correction** : `.lag` au corps du titre de section (1,25 rem, 700), avec le pictogramme, et le texte via `spokenDuration` (« en retard de 5 minutes ») ; capture d'un retard d'au moins 5 s à joindre. Fichiers : `app/style.css`, `src/main.ts` (l. 707).

### EN-6 (mineur) : après l'arrêt, des signaux d'enregistrement restent figés

- **Étape** : rattrapage.
- **Trace** : le minuteur de 96 px reste « 00:00:37 » et la légende « Écran maintenu allumé · sauvegardé il y a 2 s » n'est plus mise à jour (elle ne change que dans `renderRecording`).
- **Anti-pattern** : IA3, fausse télémétrie (« il y a 2 s » devient faux dès la seconde suivante).
- **Correction** : dans `stopRecording` (`src/main.ts`), masquer `#clock-caption` ou la remplacer par « Durée enregistrée », et ramener le minuteur à la taille « chiffre » (2,75 rem) pendant le rattrapage, pour que « Fin de la transcription » devienne le titre dominant.

### EN-7 (mineur) : partage proposé en action principale sur un texte partiel

- **Étape** : import en cours (`ticket-14-avant-import-en-cours.png`).
- **Trace** : la barre est à environ 31 % (« Il reste 1 minute 14 secondes ») ; « Partager le texte » est en bouton principal vert, « Copier » juste dessous, sans mention du caractère partiel.
- **Risque** : Alex partage un texte tronqué en le croyant complet. Elle peut repartager, mais le destinataire a déjà la version incomplète.
- **Correction** : tant qu'un rattrapage est en cours, passer « Partager le texte » en style secondaire avec le libellé « Partager le texte déjà transcrit ». Fichier : `src/main.ts` (rendu de la séance, à côté de `element("share").hidden`, l. 286, et `renderSessionCatchUp`).

---

## Constats

| id | gravité | capture | constat | correction | fichier |
|---|---|---|---|---|---|
| EN-1 | majeur | enregistrement-en-cours.png | Le texte en direct sort de l'écran après environ 40 s ; défiler fait sortir le bandeau et le minuteur | Zone de transcription de hauteur fixe calée en bas (dernières lignes), bandeau `sticky` en haut | app/style.css, app/index.html |
| EN-2 | majeur (déduit du code, non capturé) | enregistrement-en-cours.png (style de la légende) | « L'écran peut s'éteindre » signalé en légende grise de 15 px alors qu'un verrouillage coupe l'enregistrement | Message au style « échec » (encre, 2 px, gras, pictogramme) avec l'action à faire, et capture de l'état | src/main.ts, app/index.html |
| EN-3 | mineur | accueil-seances.png, accueil-vide.png | La date du jour occupe environ 40 % de l'écran ; 2 séances sur 3 visibles, sans indice de défilement ; avis de conservation sous le pli | Date réduite à une ligne sur l'accueil, ou grande feuille réservée à l'accueil vide | app/style.css |
| EN-4 | mineur | fin-enregistrement-rattrapage.png | Barre vide confirmée : elle mesure l'arriéré seul, sans pourcentage écrit | Barre sur la durée totale de la séance, avec pourcentage et durée restante | src/main.ts |
| EN-5 | mineur (retard non capturé) | enregistrement-en-cours.png | Sauvegarde et retard en 15 px, retard en secondes brutes | `.lag` à 1,25 rem avec pictogramme, durée parlée ; capture d'un retard d'au moins 5 s | app/style.css, src/main.ts |
| EN-6 | mineur | fin-enregistrement-rattrapage.png | Minuteur géant et « sauvegardé il y a 2 s » figés après l'arrêt (IA3) | Masquer ou remplacer la légende ; minuteur réduit pendant le rattrapage | src/main.ts |
| EN-7 | mineur | import-en-cours.png | « Partager le texte » en action principale sur un texte partiel | Style secondaire et libellé « Partager le texte déjà transcrit » pendant le rattrapage | src/main.ts |

Aucun constat bloquant. Les états suivants ont été jugés conformes : lisibilité de « Enregistrement en cours » à bout de bras (bandeau vermillon, texte de 20 px en gras, minuteur de 96 px, bouton d'arrêt cerné avec un carré) ; appui maintenu et arrêt alternatif ; rappel de partage en fin de séance ; état vide de l'accueil.
