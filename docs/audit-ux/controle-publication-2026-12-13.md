# Ouï-dire, contrôle de publication du 13 décembre 2026

Le risque principal concernait la perte d’une séance. Pendant une suppression, un contrôle du verrou terminé en retard pouvait faire disparaître le texte alors que la confirmation annonçait sa conservation. Le défaut a été reproduit sur les deux moteurs. Après correction, la fiche reste lisible et le nombre de tranches audio tombe à zéro.

[Captures, protocole et résultats comparés](../preuves/controle-2026-12-13/README.md)

## Périmètre et méthode

ShipGuard 2.18.6, commande `sg-code-audit` en mode standard sur `43573e2`, par rapport à `6a5cd22`. Les trois examinateurs ont lu intégralement les 19 fichiers retenus, dont deux dépendances directes. Les [résultats bruts](../../visual-tests/_results/runs/audit-20261213-173448655-43573e2e/dispatch.json) décrivent la version avant correction. Les chemins locaux ont été abrégés pour la publication.

Le classement initial comporte une observation critique, dix élevées, 54 moyennes et 18 faibles. Ces 83 observations recouvrent des causes communes et 13 lacunes des tests. Les onze observations les plus sévères ont fait l’objet d’une vérification croisée. La suite de cette revue utilise des reproductions ciblées et les tests de régression. Elle ne constitue pas un second audit intégral.

| Références de l’audit | Décision et preuve |
|---|---|
| z01, 001 à 007 et 021 à 036 | Contrôler le nouvel identifiant avant toute lecture, séparer les sorties et prévoir l’arrêt, le réveil et la restauration du micro dès la prise de contrôle. Doubles ADB et audio, y compris avec prise antérieure et pannes, dans [#29](https://github.com/Alexmacapple/oui-dire/issues/29). |
| z01, 008 à 020 | Faire correspondre numéro, mot-clé et fin de phrase. Respecter les fenêtres temporelles, les lignes complètes et l’état du moteur. Témoins positifs, cas incomplets et archives dans [#30](https://github.com/Alexmacapple/oui-dire/issues/30). |
| z02, 001 à 007 et 020 à 023 | Associer la confirmation à une demande et à une fiche. Garder le verrou de prise pendant la suppression. Distinguer une erreur de vérification, une erreur de suppression et un affichage à réactualiser. Contrôles dans `espace.spec.ts`. |
| z02, 008 à 011, 016 et 024 à 025 | Rendre le témoin local facultatif, afficher les consignes adaptées au micro et laisser les commandes disponibles pendant le contrôle du cache. Essais de première ouverture, d’installation et de refus de stockage. |
| z02, 012 à 015 | Vérifier les empreintes en accès direct, isoler les caches par chemin et retirer les écouteurs en fin d’attente. Fichier modifié refusé, original accepté, voir [#31](https://github.com/Alexmacapple/oui-dire/issues/31). |
| z02, 017 à 019 et 031 à 034 | Réinitialiser la mesure, borner la lecture de l’extrait, distinguer un verrou inconnu d’un arrêt, isoler les fiches illisibles sans les supprimer. Essais du diagnostic et du stockage. |
| z02, 026 à 030 | Vérifier la séance affichée avant d’appliquer les résultats asynchrones du partage, de la copie ou des locuteurs. Conserver le français pour les indications de séance vide. |
| z03, 001 à 013 | Vérifier les actions et leur effet sur le stockage, le focus, les téléchargements, la mise à jour et les deux dictées distinctes. Voir [#32](https://github.com/Alexmacapple/oui-dire/issues/32). |

## Revue thermonucléaire de maintenabilité

**Verdict GO pour la publication web.** Les défauts bloquants reproduits disposent de correctifs et de contrôles de régression. La continuité en arrière-plan sur téléphone reste à qualifier.

La revue porte sur les modifications depuis `6a5cd22`. Le regroupement des suppressions dans `src/management.ts` remplace plusieurs états indépendants par une demande qui porte son identifiant, son opération et son étape. Un seul chemin garantit la libération du verrou. La fonction de prise de verrou est partagée avec l’enregistreur. Le code de mesure Android partage le découpage des repères entre les protocoles court et long. Les paramètres du serveur et des tests ont une seule définition dans `scripts/ports.ts`.

Le point de vigilance reste `src/main.ts`. Il passe de 1 261 lignes sur la base à 1 266 avant revue puis 1 212 après extraction. Aucune nouvelle unité de code ne franchit 1 000 lignes. Le démarrage y coordonne encore le modèle, la navigation et la reprise sur erreur. Une prochaine modification de ce parcours devrait isoler ces décisions avant d’ajouter des branches.

## Vérifications et limites

- `npm run check`, construction et 306 tests unitaires web. Le site testé porte la version `25e99af2ed26`.
- Le témoin `43573e2` passe les 232 scénarios de sa suite. Deux tests intermédiaires ont ensuite échoué sur chaque moteur, à cause du port du journal et de la mesure des téléchargements du moteur. Une sonde parallèle a aussi contaminé un relevé de requêtes. Après isolation des serveurs, les 42 scénarios d’installation, de politique de sécurité et de cache passent. Les 105 autres scénarios de chaque moteur passent également. La comparaison nominative avec la liste Playwright donne 252 résultats distincts sur 252 attendus, sans omission ni doublon.
- Sur la version en ligne antérieure à cette publication, l’ancien test pouvait valider le bouton désactivé du HTML initial. Le [contrôle renforcé](../preuves/controle-2026-12-13/README.md#contrôle-du-premier-lancement-en-ligne) attend le choix du navigateur puis le bouton actif. Le diagnostic utilise le modèle sans nouveau téléchargement. Les deux moteurs obtiennent 0 % d’erreur sur l’extrait court. Le contrôle doit être rejoué après le déploiement.
- Sur les copies de contrôle, le retrait du verrou et la neutralisation du bouton de choix font échouer les deux tests correspondants. Un délai porté de 3 000 à 3 002 ms fait échouer le contrôle du service worker silencieux sans bloquer Node.
- 32 tests Python sur les outils Android, Ruff et ShellCheck. Les quatre suites JVM comptent 26 tests réussis, aucun ignoré. Les tests de panne utilisent des doubles. Aucun réglage de téléphone n’a été modifié.
- Sur les archives de l’émulateur, le recalcul rejette toujours la continuité avec 8 repères sur 10 puis 98 sur 100. Les numéros exacts sont respectivement 6 et 76. Les 4 puis 94 repères confirmés avant le réveil ne prouvent pas la continuité de la prise entière.

Les profils mobiles de Playwright ne mesurent ni l’autonomie ni la tenue de la capture en arrière-plan sur téléphone. Les essais physiques restent suivis dans les tickets [#15](https://github.com/Alexmacapple/oui-dire/issues/15), [#16](https://github.com/Alexmacapple/oui-dire/issues/16), [#18](https://github.com/Alexmacapple/oui-dire/issues/18), [#20](https://github.com/Alexmacapple/oui-dire/issues/20) et [#28](https://github.com/Alexmacapple/oui-dire/issues/28).
