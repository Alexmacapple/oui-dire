# Vérification du comportement : e3f8f88..de6e794

Mode : raisonnement seul, 9 cas raisonnés, aucun mesuré. Aucune nouvelle erreur, aucune surprise.

## u01 · install.readyStatus + main.boot (message d'état) : behavior-changed
- **identical** (high) : page contrôlée par le service worker, modèle conservé (missingBytes 0).
  - Avant : « Prête, hors connexion. », avis masqué.
  - Après : « Prête, hors connexion. », avis masqué.
  - Témoin positif de #6 inchangé ; vu par le test e2e hors-connexion.
- **output-changed** (high) : page contrôlée, stockage du modèle refusé (missingBytes > 0).
  - Avant : « Prête, hors connexion. » et avis « Hors connexion, l'app ne s'ouvrira pas » en même temps.
  - Après : « Prête pour cette séance. Connexion nécessaire au prochain démarrage. », avis affiché, cohérent.
  - Correctif voulu par #19 ; vu par le test e2e premier-lancement (PLAIN, stockage refusé).
- **output-changed** (medium) : modelStatus() rejeté (manifeste illisible) ou page non contrôlée (premier passage avant clients.claim).
  - Avant : rejet : « Prête, hors connexion. » si contrôlée ; non contrôlée : « Prête. ».
  - Après : « Prête. », avis masqué.
  - Ne promet plus rien quand la preuve manque. Le câblage du rejet vers null n'a pas de test (seul readyStatus est testé).

## u02 · Recording : écritures de tranche et de fiche (flush, save, writePiece) : behavior-changed
- **cost-changed** (medium) : enregistrement d'une heure au premier plan, une tranche toutes les 5 s.
  - Avant : fiche sans journal.
  - Après : fiche avec trace[] croissante (environ 720 entrées par heure, plafond 5000 par morceau).
  - Rejoint r1-z01-003 et la réserve I6 de Fable.
- **output-changed** (medium) : passage à l'arrière-plan pendant l'enregistrement, sans fin engagée.
  - Avant : rien n'est écrit au départ ; l'audio en attente (jusqu'à 5 s) attend la tranche suivante.
  - Après : marque hidden, puis écriture de la fiche via la file writes ; l'audio en attente n'est pas vidé et le texte n'est pas synchronisé.
  - Effet nouveau sur le parcours d'enregistrement : une écriture au moment où iOS rend IndexedDB fragile. Rejoint M1 (Fable) et r1-z01-006.
- **output-changed** (medium) : arrêt avec rattrapage (end).
  - Avant : fiche finale sans journal.
  - Après : chaque écriture du rattrapage ajoute une entrée « save » ; les écouteurs de page sont retirés dans le finally ; les événements notés après la dernière écriture sont perdus.
  - Base de I1 et I2 (Fable) et de r1-z01-001 : le résumé confond rattrapage et direct.

## u03 · sessionBytes (espace occupé affiché) : behavior-changed
- **output-changed** (medium) : séance d'une heure enregistrée avec cette version.
  - Avant : taille = audio + JSON de la séance.
  - Après : taille plus grande d'environ 50 Ko par heure (estimation).
  - Après « supprimer l'audio », le journal reste et continue d'être compté comme du texte. Rejoint r1-z01-008.

## u04 · diagnostic.boot + showTrace : behavior-changed
- **latency-changed** (medium) : ouverture de diagnostic.html avec des séances enregistrées.
  - Avant : environnement puis chargement du moteur.
  - Après : journal de la séance la plus récente, puis environnement et moteur.
  - Si IndexedDB ne répond pas, la page reste sur « Démarrage… » (non reproduit). Rejoint r1-z02-001 et M4.
- **output-changed** (high) : aucune séance avec journal.
  - Avant : pas de section.
  - Après : « Aucun enregistrement avec journal d'essai sur cet appareil… ».
  - Attendu.

## Non couvert

- Comportement réel d'iOS et d'Android (ordre ended/visible, émission de visibilitychange au verrouillage, gel puis reprise du flot audio) : non simulable par lecture.
- Coût réel des écritures recopiant le journal sur téléphone : estimé, non mesuré.
- catchup.ts : seulement lu sur la partie qui touche les fiches (zone z01).
