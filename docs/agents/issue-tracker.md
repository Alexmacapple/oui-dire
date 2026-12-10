# Suivi des tickets : GitHub

La spec et les tickets de ce dépôt sont des issues GitHub de `Alexmacapple/oui-dire`. Toutes les opérations passent par la CLI `gh`.

## Conventions

- **Créer une issue** : `gh issue create --title "..." --body-file <fichier>`. Pour un corps de plusieurs lignes, écrire d'abord un fichier ; ne jamais passer de texte français en argument shell.
- **Lire une issue** : `gh issue view <numéro> --json number,title,body,labels,comments`.
- **Lister les issues** : `gh issue list --state open --json number,title,labels`, avec `--label` et `--state` selon le besoin.
- **Sous-issue** : `gh issue create --parent <parent> ...`, ou `gh issue edit <parent> --add-sub-issue <enfant>` (`gh` 2.94 et plus). Sans sous-issues, écrire `Part of #<parent>` en tête du corps de l'enfant.
- **Blocage** : utiliser les dépendances natives de GitHub.
  - Créer avec `gh issue create --blocked-by <n>,<n>` ou `gh issue edit <enfant> --add-blocked-by <bloquant>`.
  - Si elles sont indisponibles, écrire une ligne `Blocked by: #<n>, #<n>` en tête du corps.
  - Un ticket est débloqué quand tous ses bloquants sont fermés.
- **Bloquants encore ouverts** : `gh api repos/Alexmacapple/oui-dire/issues/<n> --jq .issue_dependencies_summary.blocked_by` (0 signifie que le ticket peut démarrer).
- **Commenter** : `gh issue comment <numéro> --body-file <fichier>`.
- **Étiquettes** : `gh issue edit <numéro> --add-label "..."` / `--remove-label "..."`.
- **Fermer** : commenter l'explication, puis `gh issue close <numéro>`.

Ne créer d'issues que dans `Alexmacapple/oui-dire`. Avant la première création d'une session, vérifier la cible avec `gh repo view --json nameWithOwner`.

## Pull requests comme surface de demande

**PRs as a request surface: no.**

## Quand un skill dit « publier dans le suivi des tickets »

Créer une issue GitHub.

## Quand un skill dit « récupérer le ticket concerné »

Le lire comme indiqué dans « Lire une issue ».
