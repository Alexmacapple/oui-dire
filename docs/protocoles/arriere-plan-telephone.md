# Protocole : enregistrer et transcrire avec l'app à l'arrière-plan

Ticket : [#20](https://github.com/Alexmacapple/oui-dire/issues/20). Essais prévus sur l’iPhone 12 Pro Max et sur un téléphone Android.
Durée : environ 30 minutes pour les essais d'une minute ; l'essai d'une heure seulement si un essai court réussit.

Ce protocole dit, pour chaque façon d'ouvrir l'app, si l'enregistrement **et** la transcription continuent quand on passe à une autre app. La preuve vient du journal d'essai de l'app, page Diagnostic : il note quand l'app passe à l'arrière-plan et en revient, et chaque sauvegarde faite entre-temps. Le journal ne contient ni audio ni texte.

Le 11 décembre 2026, une prise a été interrompue en passant de l’app installée sur iPhone à Notes. Les [essais du 13 décembre](../suivi.md#essais-en-arrière-plan) ont donné des résultats variables. Un texte complet après rattrapage ne suffit pas à prouver que le moteur transcrivait pendant l’absence.

## Avant les essais

1. Ouvrir l'app et vérifier qu'elle affiche « Prête, hors connexion. ». Dans Réglages, vérifier que « Diagnostic du moteur » affiche « Essai en arrière-plan ». Noter le modèle, la version du système, le navigateur et sa version, le mode d’ouverture, le réglage de la copie et, si elle est connue, la révision de l’app.
2. Préparer la parole de référence, toujours la même. Sur un Mac, enregistrer les repères ci-dessous dans un fichier `reperes.txt`, puis lancer `say -v Thomas -f reperes.txt` à côté du téléphone (`say -v '?' | grep fr` liste les voix françaises installées). À défaut, les lire à voix haute, à un rythme régulier.

```text
Repère un. Le facteur dépose trois colis jaunes devant la mairie.
Repère deux. Une girafe en peluche attend sur le quai numéro sept.
Repère trois. Le boulanger vend des croissants aux amandes le mardi.
Repère quatre. La bibliothèque ferme ses portes à dix-huit heures trente.
Repère cinq. Un vélo rouge est garé contre la fontaine du parc.
Repère six. Le train de Lyon arrive avec douze minutes de retard.
Repère sept. Madame Martin arrose ses tomates avant le déjeuner.
Repère huit. Le concert de jazz commence après la pluie.
Repère neuf. Deux pigeons se disputent une miette de pain.
Repère dix. La réunion se termine par un café sur la terrasse.
```

## Les essais d'une minute

Faire chaque essai dans l'ordre. Pour chacun :

1. Toucher « Démarrer l'enregistrement », puis lancer la lecture des repères.
2. Vers 15 secondes, quitter l'app comme indiqué pour l'essai.
3. Vers 45 secondes, revenir dans Ouï-dire. Noter ce qu'elle affiche : « Enregistrement en cours », séance « Interrompue », message.
4. À la fin des repères, toucher « Arrêter », puis « Oui, arrêter ». Si la prise est déjà arrêtée, le noter.
5. Dans la séance d’origine, noter l’arriéré à l’arrêt. Après rattrapage, compter séparément les repères du début, de l’absence et de la fin.
6. Ouvrir Réglages, puis « Diagnostic du moteur ». Choisir la séance d’essai, vérifier le journal abrégé puis toucher « Copier le journal ». Le coller dans le ticket #20 sous le nom de l’essai. Laisser les détails décochés pour ne pas partager les dates, les heures, la description du navigateur et les instants de fin des phrases.

Sur iPhone :

- **T1**, le témoin : app ouverte depuis l'icône de l'écran d'accueil, on reste dans l'app.
- **A1** : app ouverte depuis l'icône, on passe à Notes.
- **A2** : app ouverte dans un onglet Safari (adresse tapée dans Safari), on passe à Notes. L'onglet Safari a un stockage séparé de celui de l'app de l'écran d'accueil : s'il n'a jamais servi, l'app y montre d'abord le guide d'installation (toucher « Utiliser dans le navigateur ») et télécharge le modèle une fois de plus. Faire ce téléchargement avant l'essai.
- **A3** : app ouverte depuis l'icône, on verrouille l'écran avec le bouton latéral.

Pour comparer les pistes sur iPhone, faire d’abord T1, A1 et A2 avec **Copie de secours du micro** désactivée. Refaire A2 avec l’option activée dans Réglages, puis refaire A1 avec le même réglage dans l’app installée. Noter la version d’iOS et le mode d’ouverture. Pour isoler l’effet du profil audio, répéter dans Safari avec `?sessionAudio=1` ajouté à l’adresse, puis revenir à l’adresse ordinaire.

Après chaque essai, copier le journal de la séance concernée. Si des passages sont signalés, vérifier les repères à l’écoute sur les deux pistes. Dans **Audio**, écouter le direct puis la copie et noter pour chacune les repères avant, pendant et après l’absence. Recharger la page et vérifier que la copie reste lisible. Choisir **Transcrire la copie**. Dans la nouvelle séance **Fichier** portant la mention **Copie de secours**, recompter les repères sans les ajouter au bilan du direct. Qualifier séparément la continuité du son sur chaque piste et celle du texte en direct. Si les repères ne sont présents que sur la copie, seul le son a été récupéré. Répéter le meilleur scénario sur 10 minutes puis une heure avant de le recommander.

Sur Android :

- **T2**, le témoin : app ouverte dans un onglet Chrome, on reste dans l'app.
- **B1** : onglet Chrome, on passe à une app de notes.
- **B2** : app installée, on passe à une app de notes.
- **B3** : app installée, on verrouille l'écran.

Pendant chaque absence sur Android, noter la notification affichée, s'il y en a une.

Sur Android, jouer ces essais **économiseur d'énergie désactivé**, téléphone branché de préférence. Sur émulateur, son activation a relancé l’app installée et coupé l’enregistrement ([#28](https://github.com/Alexmacapple/oui-dire/issues/28)). Pour vérifier ce défaut sur un vrai téléphone, un essai à part : app installée, enregistrement démarré, puis activer l'économiseur. Noter si l'app revient à l'accueil avec la séance « Interrompue », puis si « Reprendre l'enregistrement » y est proposé et repart d'un seul geste.

## Lire le journal

Chaque entrée du journal porte l'heure et l'audio déjà reçu du micro : la parole est datée par l'audio, pas par l'horloge. Un repère « arrêt » est noté dès que l'arrêt commence : ce qui est écrit ensuite vient du rattrapage de l'arrêt, pas du direct. Chaque morceau est titré par son rang dans la séance (« Morceau 2 sur 3 ») ; un morceau « sans journal d'essai » a été enregistré par une version antérieure. Fermez les autres onglets de l'app avant de lire le journal : un morceau « en cours d'enregistrement dans un autre onglet » n'est pas fini.

Pour chaque absence, le journal donne une ligne « Absence 1 … », avec :

- la **durée** de l'absence, qui se termine au retour dans l'app ; à l'arrêt s'il vient avant le retour (« N s jusqu'à l'arrêt ») ; sinon elle est d'une « durée inconnue (au moins N s) », mesurée jusqu'à la dernière entrée du journal ;
- l'**audio non capté** : la durée de l'absence moins l'audio que le micro a livré pendant ce temps ; « inconnu » quand la durée l'est ;
- l'**audio muet (zéros exacts)** : l'audio livré pendant l'absence en suites d'au moins 3 s d'échantillons exactement nuls ([#27](https://github.com/Alexmacapple/oui-dire/issues/27)). Android rend le micro muet à une app à l'arrière-plan en livrant ce silence : l'audio est reçu et sauvegardé, l'audio non capté reste à 0, mais la parole est perdue. Dès qu'il n'est pas nul, la ligne finit par « capture non prouvée ». C'est un indice, pas une preuve : une entrée sans aucun bruit en produit aussi. « audio muet non mesuré » vient d'un journal d'une version antérieure ;
- « départ écrit » ou « départ non écrit » : l'écriture de la fiche est tentée dès le départ à l'arrière-plan, mais seulement après les écritures déjà en route. Elle dit que le départ est stocké, pas que la capture a continué, et ne compte pas parmi les sauvegardes ;
- les **sauvegardes** commencées après le départ et validées au plus tard au retour, avec les secondes de nouvel audio hors tranche de départ. Si l’heure de validation est inconnue, le journal indique que ce bilan est estimé.
- les **énoncés transcrits** pendant l'absence : seulement ceux que le moteur a produits après le départ et qui ont été sauvegardés avant le retour, ou, pour une absence « jusqu'à l'arrêt », produits avant l'arrêt et écrits par lui. Un énoncé transcrit avant le départ et écrit juste après ne compte pas ;
- la fin de ligne : le **retard du texte au retour** (l'audio reçu qui n'était pas encore dans le texte sauvegardé quand l'app est revenue) ; ou « arrêt avant le retour : le rattrapage de l'arrêt n'est pas compté » ; ou « ni retour ni arrêt notés : l'app a pu être arrêtée par le système ».

Une ligne « Premier plan : audio muet (zéros exacts) … » donne la même mesure hors des absences : au premier plan, elle sert de repère (une source sans bruit, une longue pause en fin d'essai), pas de verdict. Suivent les **délais parole -> texte sauvegardé**, médiane et 95e centile, au premier plan et à l'arrière-plan, puis les événements. « Énoncés transcrits en direct mais écrits seulement à l'arrêt : N (sans délai) » compte le texte produit avant le repère d'arrêt mais écrit après lui. « Énoncés transcrits au rattrapage de l'arrêt : N (ni direct ni arrière-plan) » compte le texte que le moteur n'avait pas encore produit au repère d'arrêt. Ni l'un ni l'autre n'a de délai. « Énoncés non datés » compte le texte qu'aucune écriture notée ne couvre, et celui dont la fin de parole tombe entre deux entrées où l'horloge et l'audio reçu divergent de plus d'une seconde (capture suspendue sans événement, ou audio livré d'un coup au réveil) : son heure y est inconnue. L'audio non capté du morceau entier s'arrête au repère d'arrêt. Un passage à l'arrière-plan pendant le rattrapage de l'arrêt figure dans les événements, sans ligne « Absence » : la capture était déjà finie. « Journal plein à … » dit que les événements suivants ne sont plus notés (près de 7 h d'enregistrement) ; les écritures en route et l'arrêt le restent.

Si le système arrête l'app pendant l'enregistrement, aucun arrêt ne tourne : à la réouverture, l'accueil clôt le morceau et le journal le dit « clos à la réouverture : l'app a été arrêtée par le système ». Si la page de diagnostic est ouverte avant, le morceau est encore signalé resté « en cours ». Dans les deux cas, le journal s'arrête à la dernière écriture réussie. Un journal tenu par la première livraison de cette page est signalé « d'une version antérieure » : ses chiffres peuvent compter le rattrapage de l'arrêt et l'écriture du départ comme du direct, refaire l'essai.

## Ce que chaque résultat décide

Avant toute conclusion, compter les repères présents dans le texte. Les repères dits pendant l'absence doivent tous y être ; il en manque un, ou l'un d'eux est coupé : la configuration ne tient pas, quels que soient les chiffres du journal. Le journal ne voit pas tout : sur émulateur Android, il annonçait une absence sans audio non capté alors que trois repères manquaient ([#27](https://github.com/Alexmacapple/oui-dire/issues/27)).

- Un morceau resté « en cours » ou « clos à la réouverture » sans absence notée, ou une absence « départ non écrit » sans aucune sauvegarde : l'essai ne conclut pas, car le système a pu arrêter l'app avant toute écriture. Refaire l'essai.
- De l'audio non capté pendant l'absence, « micro coupé » ou « morceau clos » dans les événements, une absence de « durée inconnue » (« ni retour ni arrêt notés »), ou un morceau resté « en cours » ou « clos à la réouverture » après une absence notée et écrite : la version web ne tient pas dans cette configuration.
- Une absence « jusqu'à l'arrêt » (micro coupé par le système, par exemple) se juge sur les événements « micro coupé » et « morceau clos », pas sur le texte obtenu ensuite. Le rattrapage de l'arrêt n'est jamais une preuve de transcription en direct.
- De l'audio sauvegardé pendant l'absence mais zéro énoncé transcrit : la capture tient mais pas la transcription en direct. Le temps réel n'est pas qualifié.
- Des énoncés transcrits pendant l'absence mais aucun délai à l'arrière-plan, avec des énoncés non datés : la capture a été suspendue ou reprise d'un coup, le temps réel n'est pas qualifié et la configuration n'est pas candidate.
- De l'audio muet (zéros exacts) pendant l'absence : la configuration n'est jamais candidate, même sans audio non capté. Si les repères dits pendant l'absence manquent, la version web ne tient pas ; s'ils sont tous là, refaire l'essai pour comprendre ce silence. Un journal qui « ne mesure pas l'audio muet » ne permet pas cette vérification : refaire l'essai avec la version à jour. Android ne coupe le micro que 5 s après le départ et la mesure demande 3 s de zéros : une absence de moins de 8 s ne prouve rien.
- Des énoncés transcrits pendant l'absence, des délais à l'arrière-plan proches de ceux du témoin, presque pas d'audio non capté, aucun audio muet pendant l'absence et tous les repères présents dans le texte : la configuration est candidate. Refaire l'essai sur 10 minutes, puis sur une heure en utilisant le téléphone normalement. Relever la batterie, la chauffe et l'espace occupé, puis faire l'essai en mode avion après préparation du modèle.
- Un résultat sur un téléphone ne vaut pas pour l'autre. Si aucune configuration iPhone ne tient, le ticket passe au prototype natif iOS, comme le prévoit #20.
