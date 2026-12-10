# Lancement en mode goal : Ouï-dire, première version

> **Statut** : objectif atteint le 10 décembre 2026. Bilan : [`bilan-v1.md`](bilan-v1.md). Restent les tickets humains [#15](https://github.com/Alexmacapple/oui-dire/issues/15), [#16](https://github.com/Alexmacapple/oui-dire/issues/16) et [#18](https://github.com/Alexmacapple/oui-dire/issues/18).

Prompt produit avec le skill `fable-prompt-governor`, le 10 décembre 2026.

- **Diagnostic** : mission longue de code, multi-tickets, déjà cadrée par une spec et des tickets validés. Risques principaux : déclarer « fait » sur un test vert sans preuve au niveau de la fonction ; avancer sur un ticket humain ; dériver du périmètre.
- **Signaux retenus** : agent long et `/goal` ; fichiers et livrables réels ; dépôt externe à inspecter (Earshot) ; risque de vérification superficielle ; code délégable ; débogage avec hypothèses fragiles (Safari, isolation, OPFS).
- **Signaux écartés** : mandat entrepreneur (le chemin est déjà découpé en tickets) ; actualité ; sujet contesté ; `send_to_user`, car rien n'est à livrer verbatim en cours de route.
- **Décision Fable** : usage oui ; effort `high` ; autonomie agent long ; preuve : commande de test et sortie décisive, commentaire de preuve sur chaque ticket fermé, adresse publique qui répond.

## Prompt à coller (lancer Claude Code depuis `~/Claude`)

```text
/goal Livrer la première version de Ouï-dire : fermer tous les tickets ready-for-agent de github.com/Alexmacapple/oui-dire (sous-issues de la spec #1), chacun avec sa preuve, jusqu'à satisfaire la « Définition de terminé » de la spec #1.

Pourquoi : web app de transcription de réunions sur téléphone, sur l'appareil et hors connexion, pour Alex. Les décisions sont prises et validées (entretien cuisine-moi, relecture Fable, audit ShipGuard). Ta mission est de les implémenter, pas de les rouvrir.

Sources :
- Dépôt local ~/Claude/git-hors-workflow/oui-dire : lire d'abord AGENTS.md, docs/agents/*.md, puis la spec (gh issue view 1) et chaque ticket avant de le commencer.
- Code d'Earshot : github.com/rjwittams/earshot au commit 1fae56383b5d5eb9ac553cd78278004aaefd6445. Inspecter son dossier .claude/ en zero-trust avant tout usage ; n'en reprendre aucun réglage ni hook.
- Skills : implement-spec pour le code, impeccable pour l'interface, ux-checklist pour l'audit (dans ~/Claude/.claude/skills/).

Limites :
- Respecter l'ordre des blocages natifs : ne commencer un ticket que si tous ses bloquants sont fermés.
- Ne jamais traiter un ticket ready-for-human (#5, #15, #16) : les laisser ouverts, avec les outils dont ils ont besoin livrés.
- Autorisé : committer et pousser sur main du dépôt oui-dire, activer GitHub Pages en mode GitHub Actions, commenter et fermer les issues de ce dépôt. Rien d'autre sur GitHub.
- Interdit : moteur WebGPU, modèle versionné dans le dépôt, CDN à l'exécution, envoi de l'audio ou du texte hors de l'appareil, télémétrie.
- Une décision de la spec te semble fausse ? Écris le contre-argument en commentaire du ticket et continue sur les tickets non concernés. Ne la change pas seul.
- Ne fais une pause que pour une action destructive ou irréversible, un vrai changement de périmètre, une décision à fort enjeu, ou une information que seule Alex peut fournir.

Autonomie : agent long. Choisis la méthode à l'intérieur de chaque ticket. Pour les sous-tâches de code indépendantes, utilise des sous-agents sur un modèle moins puissant approprié. Garde revue, synthèse et décision de fermeture dans la boucle principale.

Effort : high. Code et vérification sur plusieurs tickets, avec des hypothèses navigateur fragiles.

Vérification :
- Fermer un ticket seulement après avoir commenté sa preuve : commande exacte, sortie décisive, résultat de chaque critère d'acceptation. Les critères non vérifiables par un test sont marqués « non vérifié » avec la raison.
- Vérifier au niveau de l'affirmation, pas du code de sortie : relire le texte transcrit, l'état stocké, la page rendue ; pour l'interface, capture réelle.
- Pour chaque nouveau test, constater une fois qu'il échoue sans la fonction.
- Après deux tentatives ratées sur la même correction, arrêter de patcher et réviser le diagnostic dans le ticket.
- Fin : la suite complète passe en local (WebKit et Chromium) par la commande du README, et le test de fumée passe contre https://alexmacapple.github.io/oui-dire/.

Communication : à chaque ticket fermé, une ligne de progression (ticket, preuve, suivant). Récapitulatif final autonome : tickets fermés et preuves, tickets humains restants avec leur protocole, limites « non vérifié », écarts à la spec. Pas de raisonnement privé.
```

## Scaffold recommandé

- **Lancement** : Claude Code depuis `~/Claude`, avec le modèle Fable, pour que les skills de l'espace de travail soient disponibles.
- **Progression** : les lignes par ticket suffisent ; l'état de référence reste celui des issues GitHub.
- **Reprise** : si la session s'interrompt, relancer le même `/goal`. Les tickets déjà fermés et leurs commentaires de preuve servent de mémoire.

## Contrôle final

- La pyramide est respectée : mission, pourquoi, sources, limites, autonomie, effort, vérification.
- Les limites et les autorisations sont explicites.
- La preuve est typée.
- Les tickets humains sont exclus.
- Aucune clause n'a été ajoutée sans signal.
