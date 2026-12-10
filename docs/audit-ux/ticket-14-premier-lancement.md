# Audit UX, ticket #14 : premier lancement, pannes et pages annexes

Méthode : skill `ux-checklist`, mode complet. Références chargées : `anti-patterns-ux.md`, `grille-parcours-ecran.md`, `grille-psychologie-decision.md` (lignes pertinentes), `grille-structure-ux.md` (section formulaire, pour les réglages). Audit en lecture seule sur les captures réelles WebKit, viewport 428 × 746, rendu ×3. Code lu pour situer les causes : `app/index.html`, `app/style.css`, `src/main.ts`.

Type d'interface : parcours multi-écrans (premier lancement, puis accueil) avec états de panne, et deux pages annexes (réglages, à propos).

Captures auditées (`docs/preuves/`) :

- `ticket-14-avant-premier-lancement.png` et `-page.png`
- `ticket-14-avant-premier-lancement-progression.png` et `-page.png`
- `ticket-14-avant-premier-lancement-donnees-effacees.png` et `-page.png`
- `ticket-14-avant-micro-refuse.png` et `-page.png`
- `ticket-14-avant-accueil-stockage-refuse.png` et `-page.png`
- `ticket-14-avant-accueil-modele-non-conserve.png` et `-page.png`
- `ticket-14-avant-a-propos.png` et `-page.png`
- `ticket-14-avant-reglages.png`

## Constats relevés à la capture : confirmation ou infirmation

1. **Blocs « Wi-Fi conseillé » et « Rien ne quitte ce téléphone » coupés par le dock : infirmé tel quel.** Dans `premier-lancement.png` et `premier-lancement-progression.png` (viewport), ces deux blocs sont entiers. Le dock coupe en revanche le troisième bloc, « Garder l'app ouverte » (titre tronqué à mi-hauteur), et masque le quatrième. Le dock est en `position: sticky` (`app/style.css`, `.dock`) : le contenu reste atteignable par défilement. Les chevauchements visibles dans les `-page.png` viennent de la capture pleine page, qui peint le dock collant au milieu du document ; ce n'est pas un défaut. Dans `premier-lancement-donnees-effacees.png`, les blocs Wi-Fi et confidentialité sont entièrement sous la ligne de flottaison, sans être coupés. Le vrai défaut est PL-1.
2. **Ligne « Autoriser » isolée dans le message du micro refusé : infirmé.** Dans `micro-refuse.png`, la ligne commence par « « Autoriser ». Sinon, dans les Réglages de » : le retour à la ligne est ordinaire, les guillemets restent attachés au mot, il n'y a pas de mot orphelin. Le défaut réel porte sur le bloc entier (PL-3).

---

Verdict global : À corriger
Verdict structure UX : À corriger
Verdict parcours-écran : À corriger
Verdict psychologie de décision : Conforme (lignes applicables ; la plupart sont N/A, aucune décision commerciale)

Top 3 problèmes :

1. PL-1 (majeur) : la consigne qui conditionne la réussite du téléchargement, « Garder l'app ouverte, l'écran doit rester allumé », est en troisième position, coupée par le dock dans la vue initiale, et l'app ne maintient pas l'écran allumé pendant le téléchargement.
2. PL-5 (majeur) : la panne « modèle non conservé » montre « L'app fonctionne » au-dessus du dock et cache la conséquence décisive, « ne s'ouvrira pas hors connexion ».
3. PL-3 (majeur) : l'aide « micro refusé » commence par un chemin (« bouton à gauche de l'adresse ») qui n'existe pas dans l'app ajoutée à l'écran d'accueil, contexte de référence, et tient en neuf lignes de gras sans étapes.

Première correction : dans `src/main.ts` (`boot`), demander `navigator.wakeLock.request("screen")` pendant `loadModel` en premier lancement et le relâcher à la fin ; dans `app/index.html`, placer « Garder l'app ouverte » juste sous la barre de progression.

Limites et preuves manquantes :

- Rendu WebKit sur Mac, pas Safari sur iPhone : hauteur du `select` des réglages (PL-8), comportement du dock avec la barre d'adresse Safari et en mode écran d'accueil non vérifiés.
- Chemin « Réglages de l'iPhone : Apps, Safari, Micro » pour une app de l'écran d'accueil : non vérifié sur l'appareil (PL-3).
- États non capturés : téléchargement interrompu avec « Réessayer le téléchargement », quota dépassé, intégrité refusée, fin de téléchargement (signal de succès), micro occupé. Lus dans `src/main.ts` seulement, non audités sur image.
- Comportement réel d'iOS quand l'écran se verrouille pendant le téléchargement : déduit (onglet suspendu), non mesuré.
- Les captures de l'accueil vide relèvent d'un autre groupe ; PL-11 peut doublonner avec lui.

---

## Checklist détaillée

### Parcours-écran

| Écran | Dimension | Verdict | Justification |
|---|---|---|---|
| Premier lancement | position | OK | Titre « Avant la première réunion, un téléchargement » et mention « Première ouverture » dans l'en-tête. |
| Premier lancement | contexte | OK | Ton explicatif adapté à une première prise en main, téléphone en main. |
| Premier lancement | objectif | OK | Un objectif clair : attendre la fin du téléchargement ; le bouton d'enregistrement est désactivé avec « Disponible dès la fin du téléchargement. » |
| Premier lancement | signal de succès | non vérifié | Pas de capture de la fin du téléchargement ; le code annonce « Téléchargement terminé. L'app est prête. » aux lecteurs d'écran puis bascule sur l'accueil. |
| Premier lancement | continuité | OK | Le bouton du dock reste au même endroit avant et après : la suite est prévisible. |
| Premier lancement | éléments critiques | **KO** | PL-1 : consigne « écran allumé » sous la ligne de flottaison. |
| Premier lancement | états | OK | Préparation (barre vide, « préparation du téléchargement ») puis progression chiffrée (« 70 Mo sur 308 Mo », « 22 % téléchargés. »). |
| Premier lancement | cas limites | **KO** | PL-2 : le conseil Wi-Fi arrive alors que le téléchargement a déjà commencé, et sort de l'écran dans le cas « données effacées ». |
| Premier lancement | preuve | **KO** | PL-6 : « 308 Mo une seule fois » contredit par « une fois de plus » et « téléchargé de nouveau ». |
| Données effacées | contexte | OK | L'avertissement explique la cause (place manquante, inactivité) avant la progression. |
| Micro refusé | états | **KO** | PL-3 : récupération proposée, mais d'abord par un chemin absent du contexte de référence. |
| Micro refusé | objectif | OK | Le bouton « Démarrer l'enregistrement » reste actif et le message dit de le toucher de nouveau. |
| Accueil, stockage refusé | éléments critiques | **KO** | PL-4 : avertissement de perte possible relégué en bas de page, sous le dock. |
| Accueil, modèle non conservé | états | **KO** | PL-5 : conséquence décisive masquée, reste visible une phrase rassurante. |
| Accueil, deux pannes | états | **KO** | PL-7 : deux encadrés identiques pour une même cause, séparés par l'import. |
| Réglages | objectif | OK | Un seul réglage visible, la langue, avec sa portée expliquée. |
| À propos | continuité | **KO** | PL-9 : arrivée depuis Réglages, le retour mène à « Séances ». |

### Structure UX (formulaire, réglages)

| Point | Verdict | Justification |
|---|---|---|
| Valeur par défaut pré-remplie | OK | « Français » sélectionné par défaut, conforme au principe 5. |
| Donnée de référence en ligne | OK | « Une séance garde la langue choisie à son démarrage. » |
| Soumission et erreurs | N/A | Changement immédiat, pas de soumission. |
| Cible tactile | **KO (mineur)** | PL-8 : le `select` mesure environ 25 px de haut sur la capture. |

### Psychologie de décision

| Mot conducteur | Verdict | Justification |
|---|---|---|
| recommandation | N/A | Aucun choix demandé au premier lancement. |
| élan | OK | La progression part de ce qui est déjà téléchargé (« 70 Mo sur 308 Mo »). |
| preuve de valeur | OK | La valeur (transcription sur le téléphone, sans réseau) est dite avant l'attente ; le téléchargement est une contrainte technique, pas une contrepartie. |
| propriété | N/A | Pas de personnalisation à ce stade. |
| perte réelle | OK | Les avertissements de perte (stockage, modèle) sont réels et vérifiés par l'app (`storagePersisted`, `modelStatus`) ; leur placement est traité en PL-4 et PL-5. |
| étalon | OK | « 308 Mo » est accompagné de « une seule fois » (sa justesse est traitée en PL-6). |

## Anti-patterns

| Anti-pattern | Verdict | Trace |
|---|---|---|
| 1 Abus de tabs | N/A | Pas d'onglets. |
| 2 Inflation du tableau de bord | N/A | Pas de tableau de bord. |
| 3 Poids visuel égal | **KO**, rattaché à PL-1 | Au premier lancement, le bouton désactivé de 5,5 rem et son indication occupent environ un quart de l'écran, alors que « Rien ne quitte ce téléphone » (rassurance) passe avant « Garder l'app ouverte » (condition de réussite). |
| 4 Changement de contexte | OK | Les pannes s'affichent sur l'écran où elles se produisent. |
| 5 Tableau réflexe | N/A | La liste des mentions en `dl` est adaptée. |
| 6 à 12 comportementaux | N/A | Aucun écran d'inscription, de prix ou d'upsell. |
| IA1 Surtitres redondants | **KO mineur**, PL-11 | « Aucune séance » en titre puis « Aucune séance pour l'instant. » en première phrase. |
| IA2 Jargon d'implémentation | OK | « Diagnostic du moteur » dans les réglages : outil destiné à Alex, qui développe l'app (contre-exemple acceptable). |
| IA3 Fausse télémétrie | OK | Progression liée aux octets reçus (`loadModel`), statut « Prête. » posé après chargement réel. |
| IA4 Conteneurs superflus | **KO mineur**, PL-7 | Deux encadrés identiques pour une même cause (stockage non garanti). |
| IA5 Discours promotionnel | **KO mineur**, PL-11 | Trois rassurances de confidentialité sur l'accueil : « Le son reste sur ce téléphone. », « transcrit ici sans rien envoyer », « Rien ne quitte ce téléphone. » |

## Corrections priorisées

### PL-1 (majeur) : condition de réussite du téléchargement hors de vue

- Étape : premier lancement, pendant le téléchargement. Contexte : Alex tient le téléphone, 308 Mo à recevoir, tentation de verrouiller l'écran ou de changer d'app. Objectif : finir le téléchargement. Signal KO : dans `premier-lancement.png`, le titre « Garder l'app ouverte » est coupé par la bordure du dock (y ≈ 1780 sur 2238) ; la consigne « L'écran doit rester allumé jusqu'à la fin du téléchargement » n'apparaît qu'après défilement, en troisième position, après une rassurance. Dans `donnees-effacees.png`, toute la liste est hors écran. `src/recorder.ts` ne prend le Wake Lock que pendant l'enregistrement. Rupture : verrouillage automatique, téléchargement suspendu, reprise à refaire, peut-être au moment de la réunion.
- Conserver : la liste d'icônes, la barre de progression chiffrée.
- Éviter : placer la rassurance avant la condition de réussite ; laisser un bouton désactivé de 88 px dominer l'écran d'attente.
- Ajuster : (1) `src/main.ts`, `boot` : demander `navigator.wakeLock.request("screen")` au début de `loadModel` quand `firstLaunch` est vrai, et le relâcher à la fin ou en erreur ; (2) `app/index.html` : déplacer « Garder l'app ouverte » en tête de `.steps`, ou en légende directe sous `#download` ; (3) `app/style.css` ou `src/main.ts` : sur la vue `first`, réduire le dock à son indication, ou le masquer jusqu'à la fin du téléchargement.

### PL-3 (majeur) : aide « micro refusé » inapplicable dans l'app de l'écran d'accueil

- Étape : accueil, après un refus du micro. Contexte : Alex veut lancer l'enregistrement, réunion qui commence. Objectif : rétablir le micro en moins d'une minute. Signal KO : `micro-refuse.png`, encadré de neuf lignes en gras d'un seul tenant ; il commence par « dans Safari, touchez le bouton à gauche de l'adresse » alors que l'app ajoutée à l'écran d'accueil (contexte de référence, PRODUCT.md) n'a pas de barre d'adresse. Rupture : première instruction impossible, seconde enfouie au milieu du bloc ; tout le texte en gras supprime la hiérarchie.
- Conserver : le message dit la cause, la conséquence et l'action finale (« Touchez ensuite de nouveau… »).
- Éviter : un paragraphe unique entièrement en gras, deux chemins mêlés.
- Ajuster : `src/main.ts`, `microphoneAdvice` et `showFailure` : une phrase de cause en gras, puis une liste numérotée d'étapes ; détecter le mode écran d'accueil (`navigator.standalone` ou `matchMedia("(display-mode: standalone)")`) et ne montrer que le chemin valable ; `app/style.css`, `#failure` : `font-weight: 700` sur la première phrase seulement. Vérifier le chemin Réglages sur l'iPhone 12 Pro Max avant de le figer.

### PL-4 (majeur) : avertissement de perte de séances relégué en bas de l'accueil

- Étape : accueil. Contexte : Alex ouvre l'app avant une réunion. Objectif : savoir si ses textes sont en sûreté. Signal KO : `accueil-stockage-refuse.png` ne montre pas l'avertissement ; `-page.png` le place en dernier, après l'import, sous le dock. Avec des séances dans la liste, il descendra encore. Rupture : principe 2 « Rien ne se perd » ; le risque d'effacement n'est vu qu'en faisant défiler toute la liste.
- Conserver : le texte, juste et proportionné.
- Éviter : un avertissement de perte placé après les actions secondaires.
- Ajuster : `app/index.html` : déplacer `#storage-notice` juste sous `.leaf` (avant la liste), ou intégrer une ligne courte au statut (`#status`) : « Prête. Conservation non garantie : partager les textes importants. »

### PL-5 (majeur) : « modèle non conservé » rassure et cache la conséquence

- Étape : accueil après chargement. Contexte : Alex prépare une réunion dans une salle sans réseau. Objectif : savoir que la prochaine ouverture exigera le réseau. Signal KO : `accueil-modele-non-conserve.png`, le dock coupe l'encadré après « L'app fonctionne » ; la suite (« ne s'ouvrira pas hors connexion. Libérez de l'espace… ») est hors écran. Rupture : lecture probable « tout va bien », puis app inutilisable hors connexion à la réunion suivante.
- Conserver : la cause et l'action proposée.
- Éviter : une ouverture rassurante avant la conséquence.
- Ajuster : `app/index.html`, `#model-notice` : commencer par la conséquence et chiffrer l'action, par exemple « À la prochaine ouverture, il faudra le réseau : le modèle n'a pas pu rester sur ce téléphone. Libérer environ 400 Mo, puis rouvrir l'app. » ; le placer sous `.leaf` comme PL-4.

### Mineurs

- PL-2 : conseil Wi-Fi tardif. Le téléchargement démarre seul à l'ouverture (`boot`), le conseil est lu pendant que les octets passent ; dans `donnees-effacees.png`, il est hors écran. Correction : `app/index.html`, ajouter « Wi-Fi conseillé » à la ligne du chiffre (« 308 Mo, une seule fois, en Wi-Fi de préférence ») et à l'encadré `#first-cleared`.
- PL-6 : « 308 Mo une seule fois » contredit par le quatrième bloc (« une fois de plus ») et par `#first-cleared` (« Il est téléchargé de nouveau »), en-tête « Première ouverture » alors que ce n'en est pas une. Correction : `src/main.ts`, masquer « une seule fois » et remplacer l'état d'en-tête par « Nouveau téléchargement » quand `first-cleared` est visible ; reformuler en « puis hors connexion ».
- PL-7 : deux encadrés identiques (même icône) pour « modèle non conservé » et « stockage non garanti », séparés par l'import (`modele-non-conserve-page.png`). Correction : `app/index.html` et `src/main.ts`, un seul encadré « Stockage » regroupant les deux conséquences.
- PL-8 : le `select` de langue mesure environ 25 px de haut sur `reglages.png` (74 px à ×3), malgré `min-height: 3rem` ; WebKit ignore la hauteur d'un `select` natif. PRODUCT.md exige 44 px. Correction : `app/style.css`, `select { appearance: none; -webkit-appearance: none; }` avec un chevron en fond ; à vérifier sur iPhone, où le rendu peut différer.
- PL-9 : depuis À propos, atteint par Réglages, le lien de retour mène à « Séances » (`a-propos.png`). Correction : `src/main.ts`, `show` : pour la vue `about`, libellé et cible « Réglages ».
- PL-10 : vouvoiement contraire à l'engagement de marque (infinitif ou impersonnel, déduit dans PRODUCT.md) : « vos gestes » (À propos), « Partagez », « Libérez », « touchez », « réglez ». Correction : `app/index.html` et `src/main.ts`, passer à l'infinitif (« Partager les textes importants », « Libérer de l'espace »).
- PL-11 : redondances de l'accueil : titre « Aucune séance » répété dans la première phrase, trois rassurances de confidentialité. Correction : `app/index.html`, supprimer « Le son reste sur ce téléphone. » de `#sessions-empty` et commencer le texte par « Le bouton ci-dessous… ». Peut doublonner avec l'audit de l'accueil vide.

---

## Constats

| Id | Gravité | Capture | Constat | Correction | Fichier |
|---|---|---|---|---|---|
| PL-1 | majeur | `premier-lancement.png`, `premier-lancement-donnees-effacees.png` | « Garder l'app ouverte » (écran allumé pendant 308 Mo) en 3e position, coupé par le dock ; aucun Wake Lock pendant le téléchargement | Wake Lock pendant `loadModel` en premier lancement ; consigne sous la barre de progression ; dock réduit sur la vue `first` | `src/main.ts`, `app/index.html`, `app/style.css` |
| PL-3 | majeur | `micro-refuse.png` | Aide de neuf lignes en gras ; premier chemin (« bouton à gauche de l'adresse ») absent en mode écran d'accueil | Cause en une phrase, étapes numérotées, chemin choisi selon `display-mode: standalone` ; vérifier sur iPhone | `src/main.ts`, `app/style.css` |
| PL-4 | majeur | `accueil-stockage-refuse.png` et `-page.png` | Avertissement « séances effaçables » en bas de page, sous le dock | Déplacer `#storage-notice` sous `.leaf` ou l'intégrer au statut | `app/index.html` |
| PL-5 | majeur | `accueil-modele-non-conserve.png` | Visible : « L'app fonctionne » ; caché : « ne s'ouvrira pas hors connexion » | Conséquence en tête, action chiffrée (≈ 400 Mo), encadré sous `.leaf` | `app/index.html` |
| PL-2 | mineur | `premier-lancement.png`, `premier-lancement-donnees-effacees.png` | Conseil Wi-Fi lu après le début du téléchargement ; hors écran après effacement | Wi-Fi à côté du chiffre et dans `#first-cleared` | `app/index.html` |
| PL-6 | mineur | `premier-lancement-donnees-effacees.png`, `premier-lancement-progression-page.png` | « une seule fois » contredit ; en-tête « Première ouverture » après effacement | Texte et état d'en-tête conditionnels | `src/main.ts`, `app/index.html` |
| PL-7 | mineur | `accueil-modele-non-conserve-page.png` | Deux encadrés identiques pour une même cause | Un seul encadré « Stockage » | `app/index.html`, `src/main.ts` |
| PL-8 | mineur | `reglages.png` | `select` d'environ 25 px de haut (cible < 44 px) | `appearance: none` et chevron ; vérifier sur iPhone | `app/style.css` |
| PL-9 | mineur | `a-propos.png` | Retour vers « Séances » au lieu de « Réglages » | Retour contextuel pour la vue `about` | `src/main.ts` |
| PL-10 | mineur | `a-propos.png`, `micro-refuse.png`, `accueil-stockage-refuse-page.png` | Vouvoiement (« vos gestes », « Partagez », « touchez ») | Infinitif ou formulation impersonnelle | `app/index.html`, `src/main.ts` |
| PL-11 | mineur | `accueil-stockage-refuse.png` | « Aucune séance » répété ; trois rassurances de confidentialité | Couper la répétition et une rassurance | `app/index.html` |
