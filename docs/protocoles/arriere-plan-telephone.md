# Protocole : enregistrer et transcrire avec l'app à l'arrière-plan

Ticket : [#20](https://github.com/Alexmacapple/oui-dire/issues/20). Exécuté par Alex sur l'iPhone 12 Pro Max et, si possible, un téléphone Android.
Durée : environ 30 minutes pour les essais d'une minute ; l'essai d'une heure seulement si un essai court réussit.

Ce protocole dit, pour chaque façon d'ouvrir l'app, si l'enregistrement **et** la transcription continuent quand on passe à une autre app. La preuve vient du journal d'essai de l'app, page Diagnostic : il note quand l'app passe à l'arrière-plan et en revient, et chaque sauvegarde faite entre-temps. Le journal ne contient ni audio ni texte.

Déjà constaté le 11 décembre 2026 : sur iPhone, l'app ajoutée à l'écran d'accueil coupe l'enregistrement quand on passe à Notes, une app sans son.

## Avant les essais

1. Ouvrir l'app et vérifier qu'elle affiche « Prête, hors connexion. ». La version doit dater du 11 décembre 2026 ou après : dans Réglages, « Diagnostic du moteur » doit montrer une section « Essai en arrière-plan ».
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
4. À la fin des repères, arrêter l'enregistrement, ou constater qu'il est déjà arrêté.
5. Dans la séance, compter les repères présents dans le texte.
6. Ouvrir Réglages, puis « Diagnostic du moteur ». Toucher « Copier le journal » et le coller dans le ticket #20 sous le nom de l'essai.

Sur iPhone :

- **T1**, le témoin : app ouverte depuis l'icône de l'écran d'accueil, on reste dans l'app.
- **A1** : app ouverte depuis l'icône, on passe à Notes.
- **A2** : app ouverte dans un onglet Safari (adresse tapée dans Safari), on passe à Notes.
- **A3** : app ouverte depuis l'icône, on verrouille l'écran avec le bouton latéral.

Sur Android :

- **T2**, le témoin : app ouverte dans un onglet Chrome, on reste dans l'app.
- **B1** : onglet Chrome, on passe à une app de notes.
- **B2** : app installée, on passe à une app de notes.
- **B3** : app installée, on verrouille l'écran.

Pendant chaque absence sur Android, noter la notification affichée, s'il y en a une.

## Lire le journal

Chaque entrée du journal porte l'heure et l'audio déjà reçu du micro : la parole est datée par l'audio, pas par l'horloge. Pour chaque absence, le journal donne une ligne « Absence 1 … », avec :

- l'**audio non capté** : la durée de l'absence moins l'audio que le micro a livré pendant ce temps ;
- les **sauvegardes** faites pendant l'absence, et les secondes d'audio entrées dans le stockage ;
- les **énoncés transcrits** pendant l'absence : seulement ceux que le moteur a produits après le départ et qui ont été sauvegardés avant le retour. Un énoncé transcrit avant le départ et écrit juste après ne compte pas ;
- le **retard du texte au retour** : l'audio reçu qui n'était pas encore dans le texte sauvegardé quand l'app est revenue.

Suivent les **délais parole -> texte sauvegardé**, médiane et 95e centile, au premier plan et à l'arrière-plan, puis les événements. « Énoncés non datés » compte le texte qu'aucune écriture notée ne couvre. Le départ à l'arrière-plan est écrit aussitôt : si le système arrête l'app ensuite, le journal le montre, et le morceau est signalé « resté en cours ».

## Ce que chaque résultat décide

- De l'audio non capté pendant l'absence, « micro coupé » ou « morceau clos » dans les événements, ou un morceau resté en cours : la version web ne tient pas dans cette configuration.
- De l'audio sauvegardé pendant l'absence mais zéro énoncé transcrit : la capture tient mais pas la transcription en direct. Le temps réel n'est pas qualifié.
- Des énoncés transcrits pendant l'absence, des délais à l'arrière-plan proches de ceux du témoin et presque pas d'audio non capté : la configuration est candidate. Refaire l'essai sur 10 minutes, puis sur une heure en utilisant le téléphone normalement. Relever la batterie, la chauffe et l'espace occupé, puis faire l'essai en mode avion après préparation du modèle.
- Un résultat sur un téléphone ne vaut pas pour l'autre. Si aucune configuration iPhone ne tient, le ticket passe au prototype natif iOS, comme le prévoit #20.
