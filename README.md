# Ouï-dire

Web app qui transcrit la parole en texte directement sur le téléphone, sans serveur et hors connexion après la première ouverture. L'audio et le texte ne quittent jamais l'appareil.

Cas directeur : enregistrer une réunion, téléphone posé sur la table. La spec est l'[issue #1](https://github.com/Alexmacapple/oui-dire/issues/1) ; les consignes pour les agents sont dans `AGENTS.md`.

## Base technique

- Moteur : [Earshot](https://github.com/rjwittams/earshot) de Robert Wittams (Apache-2.0), qui exécute Cohere Transcribe 2 Nano avec ONNX Runtime Web.
- Moteur CPU (WebAssembly) imposé : la variante WebAssembly seule d'ONNX Runtime Web est servie depuis le site, jamais depuis un CDN. Aucun chemin WebGPU.
- Modèle : 307,8 Mo, téléchargé depuis Hugging Face à une révision épinglée, puis gardé sur l'appareil. Chaque fichier téléchargé est comparé en taille et en sha256 au manifeste embarqué (`app/assets/model.json`) ; un fichier altéré est refusé. Le modèle n'est jamais versionné dans ce dépôt.
- Sans bundler : `src/**/*.ts` est compilé fichier pour fichier vers `site/js/`. Aucun fichier compilé n'est versionné.

## Lancer les tests

Prérequis : Node.js 26, puis une fois :

```bash
npm ci --ignore-scripts
npx playwright install chromium webkit
```

La suite complète, par une seule commande :

```bash
npm test
```

Cette commande enchaîne la vérification des types, les tests unitaires, le build du site dans `site/`, le miroir local du modèle dans `models/` (téléchargé une fois, 308 Mo, puis réutilisé) et les tests de bout en bout Playwright dans WebKit (proche de Safari) et Chromium (proche d'Android).

Pendant la suite, les tests lisent le modèle depuis le miroir local et refusent toute requête hors du poste. Le micro est remplacé par des fichiers audio de référence français (`tests/fixtures/audio/`, licences dans `LICENCES.md`), et le texte obtenu est comparé au texte de référence : le taux d'erreur sur les mots (WER) doit être de 15 % au plus.

Le serveur de test (`scripts/serve.mjs`) sert l'app sur deux origines, pour exercer les deux modes du moteur :

- `http://127.0.0.1:8791/oui-dire/` avec les en-têtes COOP et COEP : page isolée, plusieurs fils ;
- `http://127.0.0.1:8792/oui-dire/` sans ces en-têtes, comme GitHub Pages : le service worker de l'app (`app/sw.js`) les ajoute et recharge la page une fois, qui devient isolée. Si le service worker est refusé, l'app tourne à un seul fil.

Les tests qui surveillent le réseau bloquent le service worker : dans WebKit, l'interception de Playwright ne voit plus les requêtes d'une page qu'un service worker contrôle. Chacun de ces tests émet une requête témoin hors site et vérifie qu'elle est la seule consignée, pour prouver que le garde voyait bien le réseau.

## Séances et stockage

Une séance est faite de morceaux : un morceau est un enregistrement continu, du démarrage à l'arrêt ou à une coupure. Le modèle de données est dans `src/sessions.ts` (types, état dérivé des morceaux, texte, migrations), le stockage dans `src/store.ts`, l'enregistrement dans `src/recorder.ts`.

Les séances sont dans IndexedDB, base `oui-dire` : une fiche par séance (magasin `sessions`) et l'audio par tranches de 5 secondes (magasin `slices`, clé séance, morceau, rang). Chaque tranche est validée par sa propre transaction, avec la fiche à jour du texte transcrit : une coupure ne perd que la tranche en cours. L'audio est du PCM 16 bits mono à 16 kHz, soit 115 Mo par heure.

Chaque fiche porte une version de schéma (`SCHEMA_VERSION`). Changer le format, c'est ajouter une migration dans `MIGRATIONS` : les fiches anciennes sont converties et réécrites à la lecture ; une fiche d'un format plus récent que l'app est laissée intacte et signalée.

Un seul onglet enregistre à la fois : il tient le verrou Web Locks `oui-dire:enregistrement`. L'écran est maintenu allumé par un Screen Wake Lock, repris à chaque retour au premier plan.

Pour la mise au point, l'app pose le moteur chargé dans `globalThis.ouiDire.speech` ; les tests s'en servent pour le ralentir et fabriquer un arriéré de transcription.

## Coupure et reprise

Si l'onglet qui enregistre est fermé, rechargé ou tué, le morceau reste « en cours » dans le stockage. À la réouverture, un morceau « en cours » alors que personne ne tient le verrou d'enregistrement est marqué « interrompu » (`src/catchup.ts`). L'audio sauvegardé mais pas encore transcrit est alors transcrit, puis la séance propose « Reprendre l'enregistrement » : la reprise ajoute un morceau à la même séance, et le texte enchaîne les morceaux avec un repère « Coupure de … à … ». Une séance terminée ne se reprend pas.

Perte mesurée à la coupure (test « un rechargement brutal… », 10 décembre 2026) : 0,8 s dans WebKit et moins d'une seconde dans Chromium entre ce qui avait été écouté et ce qui est retrouvé, pour un maximum de 5 s par construction (une tranche). Le minuteur étant lu à la seconde entière, la mesure est précise à une seconde près.

Un reste d'audio non transcrit de moins d'une demi-seconde n'est pas rattrapé : donné au modèle, un reste de 63 ms de silence lui faisait écrire une phrase inventée.

## Import d'un fichier

« Importer un fichier », sur l'accueil, prend un fichier audio ou vidéo du téléphone (`src/import.ts`). Le navigateur en extrait le son, qui est ramené à 16 kHz mono et enregistré comme l'audio d'une séance neuve ; la séance s'ouvre aussitôt et sa transcription suit le même chemin que l'audio sauvegardé d'une séance interrompue (`src/catchup.ts`). La séance obtenue est une séance comme les autres.

Le moteur transcrit un fichier par blocs d'environ 30 secondes : la barre d'avancement et le texte progressent bloc par bloc, et le texte de chaque bloc est validé dans le stockage. Si l'app est fermée en route, la transcription reprend à la réouverture là où elle en était.

Un fichier que le navigateur ne sait pas décoder donne un message qui nomme le fichier et les formats habituels. Non vérifié : la mémoire nécessaire pour décoder un fichier d'une heure sur l'iPhone (le son décodé tient entièrement en mémoire avant d'être enregistré).

## Espace et suppression

L'accueil affiche l'espace occupé par les séances, au total et par séance ; l'écran d'une séance le détaille. L'espace est calculé depuis la fiche (durée d'audio sauvegardée à 32 ko par seconde, plus la fiche elle-même), sans lire l'audio.

Au bas d'une séance, « Supprimer l'audio » garde le texte et rend la réécoute impossible ; « Supprimer la séance » retire tout. Les deux demandent une confirmation. Si une partie de l'audio n'est pas encore transcrite, la confirmation avertit que son texte sera perdu. Pendant un enregistrement, dans cet onglet ou dans un autre, aucune suppression n'est possible.

L'app demande au navigateur un stockage persistant à chaque ouverture. S'il ne l'accorde pas, l'accueil le signale : le navigateur peut alors effacer les séances de lui-même.

Le format de l'audio (PCM 16 bits, 16 kHz, mono, 115 Mo par heure) est justifié par une mesure dans `docs/adr/0001-format-audio.md`, reproductible par `node scripts/measure-audio-formats.mjs`.

## Copier et partager

Le texte ne quitte le téléphone que par un geste de l'utilisateur, sur l'écran d'une séance (`src/share.ts`) : « Copier » le met dans le presse-papiers, « Partager le texte » ouvre la feuille de partage du système (Mail, Notes, Messages…). Sans feuille de partage, le texte est copié à la place et l'app le dit. Le texte partagé est le texte brut de la séance, avec un repère `[Coupure de … à …]` entre deux morceaux.

À l'arrêt d'un enregistrement de moins d'une minute, l'app propose la copie ; au-delà, elle rappelle de partager le texte pour en garder une copie ailleurs, plus fermement quand le navigateur n'a pas accordé le stockage persistant. Ce rappel ne bloque rien.

## Hors connexion et installation

Le service worker (`app/sw.js`) met en cache, à son installation, tout ce que le site contient : la page, ses scripts, ses ressources et le runtime ONNX. `scripts/build.mjs` y écrit la liste des fichiers et une version tirée de leur contenu ; une nouvelle version installe un nouveau cache et supprime l'ancien. Le modèle n'est pas dans ce cache : l'app le garde elle-même (OPFS, puis Cache API), et une mise à jour de l'app n'y touche pas.

Le manifeste (`app/manifest.webmanifest`) et les icônes (`app/assets/icons/`) permettent l'ajout à l'écran d'accueil. Les icônes PNG sont versionnées ; `node scripts/make-icons.mjs` les refabrique à partir de `icone.svg` quand le dessin change.

Pour les tests, le serveur local tient un journal des requêtes qu'il reçoit (`/__test/journal`) et peut servir `sw.js` sous une autre version (`/__test/version-app?v=...`), pour jouer une mise à jour. Le journal sert de témoin du réseau quand le service worker contrôle la page : ce que le serveur n'a pas reçu n'a pas été demandé.

## Site publié et test de fumée

Chaque push sur `main` publie le site sur <https://alexmacapple.github.io/oui-dire/> par le workflow `.github/workflows/pages.yml` : vérification des types, tests unitaires, build, publication de `site/`. Les tests de bout en bout ne tournent pas dans le workflow.

Un seul test sort du poste : il ouvre le site publié, télécharge le vrai modèle depuis Hugging Face (308 Mo) et transcrit l'extrait de référence. Il se lance à part :

```bash
npm run test:en-ligne
```

## Page de diagnostic

`diagnostic.html` (<https://alexmacapple.github.io/oui-dire/diagnostic.html>) affiche l'état du moteur sur l'appareil (isolation cross-origin, nombre de fils, cœurs annoncés) et mesure le temps de transcription d'un extrait français de 10,5 s embarqué dans l'app. Un bouton copie les résultats, à coller dans le ticket de mesure sur l'iPhone de référence.

## Développer

```bash
npm run build        # site/ : la page, le TypeScript compilé, ONNX Runtime Web
npm run fetch-model  # models/ : miroir local du modèle, vérifié par sha256
npm run serve        # les deux origines ci-dessus
```

Sur `localhost` et `127.0.0.1`, l'app lit le modèle dans le miroir local ; ailleurs, sur Hugging Face. `?models=hub` ou `?models=local` force l'un ou l'autre, et `?threads=N` force le nombre de fils demandés.

## Locuteurs, derrière un drapeau

L'identification de qui parle est livrée masquée : sans le drapeau, rien dans l'interface n'en parle. `?locuteurs=1` l'allume sur l'appareil, durablement, même pour les ouvertures suivantes sans paramètre (et `?locuteurs=0` l'éteint) ; la décision de l'activer pour tous revient au protocole `docs/protocoles/locuteurs-iphone.md`.

Drapeau allumé, l'écran d'une séance propose « Identifier les locuteurs », désactivé par défaut. L'app télécharge alors le modèle de voix WeSpeaker (27 Mo, épinglé par taille et sha256 dans `app/assets/voice-model.json`), calcule une empreinte de la voix de chaque énoncé à partir de l'audio gardé (`src/speakers.ts`), regroupe les empreintes proches (`src/engine/speakers.ts`, repris d'Earshot) et inscrit un numéro de locuteur sur chaque énoncé. Le texte est alors découpé en « Locuteur 1 », « Locuteur 2 », que l'on renomme ; le nom vaut pour l'écran, la copie et le partage.

Un énoncé est attribué en entier à une voix. Les seuils de ressemblance sont ceux d'Earshot, non remesurés en français.

## Premier lancement et pannes

Quand le modèle n'est pas sur l'appareil, l'app ouvre sur un écran qui annonce le téléchargement (308 Mo, une seule fois, Wi-Fi conseillé, stockage propre à l'app ajoutée à l'écran d'accueil) et montre sa progression ; l'enregistrement s'ouvre à la fin. Si le modèle manque alors que l'app a déjà servi (repère local ou séances présentes), le même écran explique que le navigateur a effacé des données. Si tout a été effacé d'un coup, rien ne distingue ce cas d'une première ouverture.

Les pannes ont chacune leur message : micro refusé (avec le chemin pour l'autoriser dans Safari), micro absent ou occupé, plus de place pendant un enregistrement, modèle téléchargé mais impossible à conserver, téléchargement interrompu (avec un bouton pour réessayer).

La page « À propos », depuis les réglages, porte les mentions de licence et l'engagement que rien ne quitte le téléphone.

## Licences et crédits

Ouï-dire est sous licence Apache-2.0 (`LICENSE`). Le détail des reprises et des attributions est dans `NOTICE` : Earshot (Robert Wittams), Cohere Transcribe 2 Nano (Cohere), ONNX Runtime Web (Microsoft), et les extraits FLEURS (Google, CC BY 4.0) des tests.

Idée de départ : [l'article de Simon Willison du 7 décembre 2026](https://simonwillison.net/2026/Dec/7/transcribe-2/).
