# Ouï-dire

Repartir d'une réunion avec le texte de ce qui s'est dit, sans prendre de notes, et sans confier sa voix ni ses propos à un service en ligne.

**[Guide d'utilisation](docs/guide.md)** · [Journal des changements](CHANGELOG.md) · Site : <https://alexmacapple.github.io/oui-dire/>

<p>
  <img src="docs/images/enregistrement-en-cours.png" width="240" alt="Écran d’enregistrement avec le bandeau rouge « Enregistrement en cours », le minuteur, le texte transcrit et le bouton « Arrêter ».">
  <img src="docs/images/seance-terminee.png" width="240" alt="Écran d'une séance terminée : date, début, durée et langue, boutons « Partager le texte » et « Copier », lecteur audio et texte de la réunion.">
</p>

## Pourquoi

Prendre des notes en réunion, c'est écouter à moitié. Les services de transcription envoient l'audio sur leurs serveurs : la voix des participants et le contenu des échanges partent ailleurs.

Ouï-dire transcrit la parole directement sur le téléphone, dans le navigateur.

- **Tout reste sur le téléphone** : l'audio et le texte ne quittent jamais l'appareil, sauf le texte que vous partagez.
- **Hors connexion** après un premier téléchargement de 308 Mo.
- **Aucun compte**, aucun serveur, aucune télémétrie.

Pour qui assiste à des réunions et veut en garder le texte, avec un iPhone posé sur la table. La première version a été conçue pour l'usage d'Alex, sur un iPhone 12 Pro Max.

Ce que ça fait : enregistrer une réunion, dicter, importer un fichier audio ou vidéo, copier ou partager le texte, réécouter l'audio, reprendre après une coupure. Le mode d'emploi est dans le [guide](docs/guide.md).

## Installer

Ouvrir l'adresse sur le téléphone : l'app montre d'abord comment l'ajouter à l'écran d'accueil, avant tout téléchargement.

- **iPhone** : ouvrir le site dans Safari, Partager, « Sur l'écran d'accueil », Ajouter.
- **Android** : ouvrir le site dans Chrome, toucher « Installer Ouï-dire », ou menu ⋮, « Installer l'application ». Non testé sur un vrai téléphone ([#18](https://github.com/Alexmacapple/oui-dire/issues/18)).

Ouvrir ensuite l’app depuis son icône, en Wi-Fi pour le premier téléchargement (308 Mo). Si le modèle est effacé, il faudra le télécharger à nouveau. Sur iPhone, l’app installée et Safari conservent leurs séances séparément.

**Si vous devez changer d’app sur iPhone**, testez d’abord la [copie de secours dans Safari](docs/guide.md#changer-dapp-sur-iphone). Elle peut conserver la parole si le traitement en direct se fige. Pour une réunion importante, gardez Ouï-dire au premier plan.

**Sur Android**, essayez l’écran partagé si vous devez consulter une autre application. Gardez Chrome visible. Quand Android rend le micro muet, le direct et la copie peuvent tous les deux perdre la parole.

Pour terminer la prise, touchez **Arrêter**, puis **Oui, arrêter**. Le bouton **Continuer** permet de poursuivre la séance sans coupure.

Après l’arrêt, utilisez **Passages à vérifier** pour écouter les moments signalés sur chaque piste disponible. [Comment vérifier une prise](docs/guide.md#vérifier-une-prise).

## État et limites

La web app est publiée. Le [suivi des essais et des issues](docs/suivi.md) complète le [bilan de la première version](docs/bilan-v1.md).

- **iPhone.** Après plusieurs changements d’app, la prise de cinq minutes a été retrouvée après rattrapage. Lors d’un autre essai, les paroles absentes du texte original étaient audibles sur la copie de secours. La transcription pendant l’absence reste à vérifier ([#20](https://github.com/Alexmacapple/oui-dire/issues/20)).
- **Réunions longues.** Les relevés sur une heure restent à compléter ([#15](https://github.com/Alexmacapple/oui-dire/issues/15)). L’identification des locuteurs reste masquée en attendant les mesures sur iPhone ([#16](https://github.com/Alexmacapple/oui-dire/issues/16)).
- **Android.** Sur émulateur, l’économiseur d’énergie a interrompu une prise dans l’app installée ([#28](https://github.com/Alexmacapple/oui-dire/issues/28)). L’installation guidée reste à vérifier sur les deux plateformes ([#18](https://github.com/Alexmacapple/oui-dire/issues/18)).
- **Confidentialité** : le site est publié sous `alexmacapple.github.io`, adresse partagée avec d'autres sites du même compte, qui pourraient lire les données d'Ouï-dire dans le navigateur. Une adresse dédiée est prévue.

## Pour contribuer ou tester

Fonctionnement technique, code et tests : [`docs/fonctionnement.md`](docs/fonctionnement.md). Consignes pour les agents : [`AGENTS.md`](AGENTS.md). Prérequis : Node.js 26.

```bash
npm ci --ignore-scripts
npx playwright install chromium webkit
npm test                # suite complète, en local
npm run test:en-ligne   # test de fumée contre le site publié
```

## Licences et crédits

Ouï-dire est sous licence Apache-2.0 (`LICENSE`). Le détail des reprises et des attributions est dans `NOTICE` : Earshot (Robert Wittams), Cohere Transcribe 2 Nano (Cohere), ONNX Runtime Web (Microsoft), et les extraits FLEURS (Google, CC BY 4.0) des tests.

Idée de départ : [l'article de Simon Willison du 7 décembre 2026](https://simonwillison.net/2026/Dec/7/transcribe-2/).
