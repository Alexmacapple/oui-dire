# Audit de logique : e3f8f88..de6e794

Mode hybride (fonctions pures mesurées avec des journaux synthétiques), 10 constats mesurés et 4 raisonnés. Trois candidats : écritures du journal (p01), calcul du résumé (a01), message « Prête » (a02). Contre-exemples bornés, pas une preuve.

## Violations confirmées

- **logic-p01-001, medium, measured** (src/trace.ts:89) : start, 4 s de parole, hidden, 1,5 s, track ended (avant tout visible) puis stop. Journal stocké : start,hidden,save,save,ended,cut,save,save,save,save. summarizeTrace : absence to=null, saves=5, segmentsSaved=1, audioSaved=5,5 s, away.count=1 (délai 0,021 s). L'unique énoncé a été produit par le rattrapage d'arrêt après ended, pourtant compté comme « transcrit pendant l'absence » et comme délai à l'arrière-plan. Recoupe r1-z01-001.
- **logic-p01-002, medium, measured** (src/recorder.ts:288) : Tranche de 5 s en cours d'écriture et retenue (storage.sliceHold), puis hidden. Après settle : journal stocké vide (pas même 'start'), en mémoire 'start,hidden'. L'écriture du départ n'est partie qu'après la libération de la tranche (start,hidden,save,save). Si le système arrête l'app pendant cette attente, aucune trace du départ ni du démarrage n'est stockée.
- **logic-a01-001, medium, measured** (src/trace.ts:90) : M3' : hidden à 6 s (1 énoncé), capture suspendue, au retour ended+cut à 40 s, rattrapage de l'arrêt sauvegarde l'énoncé 2 à 41,5 s, visible noté à 41,6 s. Sortie : absence saves=3, segmentsSaved=1, audioSaved=1 ; away {count:1, median:35,7, p95:35,7}. M2 (coupure pendant l'absence, visible jamais noté car closed) : segmentsSaved=2, away médiane 12,5 s, 5 sauvegardes. Recoupe r1-z01-001.
- **logic-a01-002, medium, measured** (src/trace.ts:73) : M6 : save(10 s, heard 10), suspension silencieuse, save(40 s, heard 12), save(45 s, heard 17), énoncé fini à 10,5 s d'audio. heardAt interpole t=17,5 s ; délai rangé premier plan 22,5 s (p95 22,5 s) ; vrai délai entre 1,5 s et 29,5 s selon la place de la suspension. Erreur bornée par la durée de la suspension, pas par « quelques secondes ».
- **logic-p01-003, low, measured** (src/recorder.ts:339) : Journal porté à 4 999 entrées, tranche en vol (stamp OK, copie à 5 000), un 'unmute' arrive pendant l'écriture (5 000 en mémoire), la tranche réussit : stamped() pousse sans contrôle -> 5 001 en mémoire ; l'écriture suivante (départ) recopie ce journal : 5 001 entrées stockées (> 5 000 déclarées). Recoupe r1-z01-004.
- **logic-a01-004, low, measured** (src/trace.ts:89) : M14 : journal fini sur hidden(15 s) + écriture du départ à 15,01 s, état recording. Ligne : « Absence 1 : 0 s, audio non capté 0 s, 1 sauvegarde ... pas de retour avant la fin du journal ». La durée réelle de l'absence et l'audio perdu sont inconnus, rendus comme 0 s mesurées.
- **logic-a01-005, low, measured** (src/trace.ts:90) : M5a/M5b : même absence, écriture du départ à t=hidden (même ms) -> saves=0 ; à hidden+1 ms -> saves=1. M7b/M7c : à égalité de t, l'ordre dans le tableau n'influe pas (tri stable, comparaison stricte). Recoupe r1-z04-001.
- **logic-a01-008, low, reasoned** (src/diagnostic.ts:117) : showTrace écrit en première ligne navigator.userAgent (diagnostic.ts l.117) et les Données brutes contiennent segmentEnds (M12 : "segmentEnds":[7]). Le userAgent n'est ni une heure, ni une durée, ni un compteur, contrairement à « seulement des heures, des durées et des compteurs ». Aucun texte : M12 confirme que le texte « secret » n'apparaît pas.
- **logic-a01-009, low, reasoned** (src/diagnostic.ts:118) : Séance de 3 morceaux dont seul le 3e a un journal : le rapport titre « Morceau 1 sur 1 », car pieces = traced.pieces.filter(trace?.length) puis index+1 / pieces.length. Recoupe r1-z02-006.

## Conflits de contrat

- « Le départ à l'arrière-plan est écrit aussitôt / tout de suite » vs écriture mise en file derrière this.writes (mesuré : rien de stocké tant qu'une tranche en vol ne finit pas).
- « Sauvegardes faites pendant l'absence / sauvegardés avant le retour » (sens : stockage acquis) vs entrée save datée au départ de l'écriture (« Son heure est celle du départ »).
- « Le rattrapage ne crédite jamais un essai du direct » vs résumé qui range les écritures du rattrapage d'arrêt dans une absence sans retour.
- « 5 000 entrées au plus » vs stamped() sans contrôle (5 001 stockées, mesuré).
- L'issue #20 exige « aucun audio, texte ni donnée de réunion dans les diagnostics publiés », mais le rapport contient la date/heure de la séance et le rythme de la parole (segmentEnds, heures des sauvegardes), ce que app/diagnostic.html l.70 reconnaît explicitement en demandant une vérification avant collage dans un ticket public. Les deux sources ne s'accordent pas sur ce qu'est une « donnée de réunion ».

## Risques

- **logic-p01-004, low, measured** (src/recorder.ts:392) : visibilityState='hidden' avant la fin de Recording.start(), puis 6 s d'audio, visible, 5 s, stop. Journal : start,save,visible,save,save,save. Aucun 'hidden', absences=0 : le rapport dit « Aucun passage à l'arrière-plan » et le 'visible' orphelin est ignoré (trace.ts:110 close() sans left).
- **logic-p01-005, low, reasoned** (src/trace.ts:90) : Une tranche part juste avant ou après hidden, la page est suspendue, la transaction se termine au retour, après visible. L'entrée save porte t=départ (< visible) : elle compte comme sauvegarde et énoncés « sauvegardés avant le retour », et lagAtReturn utilise son transcribed, alors que le stockage ne la contenait pas pendant l'absence.
- **logic-a01-003, medium, measured** (src/trace.ts:136) : M4 : témoin au premier plan, aucun trou de capture, 12 s de rattrapage après l'arrêt (heard figé à 16, dernière écriture à 28 s). Première ligne : « audio non capté 12 s ». M2 : absence sans retour à cause de la coupure, audio non capté 18,1 s dont ~17 s de rattrapage après fermeture du micro.
- **logic-a01-006, low, measured** (src/trace.ts:90) : M15 : écriture à 19,99 s (t = départ de l'écriture), visible à 20 s ; comptée pendant l'absence : saves=2, segmentsSaved=2, audioSaved=15, lagAtReturn=0, même si la transaction ne finit qu'après le retour (« sauvegardés avant le retour » non garanti).
- **logic-a01-007, low, reasoned** (src/trace.ts:155) : piece.state === 'recording' pour une séance encore active dans un autre onglet, ou dont l'écriture finale est restée bloquée : le rapport affirme « l'app a été fermée ou arrêtée par le système sans arrêt demandé ».

## Questions

- Le savePiece initial de start() est une écriture réussie de la fiche sans entrée save, et le journal stocké reste [] jusqu'à la première tranche (~5 s) ou au premier départ : « chaque écriture réussie » doit-il l'inclure, et 'start' doit-il être stocké dès le démarrage ?
- Un départ pendant le rattrapage d'arrêt (ending) est noté mais n'écrit pas (!this.ending) : il ne sera stocké que par une écriture ultérieure du rattrapage ou la fiche finale. Le protocole dit que le départ déclenche toujours une écriture : est-ce voulu ?
- Les énoncés ajoutés plus tard par catchup.ts (amendSession, sans entrée au journal) deviennent « non datés », que trace.ts:46 attribue à « journal tronqué, ou app arrêtée avant d'écrire » : faut-il les distinguer ?
- Le rapport copié contient userAgent, date de création de la séance et les fins d'énoncés (segmentEnds) : ces horodatages sont-ils des « données de réunion » au sens du critère confidentialité de #20, le journal étant collé dans un ticket ?
- Le rattrapage d'un morceau coupé pendant l'absence doit-il être exclu de l'absence (fin de l'absence à 'ended'/'cut', ou écritures postérieures à 'cut' rangées à part) ? Choix de conception à trancher par Alex.
- La ligne globale « audio non capté » doit-elle s'arrêter au dernier événement avant l'arrêt du micro (live.stop) ? Aucune source déclarée ne la définit.
- Faut-il une marque de reprise de l'audio après 'stalled' (ou à la reprise après mute/freeze) pour borner l'interpolation de heardAt ?
- Une absence sans retour devrait-elle afficher « durée inconnue » plutôt que 0 s quand le journal finit sur l'écriture du départ ?
- Le modèle est conservé aujourd'hui (missingBytes 0) mais le stockage peut être évincé plus tard si persisted() est refusé, ou après plusieurs jours sans visite dans un onglet Safari non installé. « Prête, hors connexion » décrit l'état présent : faut-il nuancer ? Réserve déjà notée dans #19.

## Non couvert

- Ordre réel de ended/visible/freeze/resume sur iPhone et Android, et reprise d'une transaction IndexedDB après suspension : non mesurable ici (déclaré inconnu dans #20).
- reconnecting() de store.ts : une première tentative qui aurait commité puis rapporté une perte de connexion, suivie d'un second échec, laisserait une entrée save stockée pour une écriture vue comme refusée (puis écrasée par la suivante). Non mesuré, hors doublures.
- Fenêtre entre la fin du dernier drainWrites et closed=true (await screen.stop()) : événements de piste notés en mémoire jamais stockés (point e) ; non mesuré à nouveau.
- Tests e2e (diagnostic.spec.ts) et build non lancés (interdits par le cadrage) ; sélection de séance de diagnostic.ts non modélisée. Probe P6 (départ pendant le rattrapage) non conclusive : l'arrêt s'était terminé avant le départ simulé.
- Aucun test unitaire n'exerce ordered() (entrée non triée), les centiles avec n>1, deux absences, une égalité de t hidden/save, ni le rattrapage après coupure ; M7 et M8' mesurent qu'ordered() et le centile au rang le plus proche sont corrects sur les cas joués (n=1,2,3,20,21 ; entrée permutée).
- Hypothèses non vérifiées : piece.segments (finals) est en ajout seul et son index i correspond au i+1-ième énoncé compté par save.segments ; live.total repart de 0 pour chaque morceau (segment.end et heard dans le même repère).
- Journal stocké malformé : une entrée sans heard donne « audio non capté NaN s » (M11) ; une entrée sans t rend lastNoted NaN et la séance est ignorée en silence par showTrace (raisonné, non exécuté : showTrace dépend du DOM et d'IndexedDB). Aucune obligation déclarée de validation.
- showTrace (sélection de séance, numérotation, en-tête userAgent) n'a pas été exécuté : analyse par lecture seulement ; le test e2e n'a pas été lancé (consigne).

## Message « Prête » (a02)

Les trois critères de #19 sont tenus : refus de stockage, un seul état cohérent ; app et modèle disponibles, « Prête, hors connexion » ; preuve manquante (rejet ou page non contrôlée), « Prête. ». Aucun contre-exemple.
