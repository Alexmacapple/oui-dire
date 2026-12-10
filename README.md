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

## Licences et crédits

Ouï-dire est sous licence Apache-2.0 (`LICENSE`). Le détail des reprises et des attributions est dans `NOTICE` : Earshot (Robert Wittams), Cohere Transcribe 2 Nano (Cohere), ONNX Runtime Web (Microsoft), et les extraits FLEURS (Google, CC BY 4.0) des tests.

Idée de départ : [l'article de Simon Willison du 7 décembre 2026](https://simonwillison.net/2026/Dec/7/transcribe-2/).
