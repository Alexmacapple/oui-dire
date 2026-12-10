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
- `http://127.0.0.1:8792/oui-dire/` sans ces en-têtes, comme GitHub Pages : un seul fil.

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
