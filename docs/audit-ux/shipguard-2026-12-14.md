# Ouï-dire · Seconde lecture ShipGuard du 14 décembre 2026

Les **83 constats du premier passage** ont été relus sur `b449e48`. Les preuves indiquent 75 corrections, 7 corrections partielles et 1 problème persistant. Les huit écarts sont traités dans `23620bb` (Android) et `a227230` (Web). Le tableau ci-dessous distingue les identifiants des deux passages.

L’[audit complet](../../visual-tests/_results/audit-results.json) décrit **la révision avant ces corrections**. Dix zones couvrent 150 fichiers lus en entier, contre 19 au premier passage. Parmi 180 observations, 1 critique et 8 élevées ont fait l’objet d’une vérification indépendante. Les 39 recherches utilisées pour établir l’absence d’une protection ont été rejouées sur la révision auditée. Le rapprochement automatique par titre et fichier déclare 83 disparitions. Une reformulation suffit à ce résultat, d’où la comparaison manuelle.

**32 observations ont donné lieu à des corrections**, dont les neuf prioritaires et les huit reprises. **148 restent à qualifier**, avec des recouvrements entre zones et des cas portant uniquement sur les tests. Par exemple, `z05-007` et `z07-001` décrivent le même retard de pause. Il faut notamment examiner le blocage des écritures audio, la dérive à 44,1 kHz et la fin des prises sur incident. Les JSON bruts restent inchangés. Aucun troisième audit complet n’a été réalisé.

## Résultats des contrôles

- **Stockage Android** — La simulation JVM du retour à l’heure d’hiver conservait uniquement le second son. Elle retrouve maintenant le premier son et son journal dans le dossier initial. Les deux créations suivantes obtiennent les suffixes `-1` et `-2`.
- **Arrêt Android** — Les deux tests de `DirectTest` reproduisaient la fermeture pendant un appel et la fausse réussite après deux échecs. Le moteur libère maintenant ses ressources sur son propre fil. La demande d’arrêt est synchronisée. La transcription complète reste dans le dossier privé. La suppression de son écriture dans le journal système a été vérifiée par lecture du diff. Sur Android 16, avec un travail de 8,5 s ajouté à la file en variante de débogage, les deux exécutions vont jusqu’à la fin de l’arrêt. L’écran corrigé indique la fin de la transcription et désactive les deux boutons.
- **Essais Android** — Les doubles contrôlent le verrou avant la sonde, la panne de lecture et les erreurs de transfert, de capture, de PID et de fin de traitement. La collecte accepte la dernière seconde du délai de 120 s. Le volet est manipulé sans conserver les notifications tierces. L’entrée du Mac est restaurée en cas ordinaire. Une coupure non confirmée conserve BlackHole. Ces pannes ont été simulées. L’essai de transcription sur émulateur a réellement utilisé les trois fichiers de référence, avec 0 %, 13,8 % et 7,1 % d’erreurs de mots.
- **Suppression** — Un second onglet ajoute un morceau après la demande. Les deux tranches restent présentes après le premier accord. La nouvelle confirmation permet de supprimer tout l’audio ou la séance selon le choix initial.
- **Rattrapage** — Les doubles de copie et de partage recevaient une chaîne vide pour « Paroles acquises. ». Ils reçoivent désormais le texte affiché. La lecture continue à la fin du rattrapage. Une suppression extérieure retire la proposition de réessayer.
- **Diagnostic** — Un journal mal formé est signalé, une date invalide n’écarte plus une autre fiche valide et un verrou global ne désigne plus arbitrairement une séance.
- **Installation** — L’ouverture d’une seconde page remplace l’attente fixe. Le test du service worker échoue quand une mise à jour prend la main immédiatement. Le témoin qui crée le moteur avant le choix échoue sur l’ordre « moteur, choix, moteur ». Le test en ligne contrôle aussi six chemins de fichiers distincts.

Les contrôles locaux couvrent le typage, la construction, 307 tests unitaires Web, 120 parcours Playwright ciblés (60 par navigateur), 40 tests Python et 29 tests JVM. L’APK de débogage a été construit. L’émulateur dédié a fonctionné sans audio de l’hôte, en lecture seule. Aucun téléphone physique n’a été utilisé. Les tickets #15, #16, #18, #20 et #28 restent indépendants de ces résultats.

## Captures des mêmes scénarios

| Scénario | Avant | Après |
|---|---|---|
| Suppression de l’audio | [Avant](../preuves/shipguard-2026-12-14/audio-avant.png) | [Après](../preuves/shipguard-2026-12-14/audio-apres.png) |
| Suppression de la séance | [Avant](../preuves/shipguard-2026-12-14/seance-avant.png) | [Après](../preuves/shipguard-2026-12-14/seance-apres.png) |
| Lecture en fin de rattrapage | [Avant](../preuves/shipguard-2026-12-14/lecture-avant.png) | [Après](../preuves/shipguard-2026-12-14/lecture-apres.png) |
| Audio supprimé ailleurs | [Avant](../preuves/shipguard-2026-12-14/reprise-avant.png) | [Après](../preuves/shipguard-2026-12-14/reprise-apres.png) |
| Journal illisible | [Avant](../preuves/shipguard-2026-12-14/journal-avant.png) | [Après](../preuves/shipguard-2026-12-14/journal-apres.png) |
| Verrou global | [Avant](../preuves/shipguard-2026-12-14/verrou-avant.png) | [Après](../preuves/shipguard-2026-12-14/verrou-apres.png) |
| Arrêt du prototype natif | [Avant](../preuves/shipguard-2026-12-14/android-avant.png) | [Après](../preuves/shipguard-2026-12-14/android-apres.png) |

## Comparaison des 83 constats initiaux

Les preuves de la première colonne de résultats sont celles du code publié avant la reprise. La dernière colonne renvoie aux contrôles décrits ci-dessus.

| Ancien identifiant | Constat initial | État sur b449e48 et preuve | Reprise |
|---|---|---|---|
| `r1-z01-001` | Une panne de lecture peut faire récupérer une ancienne séance | Corrigé — natif/android/outils/essai_endurance.py:87-100 et 170. latest propage l’erreur avant le clic. Le test de panne initiale, test_endurance.py:185, passe. | Déjà traité |
| `r1-z01-002` | La prise peut rester active après un échec d’identification | Corrigé — natif/android/outils/essai_endurance.py:103-109 et 172-179. Le nettoyage est enregistré avant le clic et recherche un service actif même sans identifiant. Le test test_endurance.py:339 confirme l’arrêt simulé sans lecture. | Déjà traité |
| `r1-z01-003` | Un échec de réveil interrompt le nettoyage de la prise | Corrigé — natif/android/outils/essai_endurance.py:172-174 et 235-242. Les rappels ExitStack tentent la remise en état et l’arrêt même après une erreur de réveil. Le test test_endurance.py:320 passe. Une erreur de clic suspend la collecte, ce qui évite d’archiver une prise encore active. | Déjà traité |
| `r1-z01-004` | La collecte peut figer les preuves avant la fin de la transcription | Partiel — natif/android/outils/essai_endurance.py:111-117. À 90 secondes simulées, la collecte attend bien. À 120 secondes, la dernière lecture précède la réponse. Les fichiers ne sont plus archivés prématurément. | `r1-z01-001` · Essais Android |
| `r1-z01-005` | Une réponse vide sur le nom de l’AVD provoque une IndexError | Corrigé — natif/android/outils/essai_endurance.py:147. La tranche [:1] sur une sortie vide renvoie [] et déclenche le diagnostic RuntimeError. | Déjà traité |
| `r1-z01-006` | Les clics utilisent un autre chemin ADB que le reste de l’essai | Corrigé — natif/android/outils/essai_endurance.py:35-39 et ui.sh:4-5. Les clics héritent du même chemin ADB et de la même série que le pilote. | Déjà traité |
| `r1-z01-007` | Une dernière ligne en cours d’écriture peut annuler la prise | Corrigé — natif/android/outils/essai_endurance.py:135-137 et 199. Seules les lignes terminées sont décodées. Le test de dernière ligne partielle, test_endurance.py:317, passe. | Déjà traité |
| `r1-z01-008` | Une durée trop courte peut valider une prise sans son réveil | Corrigé — natif/android/outils/endurance.py:125-129 et 192. La minute du retour doit correspondre à la durée demandée. Le test test_endurance.py:221 rejette le recalcul tronqué. | Déjà traité |
| `r1-z01-009` | Une ligne vide fait créditer un repère absent du relevé | Corrigé — natif/android/outils/endurance.py:54 et analyse_asr.py:80-82. Le décompte du préfixe exclut les lignes vides et inachevées. Test test_endurance.py:226 réussi. | Déjà traité |
| `r1-z01-010` | Les repères dits entièrement en veille dépendent du rang seul | Corrigé — natif/android/outils/endurance.py:85-99. Le rang définit les attentes et les deux bornes du segment conditionnent désormais la preuve. À 20 secondes de départ simulé, le repère 4 manque et la continuité est fausse. | Déjà traité |
| `r1-z01-011` | Le journal peut être déclaré complet malgré une rupture temporelle | Corrigé — natif/android/outils/endurance.py:130-136. Les écarts internes doivent être strictement positifs et sous deux secondes. Le test de rupture dans test_endurance.py:233 passe. | Déjà traité |
| `r1-z01-012` | Un arriéré signalé par le moteur est compatible avec un succès | Corrigé — natif/android/outils/endurance.py:137-142. Un arriéré non nul invalide le vidage. Le cas à 40 secondes de test_endurance.py:239 rend la continuité fausse. | Déjà traité |
| `r1-z01-013` | Un état de sourdine inconnu est assimilé à une mesure négative | Corrigé — natif/android/outils/endurance.py:144-148 et 191. Une mesure inconnue donne None et empêche le succès. Le cas null de test_endurance.py:238 passe. | Déjà traité |
| `r1-z01-014` | Deux numéros inversés sont comptés comme exacts | Corrigé — natif/android/outils/endurance.py:79-82 et analyse_asr.py:62-77. Après inversion simulée des numéros 1 et 2, le bilan passe de 20 à 18 numéros exacts. | Déjà traité |
| `r1-z01-015` | Un mot de la phrase suivante peut valider une fin tronquée | Corrigé — natif/android/outils/endurance.py:79 et analyse_asr.py:65-75. Le cas simulé « quai numéro. Repère sept. » signale le repère 2 dans les fins à vérifier et invalide la continuité. | Déjà traité |
| `r1-z01-016` | Le contrôle court accepte aussi le dernier mot d’une autre phrase | Corrigé — natif/android/outils/analyse_asr.py:65-75. L’exécution de markers sur la phrase tronquée suivie de « Repère sept » donne une fin fausse pour le repère 2. | Déjà traité |
| `r1-z01-017` | Une partie de mot suffit à créditer un repère | Corrigé — natif/android/outils/analyse_asr.py:68-71. Le découpage par mots ne retourne aucun repère pour « Un entrain fou. » en exécution isolée. | Déjà traité |
| `r1-z01-018` | Le numéro seul peut attester la relecture d’une phrase tardive | Corrigé — natif/android/outils/analyse_asr.py:169-185. Le texte de la phrase prime sur le numéro isolé. Le test test_analyse_asr.py:105 confirme que la phrase tardive n’est pas créditée. | Déjà traité |
| `r1-z01-019` | Le bilan court plante quand le journal ne contient aucune seconde | Corrigé — natif/android/outils/analyse_asr.py:111-113 et 180-182. Une horloge vide donne None, confirmé par test_analyse_asr.py:112. | Déjà traité |
| `r1-z01-020` | Un journal de déroulement incomplet provoque une AttributeError | Corrigé — natif/android/outils/analyse_asr.py:88-92. L’absence d’un marqueur produit désormais une ValueError explicite. Le test test_analyse_asr.py:116 passe. Le bilan audio distinct est traité séparément. | Déjà traité |
| `r1-z01-021` | Le test de prise active accepte un refus systématique | Corrigé — natif/android/outils/test_endurance.py:95 et 259. Le test de refus isolé reste vert après substitution d’un refus permanent, mais la mutation échoue désormais sur le parcours positif des deux démarrages. | Déjà traité |
| `r1-z01-022` | Le test des prises antérieures laisse passer une lecture par shell | Corrigé — natif/android/outils/test_endurance.py:130 et 297-303. La lecture de la séance précédente via shell fait échouer le test ciblé. Supprimer le clic de démarrage fait échouer le test du parcours positif. | Déjà traité |
| `r1-z01-023` | Le script poursuit la remise en état si hostmicoff échoue | Partiel — natif/android/outils/essai.sh:54-59. L’arrêt est tenté en premier et le statut final reflète la panne. La source initiale a néanmoins été restaurée malgré deux échecs de hostmicoff simulés. | `r1-z01-002` · Essais Android |
| `r1-z01-024` | La restauration de l’entrée Mac peut échouer malgré un succès | Corrigé — natif/android/outils/essai.sh:56-63. Le statut de restauration est conservé et la source relue. La panne restore de test_essai.py:121 renvoie un échec. | Déjà traité |
| `r1-z01-025` | Une erreur de création du verrou entraîne une attente infinie | Corrigé — natif/android/outils/essai.sh:20 et 32. Le verrou utilise TMPDIR et un seul mkdir. Le test test_essai.py:114 confirme le refus sans modification du micro. | Déjà traité |
| `r1-z01-026` | Le moteur indisponible laisse la capture active | Corrigé — natif/android/outils/essai.sh:54, 65, 83 et 99. Une fois la prise lancée, le départ sur moteur non prêt passe par le rappel d’arrêt. En simulation moteur_erreur, un arrêt est demandé et le code de sortie vaut 1. | Déjà traité |
| `r1-z01-027` | Une interruption en veille laisse la batterie et la veille forcées | Corrigé — natif/android/outils/essai.sh:35-54, 65-66 et 117. Les interruptions entraînent le nettoyage des lecteurs, la sortie de veille et la restauration de la batterie. Effet réel non vérifié. | Déjà traité |
| `r1-z01-028` | Un échec de SoX est suivi du message de fin de parole | Corrigé — natif/android/outils/essai.sh:157-159. Un statut non nul de wait quitte avant le message de fin. La panne sox de test_essai.py:121 est détectée. | Déjà traité |
| `r1-z01-029` | Le script annonce un arrêt même si le clic a échoué | Corrigé — natif/android/outils/essai.sh:164-173. Un clic en erreur interrompt le parcours et le journal doit contenir file_videe. La panne stop de test_essai.py:121 est détectée. La valeur complet constitue un problème distinct. | Déjà traité |
| `r1-z01-030` | La variable SERIE peut diriger les clics vers un autre appareil | Corrigé — natif/android/outils/essai.sh:16-18 et ui.sh:4-5. La cible exportée impose emulator-5556. Le test test_essai.py:99 passe malgré la valeur héritée autre. | Déjà traité |
| `r1-z01-031` | Deux essais de même nom peuvent mélanger leurs mesures | Corrigé — natif/android/outils/essai.sh:21-22. Un dossier déjà présent fait échouer mkdir avant les écritures. Le second lancement de test_essai.py:105 est rejeté. | Déjà traité |
| `r1-z01-032` | Un cas inconnu poursuit la prise avec un déroulé inexploitable | Corrigé — natif/android/outils/essai.sh:13. Un scénario inconnu est rejeté avant toute commande sur la cible comme le confirme test_essai.py:110. | Déjà traité |
| `r1-z01-033` | Une panne de collecte logcat ressemble à zéro erreur audio | Corrigé — natif/android/outils/essai.sh:174-178. L’échec de logcat interrompt le script avant production des extraits. Le test test_essai.py:131 confirme l’absence de faux relevé HAL. | Déjà traité |
| `r1-z01-034` | Le relevé des notifications inclut les autres applications | Partiel — natif/android/outils/essai.sh:131-137. Le filtrage de dumpsys est corrigé, mais dans le cas b1 un texte tiers simulé a été conservé dans le relevé du volet. | `r1-z01-003` · Essais Android |
| `r1-z01-035` | L’échec de lecture de la séance peut être masqué par tr | Corrigé — natif/android/outils/essai.sh:80-81 et 93-94. La lecture directe doit réussir et donner un identifiant valide et différent. La panne pointer de test_essai.py:121 est détectée. | Déjà traité |
| `r1-z01-036` | La copie finale peut livrer des fichiers vides malgré un succès | Corrigé — natif/android/outils/essai.sh:169-173. Les trois copies passent par un fichier provisoire non vide et le statut de lecture est vérifié. La panne audio de test_essai.py:121 renvoie un échec. | Déjà traité |
| `r1-z02-001` | Un échec tardif peut transformer une suppression audio en suppression totale | Corrigé — Comportement vérifié par lecture de src/management.ts:93-108. Un rejet obsolète revient avant de modifier la demande courante. Scénario dans tests/e2e/espace.spec.ts:249, non exécuté. | Déjà traité |
| `r1-z02-002` | Une confirmation différée peut viser une autre séance | Corrigé — src/management.ts:65-73 conserve l’identifiant et contrôle l’objet après chaque attente. src/main.ts:1060 ferme la demande en navigation. Voir tests/e2e/espace.spec.ts:284, non exécuté. | Déjà traité |
| `r1-z02-003` | Un rendu de séance tardif masque la commande d’arrêt du direct | Corrigé — src/main.ts:525, 530, 538, 588 et 591 vérifie après les attentes que la prise est inactive et la route identique avant de montrer la fiche. Voir tests/e2e/espace.spec.ts:268, non exécuté. | Déjà traité |
| `r1-z02-004` | Le contrôle du verrou précède la suppression sans la protéger | Corrigé — src/management.ts:99-111 tient le verrou jusqu’à la fin de la transaction puis le rend. src/recorder.ts:167-177 et 500 emploie le même verrou. Exclusion limitée aux navigateurs avec Web Locks, comme documenté. Test navigateur tests/e2e/espace.spec.ts:302 non exécuté. | Déjà traité |
| `r1-z02-005` | Une erreur de lecture avant confirmation laisse le clic sans réponse | Corrigé — src/management.ts:68-87 traite la fiche disparue et les rejets de lecture ou de verrou par une alerte puis permet une autre demande. Voir tests/e2e/espace.spec.ts:321, non exécuté. | Déjà traité |
| `r1-z02-006` | La suppression audio annonce du texte conservé après disparition de la fiche | Corrigé — src/management.ts:103 transforme le retour nul de src/store.ts:363 en erreur avant tout appel à removed. | Déjà traité |
| `r1-z02-007` | Un échec d’affichage est présenté comme un échec de suppression | Corrigé — src/management.ts:113-119 distingue l’échec du rendu après transaction et annonce que la suppression a été effectuée. | Déjà traité |
| `r1-z02-008` | Un accès refusé à localStorage interrompt la première ouverture | Corrigé — src/install.ts:83-89 transforme le refus de lecture du témoin en false lors de la vérification initiale de src/main.ts:1086. | Déjà traité |
| `r1-z02-009` | Le témoin du modèle peut bloquer le démarrage avec un modèle déjà présent | Corrigé — src/main.ts:1096 passe par la même lecture protégée de src/install.ts:83-89 pour le choix du guide, y compris avec modèle présent. | Déjà traité |
| `r1-z02-010` | Un quota localStorage atteint bloque les commandes après le chargement | Corrigé — src/install.ts:91-95 intercepte le rejet d’écriture du témoin appelé par src/main.ts:1160. Le moteur peut rester utilisable. | Déjà traité |
| `r1-z02-011` | La vérification hors connexion retarde l’enregistrement et l’import | Corrigé — src/main.ts:1179-1181 active les deux commandes avant la réponse du cache. Simulation Node avec une promesse en attente, les deux valeurs disabled sont fausses. Libellé résiduel traité séparément. | Déjà traité |
| `r1-z02-012` | Une ressource manquante peut mélanger deux versions en cours de chargement | Corrigé — app/sw.js:96-99 utilise l’empreinte du manifeste pour le repli réseau. Le test tests/unit/cache.test.ts sur la ressource absente avec paramètres a réussi sous Node. | Déjà traité |
| `r1-z02-013` | Un cache illisible empêche aussi l’ouverture avec réseau | Corrigé — app/sw.js:94-99 reprend le rejet d’ouverture ou de lecture et interroge le réseau. Test unitaire de cache inaccessible réussi sous Node. | Déjà traité |
| `r1-z02-014` | L’activation peut effacer le cache d’une autre installation de même origine | Corrigé — app/sw.js:18 et 63-70 distingue le dossier de publication et vérifie les clés des anciens caches. Test unitaire de conservation des autres installations réussi sous Node. | Déjà traité |
| `r1-z02-015` | Les écouteurs de contrôle survivent à la fin de l’attente | Corrigé — src/isolation.ts:44-54 emploie le même signal pour les deux abonnements. finish annule ce signal et le minuteur à chaque issue. | Déjà traité |
| `r1-z02-016` | Le refus du micro sur Android renvoie aux réglages de l’iPhone | Corrigé — src/main.ts:889-894 réserve les consignes iPhone à iOS et oriente Android installé vers les autorisations Android. Menus réels non vérifiés. | Déjà traité |
| `r1-z02-017` | Le diagnostic mélange une ancienne mesure et un nouvel échec | Corrigé — src/diagnostic.ts:90-95 efface les quatre mesures du DOM et du résumé avant le nouvel essai. Cas prévu dans tests/e2e/diagnostic.spec.ts:195, non exécuté. | Déjà traité |
| `r1-z02-018` | Le diagnostic déduit un arrêt de la capture d’une erreur de verrou | Corrigé — src/diagnostic.ts:127 renvoie null sur rejet. Simulation Node de showTrace et src/trace.ts:371, le rapport mentionne un état inconnu. | Déjà traité |
| `r1-z02-019` | Le diagnostic attribue le même verrou à toutes les séances | Partiel — src/diagnostic.ts:166 attribue désormais null aux autres séances si le verrou est tenu. La première reçoit toujours true, même si le verrou appartient à une suppression (src/management.ts:99). Simulation Node du rapport de la première fiche. | `r1-z02-007` · Diagnostic |
| `r1-z02-020` | L’erreur de rattrapage reste proposée après suppression de l’audio | Partiel — src/main.ts:632 efface l’erreur après une suppression locale. À la réouverture après une suppression extérieure simulée, src/main.ts:652-663 maintient le bouton et l’affirmation de conservation avec zéro seconde à transcrire. | `r1-z02-005` · Rattrapage |
| `r1-z02-021` | Une erreur de relecture est assimilée à la suppression de la séance | Corrigé — src/main.ts:929-933 distingue le rejet de getSession du résultat null et donne un message spécifique à l’échec de relecture. | Déjà traité |
| `r1-z02-022` | Un échec de rafraîchissement laisse la reprise désactivée sans explication | Corrigé — src/main.ts:266-271 signale l’échec de la relecture depuis l’accueil et conseille de recharger la page. | Déjà traité |
| `r1-z02-023` | Le rafraîchissement après suppression pendant l’import peut échouer en silence | Corrigé — src/main.ts:318 signale désormais explicitement que la liste doit être actualisée lorsque renderHome échoue après suppression pendant l’import. | Déjà traité |
| `r1-z02-024` | Des séances existantes peuvent rester inaccessibles après un échec réseau | Corrigé — src/main.ts:1145-1147 dirige vers le rendu des séances si la lecture échoue après une panne réseau. Une nouvelle lecture est alors possible. | Déjà traité |
| `r1-z02-025` | Une lecture refusée peut déclencher le téléchargement avant le choix mobile | Corrigé — src/main.ts:1095-1108 compte zéro séance sur lecture refusée et utilise tabUsed. Avec modèle totalement absent et témoin négatif, le guide mobile précède loadModel. Tests de src/install.ts:41 et 57 réussis sous Node. | Déjà traité |
| `r1-z02-026` | Masquer les locuteurs peut rétablir le texte de la séance précédente | Corrigé — src/main.ts:501-505 teste la route et l’identifiant retourné par hideSpeakers avant de remplacer shownSession et le texte. | Déjà traité |
| `r1-z02-027` | Réafficher les locuteurs peut rétablir le texte de la séance précédente | Corrigé — src/main.ts:514-518 contrôle la route et l’identifiant retourné par showSpeakers avant de modifier la fiche. | Déjà traité |
| `r1-z02-028` | Une copie tardive peut apparaître comme celle de la nouvelle séance | Corrigé — src/main.ts:598-607 mémorise l’identifiant et vérifie la route après la copie et dans le traitement du rejet. | Déjà traité |
| `r1-z02-029` | Un partage tardif peut être attribué à la nouvelle séance | Corrigé — src/main.ts:613-622 mémorise l’identifiant et vérifie la route après le partage, y compris en cas de rejet. | Déjà traité |
| `r1-z02-030` | Les messages français d’une séance vide héritent de la langue transcrite | Corrigé — src/main.ts:208-210 attribue fr aux messages de remplacement quand l’extrait est vide. | Déjà traité |
| `r1-z02-031` | La mesure reste indisponible si le chargement de l’extrait reste en attente | Corrigé — src/diagnostic.ts:98 fixe à 30 secondes le délai de la requête via AbortSignal.timeout. Le traitement d’échec réactive la commande ligne 114. Délai réel non mesuré. | Déjà traité |
| `r1-z02-032` | Un journal entièrement illisible peut être annoncé comme inexistant | Persistant — src/diagnostic.ts:139-151 écarte toujours une trace sans date positive. Simulation Node avec trace de type chaîne sur une fiche aux segments valides, le champ annonce une absence de journal. | `r1-z02-006` · Diagnostic |
| `r1-z02-033` | Un morceau abîmé peut priver du diagnostic les autres séances | Corrigé — src/sessions.ts:384-387 rejette les segments nuls ou absents et src/store.ts:109-112 isole la fiche. Le cas couvert par tests/e2e/diagnostic.spec.ts:209 concerne ces segments, pas une trace seule abîmée. | Déjà traité |
| `r1-z02-034` | Une fiche au schéma courant abîmée peut empêcher tout rendu de la liste | Corrigé — src/sessions.ts:384-387 vérifie désormais pieces et segments avant src/main.ts:224-226. src/store.ts:109-112 compte les fiches rejetées. Une date manquante constitue un cas distinct. | Déjà traité |
| `r1-z03-001` | Le test Échap accepte un état ARIA toujours fermé | Corrigé — tests/e2e/espace.spec.ts:136 — Les deux commandes doivent annoncer l’ouverture avant Échap puis la fermeture ligne 143. | Déjà traité |
| `r1-z03-002` | Le bouton actif sert de preuve de prise avec un cache incomplet | Corrigé — tests/e2e/hors-connexion.spec.ts:54 — La dictée réelle du faux micro et le seuil de 15 % précèdent le rétablissement du réseau. | Déjà traité |
| `r1-z03-003` | Le guide iPhone accepte un avertissement Safari masqué | Corrigé — tests/e2e/installation.spec.ts:181 — Le paragraphe Safari doit être visible avant la vérification de son texte. | Déjà traité |
| `r1-z03-004` | Le test Android accepte une confirmation invisible après installation | Corrigé — tests/e2e/installation.spec.ts:221 — Après acceptation, le paragraphe de succès doit être visible et porter le message attendu. | Déjà traité |
| `r1-z03-005` | La reprise hors ligne accepte la perte de tranches audio | Corrigé — tests/e2e/reprise.spec.ts:151 — Le total doit correspondre exactement à la somme déclarée et la durée réelle est vérifiée ligne 152. La simulation de quatre tranches pour six échoue. La répartition par morceau est un cas distinct. | Déjà traité |
| `r1-z03-006` | Les deux dictées identiques masquent une transcription recopiée | Corrigé — tests/e2e/reprise.spec.ts:155 — Les références des lignes 131 et 136 sont distinctes et le taux est vérifié par morceau. Sous Node, recopier la première référence pour la seconde donne 95,2 % d’erreur pour 15 % admis. | Déjà traité |
| `r1-z03-007` | Le test du contrôleur silencieux se bloque si le délai augmente | Corrigé — tests/unit/isolation.test.ts:36-55 ferme le port après le test et contrôle le résultat à 3 000 ms sans attendre la promesse bloquée. Sous Node 26.13.0, les cinq tests passent à 3 000 ms. En modifiant uniquement en mémoire le délai de src/isolation.ts:22 à 3 001, 3 002 puis 60 000 ms, chaque exécution échoue ligne 53 et se termine avec le code 1 sans interruption externe. Les 161 tests de la zone et les 306 tests unitaires du dépôt passent avec les sources inchangées. Aucun essai sur appareil ou émulateur. | Déjà traité |
| `r1-z03-008` | Une activation prématurée différée échappe à la fenêtre de deux secondes | Partiel — tests/e2e/hors-connexion.spec.ts:124 — À l’accueil, la fenêtre reste de deux secondes. Pendant une prise, le second scénario vérifie aussi le contrôleur jusqu’à la fin de la dictée aux lignes 163 à 165. Une activation encore plus tardive reste hors de ces observations. | `r1-z03-001` · Installation |
| `r1-z03-009` | La frontière du choix d’installation précède le clic réel | Partiel — tests/e2e/installation.spec.ts:115 — Le clic est marqué en capture ligne 103, mais la comparaison utilise la réception côté serveur. Une émission antérieure reçue avec ou après le clic passe encore. | `r1-z03-002` · Installation |
| `r1-z03-010` | Le délai de six secondes ne garantit pas une nouvelle sauvegarde | Corrigé — tests/e2e/reprise.spec.ts:22 — Après le texte ponctué, le nombre de tranches écrites doit effectivement augmenter avant le rechargement. | Déjà traité |
| `r1-z03-011` | Le test de reprise en un geste accepte une séance de remplacement | Corrigé — tests/e2e/reprise.spec.ts:180 — Dans le scénario depuis l’accueil, l’identifiant final doit égaler celui lu avant le clic ligne 164. | Déjà traité |
| `r1-z03-012` | La prise concurrente peut masquer la perte du son de la séance protégée | Corrigé — tests/e2e/espace.spec.ts:120 — La durée effectivement stockée doit être de 60 secondes pour la seule séance reunion. | Déjà traité |
| `r1-z03-013` | Le type déclaré d’une icône peut contredire le fichier livré | Corrigé — tests/e2e/installation.spec.ts:34 — La boucle attend image/png pour chaque type déclaré avant de vérifier la réponse et les dimensions. | Déjà traité |

## Corrections issues du passage complet

| Identifiant actuel | Constat | Contrôle |
|---|---|---|
| `r1-z01-001` | La dernière seconde du délai de vidage échappe à la collecte | Essais Android |
| `r1-z01-002` | Le Mac reprend sa source après un échec de coupure du micro hôte | Essais Android |
| `r1-z01-003` | Le volet de notifications conserve aussi les textes des autres applications | Essais Android |
| `r1-z01-004` | L’essai court accepte une fin de traitement déclarée incomplète | Essais Android |
| `r1-z01-005` | La panne des trois lectures de PID laisse réussir l’essai court | Essais Android |
| `r1-z01-007` | Les échecs de capture d’écran sont compatibles avec une sortie à zéro | Essais Android |
| `r1-z01-008` | L’essai instrumenté peut valider d’anciennes références audio | Essais Android |
| `r1-z01-009` | Sans fichier de sortie, le script relit sa propre sortie standard | Essais Android |
| `r1-z01-010` | La sonde peut attendre indéfiniment après avoir lancé la prise | Essais Android |
| `r1-z01-011` | La sonde laisse l’entrée hôte active après l’essai | Essais Android |
| `r1-z01-012` | La sonde peut envoyer ses clics à une autre instance | Essais Android |
| `r1-z01-013` | Une panne de lecture ou un clic refusé peut aboutir à un ancien journal | Essais Android |
| `r1-z01-021` | Le parcours dit complet réussit même sans démarrer la prise | Essais Android |
| `r1-z01-022` | La suppression du relevé de notifications satisfait encore le test | Essais Android |
| `r1-z02-001` | Une confirmation audio périmée efface aussi un nouveau morceau | Suppression |
| `r1-z02-002` | La copie omet du texte déjà visible pendant le rattrapage | Rattrapage |
| `r1-z02-003` | Le partage transmet une version antérieure du texte affiché | Rattrapage |
| `r1-z02-005` | Une séance sans arriéré peut encore proposer de réessayer le rattrapage | Rattrapage |
| `r1-z02-006` | Un journal illisible peut être annoncé comme inexistant | Diagnostic |
| `r1-z02-007` | Le diagnostic attribue le verrou global à la séance la plus récente | Diagnostic |
| `r1-z02-016` | Une date de journal incompatible prive les autres fiches du diagnostic | Diagnostic |
| `r1-z03-001` | L’attente de mise à jour est observée deux secondes à l’accueil | Installation |
| `r1-z03-002` | Le test compare le clic à la réception de la requête | Installation |
| `r1-z03-003` | La capture du guide sépare le contrôle réseau du clic | Installation |
| `r1-z03-004` | Six requêtes peuvent correspondre à un seul fichier du modèle | Installation |
| `r1-z04-001` | Deux prises à la même heure locale écrasent le premier audio | Stockage Android |
| `r1-z04-002` | Le service peut fermer les sessions ONNX pendant une inférence | Arrêt Android |
| `r1-z04-003` | L’écran annonce un micro actif pendant la fin de la transcription | Arrêt Android |
| `r1-z04-005` | La file déclare la transcription complète après deux échecs | Arrêt Android |
| `r1-z04-008` | Deux fils peuvent déclencher en même temps la libération du service | Arrêt Android |
| `r1-z04-012` | La transcription intégrale est aussi écrite dans le journal système | Arrêt Android |
| `r1-z05-015` | La fin du rattrapage interrompt la réécoute de la même séance | Rattrapage |

## Observations restant à qualifier

Les lignes correspondent à la révision auditée. Chaque constat est détaillé dans le rapport JSON.

| Identifiant actuel | Niveau | Source | Constat |
|---|---|---|---|
| `r1-z01-006` | Moyen | `natif/android/outils/analyse_asr.py:193` | Un horodatage de la ligne suivante devient un faux PID |
| `r1-z01-014` | Moyen | `natif/android/outils/decodage_python.py:38` | Le redécodage perd un échantillon et parfois une trame log-mel |
| `r1-z01-016` | Moyen | `natif/android/outils/analyse.py:73` | Le bilan audio échoue sur un déroulé interrompu |
| `r1-z01-017` | Moyen | `natif/android/outils/analyse.py:84` | Un journal sans seconde fait échouer le bilan audio |
| `r1-z01-018` | Moyen | `natif/android/outils/analyse.py:98` | Le recalage audio échoue sur une capture très courte |
| `r1-z01-020` | Moyen | `natif/android/outils/analyse_asr.py:48` | « Repère dix-huit » est reconnu comme le dixième numéro exact |
| `r1-z01-023` | Moyen | `natif/android/outils/ui.sh:10` | Deux lectures d’interface partagent les mêmes fichiers XML |
| `r1-z01-025` | Moyen | `natif/android/outils/reference_logmel.py:62` | Une entrée d’une trame produit une référence log-mel non finie |
| `r1-z01-026` | Moyen | `natif/android/outils/essai.sh:148` | Le cas doze se termine normalement avec un état ACTIVE |
| `r1-z01-027` | Moyen | `natif/android/outils/essai.sh:82` | Une réponse perdue après le clic initial peut laisser la prise active |
| `r1-z01-029` | Moyen | `natif/android/outils/ui.sh:24` | Un nœud sans coordonnées exploitables déclenche un clic à l’origine |
| `r1-z02-004` | Moyen | `src/languages.ts:42` | Un refus de stockage annule le choix de langue dès la séance suivante |
| `r1-z02-008` | Moyen | `src/main.ts:590` | Un échec de consultation des verrous empêche de lire une séance |
| `r1-z02-009` | Moyen | `src/main.ts:195` | Une date absente empêche le rendu des autres séances |
| `r1-z02-010` | Moyen | `src/management.ts:45` | Un rafraîchissement peut annuler le retour de sa propre suppression |
| `r1-z02-011` | Moyen | `src/management.ts:43` | Les suppressions restent grisées après l’arrêt dans un autre onglet |
| `r1-z02-012` | Moyen | `src/main.ts:309` | Un import terminé pendant une prise annonce à tort sa transcription |
| `r1-z02-013` | Moyen | `src/main.ts:480` | Une séance silencieuse est créditée d’une voix distinguée |
| `r1-z03-005` | Moyen | `tests/e2e/premier-lancement.spec.ts:20` | Un premier lancement furtif disparaît des relevés |
| `r1-z04-004` | Moyen | `natif/android/app/src/main/java/fr/ouidire/natif/modele/Modele.kt:53` | Le modèle refusé au chargement reste annoncé disponible |
| `r1-z04-006` | Moyen | `natif/android/app/src/main/java/fr/ouidire/natif/CaptureService.kt:220` | Une erreur permanente du micro laisse tourner la capture à vide |
| `r1-z04-007` | Moyen | `natif/android/app/src/main/java/fr/ouidire/natif/CaptureService.kt:275` | L’arrêt peut vider la file avant le dernier bloc audio |
| `r1-z04-009` | Moyen | `natif/android/app/src/main/java/fr/ouidire/natif/CaptureService.kt:230` | Une erreur de stockage peut interrompre brutalement la séance |
| `r1-z04-010` | Moyen | `natif/android/app/src/main/java/fr/ouidire/natif/asr/Transcripteur.kt:64` | Un échec de création du décodeur laisse l’encodeur ouvert |
| `r1-z04-011` | Moyen | `natif/android/app/src/main/java/fr/ouidire/natif/asr/Transcripteur.kt:154` | L’échec d’une allocation peut laisser des tenseurs ONNX ouverts |
| `r1-z04-013` | Moyen | `natif/android/app/src/main/java/fr/ouidire/natif/CaptureService.kt:176` | Le délai publié cesse de progresser à la fin de la capture |
| `r1-z04-014` | Moyen | `natif/android/app/src/main/java/fr/ouidire/natif/reseau/Telechargeur.kt:172` | Une réponse partielle mal formée est ajoutée au fichier en cours |
| `r1-z05-001` | Moyen | `src/recorder.ts:530` | Une écriture initiale bloquée retient le micro et le verrou |
| `r1-z05-002` | Moyen | `src/recorder.ts:863` | Une transaction bloquée laisse croître la file audio au-delà de 300 s |
| `r1-z05-003` | Moyen | `src/recorder.ts:243` | Le refus d’une seconde demande masque le verrou d’écran obtenu |
| `r1-z05-004` | Moyen | `src/catchup.ts:27` | Le marquage des coupures peut interrompre une nouvelle prise active |
| `r1-z05-005` | Moyen | `src/catchup.ts:123` | Le rattrapage calcule sa progression sur une ancienne durée |
| `r1-z05-006` | Moyen | `src/catchup.ts:162` | Un rejet de sauvegarde du rattrapage peut échapper à l’appelant |
| `r1-z05-007` | Moyen | `src/transcription.ts:75` | Le moteur traite encore un énoncé pendant la pause du rattrapage |
| `r1-z05-008` | Moyen | `src/store.ts:155` | Une lecture refusée produit un second rejet lors de la modification |
| `r1-z05-009` | Moyen | `src/store.ts:356` | Une lecture refusée produit un second rejet lors de la suppression audio |
| `r1-z05-010` | Moyen | `src/store.ts:116` | La migration peut recréer une séance supprimée entre deux transactions |
| `r1-z05-011` | Moyen | `src/sessions.ts:384` | Une seule fiche à la date invalide bloque la liste des séances |
| `r1-z05-012` | Moyen | `src/import.ts:42` | Un import interrompu laisse une séance partielle marquée terminée |
| `r1-z05-013` | Moyen | `src/player.ts:119` | Le lecteur inclut les morceaux dont l’audio a été supprimé |
| `r1-z05-016` | Moyen | `src/sessions.ts:211` | Une séance sans texte permet d’annoncer une voix inexistante |
| `r1-z05-017` | Moyen | `src/speakers.ts:22` | Une reprise peut attribuer un ancien nom à une nouvelle voix |
| `r1-z05-018` | Moyen | `src/trace.ts:231` | Un départ écrit tardivement peut être attribué à l’absence suivante |
| `r1-z05-019` | Moyen | `src/transcription.ts:22` | Une requête de manifeste suspendue retarde l’accès aux séances |
| `r1-z05-020` | Moyen | `src/share.ts:53` | Une dictée incomplète est annoncée prête à être copiée |
| `r1-z06-001` | Moyen | `tests/e2e/dictee.spec.ts:42` | La dictée paraît en direct même si le fichier est déjà terminé |
| `r1-z06-002` | Moyen | `tests/e2e/seance.spec.ts:78` | La fiche initiale compte comme une tranche sauvegardée |
| `r1-z06-003` | Moyen | `tests/e2e/ecritures-tardives.spec.ts:157` | La liste des écritures est vide par construction pendant la rétention |
| `r1-z06-004` | Moyen | `tests/e2e/import.spec.ts:13` | Les cinq tests d’import contournent le bouton de sélection |
| `r1-z06-005` | Moyen | `tests/e2e/seance.spec.ts:177` | Le test du second onglet assimile le refus à la libération du micro |
| `r1-z06-006` | Moyen | `tests/e2e/rattrapage.spec.ts:157` | Le test de pause du rattrapage peut accepter une reprise prématurée |
| `r1-z06-009` | Moyen | `app/diagnostic.html:67` | Le diagnostic permet de copier un résumé encore vide |
| `r1-z07-001` | Moyen | `src/engine/asr.ts:305` | Le moteur traite encore un segment pendant la pause du rattrapage |
| `r1-z07-002` | Moyen | `src/engine/live.ts:134` | La durée dérive quand le micro fonctionne à 44,1 kHz |
| `r1-z07-003` | Moyen | `src/engine/live.ts:109` | Le dernier paquet incomplet du micro reste dans le tampon à l’arrêt |
| `r1-z07-006` | Moyen | `src/engine/modelstore.ts:260` | Un échec de nettoyage rend inutilisable une copie locale valide |
| `r1-z07-007` | Moyen | `src/engine/modelstore.ts:101` | Une copie tronquée du cache est comptée comme complète |
| `r1-z07-008` | Moyen | `src/engine/modelstore.ts:143` | Un échec d’écriture OPFS efface la copie réussie d’un autre chargement |
| `r1-z07-009` | Moyen | `src/engine/modelstore.ts:214` | Une reprise refusée par HTTP 416 interrompt le téléchargement |
| `r1-z07-010` | Moyen | `src/engine/asr.ts:138` | Les téléchargements parallèles rappellent une fonction RPC déjà supprimée |
| `r1-z07-011` | Moyen | `src/engine/asr.ts:158` | L’échec du décodeur laisse la session de l’encodeur ouverte |
| `r1-z07-012` | Moyen | `src/engine/tokenizer.ts:16` | Une ressource annexe bloquée peut immobiliser le chargement du modèle |
| `r1-z07-014` | Moyen | `src/engine/asr.ts:127` | Des filtres mel tronqués peuvent produire des caractéristiques nulles |
| `r1-z07-015` | Moyen | `src/engine/align.ts:309` | Le repli CTC peut donner une fin de mot antérieure à son début |
| `r1-z08-004` | Moyen | `tests/unit/config.test.ts:76` | BP-01 accepte l’ouverture de connect-src à tout huggingface.co |
| `r1-z08-005` | Moyen | `tests/unit/direct.test.ts:57` | Le plafond de la file est évalué après son vidage |
| `r1-z08-006` | Moyen | `tests/unit/direct.test.ts:76` | La reprise après deux énoncés peut sauter le troisième sans échec |
| `r1-z08-007` | Moyen | `tests/unit/doublures-enregistreur.ts:133` | La piste simulée échappe à la libération du micro |
| `r1-z08-008` | Moyen | `tests/unit/doublures-enregistreur.ts:101` | La doublure audio masque une inversion des tranches réécrites |
| `r1-z08-010` | Moyen | `tests/unit/enregistreur.test.ts:81` | Le test de démarrage raté écrase l’état du micro avant contrôle |
| `r1-z08-012` | Moyen | `tests/unit/enregistreur.test.ts:972` | Trois tests du journal tournent indéfiniment si la trace est absente |
| `r1-z08-014` | Moyen | `tests/unit/journal-essai.test.ts:477` | Le contrôle des champs confidentiels relit les données de test |
| `r1-z09-003` | Moyen | `tests/unit/modele-stockage.test.ts:151` | Le serveur simulé n’ignore jamais une demande Range |
| `r1-z09-004` | Moyen | `tests/unit/modele-stockage.test.ts:297` | La reprise elle-même simule le retour du réseau |
| `r1-z09-005` | Moyen | `tests/unit/modele-stockage.test.ts:72` | La doublure OPFS valide l’écriture avant la fermeture du flux |
| `r1-z09-006` | Moyen | `tests/unit/moteur-asr.test.ts:37` | Le compteur confond les deux tenseurs à libérer |
| `r1-z09-009` | Moyen | `tests/unit/rattrapage.test.ts:75` | Le rattrapage peut retranscrire le début à chaque bloc |
| `r1-z09-010` | Moyen | `tests/unit/rattrapage.test.ts:22` | Le texte antérieur peut disparaître pendant le rattrapage |
| `r1-z09-012` | Moyen | `tests/unit/rpc.test.ts:55` | Un appel RPC rejeté peut rester dans la file d’attente |
| `r1-z09-015` | Moyen | `tests/unit/sessions.test.ts:89` | La migration est comparée à sa propre entrée modifiable |
| `r1-z09-016` | Moyen | `tests/unit/speakers.test.ts:100` | La voix la plus proche coïncide avec la voix précédente |
| `r1-z09-019` | Moyen | `tests/unit/speakers.test.ts:148` | Un banc de filtres muet ou de mauvaise dimension passe le test |
| `r1-z09-020` | Moyen | `tests/unit/stockage-idb.test.ts:60` | Les plages IndexedDB deviennent de simples préfixes de texte |
| `r1-z09-021` | Moyen | `tests/unit/stockage-idb.test.ts:94` | La doublure autorise les écritures hors transaction valide |
| `r1-z09-024` | Moyen | `tests/unit/stockage-idb.test.ts:248` | Le contrôle après reconnexion observe la fiche rendue en mémoire |
| `r1-z10-001` | Moyen | `scripts/fetch-model.mjs:59` | Deux téléchargements concurrents peuvent altérer le modèle déjà vérifié |
| `r1-z10-002` | Moyen | `scripts/fetch-model.mjs:38` | Le miroir écrit toute la réponse avant de contrôler sa taille |
| `r1-z10-003` | Moyen | `scripts/serve.mjs:40` | Une réponse interrompue laisse le fichier ouvert en lecture |
| `r1-z10-004` | Moyen | `scripts/serve.mjs:81` | Une cible de requête invalide provoque une exception dans le serveur local |
| `r1-z10-005` | Moyen | `scripts/serve.mjs:111` | La substitution de version peut rendre le service worker de test invalide |
| `r1-z10-007` | Moyen | `playwright.config.ts:16` | Le test du site publié dépend aussi de la construction du site local |
| `r1-z10-008` | Moyen | `playwright.config.ts:19` | Playwright peut tester le site d’une autre copie du dépôt |
| `r1-z10-009` | Moyen | `natif/android/gradlew:243` | Le lanceur Gradle poursuit son exécution après une erreur de xargs |
| `r1-z10-010` | Moyen | `natif/android/app/build.gradle.kts:48` | Le cache Gradle peut masquer une modification des références de test |
| `r1-z01-015` | Faible | `natif/android/outils/decodage_python.py:48` | La détection de parole omet le dernier bloc complet du WAV |
| `r1-z01-019` | Faible | `natif/android/outils/analyse.py:108` | Des bornes de phrase reculent de 100 ms lors du découpage |
| `r1-z01-024` | Faible | `natif/android/outils/preparer-reperes.sh:16` | Un répertoire temporaire avec espaces casse la concaténation audio |
| `r1-z01-028` | Faible | `natif/android/outils/analyse.py:160` | Le bilan audio confond sourdine inconnue et absence de signalement |
| `r1-z02-014` | Faible | `src/main.ts:444` | Le libellé français des extraits de locuteurs hérite de la transcription |
| `r1-z02-015` | Faible | `src/main.ts:1181` | Le statut indique encore un chargement quand les commandes sont actives |
| `r1-z03-006` | Faible | `tests/e2e/reprise.spec.ts:108` | Une reprise depuis la fiche peut changer l’identité de la séance |
| `r1-z03-007` | Faible | `tests/e2e/reprise.spec.ts:151` | La somme audio peut masquer une tranche affectée au mauvais morceau |
| `r1-z03-008` | Faible | `tests/support/app.ts:117` | Le bandeau de prise peut masquer une alerte dans le test |
| `r1-z03-009` | Faible | `tests/support/app.ts:198` | La durée du direct inclut les octets de la copie de secours |
| `r1-z03-010` | Faible | `tests/support/wav.ts:15` | Le lecteur de référence accepte un échantillon PCM incomplet |
| `r1-z03-011` | Faible | `tests/captures/playwright.config.ts:3` | La commande des captures échoue dans un environnement vierge |
| `r1-z03-012` | Faible | `tests/e2e/main-robustesse.spec.ts:113` | L’attente de fin du rattrapage peut réussir sur l’accueil |
| `r1-z03-013` | Faible | `tests/e2e/diagnostic.spec.ts:114` | Le contrôle du journal détaillé accepte un extrait de la dictée |
| `r1-z03-014` | Faible | `tests/support/app.ts:245` | Un abandon IndexedDB peut bloquer la préparation de séance |
| `r1-z04-015` | Faible | `natif/android/app/src/main/java/fr/ouidire/natif/MainActivity.kt:153` | L’écran peut proposer de reprendre un téléchargement de 0 Mo |
| `r1-z04-016` | Faible | `natif/android/app/src/debug/java/fr/ouidire/natif/EssaiTranscription.kt:96` | Un jeu de références vide peut faire réussir le contrôle du WER |
| `r1-z04-017` | Faible | `natif/android/app/src/test/java/fr/ouidire/natif/AucuneAutreConnexionTest.kt:28` | Le contrôle des connexions ne lit que les dossiers java |
| `r1-z04-018` | Faible | `natif/android/app/src/test/java/fr/ouidire/natif/reseau/TelechargeurTest.kt:237` | Le test du délai d’inactivité dépend de la charge de la machine |
| `r1-z04-019` | Faible | `natif/android/app/src/test/java/fr/ouidire/natif/reseau/TelechargeurTest.kt:64` | Les fils du serveur d’essai survivent à la fin du test |
| `r1-z05-014` | Faible | `src/player.ts:163` | La position affichée ne revient pas à zéro lors du rembobinage |
| `r1-z06-007` | Faible | `tests/e2e/continuite.spec.ts:99` | Trois contrôles de continuité attendent une seconde exacte |
| `r1-z06-008` | Faible | `tests/e2e/partage.spec.ts:103` | Le rappel de partage dépend de l’observation exacte de 62 secondes |
| `r1-z06-010` | Faible | `app/diagnostic.html:76` | Le journal détaillé laisse croire qu’il inclut des mots de la réunion |
| `r1-z06-011` | Faible | `app/index.html:125` | L’app attribue au navigateur un effacement qui peut ne pas avoir eu lieu |
| `r1-z06-012` | Faible | `app/index.html:165` | L’avertissement exclut à tort tout accès hors connexion aux séances |
| `r1-z06-013` | Faible | `app/style.css:584` | Un nom de fichier long peut élargir la fiche au-delà de l’écran |
| `r1-z06-014` | Faible | `docs/maquettes/seance.html:38` | La durée de la séance dépasse le temps écoulé dans la maquette |
| `r1-z07-004` | Faible | `src/engine/live.ts:208` | L’URL temporaire du processeur reste active si son chargement échoue |
| `r1-z07-005` | Faible | `src/engine/live.ts:430` | Une suite vide fait perdre la majuscule à la phrase suivante |
| `r1-z07-013` | Faible | `src/engine/asr.ts:85` | Le découpage ignore la dernière fenêtre de silence de 100 ms |
| `r1-z07-016` | Faible | `src/engine/speakers.ts:120` | Le locuteur retenu peut différer de celui de la plus longue phrase |
| `r1-z07-017` | Faible | `src/engine/speakers.ts:169` | Une pause de 0,4 s peut être ignorée à cause de l’arrondi |
| `r1-z08-001` | Faible | `tests/unit/audio.test.ts:45` | Le test du repli à 48 kHz accepte un signal entièrement silencieux |
| `r1-z08-002` | Faible | `tests/unit/cache.test.ts:48` | Le test des en-têtes d’isolation accepte une réponse sans COEP |
| `r1-z08-003` | Faible | `tests/unit/config.test.ts:11` | B-006 vérifie devHost au lieu de l’exposition de ouiDire |
| `r1-z08-009` | Faible | `tests/unit/doublures-rattrapage.ts:85` | La doublure de rattrapage termine pendant une pause demandée |
| `r1-z08-011` | Faible | `tests/unit/enregistreur.test.ts:509` | Le test de la relecture en échec accepte une relecture jamais lancée |
| `r1-z08-013` | Faible | `tests/unit/enregistreur.test.ts:1159` | Le test de la fiche de départ valide aussi le texte de la tranche |
| `r1-z08-015` | Faible | `tests/unit/langues-modele.test.ts:33` | Le test de model.json accepte aussi voice-model.json |
| `r1-z09-001` | Faible | `tests/unit/locuteurs-seance.test.ts:128` | Extrait d’une voix réduit au seul caractère « … » accepté |
| `r1-z09-002` | Faible | `tests/unit/modele-stockage.test.ts:147` | La progression peut omettre le jalon de reprise |
| `r1-z09-007` | Faible | `tests/unit/moteur-asr.test.ts:72` | Un chargement unique peut laisser le modèle vocal inutilisable |
| `r1-z09-008` | Faible | `tests/unit/moteur-asr.test.ts:94` | Le test accepte un arrêt presque immédiat du worker |
| `r1-z09-011` | Faible | `tests/unit/rpc.test.ts:28` | Les temporisations RPC survivent aux assertions |
| `r1-z09-013` | Faible | `tests/unit/sessions.test.ts:19` | La séance annoncée en français peut être enregistrée en anglais |
| `r1-z09-014` | Faible | `tests/unit/sessions.test.ts:25` | Le dernier morceau suffit à satisfaire le test d’enregistrement |
| `r1-z09-017` | Faible | `tests/unit/speakers.test.ts:116` | La phrase la plus longue est aussi la dernière |
| `r1-z09-018` | Faible | `tests/unit/speakers.test.ts:127` | La coupure à exactement 0,4 s peut être perdue |
| `r1-z09-022` | Faible | `tests/unit/stockage-idb.test.ts:180` | Une troisième tentative de connexion resterait acceptée |
| `r1-z09-023` | Faible | `tests/unit/stockage-idb.test.ts:232` | La modification prétendument unique est idempotente |
| `r1-z09-025` | Faible | `tests/unit/stockage-idb.test.ts:288` | La lecture sans écriture peut rendre le format ancien |
| `r1-z10-006` | Faible | `scripts/serve.mjs:84` | Le journal du serveur conserve et renvoie tout l’historique des requêtes |
| `r1-z10-011` | Faible | `scripts/measure-audio-formats.mjs:3` | La mesure audio décrit comme une minute un extrait de 35,9 secondes |
