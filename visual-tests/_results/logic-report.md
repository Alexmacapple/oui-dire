# Audit de logique ShipGuard : cycle de vie d'une séance

- **Portée** : procédure « séance », d'après la spec #1 et les tickets #6, #7, #8, #9 et #10. Aucun code n'existe encore.
- **Mode** : `reason` (raisonnement, sans exécution), profondeur standard.
- **Preuves** : 4 constats raisonnés, 0 mesuré. Aucune violation confirmée possible sans code.
- **Limite** : un résultat propre ne vaut pas preuve de correction ; c'est une recherche bornée de contre-exemples.

## Violations confirmées

Aucune (pas d'implémentation à tracer).

## Conflit de contrat

- L'état (en cours, terminé, interrompu) est porté par le **morceau** dans la spec #1, mais le ticket #8 parle d'une **séance** « interrompue ». La règle qui dérive l'état d'une séance de ses morceaux n'est pas définie.

## Risques

1. **logic-001, élevé** (obligation o02, « on retrouve tout jusqu'à la coupure »)
   - Contre-exemple : la transcription a 3 minutes de retard (retard admis par la user story 5), puis un appel coupe l'app. L'audio des 3 dernières minutes est sauvegardé, mais aucun texte n'existe pour lui, et rien ne prévoit de transcrire cet arriéré après la réouverture.
   - Confiance : haute.
2. **logic-002, élevé** (obligation o06, « supprimer l'audio garde le texte »)
   - Contre-exemple : dans la situation précédente, la personne supprime l'audio en croyant le texte complet. L'arriéré est perdu définitivement, sans avertissement.
   - Confiance : haute.
3. **logic-003, moyen** (obligation o03, marquage « interrompu » au démarrage)
   - Contre-exemple : l'app de l'écran d'accueil enregistre, et la même adresse est ouverte dans Safari. Le second contexte voit un morceau « en cours » sans enregistrement actif chez lui et le marque « interrompu » alors que l'enregistrement continue.
   - Confiance : moyenne. Hypothèse : deux contextes ouverts sur la même origine.
4. **logic-004, moyen** (obligation o07, « mise à jour sans perte de séances »)
   - Contre-exemple : le ticket #10 change le format de l'audio stocké après des séances écrites par la version du ticket #7. Il n'y a ni version de schéma ni migration.
   - Confiance : haute.

## Questions

- Peut-on supprimer l'audio, ou la séance, pendant l'enregistrement ?
- Une séance terminée volontairement peut-elle être prolongée, ou seule une séance interrompue se reprend-elle ?
- Quelle est la valeur de l'intervalle de sauvegarde ? Elle borne la perte admise.

## Non couvert

- La user story 36 (mise à jour sans perte de séances) n'a aucun critère d'acceptation : #6 ne teste que le modèle.
- L'effacement des données par Safari (retour au premier lancement, perte des séances) n'est couvert par aucun critère.

## Corrections proposées (à valider)

- **#8** :
  - après une réouverture, transcrire automatiquement l'audio sauvegardé mais pas encore transcrit, avant de proposer la reprise (logic-001) ;
  - définir l'état d'une séance à partir de ses morceaux (conflit) ;
  - réserver l'enregistrement à un seul contexte à la fois, par exemple avec un verrou Web Locks (logic-003).
- **#10** : refuser ou avertir avant de supprimer l'audio d'un morceau dont une partie n'est pas encore transcrite (logic-002).
- **#7** : ajouter une version de schéma aux séances stockées.
- **#6** : ajouter un critère « les séances survivent à une mise à jour, migration comprise » (logic-004, user story 36).
