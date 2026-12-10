# Validation avant le mode goal : Fable et ShipGuard

Date : 10 décembre 2026. Objet : AGENTS.md, spec #1, tickets #2 à #15.

## Verdict

**Prêt avec corrections.** Le découpage et la couverture sont sains. Quatre points bloqueraient un agent autonome ou lui feraient trancher une décision à la place d'Alex.

- Relecture indépendante : Fable, en lecture seule, avec vérifications par `curl` et lecture de code ; aucun test navigateur.
- Audit de logique : ShipGuard `sg-logic-audit`, mode raisonné, sans code ; rapport dans `logic-report.md`.

## Faits vérifiés

- **CORS Hugging Face compatible avec `require-corp`.** Vérifié par Fable avec `curl` et `Origin: https://alexmacapple.github.io` : `access-control-allow-origin` renvoie l'origine, puis `*` sur le CDN.
- **Taille du modèle** : 307,8 Mo en moteur CPU (Fable).
- **GitHub Pages pas encore activé** sur `oui-dire` (Fable, API `pages` : 404).
- **Dépôt source d'Earshot public** : `github.com/rjwittams/earshot`, avec `LICENSE`, `src/`, `tests/` et un dossier `.claude/` à inspecter avant tout usage (vérifié par `gh`).

## Convergence des deux relectures

L'audio sauvegardé mais pas encore transcrit au moment d'une coupure n'a aucun traitement prévu. C'est le constat M4 de Fable et logic-001 de ShipGuard. Avec la suppression de l'audio (logic-002), cette partie peut être perdue définitivement.

## Bloquants (Fable)

- **B1** : des tickets humains (#5, #15) et la mesure de #13 sont sur le chemin de l'agent.
- **B2** : aucun critère d'arrêt global ni commande de test définis.
- **B3** : le mode de publication sur Pages n'est pas tranché (sources TypeScript, donc build), et l'autorisation de pousser et d'activer Pages n'est pas donnée.
- **B4** : `ux-checklist`, `to-spec` et `implement-spec` ne sont disponibles que si le goal est lancé depuis `~/Claude`.

## Majeurs

- **M1** : l'isolation cross-origin est sur le chemin critique alors qu'elle n'est pas prouvée sur l'iPhone. Exiger un repli à un seul fil.
- **M2** : le service worker d'isolation n'est jamais testé en local.
- **M3** : le cache du modèle en test n'est pas conçu ; prévoir un miroir local et un seul test de fumée en ligne.
- **M4** : arriéré non transcrit après une coupure, et seuil de vitesse à fixer.
- **M5** : partir du dépôt source d'Earshot, épinglé à un commit, plutôt que des source maps.
- **M6** : l'écriture OPFS par `createWritable` n'est validée qu'à la fermeture du fichier. Préférer un fichier par tranche ou IndexedDB. La version d'iOS est inconnue.
- **ShipGuard** :
  - logic-003 : deux contextes ouverts en même temps ; prévoir un verrou Web Locks ;
  - logic-004 : version de schéma et migration des séances ;
  - user story 36 sans critère de test.

## Mineurs

- **User stories sans ticket ou sans critère** :
  - user story 21 (dictée courte) : aucun ticket ;
  - user story 38 (Android) : aucun test Chromium ;
  - user stories 5, 6, 7 et 14 : aucun critère.
- **Contrôles non conformes à la réalité** :
  - contrôle sha256 annoncé par la spec, mais absent d'Earshot ;
  - « ticket 1 » cité dans #4 au lieu de #2 ;
  - variante WebAssembly seule d'ONNX Runtime à préciser.
- **Découpage et testabilité** :
  - #7 trop gros ;
  - « captures jointes » non testable ;
  - stockage de l'écran d'accueil distinct de Safari ;
  - réacquisition du verrou d'écran au retour au premier plan.

## Décisions humaines nécessaires

1. Périmètre du goal.
2. Publication sur Pages et autorisations.
3. Isolation obligatoire ou optimisation avec repli.
4. Version d'iOS.
5. Seuil de vitesse et politique de retard.
6. La dictée courte est-elle une séance ordinaire ?
7. Outillage de test, CI ou local.
8. Fichiers audio de référence et seuil d'erreur.
9. Dossier de lancement du goal.
10. Questions ShipGuard : supprimer pendant l'enregistrement, prolonger une séance terminée, intervalle de sauvegarde.
