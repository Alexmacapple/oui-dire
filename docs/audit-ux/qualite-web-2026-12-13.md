# Ouï-dire sur le web — essais du 13 décembre 2026

## Bilan

Deux défauts reproduits sur `7fba21f` (site `c32d12bf1dba`) sont corrigés dans `53432a1` (site `be2b01c352f5`). Les essais utilisent Playwright sur Mac avec Chromium et WebKit en émulation mobile. Ils ne couvrent ni la mise en veille d’un téléphone physique ni une réunion d’une heure.

| Parcours | Avant | Après |
| --- | --- | --- |
| Retirer `index.html` du cache, rouvrir avec le réseau puis sans réseau | [Le statut annonce le hors connexion](../preuves/qualite-web-2026-12-13/avant-chromium-reseau.png) avec 58 fichiers sur 59. [La page reste blanche](../preuves/qualite-web-2026-12-13/avant-chromium-echec.png) au démarrage suivant. | Au démarrage connecté, le cache retrouve ses 59 fichiers sans téléchargement du modèle. [La page se rouvre hors connexion](../preuves/qualite-web-2026-12-13/apres-chromium-avion.png). |
| Demander la suppression, tabuler jusqu’à « Oui, supprimer », appuyer sur Échap | [La confirmation reste ouverte](../preuves/qualite-web-2026-12-13/reference-chromium-echap.png) sur le bouton de suppression. | [Le focus revient au bouton de départ](../preuves/qualite-web-2026-12-13/resultat-chromium-echap.png). La séance et l’audio restent intacts. |

Sur WebKit, voir aussi la confirmation [avant](../preuves/qualite-web-2026-12-13/reference-webkit-echap.png) et [après Échap](../preuves/qualite-web-2026-12-13/resultat-webkit-echap.png).

## Cache et mises à jour

Le navigateur peut conserver un service worker actif alors qu’un fichier manque. Les [journaux des deux moteurs](../preuves/qualite-web-2026-12-13/cache.txt) montrent ce cas. Le contrôle porte désormais sur la liste des fichiers de la version active. Si seul `diagnostic.html` manque et que le réseau est coupé, l’enregistrement reste disponible et le statut indique « Prête. ».

En présentant au navigateur un fichier de diagnostic différent de celui attendu, on observe [un refus sur les deux moteurs, puis une réparation avec le bon fichier](../preuves/qualite-web-2026-12-13/versions.jsonl). Le contrôle ne prévoit pas une éviction ultérieure du cache. Si la page manque déjà au démarrage sans réseau, il faut retrouver une connexion.

## Interruption et reprise

Après installation, couper le réseau, dicter le fichier de référence, recharger en pleine prise, reprendre la même séance, arrêter et recharger. Les deux moteurs retrouvent le même identifiant et six tranches audio. Le premier morceau interrompu conserve 15,104 s et le second 13,056 s. Le taux d’erreur sur les mots est nul pour cette référence. Ces chiffres décrivent le son sauvegardé, sans garantie sur les dernières fractions de seconde avant une interruption.

Voir [la coupure](../preuves/qualite-web-2026-12-13/coupure-webkit-coupure.png), [la séance rouverte](../preuves/qualite-web-2026-12-13/coupure-webkit-rouvert.png) et [les mesures par étape](../preuves/qualite-web-2026-12-13/coupure.txt).

La revue de `src/store.ts` confirme que les écritures audio et les métadonnées associées partagent une transaction IndexedDB. Les essais initiaux couvrent aussi le stockage bloqué et les écritures tardives après abandon. La protection entre onglets de `src/recorder.ts` dépend de la disponibilité de Web Locks.

## Navigation et accessibilité

L’action principale reste identifiable à l’accueil. L’arrêt et la suppression demandent une confirmation. Le retour au bouton initial après annulation évite de laisser le clavier sur une commande irréversible. L’essai couvre la suppression du son et celle de la séance.

Sur les deux moteurs, axe-core 4.14.1 ne signale aucune violation automatique sur sept états par moteur, avant comme après correction. Le parcours couvre l’accueil, les réglages, la prise, la confirmation d’arrêt, la lecture, la confirmation de suppression et l’état après Échap. Les [traces avant](../preuves/qualite-web-2026-12-13/clavier-avant.txt) et [après](../preuves/qualite-web-2026-12-13/clavier-apres.txt) montrent pourquoi l’essai au clavier complète le contrôle automatique.

Pour les contrôles de contraste restés indéterminés, les [couleurs calculées](../preuves/qualite-web-2026-12-13/contrastes.jsonl) donnent 7,09 pour 1 pour les textes secondaires, 9,93 pour 1 pour [l’import](../preuves/qualite-web-2026-12-13/controle-chromium-import.png) et 16,31 pour 1 pour [la langue](../preuves/qualite-web-2026-12-13/controle-webkit-language.png). Le chevron du sélecteur est séparé du texte. Il reste à essayer un lecteur d’écran sur téléphone. Ces contrôles ne constituent pas un audit RGAA complet.

## Durée et mémoire

Sur `7fba21f`, Chromium 159.0.8154.6 sans interface, profil Pixel 7 émulé, moteur WebAssembly à quatre fils. Le micro simulé répète trente fois `fr-courte.wav`. La première ouverture prend 2 917 ms et la réouverture hors connexion 1 822 ms. Après 318,12 s enregistrées et transcrites, la séance s’affiche en 97 ms à l’arrêt. Les 30 segments persistent après rechargement, sans erreur sur le texte de référence.

La somme des mémoires résidentes des deux processus de rendu passe de 850 256 Kio à 30 s à 674 272 Kio à 300 s, puis à 690 528 Kio à 318 s. Elle atteint 1 997 072 Kio juste avant la prise après rechargement. Les [échantillons](../preuves/qualite-web-2026-12-13/performance.jsonl) ne montrent pas de hausse continue pendant cette prise. La mesure exclut les autres processus du navigateur et peut compter des pages partagées deux fois. D’autres tests tournaient sur le Mac. Le pic au rechargement mérite une mesure sur téléphone.

## Reproduire les tests ciblés

Avec les dépendances, les navigateurs et le modèle du projet installés, exécuter depuis la racine du dépôt les commandes suivantes.

```sh
npm run check
npm run build
npm run test:unit
node_modules/.bin/playwright test tests/e2e/{espace,hors-connexion,modele-absent}.spec.ts
node_modules/.bin/playwright test tests/e2e/reprise.spec.ts --grep 'hors connexion, une prise'
```

Le typage et la construction passent, ainsi que 301 tests unitaires et 36 scénarios Playwright ciblés sur les deux moteurs au total. Les deux tests de perte du cache et le test Échap échouaient avant correction. Les mesures de durée, de contraste et de substitution de fichier sont des essais complémentaires ponctuels.
