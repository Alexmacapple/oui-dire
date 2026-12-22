# AGENTS.md : Ouï-dire

Consignes pour tout agent (Claude Code, Codex…) qui travaille dans ce dépôt. Répondre et documenter en français, avec accents ; le code et les identifiants restent en anglais.

## Le projet

Ouï-dire est une web app installable sur téléphone, à ajouter à l'écran d'accueil. Elle transcrit la parole en texte directement sur l'appareil, sans serveur et hors connexion après la première ouverture.

- **Cas directeur** : enregistrer une réunion longue, téléphone posé sur la table, écran allumé.
- **Autres usages** : dictée courte, import d'un fichier audio ou vidéo.
- **Appareil de référence** — iPhone 12 Pro Max, Safari et app installée. Les essais Android de la web app ont été réalisés sur émulateur.

## État

- La première version a été livrée le 10 décembre 2026. Voir le [bilan initial](docs/bilan-v1.md) et le [journal des changements](CHANGELOG.md).
- Le [suivi des issues et des essais](docs/suivi.md) recense 23 issues fermées et 5 ouvertes au 13 décembre 2026. Vérifier les états dans GitHub avant de les modifier.
- Trois tickets `ready-for-human` sont réservés aux essais humains. Ne pas traiter [#15](https://github.com/Alexmacapple/oui-dire/issues/15) (réunion d’une heure), [#16](https://github.com/Alexmacapple/oui-dire/issues/16) (locuteurs) et [#18](https://github.com/Alexmacapple/oui-dire/issues/18) (installation guidée).
- Les deux autres tickets ouverts portent sur la [qualification du direct en arrière-plan](https://github.com/Alexmacapple/oui-dire/issues/20) et le [rechargement de l’app installée par Chrome](https://github.com/Alexmacapple/oui-dire/issues/28). Distinguer capture du micro, copie de secours et texte sauvegardé avant le retour. Voir le [protocole](docs/protocoles/arriere-plan-telephone.md).
- **Fonctionnement technique** (code, stockage, tests, paramètres de développement) : [`docs/fonctionnement.md`](docs/fonctionnement.md). Le `README.md` s'adresse aux utilisateurs.

## Base technique

- **Moteur** : Earshot (Robert Wittams, licence Apache-2.0), qui fait tourner Cohere Transcribe 2 Nano (450M paramètres, quantifié en 4 bits, ONNX) avec ONNX Runtime Web.
  - Source : le dépôt [`rjwittams/earshot`](https://github.com/rjwittams/earshot), épinglé au commit `1fae56383b5d5eb9ac553cd78278004aaefd6445`.
  - Son dossier `.claude/` s'inspecte en mode zero-trust ; n'en reprendre aucun réglage ni hook.
  - Conserver la licence et l'attribution d'Earshot et du modèle.
  - Le modèle WeSpeaker des étiquettes de locuteurs est sous CC BY 4.0 : afficher son attribution.
- **Moteur CPU (WebAssembly) imposé.** Sur l'iPhone 12 Pro Max, le moteur GPU (WebGPU) a planté après le chargement du modèle ; le moteur CPU fonctionne. Ne pas réactiver WebGPU sans test sur l'appareil réel. Embarquer la variante WebAssembly seule d'ONNX Runtime Web, servie depuis le site, jamais depuis un CDN.
- **Modèle** : téléchargé depuis Hugging Face (`rjwittams/cohere-transcribe-2-nano-onnx-q4`), 307,8 Mo en moteur CPU, avec contrôle de taille et de sha256 contre le manifeste. Ses fichiers dépassent la limite de 100 Mo de GitHub : ne jamais les versionner dans ce dépôt.
- **Hébergement** : GitHub Pages, publié par un workflow GitHub Actions qui construit le TypeScript à chaque push sur `main`. Aucun fichier compilé n'est versionné.
  - L'isolation cross-origin (COOP et COEP) est une **optimisation** : elle permet plusieurs fils. L'app doit fonctionner aussi sans elle, à un seul fil.
  - GitHub Pages n'envoie pas ces en-têtes : un service worker les ajoute, à la manière de `coi-serviceworker`, avec `require-corp`. Safari ne reconnaît pas `credentialless`.

## Décisions de périmètre (première version)

1. Enregistrement dans l'app, écran maintenu allumé (Screen Wake Lock). Le verrouillage, le changement d'app et les appels ne sont pas contournés.
2. Sauvegarde toutes les 5 secondes, par tranches indépendantes. Après une coupure, l'arriéré non transcrit est rattrapé, puis on reprend l'enregistrement dans la même séance. Seule une séance interrompue se reprend ; aucune suppression pendant un enregistrement ; un seul contexte enregistre à la fois (Web Locks). Les séances stockées portent une version de schéma et migrent sans perte.
3. Étiquettes de locuteurs en option, désactivées par défaut. Le code est livré masqué derrière un drapeau, et activé seulement après une mesure sur l'iPhone de référence (ticket humain).
4. Sortie : copier le texte et le partager par la feuille de partage du système. Pas d'export de fichier, pas de compte rendu automatique.
5. Conservation : le texte est toujours gardé ; l'audio l'est jusqu'à suppression manuelle, avec l'espace occupé affiché. En fin de réunion, rappeler de partager le texte.
6. 100 % téléphone : aucun appel réseau autre que le téléchargement du modèle et des ressources. L'audio et le texte ne quittent jamais l'appareil.
7. Hors périmètre de la première version : bascule vers un serveur Mac (prévue en deuxième version), exports Markdown, Word ou SRT, contournement du multitâche iOS.

## Interface

- Concevoir et construire l'interface avec le skill `impeccable` : style propre et sobre, pensé pour un téléphone posé en réunion, grand bouton d'enregistrement. Pas de DSFR.
- Auditer l'interface rendue avec le skill `ux-checklist` et sa liste `references/anti-patterns-ux.md`, sur des captures réelles. Ce skill audite, il ne conçoit pas.
- Interface en français, langue de transcription réglée sur le français par défaut.

## Tests

- Playwright, en local sur le Mac, dans WebKit (proche de Safari) et Chromium (proche d'Android), par une commande unique (`npm test`) documentée dans le README et dans `docs/fonctionnement.md`.
- Le workflow Pages (`.github/workflows/pages.yml`) lance la vérification des types et les tests unitaires avant chaque publication ; les tests de bout en bout ne tournent qu'en local.
- Serveur de test qui sert l'app avec et sans en-têtes COOP et COEP.
- Modèle servi depuis un miroir local ; un seul test de fumée vise le site en ligne.
- Micro remplacé par des fichiers audio de référence (technique du faux micro d'Earshot) ; taux d'erreur sur les mots (WER) inférieur ou égal à 15 %.
- La définition de « terminé » de la première version est dans la spec, issue #1.

## Commentaires dans le code

Ne pas ajouter d'historique, d'audit, de relecture ni de numéro de ticket dans les commentaires : les mettre dans le commit ou l'issue. Ne supprimer aucune explication existante sans l'avoir d'abord déplacée dans la documentation.

## Preuves exigées

- Ne déclarer une fonction faite qu'avec sa preuve : test automatisé qui passe, ou mesure sur téléphone réel nommée (appareil, version d'iOS, durée, résultat).
- Un test sur Mac ou dans un simulateur ne prouve pas le comportement sur iPhone. Les tickets qui dépendent de l'appareil portent l'étiquette `ready-for-human`.
- À mesurer sur l'iPhone de référence avant toute promesse : vitesse de transcription, tenue sur une heure, chauffe et batterie, Screen Wake Lock, isolation cross-origin (`crossOriginIsolated`) et nombre de cœurs.

## Git

- Remote SSH uniquement (`git@github.com:Alexmacapple/oui-dire.git`). Tester `ssh -o BatchMode=yes -T git@github.com` avant tout push.
- Commits en français, forme nominale, première ligne de 50 caractères au plus. Aucune ligne d'attribution d'agent.

## Agent skills

### Issue tracker

Issues GitHub de `Alexmacapple/oui-dire`, via la CLI `gh`. Voir `docs/agents/issue-tracker.md`.

### Triage labels

Les cinq étiquettes canoniques (`needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix`). Voir `docs/agents/triage-labels.md`.

### Domain docs

Un seul contexte : `GLOSSARY.md` à la racine et les décisions dans `docs/adr/`. Voir `docs/agents/domain.md`.

### Chaîne de travail

`cuisine-moi` (décisions), `to-spec` (spec), `to-tickets` (tickets), `implement-spec` (code), avec `impeccable` pour l'interface et `ux-checklist` pour l'audit.

Ces skills sont ceux de l'espace de travail `~/Claude` : lancer l'agent depuis `~/Claude` pour y avoir accès. À défaut, lire directement leur `SKILL.md` dans `~/Claude/.claude/skills/<nom>/`.
