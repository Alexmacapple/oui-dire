# Contrôle de comportement avant/après (sg-process-check)

- Mode : hybrid (fonctions pures et enregistreur mesurés, page diagnostic raisonnée)
- Avant : `84cb9e9` ; après : `64392a5` (`64392a54852df74e8bec5135a8850b03f5410c79`)
- Mesure : `node --test` (Node 26.13.0) sur deux copies `git archive` dans le scratchpad, sondes sans assertion, mêmes entrées des deux côtés ; 4 sondes, 4 réussies, des deux côtés
- Hors périmètre : `visual-tests/_results/run.json`, modifié dans l'arbre de travail mais non commité

| Unité | Verdict | Mesuré | Raisonné |
|---|---|---|---|
| u01 `Recording.stamped` (src/recorder.ts) | behavior-changed | 3 | 0 |
| u02 `piecesTraceReport` (src/trace.ts) | behavior-changed | 3 | 0 |
| u03 `boot` / `showTrace` (src/diagnostic.ts) | behavior-changed | 0 | 3 |

Aucune nouvelle erreur. Aucune surprise : aucune mesure ne contredit le raisonnement.

## Mesuré

### u01 : plafond du journal d'essai

| Seed | Entrée | Avant | Après | Delta |
|---|---|---|---|---|
| 2 | journal à 4999 ; une tranche part avec la dernière place ; un repère `mute` est noté pendant l'écriture | mémoire 5001 `[mute, save]` ; stockage final 5001 | mémoire 5000 `[unmute, mute]` ; stockage final 5000 `[unmute, mute]` | output-changed |
| 1 | tranche écrite loin du plafond | 2/2, puis 4/4 après l'arrêt | identique | identical |
| 3 | journal plein, `stamp` rend null | 5000/5000 | identique | identical |

À juger : le plafond tient, mais au plafond le journal final perd l'entrée `save` de la dernière écriture réussie, remplacée par le repère. Juste après cette écriture, le stockage contient `[unmute, save]` et la mémoire `[unmute, mute]` ; l'écriture suivante aligne le stockage sur la mémoire. Le cas n'arrive qu'à 5000 événements.

Pour rejouer : `node --test tests/unit/sonde-enregistreur.test.ts` dans chaque arbre.

### u02 : titres « Morceau i sur N »

| Seed | Entrée | Avant (réplique inline) | Après | Delta |
|---|---|---|---|---|
| 2 | [sans trace, avec journal, trace vide] | 7 lignes, un seul titre « Morceau 1 sur 1 » | 9 lignes : « 1 sur 3 : sans journal… », « 2 sur 3 », « 3 sur 3 : sans journal… » | output-changed |
| 1 | 2 morceaux avec journal | 14 lignes, « 1 sur 2 », « 2 sur 2 » | identique | identical |
| 3 | aucun morceau | 0 ligne | 0 ligne | identical |

La colonne « Avant » est mesurée sur une réplique exacte de l'expression de `showTrace` à `84cb9e9`, car `piecesTraceReport` n'existe pas à cette révision. Le seed 3 ne peut pas être atteint depuis la page : `showTrace` ne retient qu'une séance dont au moins un morceau a un journal.

Pour rejouer : `node --test tests/unit/sonde-trace.test.ts`.

## Raisonné (confiance haute)

### u03 : démarrage de diagnostic.html

| Seed | Entrée | Avant | Après | Delta |
|---|---|---|---|---|
| 2 | ouverture IndexedDB bloquée, ou `listSessions` rejette | blocage : page figée, ni environnement ni moteur | moteur prêt, environnement affiché, journal sur « Lecture du journal… » ; en cas de rejet, « Journal illisible : … » | now-recovers |
| 1 | séance tracée, lecture rapide | lecture puis moteur, en série ; champ vide pendant la lecture | « Lecture du journal… », puis le rapport ; moteur chargé en parallèle | latency-changed |
| 3 | aucune séance | « Aucun enregistrement… » | bref libellé d'attente, puis le même message | latency-changed |

Aucune promesse rejetée sans gestionnaire : le `void showTrace()` est sûr, car tout le corps asynchrone est dans le `try`. Aucun délai d'abandon : si le blocage est permanent, le libellé d'attente reste affiché indéfiniment. Le test e2e ajouté couvre le seed 2, mais il n'a pas été exécuté ici, conformément à la consigne.

## Ponts

- `impacted_ui_routes` : `/diagnostic.html` (medium).
- Non couvert : la page réelle (DOM, IndexedDB, modèle), l'effet de la perte de l'entrée `save` sur `summarizeTrace` et la latence réelle sur téléphone.
