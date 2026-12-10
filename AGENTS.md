# AGENTS.md : Ouï-dire

Consignes pour tout agent (Claude Code, Codex…) qui travaille dans ce dépôt. Répondre et documenter en français, avec accents ; le code et les identifiants restent en anglais.

## Le projet

Ouï-dire est une web app installable sur téléphone, à ajouter à l'écran d'accueil. Elle transcrit la parole en texte directement sur l'appareil, sans serveur et hors connexion après la première ouverture.

- **Cas directeur** : enregistrer une réunion longue, téléphone posé sur la table, écran allumé.
- **Autres usages** : dictée courte, import d'un fichier audio ou vidéo.
- **Appareil de référence** : iPhone 12 Pro Max, Safari. Android est visé en principe mais n'a pas été testé.

## Base technique

- **Moteur** : Earshot (Robert Wittams, licence Apache-2.0), qui fait tourner Cohere Transcribe 2 Nano (450M paramètres, quantifié en 4 bits, ONNX) avec ONNX Runtime Web.
  - Conserver la licence et l'attribution d'Earshot et du modèle.
  - Le modèle WeSpeaker des étiquettes de locuteurs est sous CC BY 4.0 : afficher son attribution.
- **Moteur CPU (WebAssembly) imposé.** Sur l'iPhone 12 Pro Max, le moteur GPU (WebGPU) a planté après le chargement du modèle ; le moteur CPU fonctionne. Ne pas réactiver WebGPU sans test sur l'appareil réel.
- **Modèle** : téléchargé depuis Hugging Face (`rjwittams/cohere-transcribe-2-nano-onnx-q4`), environ 308 Mo en moteur CPU. Ses fichiers dépassent la limite de 100 Mo de GitHub : ne jamais les versionner dans ce dépôt.
- **Hébergement** : GitHub Pages.
  - Le moteur demande l'isolation cross-origin (en-têtes COOP et COEP), que GitHub Pages n'envoie pas. Elle est obtenue par `coi-serviceworker`, combiné au service worker hors connexion de l'app.
  - Safari ne reconnaît pas `COEP: credentialless` : utiliser `require-corp`.

## Décisions de périmètre (première version)

1. Enregistrement dans l'app, écran maintenu allumé (Screen Wake Lock). Le verrouillage, le changement d'app et les appels ne sont pas contournés.
2. Sauvegarde au fil de l'eau de l'audio et du texte. Après une coupure, on reprend l'enregistrement dans la même séance.
3. Étiquettes de locuteurs en option, désactivées par défaut, livrées seulement si elles tiennent en mémoire sur l'iPhone de référence.
4. Sortie : copier le texte et le partager par la feuille de partage du système. Pas d'export de fichier, pas de compte rendu automatique.
5. Conservation : le texte est toujours gardé ; l'audio l'est jusqu'à suppression manuelle, avec l'espace occupé affiché. En fin de réunion, rappeler de partager le texte.
6. 100 % téléphone : aucun appel réseau autre que le téléchargement du modèle et des ressources. L'audio et le texte ne quittent jamais l'appareil.
7. Hors périmètre de la première version : bascule vers un serveur Mac (prévue en deuxième version), exports Markdown, Word ou SRT, contournement du multitâche iOS.

## Interface

- Concevoir et construire l'interface avec le skill `impeccable` : style propre et sobre, pensé pour un téléphone posé en réunion, grand bouton d'enregistrement. Pas de DSFR.
- Auditer l'interface rendue avec le skill `ux-checklist` et sa liste `references/anti-patterns-ux.md`, sur des captures réelles. Ce skill audite, il ne conçoit pas.
- Interface en français, langue de transcription réglée sur le français par défaut.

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

Un seul contexte : `GLOSSARY.md` et `docs/adr/` à la racine. Voir `docs/agents/domain.md`.

### Chaîne de travail

`cuisine-moi` (décisions), `to-spec` (spec), `to-tickets` (tickets), `implement-spec` (code), avec `impeccable` pour l'interface et `ux-checklist` pour l'audit.
