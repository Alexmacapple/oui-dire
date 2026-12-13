# Fonctionnement d'Ouï-dire

Ce document décrit la base technique, l'organisation du code et les tests. La présentation pour les utilisateurs est dans le [README](../README.md) ; les consignes pour les agents sont dans [`AGENTS.md`](../AGENTS.md) ; le bilan de la première version est dans [`bilan-v1.md`](bilan-v1.md).

La description initiale date du 10 décembre 2026 (`c8e16cf`). Pour les résultats par appareil et les limites de la version publiée, voir le [suivi des issues et des essais](suivi.md).

## Base technique

- Moteur : [Earshot](https://github.com/rjwittams/earshot) de Robert Wittams (Apache-2.0), qui exécute Cohere Transcribe 2 Nano avec ONNX Runtime Web. Le code repris est dans `src/engine/`.
- Moteur CPU (WebAssembly) imposé : la variante WebAssembly seule d'ONNX Runtime Web est servie depuis le site, jamais depuis un CDN. Aucun chemin WebGPU.
- Modèle : 307,8 Mo, téléchargé depuis Hugging Face à une révision épinglée, puis gardé sur l'appareil. Le modèle n'est jamais versionné dans ce dépôt.
- Sans bundler : `src/**/*.ts` est compilé fichier pour fichier vers `site/js/`. Aucun fichier compilé n'est versionné.

### Téléchargement du modèle

Le téléchargement (`src/engine/modelstore.ts`) remplit un tampon unique de la taille annoncée par le manifeste embarqué (`app/assets/model.json`) :

- chaque fichier téléchargé est comparé en taille et en sha256 au manifeste ; un fichier altéré est refusé avant d'être stocké ou utilisé ;
- un flux qui ne reçoit plus rien pendant 60 s est abandonné (délai d'inactivité, `STALL_MS`) ;
- après une coupure, la tentative suivante reprend où le flux s'est arrêté, par un en-tête `Range`, jusqu'à cinq reprises ; si la reprise est refusée, le fichier repart du début ;
- les copies d'une révision précédente du modèle sont purgées.

Le modèle est gardé dans l'OPFS, à défaut dans la Cache API. Une copie relue du stockage n'est recontrôlée qu'en taille, pas en sha256.

### Politique de sécurité du contenu

`app/index.html` et `app/diagnostic.html` portent une CSP en balise `meta`. Les scripts viennent du site seul (plus `wasm-unsafe-eval` et `blob:` pour le moteur). Les connexions sont limitées au site, aux deux dépôts de modèles sur `https://huggingface.co` et à `https://*.hf.co` (le CDN de Hugging Face). Un test vérifie qu'un hôte non autorisé est refusé. Affichée dans le cadre d'un autre site, l'app ne démarre pas et propose de s'ouvrir directement.

La balise couvre les pages, pas le worker du moteur : celui-ci n'a pas de CSP propre (non vérifié par test).

### Guide d'installation

Dans un onglet de téléphone neuf, l'app montre d'abord comment l'ajouter à l'écran d'accueil, sans rien télécharger ; « Utiliser dans le navigateur » mène à l'app. Sur Android, un bouton ouvre la fenêtre d'installation de Chrome quand celui-ci la propose. Un onglet qui contient déjà des séances ou le modèle s'ouvre directement, avec un bandeau. Sur ordinateur, une ligne donne l'adresse à ouvrir sur le téléphone. La logique est dans `src/install.ts`.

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

Pendant la suite, les tests lisent le modèle depuis le miroir local. Le micro est remplacé par des fichiers audio de référence français (`tests/fixtures/audio/`, licences dans `tests/fixtures/audio/LICENCES.md`), et le texte obtenu est comparé au texte de référence : le taux d'erreur sur les mots (WER) doit être de 15 % au plus.

Le serveur de test (`scripts/serve.mjs`) sert l'app sur deux origines, pour exercer les deux modes du moteur :

- `http://127.0.0.1:8791/oui-dire/` avec les en-têtes COOP et COEP : page isolée, plusieurs fils ;
- `http://127.0.0.1:8792/oui-dire/` sans ces en-têtes, comme GitHub Pages : le service worker de l'app (`app/sw.js`) les ajoute et recharge la page une fois, qui devient isolée. Si le service worker est refusé, l'app tourne à un seul fil.

Pour lancer un second essai indépendant, choisir deux ports libres avec `OUI_DIRE_PORT_ISOLE=19091 OUI_DIRE_PORT_SIMPLE=19092 npm test` dans une autre copie du projet. Le serveur, le journal et les pages de test lisent les mêmes paramètres. Ne pas partager le journal entre deux suites ni reconstruire le site pendant un essai.

### Garde du réseau

Les tests de dictée, de séance, d'import et de transcription avec réseau interdisent toute requête hors du poste (`forbidOffsiteRequests`, `tests/support/app.ts`). Chacun émet une requête témoin hors site et vérifie qu'elle est la seule consignée, pour prouver que le garde voyait bien le réseau.

Dans WebKit, l'interception de Playwright ne voit plus les requêtes d'une page qu'un service worker contrôle. Ce contrôle final n'est donc fait que sous Chromium. Les tests qui ont besoin du garde dans WebKit bloquent le service worker (`serviceWorkers: "block"`), comme la dictée et le diagnostic. Rien ne prouve que les requêtes du worker du moteur sont vues.

## Séances et stockage

Une séance est faite de morceaux : un morceau est un enregistrement continu, du démarrage à l'arrêt ou à une coupure. Le modèle de données est dans `src/sessions.ts` (types, état dérivé des morceaux, texte, migrations), le stockage dans `src/store.ts`, l'enregistrement dans `src/recorder.ts`. Le vocabulaire est défini dans [`GLOSSARY.md`](../GLOSSARY.md).

Les séances sont dans IndexedDB, base `oui-dire` : une fiche par séance (magasin `sessions`) et l'audio par tranches de 5 secondes (magasin `slices`, clé séance, morceau, rang). Chaque tranche est validée par sa propre transaction, avec la fiche à jour du texte transcrit : une coupure ne perd que la tranche en cours. L'audio est du PCM 16 bits mono à 16 kHz, soit 115 Mo par heure.

Si Safari ferme la connexion IndexedDB (page revenue de l'arrière-plan), l'accès suivant en rouvre une.

Si l'écriture d'une tranche est refusée, son audio est gardé en mémoire et réécrit en tête de la tranche suivante : l'audio stocké reste aligné sur le texte. Ce tampon est plafonné à 300 s (`MAX_UNSAVED_SECONDS`, environ 9,6 Mo) ; au-delà, le morceau est clos « interrompu » plutôt que de perdre de l'audio.

Chaque fiche porte une version de schéma (`SCHEMA_VERSION`, actuellement 1). Changer le format, c'est ajouter une migration dans `MIGRATIONS` : les fiches anciennes sont converties et réécrites à la lecture ; une fiche d'un format plus récent que l'app est laissée intacte et signalée. Aucune migration réelle n'a encore été exercée.

Un seul onglet enregistre à la fois : il tient le verrou Web Locks `oui-dire:enregistrement`. L'écran est maintenu allumé par un Screen Wake Lock, repris à chaque retour au premier plan et tenu jusqu'à la fin de la transcription qui suit l'arrêt. Au premier lancement, un Wake Lock est aussi tenu pendant le téléchargement du modèle.

## Micro muet, coupé ou silencieux

- **Micro muet** (événement `mute` : appel, Siri) : l'enregistrement continue et l'écran affiche une alerte. Seule la fin de la piste clôt le morceau.
- **Micro coupé** (événement `ended`) : le morceau est clos « interrompu », ce qui a été capté est sauvegardé, et l'app revient à la séance, qui propose « Reprendre l'enregistrement ».
- **Chien de garde** : iOS peut arrêter la capture sans aucun événement. Sans audio depuis 3 s, l'écran le signale ; depuis 15 s, si la piste n’est pas signalée muette et que la copie de secours ne progresse pas, le morceau est clos comme un micro coupé.

Les événements `mute` et `ended` sont fabriqués par les tests ; leur comportement sur iPhone n'est pas vérifié.

## Continuité du son en arrière-plan

Au départ, Ouï-dire tente de sauvegarder aussitôt la fraction de tranche déjà reçue, puis la fiche. Ces écritures portent le marqueur de départ et ne prouvent aucune activité en arrière-plan. Au retour, à la reprise de la page ou de la piste, Ouï-dire demande au contexte audio suspendu de repartir. Aucune nouvelle demande de micro ne part automatiquement. Le retour signale une perte possible si le direct a plus d’une seconde de retard sur le temps écoulé pendant l’absence ou si les longues suites de zéros ont progressé. La fiche de séance exploite aussi le journal en cas d’absence sans retour connu.

Le réglage local `oui-dire:secours` est désactivé par défaut. `src/backup.ts` branche un seul `MediaRecorder` sur le flux du direct, après la prise du verrou et la création du morceau. Les fragments sont demandés toutes les 3 secondes. Ils se lisent ensemble dans leur conteneur d’origine. La clé IndexedDB `[séance, morceau, "backup", rang]` les exclut des tranches PCM et les inclut dans la suppression de l’audio. Le champ facultatif `backup` du morceau compte les octets et les fragments dans la même transaction. Son absence signifie qu’aucun fragment n’est disponible. Les fiches existantes restent lisibles sans réécriture.

Le champ facultatif `backupState` suit l’écriture indépendamment des fragments disponibles. Il passe de `pending` à `finalized` ou `failed` à l’arrêt. À la réouverture d’un morceau interrompu, une écriture restée en attente est signalée comme incomplète. Les copies sans état sont identifiées comme anciennes. Le lecteur (`src/player.ts`) et le diagnostic partagent cet avertissement. En cas de risque sur le direct, le lecteur ne privilégie une copie disponible à sa place que si son écriture est terminée.

Le secours évite la clôture pour défaut d’audio du direct tant que l’encodeur tourne et qu’une écriture de secours a abouti dans les 10 dernières secondes. Une fin de piste reste une interruption. Le secours s’arrête en cas d’échec ou si les fragments en attente dépassent 32 Mio. À l’arrêt, l’attente du dernier fragment est limitée à 6 secondes. Un fichier tronqué peut être illisible. La lecture utilise le fichier compressé. Sa transcription explicite reprend le chemin de l’import et ses limites de mémoire. Les durées, le journal et le texte du direct restent distincts de la copie. Des octets enregistrés ne prouvent jamais que la parole a été conservée.

L’option d’essai `?sessionAudio=1` demande temporairement le profil `play-and-record` lorsque le navigateur l’accepte. La valeur précédente est rétablie à l’arrêt ou si le démarrage échoue. Le profil ne donne aucun droit au micro en arrière-plan.

## Arrêt d'un enregistrement

Le bouton **Arrêter** affiche une demande de confirmation et place le focus sur la question. Pendant ce temps, le son continue d’être capté et sauvegardé. **Continuer** ou la touche Échap ramène au bouton **Arrêter**. Seul **Oui, arrêter** déclenche l’arrêt manuel. La confirmation apparaît au-dessus de la zone du premier toucher afin qu’un double toucher au même endroit ne termine pas la séance.

À l'arrêt, l'audio en attente est d'abord sauvegardé, puis la fin de la transcription se termine. Si le moteur ne rend plus rien pendant 120 s (`STOP_TIMEOUT_MS`, par exemple un worker mort), le morceau est clos quand même et le texte manquant est laissé au rattrapage : l'arrêt ne peut pas rester bloqué. Un échec passager du moteur en direct est retenté une fois.

Les écritures de l'enregistreur se suivent dans une file. Si le stockage ne répond plus pendant 30 s à l'arrêt (`WRITES_TIMEOUT_MS`, transaction IndexedDB bloquée), l'arrêt est abandonné avec un message et le verrou est rendu, mais les écritures en file restent en route : quand le stockage se débloque, elles aboutissent (écritures tardives, [#25](https://github.com/Alexmacapple/oui-dire/issues/25)). Leur audio, son décompte, la fin du morceau et le journal d'essai sont écrits. Elles ne recréent pas une séance supprimée entre-temps : seule l'écriture initiale d'un enregistrement neuf, ou la première tranche d'un import, crée une séance (`create` de `savePiece` et `saveSlice`), et une reprise dont la séance a été supprimée depuis sa relecture est refusée. Chaque écriture ne remplace que son morceau dans la fiche stockée (`withPiece`), sans le faire régresser (`mergedPiece`) : un morceau que le stockage dit déjà « interrompu » ou « fini » ne redevient pas « en cours », et sur un tel morceau, clos par un autre, un texte stocké plus avancé (rattrapage) est gardé ; l'audio ajouté par l'écriture tardive est alors laissé au rattrapage. Cette règle du texte ne vaut pas pour un morceau « en cours » : l'enregistreur est seul à en écrire le texte (le rattrapage saute ces morceaux), et son `transcribedSeconds` peut reculer d'environ 0,5 s quand un énoncé s'ouvre avec son pré-roll ; il est écrit tel quel, pour que le rattrapage ne reparte pas trop loin. La fiche finale de l'arrêt, même tardive, l'emporte sur un morceau marqué « interrompu » à la réouverture : elle porte la transcription de l'arrêt, sauf si le texte stocké est plus avancé. Un morceau dont l'audio a été supprimé (`audioDeleted`, porté par chaque morceau) le reste, en direct comme pour une écriture tardive : la tranche n'est pas écrite (`saveSlice` rend `"audio-deleted"`), `audioDeleted` n'est pas remis à faux ni le nombre de tranches changé, mais la fiche passe. Une reprise après la suppression de l'audio enregistre normalement le sien, dans un morceau neuf. Pendant un enregistrement, la séance ou son audio ne peuvent être supprimés ailleurs que dans un navigateur sans Web Locks : avec Web Locks, les boutons de suppression sont grisés tant qu'un onglet tient le verrou d'enregistrement (`recordingInProgress`). L'import, lui, ne tient pas ce verrou : sa séance ou son audio peuvent être supprimés pendant l'import dans tout navigateur. En direct, ces deux suppressions faites ailleurs arrêtent l'enregistrement comme une coupure : le morceau est clos « interrompu », verrou, micro et écran rendus, sans rien recréer ni réécrire. Si l'arrêt était déjà demandé, la fiche stockée finit « terminée » (`done`) : seule la vue de l'enregistreur est dite interrompue (`interrupted`), pour que l'app n'annonce pas une séance terminée et sauvegardée. La séance supprimée (`saveSlice` ou `savePiece` rendent `"session-gone"`) affiche « La séance a été supprimée ailleurs (autre onglet ou fenêtre de l'app) : l'enregistrement est arrêté. » (`SESSION_DELETED`) et renvoie à l'accueil. L'audio supprimé affiche « L'audio de cette séance a été supprimé ailleurs (autre onglet ou fenêtre de l'app) : l'enregistrement est arrêté. » (`AUDIO_DELETED`) et renvoie à la séance. L'audio supprimé est su par la tranche jetée, ou, s'il l'est après la dernière tranche de l'arrêt (pendant l'attente du moteur), par la fiche finale : `savePiece` écrit la fiche et rend alors aussi `"audio-deleted"` ([#26](https://github.com/Alexmacapple/oui-dire/issues/26)), sans quoi l'arrêt affirmerait l'audio sauvegardé et le texte manquant rattrapable. La fiche initiale d'une reprise porte un morceau neuf, qui garde son audio : elle n'est pas concernée. La vue de l'enregistreur l'indique (`deleted`) ; ce message n'est remplacé ni par un échec de sauvegarde antérieur ni par le moteur muet, et l'arrêt n'est alors pas en échec. Quand du texte restait à rattraper (moteur muet à l'arrêt, ou direct arrêté sur un énoncé en échec), l'audio supprimé ne permet plus de le rattraper : le message de l'audio supprimé est alors suivi de « Le texte de la fin n'a pas pu être transcrit. » (`TEXT_LOST`, [#26](https://github.com/Alexmacapple/oui-dire/issues/26)). La décision de fin d'arrêt de `main.ts` (message, page, séance terminée ou non) est la fonction `stopOutcome` de `src/recorder.ts`. Après la clôture, une écriture tardive reste silencieuse. Un import dont la séance est supprimée s'arrête à la tranche suivante et le dit, sans ouvrir de séance (`IMPORT_DELETED`). De même, un import dont l'audio de la séance est supprimé s'arrête à la tranche suivante, jetée (`"audio-deleted"`), et le dit (`IMPORT_AUDIO_DELETED`, [#26](https://github.com/Alexmacapple/oui-dire/issues/26)) : la séance n'est pas ouverte, puisqu'il n'y a plus rien à transcrire ; l'écran affiché reste en place avec l'alerte ; si c'est l'accueil, d'où part l'import, sa liste est relue pour montrer la séance restante, sans audio, que l'on peut supprimer. Ces règles sont vérifiées sur le vrai `src/store.ts` avec un faux IndexedDB (`tests/unit/stockage-idb.test.ts`) et sur l'enregistreur avec un stockage en mémoire (`tests/unit/ecritures-tardives.test.ts`), pas dans un navigateur.

## Coupure, reprise et rattrapage

Si l'onglet qui enregistre est fermé, rechargé ou tué, le morceau reste « en cours » dans le stockage. À la réouverture, un morceau « en cours » alors que personne ne tient le verrou d'enregistrement est marqué « interrompu » (`src/catchup.ts`). L'audio sauvegardé mais pas encore transcrit est alors transcrit (le rattrapage), puis la séance propose « Reprendre l'enregistrement » : la reprise ajoute un morceau à la même séance, et le texte enchaîne les morceaux avec un repère « Coupure de … à … ». Une séance terminée ne se reprend pas. L'accueil propose aussi cette reprise en un geste, dans un bloc au-dessus de la liste, pour la dernière séance active si elle a été coupée il y a au plus 30 min (`RESUME_OFFER_MINUTES`), aux mêmes conditions que dans la séance : moteur prêt et audio entièrement transcrit (`resumeOffer`, `src/sessions.ts`). Le bloc paraît dès l'ouverture de l'accueil, bouton grisé, et dit que la reprise sera proposée une fois l'app prête et la fin de l'audio transcrite : rien ne bouge sous le doigt quand le bouton s'active, et ce moment est annoncé aux lecteurs d'écran. Le délai est revérifié au moment du geste. C'est le cas d'une page rechargée par le système, par exemple quand l'économiseur d'énergie d'Android recrée la fenêtre de l'app installée ([#28](https://github.com/Alexmacapple/oui-dire/issues/28)). La reprise reste un geste de l'utilisateur, jamais automatique : sans geste, les navigateurs peuvent laisser le traitement audio suspendu (politique de lecture automatique), et l'utilisateur doit savoir que l'enregistrement repart.

Le rattrapage traite l'audio par blocs de 300 s au plus (`CATCH_UP_BLOCK_SECONDS`), coupés à l'endroit le plus calme des cinq dernières secondes : seul un bloc est converti pour le moteur à la fois. Le texte est validé dans le stockage au fil des énoncés. Après un échec, il n'y a pas de relance automatique : l'écran de la séance affiche l'échec et le bouton « Réessayer le rattrapage ». L'audio est conservé.

Perte mesurée à la coupure (test « un rechargement brutal… », 10 décembre 2026) : 0,8 s dans WebKit et moins d'une seconde dans Chromium entre ce qui avait été écouté et ce qui est retrouvé, pour un maximum de 5 s par construction (une tranche). Le minuteur étant lu à la seconde entière, la mesure est précise à une seconde près. Elle a été faite une seule fois, par un rechargement de page.

Un reste d'audio non transcrit de moins d'une demi-seconde n'est pas rattrapé : donné au modèle, un reste de 63 ms de silence lui faisait écrire une phrase inventée.

## Import d'un fichier

« Importer un fichier », sur l'accueil, prend un fichier audio ou vidéo du téléphone (`src/import.ts`). Le navigateur en extrait le son, décodé à 16 kHz quand c'est possible, sinon rééchantillonné comme le micro, puis ramené en mono. Il est enregistré par tranches de 30 s comme l'audio d'une séance neuve ; la séance s'ouvre aussitôt et sa transcription suit le chemin du rattrapage (`src/catchup.ts`). La séance obtenue est une séance comme les autres. Si la séance ou son audio est supprimé ailleurs pendant l'enregistrement du son, l'import s'arrête et le dit (voir les écritures tardives plus haut).

Le moteur découpe l'audio en segments d'environ 30 secondes : la barre d'avancement et le texte progressent segment par segment, et le texte est validé dans le stockage au fil de l'eau. Si l'app est fermée en route, la transcription reprend à la réouverture là où elle en était.

Un fichier que le navigateur ne sait pas décoder donne un message qui nomme le fichier et les formats habituels (m4a, mp3, wav, mp4, mov) ; seuls WAV et MP4 sont testés. Non vérifié : la mémoire nécessaire pour décoder un fichier d'une heure sur l'iPhone (le son décodé tient entièrement en mémoire avant d'être enregistré).

## Espace et suppression

L'accueil affiche l'espace occupé par les séances, au total et par séance ; l'écran d'une séance le détaille. L'espace est calculé depuis la fiche (durée d'audio sauvegardée à 32 ko par seconde, plus la fiche elle-même), sans lire l'audio.

Au bas d'une séance, « Supprimer l'audio » garde le texte et rend la réécoute impossible ; « Supprimer la séance » retire tout. Les deux demandent une confirmation. Si une partie de l'audio n'est pas encore transcrite, la confirmation avertit que son texte sera perdu. Pendant un enregistrement, dans cet onglet ou dans un autre, aucune suppression n'est possible.

L'app demande au navigateur un stockage persistant à chaque ouverture. S'il ne l'accorde pas, l'accueil le signale : le navigateur peut alors effacer les séances de lui-même.

Le format de l'audio (PCM 16 bits, 16 kHz, mono, 115 Mo par heure) est justifié par une mesure dans [`adr/0001-format-audio.md`](adr/0001-format-audio.md), reproductible par `node scripts/measure-audio-formats.mjs`.

## Copier et partager

Le texte ne quitte le téléphone que par un geste de l'utilisateur, sur l'écran d'une séance (`src/share.ts`) : « Copier » le met dans le presse-papiers, « Partager le texte » ouvre la feuille de partage du système (Mail, Notes, Messages…). Sans feuille de partage, le texte est copié à la place et l'app le dit. Le texte partagé est le texte brut de la séance, avec un repère `[Coupure de … à …]` entre deux morceaux.

Pour une dictée de moins d’une minute sans passage suspect, l’app propose de copier le texte à l’arrêt. À partir d’une minute, elle rappelle de partager le texte après vérification des éventuels passages signalés. Ce rappel est plus ferme quand le navigateur n’a pas accordé le stockage persistant. Il ne bloque aucune action.

La confirmation de suppression associe une demande à une séance et à une opération. Une réponse devenue obsolète est ignorée. La suppression tient le verrou d’enregistrement pendant la transaction de stockage. Si la vérification échoue, l’application signale le problème et permet de réessayer.

## Hors connexion et installation

Le service worker (`app/sw.js`) met en cache, à son installation, la page, ses scripts, ses ressources et le runtime ONNX. `scripts/build.mjs` y inscrit les empreintes SHA-256 des fichiers et une version tirée de leur contenu.

Quand le modèle est conservé, la page demande au service worker actif de vérifier les adresses présentes dans son cache. Il tente de récupérer les fichiers manquants. Le navigateur vérifie leur empreinte au téléchargement, même pour une requête directe après éviction. Si le cache est illisible, la même vérification s’applique aux fichiers de la version active demandés au réseau. Les fichiers déjà présents ne sont pas relus intégralement.

Chaque installation distingue ses caches par le chemin du site. La vérification ne retarde ni le micro ni l’import. Le témoin du modèle dans `localStorage` est facultatif. Un refus de lecture ou d’écriture de ce témoin n’empêche pas l’usage du modèle chargé.

Si la vérification échoue, si le contrôleur change ou si la réponse tarde plus de trois secondes, la page utilisable indique « Prête. ». Une page d’accueil déjà perdue ne peut pas se réparer sans réseau. Voir les [essais de perte du cache et de reprise](audit-ux/qualite-web-2026-12-13.md).

- À la première installation, il prend la main tout de suite : la page se recharge une fois et devient isolée.
- Une mise à jour installe un nouveau cache, puis attend que plus aucune page ne tourne sur l'ancienne version, c'est-à-dire la fermeture de l'app, avant de prendre la main et de supprimer l'ancien cache. Une page ouverte ne voit donc jamais ses fichiers remplacés en cours de route.
- La version n'est affichée nulle part dans l'app : elle n'existe que dans le nom du cache.

Le modèle n'est pas dans ce cache : l'app le garde elle-même (OPFS, puis Cache API), et une mise à jour de l'app n'y touche pas.

Le manifeste (`app/manifest.webmanifest`) et les icônes (`app/assets/icons/`) permettent l'ajout à l'écran d'accueil. Les icônes PNG sont versionnées ; `node scripts/make-icons.mjs` les refabrique à partir de `icone.svg` quand le dessin change. Sur iPhone, l'app de l'écran d'accueil a un stockage séparé de celui de Safari : elle télécharge le modèle une fois de plus.

Pour les tests, le serveur local tient un journal des requêtes qu'il reçoit (`/__test/journal`) et peut servir `sw.js` sous une autre version (`/__test/version-app?v=...`), pour jouer une mise à jour. Le journal sert de témoin du réseau quand le service worker contrôle la page : ce que le serveur n'a pas reçu n'a pas été demandé. Il ne voit pas les requêtes vers d'autres hôtes.

## Site publié et test de fumée

Chaque push sur `main` publie le site sur <https://alexmacapple.github.io/oui-dire/> par le workflow `.github/workflows/pages.yml` : vérification des types (`npm run check`), tests unitaires (`npm run test:unit`), build, publication de `site/`. Les tests de bout en bout ne tournent pas dans le workflow.

Un seul test sort du poste. Dans un profil mobile neuf, il attend le guide du site publié, choisit le navigateur et vérifie que le bouton d’enregistrement devient actif après le téléchargement du modèle depuis Hugging Face (308 Mo). Le diagnostic transcrit ensuite l’extrait de référence sans second téléchargement. L’essai ne sollicite pas le micro du téléphone. Pour le lancer séparément, utiliser la commande suivante.

```bash
npm run test:en-ligne
```

## Page de diagnostic

`diagnostic.html` (<https://alexmacapple.github.io/oui-dire/diagnostic.html>) affiche l'état du moteur sur l'appareil (isolation cross-origin, fils utilisés et demandés, cœurs annoncés) et mesure le temps de transcription d'un extrait français de 10,5 s embarqué dans l'app. Un bouton copie les résultats, à coller dans un ticket. On y accède aussi depuis les réglages de l'app.

La section « Essai en arrière-plan » permet de choisir le journal d’essai d’une séance et propose d’abord celle dont l’enregistrement est le plus récent ([#20](https://github.com/Alexmacapple/oui-dire/issues/20), protocole `docs/protocoles/arriere-plan-telephone.md`). Pendant chaque morceau, l'enregistreur (`src/recorder.ts`) note avec leur heure :

- les passages à l'arrière-plan et les retours (`visibilitychange`) ;
- la page gelée ou relancée (`freeze`, `resume`) ;
- le micro muet, revenu ou coupé, et l'arrêt de l'audio ;
- l'entrée dans l'arrêt (`stop`), avant le rattrapage de l'arrêt ;
- chaque écriture réussie de la fiche (tranche d'audio, texte seul, fiche finale), avec l'audio et le texte alors gardés et le nombre d'énoncés.

Pendant la capture, `LiveSession` garde la source du micro jusqu’à l’arrêt, y compris pendant une suspension prolongée du contexte audio. Le retour à l’état `running` ne suffit pas à prouver la reprise. Si le contexte tourne sans livrer de paquets depuis plus de trois secondes, la page visible tente une seule reconnexion par interruption. Elle réutilise la piste active, sans nouvelle demande de micro et sans arrêter la copie. Si le navigateur signale une piste muette, elle attend son retour. Le test de continuité vérifie que la durée du direct sauvegardé progresse.

Le journal attribue une écriture à l’absence si elle a commencé après le départ et a été validée au plus tard au retour. Quand l’heure de validation manque, le rapport signale l’estimation fondée sur le début de l’écriture. La tranche clôturée au départ sert de référence pour calculer le nouvel audio sauvegardé.

Après cinq secondes consécutives de zéros exacts, le repère `silence` déclenche une alerte sans interrompre la prise. Le premier signal non nul la lève et produit le repère `signal`. Si le seuil et la reprise se situent dans le même paquet, les deux repères sont conservés sans faire clignoter l’alerte. Pour retrouver le début du silence à l’écoute, `since` inclut les résidus trop faibles pour survivre à la conversion en PCM 16 bits. Ces résidus seuls ne déclenchent aucune alerte. Si la piste signale directement une coupure, le passage entre `mute` et `unmute` est également proposé à la réécoute. Les intervalles qui se chevauchent sont regroupés. Si les paquets cessent d’arriver, `stalled` conserve le moment du dernier paquet et `flow` marque la reprise. Pour la réécoute, `src/review.ts` estime la position dans le direct à partir des échantillons reçus et la position dans la copie à partir du temps écoulé depuis le démarrage de la capture. Sans mesure plus précise, la période d’absence suspecte reste indiquée en entier. Les pistes peuvent se décaler si la copie a elle aussi été suspendue.

Chaque entrée porte aussi l'audio déjà reçu du micro : la parole est datée par l'audio, pas par l'horloge depuis la création du morceau (avant l'ouverture du micro). Entre deux entrées où l'horloge et l'audio reçu divergent de plus d'une seconde (capture suspendue sans événement, ou audio livré d'un coup au réveil), la parole n'est pas datée par interpolation. Depuis la version 3 du journal ([#27](https://github.com/Alexmacapple/oui-dire/issues/27)), chaque entrée porte aussi l'audio reçu jusque-là en suites d'échantillons exactement nuls d'au moins 3 s (`muted`, `MUTED_RUN_SECONDS`), compté dans la boucle du paquet reçu du micro, sans copie : Android rend le micro muet à une app passée à l'arrière-plan en livrant des zéros, si bien que l'audio reçu avance et que rien ne manque à l'horloge. Le seuil dépasse les pauses entre phrases (1,8 s de zéros mesurées au premier plan avec une entrée numérique sans bruit) et reste bien en deçà du silence imposé mesuré sur émulateur : pendant l'essai B1 rejoué avec cette version (Chrome 133, Android 16, 11 décembre 2026), la page a reçu 24,6 s de zéros exacts, pour 24,8 s entre « silencing » et « unsilencing » dans le journal système. Android coupe le micro 5 s après le départ : une absence de moins de 8 s environ ne peut donc pas être signalée. C'est un indice, pas une preuve : une entrée sans aucun bruit ou le traitement du navigateur (annulation d'écho, réduction de bruit) en produisent aussi. L'entrée d'une écriture est mise dans la copie écrite : le stockage la garde si et seulement si l'écriture réussit. Elle porte l'heure du départ de l'écriture (`t`) et, une fois l'écriture réussie, celle de sa réussite (`committed`), stockée par l'écriture suivante : les délais parole -> texte sauvegardé courent jusqu'à la réussite quand elle est connue. Le repère « début » part avec l'écriture initiale, si bien qu'un morceau arrêté par le système avant sa première tranche garde son journal. Une écriture qui réussit après la clôture du morceau (stockage débloqué après l'abandon de l'arrêt) est notée ; aucun repère n'est noté après le départ de la dernière écriture de l'arrêt. Le départ à l'arrière-plan lance une écriture de la fiche, avec le texte acquis à cet instant, tentée aussitôt mais placée après les écritures déjà en route (une écriture parallèle pourrait remettre une fiche plus ancienne), pour qu'un arrêt de l'app par le système laisse sa trace. Cette écriture est marquée (`departure`) : elle prouve que le départ est stocké, pas que la capture a continué.

Le journal est stocké dans la fiche du morceau (`trace`, 5 000 entrées au plus : les repères ordinaires s'arrêtent trois places avant, gardées pour l'entrée de l'écriture en route, le repère « journal plein » qui signale la troncature, et le repère d'arrêt ; une entrée déjà notée n'est jamais effacée, et une fois le journal plein, les écritures suivantes ne sont plus notées ; « journal plein » part avec l'écriture refusée, même la dernière de l'arrêt), jamais envoyé, et ne contient ni audio ni texte. `src/trace.ts` le résume par absence : durée jusqu'au retour, jusqu'à l'arrêt s'il vient avant, sinon inconnue (un minimum, l'app a pu être arrêtée par le système) ; audio non capté ; départ écrit ou non ; écritures et audio sauvegardés pendant l'absence, hors écriture du départ ; énoncés transcrits après le départ et sauvegardés avant le retour (jusqu'à l'arrêt : produits avant lui et écrits par lui) ; retard du texte au retour. Suivent les délais parole -> texte sauvegardé au premier plan et à l'arrière-plan, les énoncés transcrits en direct mais écrits seulement à l'arrêt, ceux du rattrapage de l'arrêt (ni l'un ni l'autre n'a de délai) et les énoncés non datés. Ce qui est écrit après le repère d'arrêt ne compte ni comme écriture de l'absence ni comme délai, et l'audio non capté du morceau s'arrête à ce repère. Le repère « start » porte la version du journal (`TRACE_VERSION`) : un journal sans version, tenu par la première livraison, est signalé comme tel ; un journal antérieur à la version 3 est signalé comme ne mesurant pas l'audio muet. Le rapport donne l'audio muet du morceau, de chaque absence (avec la réserve « capture non prouvée » dès qu'il n'est pas nul) et du premier plan, à part. Un morceau « interrompu » sans repère d'arrêt a été clos à la réouverture, l'app ayant été arrêtée par le système : le rapport le dit. Par défaut, le diagnostic montre et copie des temps relatifs à la création du morceau. Seule l’option de détail ajoute la date, l’heure, l’agent utilisateur et les données brutes avec les fins d’énoncés. Changer de séance rétablit le format abrégé. La page de diagnostic présélectionne la séance dont un morceau a le journal le plus récent, et titre chaque morceau par son rang dans la séance, en signalant ceux qui n'ont pas de journal. Elle lit le stockage sans retarder l'affichage de l'environnement ni le chargement du moteur, sans rien y écrire (une séance à migrer n'est pas réécrite), et dit au bout de 10 s que le stockage ne répond pas encore ; le bouton de copie du journal reste inactif tant que la lecture n'est pas finie, et le libellé « copié » d'un bouton revient à l'état initial quand son champ change. Le dernier morceau, s'il est « en cours » pendant qu'un onglet tient le verrou d'enregistrement, est dit en cours ailleurs (le verrou ne dit pas quelle séance ; un morceau plus ancien resté en cours a été arrêté) ; un journal illisible est signalé sans empêcher de lire les autres morceaux.

## Développer

```bash
npm run build        # site/ : la page, le TypeScript compilé, ONNX Runtime Web
npm run fetch-model  # models/ : miroir local du modèle, vérifié par sha256
npm run serve        # les deux origines ci-dessus
```

Paramètres d'adresse (`src/config.ts`) :

- **Poste de développement seulement** (`localhost` et `127.0.0.1`) : l'app lit le modèle dans le miroir local ; `?models=hub` force Hugging Face. Ailleurs, le modèle vient toujours de Hugging Face et `?models=local` est ignoré.
- **Poste de développement seulement** : l'app pose le moteur chargé dans `globalThis.ouiDire.speech` ; les tests s'en servent pour le ralentir et fabriquer un arriéré de transcription. Sur le site publié, cet objet n'existe pas.
- **Poste de développement seulement** : le guide d'installation (issue #17, `src/install.ts`) est coupé par défaut, pour que les tests ouvrent l'app comme avant ; `?installation=1` l'allume (`tests/e2e/installation.spec.ts`). Sur le site publié, il est toujours actif et aucun paramètre ne le coupe.
- `?threads=N` force le nombre de fils demandés, borné entre 1 et le nombre de cœurs annoncés (4 si le navigateur ne le dit pas). Par défaut : la moitié des cœurs, quatre au plus. Sans isolation cross-origin, le moteur n'utilise qu'un fil.
- `?locuteurs=1` et `?locuteurs=0` : voir la section suivante. Ce paramètre reste accepté sur le site publié.

## Locuteurs, derrière un drapeau

L'identification de qui parle est livrée masquée : sans le drapeau, rien dans l'interface n'en parle. `?locuteurs=1` l'allume sur l'appareil, durablement (le drapeau est gardé dans `localStorage`), même pour les ouvertures suivantes sans paramètre ; `?locuteurs=0` l'éteint. La décision de l'activer pour tous revient au protocole [`protocoles/locuteurs-iphone.md`](protocoles/locuteurs-iphone.md) (ticket [#16](https://github.com/Alexmacapple/oui-dire/issues/16)).

Drapeau allumé, l'écran d'une séance propose « Identifier les locuteurs », désactivé par défaut. L'app télécharge alors le modèle de voix WeSpeaker (27 Mo, épinglé par taille et sha256 dans `app/assets/voice-model.json`), calcule une empreinte de la voix de chaque énoncé à partir de l'audio gardé (`src/speakers.ts`), regroupe les empreintes proches (`src/engine/speakers.ts`, repris d'Earshot) et inscrit un numéro de locuteur sur chaque énoncé. Le texte est alors découpé en « Locuteur 1 », « Locuteur 2 », que l'on renomme ; le nom vaut pour l'écran, la copie et le partage.

Un énoncé est attribué en entier à une voix. Les seuils de ressemblance sont ceux d'Earshot, non remesurés en français. Sur l'extrait de test à deux voix, l'app trouve trois locuteurs.

## Premier lancement et pannes

Quand le modèle manque, l’app indique la taille à télécharger (308 Mo pour le modèle complet), conseille le Wi-Fi et montre la progression. Si un repère local ou des séances attestent une utilisation antérieure, elle signale l’effacement. Si tout a été effacé, elle affiche le premier lancement.

Après une panne, « Réessayer le téléchargement » apparaît dans l’alerte. Au premier lancement, le clic conserve le choix du navigateur dans l’entrée d’historique le temps du rechargement. L’app consomme ce choix avant de relancer le téléchargement, même si aucun fichier n’a été reçu. Les autres onglets gardent leur fonctionnement habituel.

Les pannes ont chacune leur message : micro refusé (avec le chemin pour l'autoriser dans Safari), micro absent ou occupé, micro muet ou coupé, plus de place pendant un enregistrement, sauvegarde refusée, modèle téléchargé mais impossible à conserver, téléchargement interrompu (avec un bouton pour réessayer), rattrapage en échec (avec « Réessayer le rattrapage »).

La page « À propos », depuis les réglages, porte les mentions de licence et l'engagement que rien ne quitte le téléphone.
