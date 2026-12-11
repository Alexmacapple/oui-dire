# Audit de logique : 84cb9e9...64392a5

Mode hybride, profondeur standard, tête 64392a5. Trois candidats : écritures du journal d'essai avec plafond (p01), numérotation des morceaux (a01), ordre de démarrage de la page de diagnostic (p02). 13 obligations, 6 constats, tous mesurés (sondes `node --test` et graines pures sur une copie jetable, doublures en mémoire avec une retenue de `savePiece` ajoutée dans la copie). Il s'agit d'une recherche bornée de contre-exemples, pas d'une preuve. Les suites unitaires `journal-essai` et `enregistreur` passent sur la copie (61/61).

## Violations confirmées

- **logic-p01-103, medium, measured** (src/recorder.ts:337). Obligation : « le stockage la garde si et seulement si l'écriture réussit » (docs/fonctionnement.md:161). Contre-exemple S2 : la tranche A est retenue, la tranche B attend derrière elle, puis `stop()`. `drainWrites` expire au bout de 30 s : l'arrêt est rejeté, le verrou rendu et `closed=true`. A aboutit ensuite, mais `stamped` refuse son entrée parce que le morceau est clos. B part, `stamp` rend `null` pour la même raison, et la copie de B est la mémoire, sans l'entrée de A. Mesuré : 2 tranches stockées, `savedSeconds` 10, journal stocké `[start, stop]`, aucune entrée « save ». Deux écritures ont réussi, aucune n'a d'entrée. Hypothèse : une transaction bloquée finit par aboutir. Le comportement de `closed` est antérieur au diff.
- **logic-p01-101, low, measured** (src/recorder.ts:347). Constat déjà mesuré par la relecture précédente, repris ici. Au plafond, une entrée « save » écrite puis refusée par `stamped()` est effacée par l'écriture suivante.
- **logic-p01-102, low, measured** (src/recorder.ts:347). Obligation : « départ écrit » ou « départ non écrit » (docs/protocoles/arriere-plan-telephone.md:63). Contre-exemple S1, une conséquence de p01-101 : la mémoire est à 4 998, `hidden` porte le journal à 4 999 et lance l'écriture du départ, un `mute` arrive pendant l'écriture (5 000), puis l'écriture réussit. Le stockage contient alors 1 entrée `departure`. Après la tranche suivante, il n'en contient plus. `summarizeTrace` donne `departureSaved=false` et le rapport affiche « départ non écrit ».

## Conflits de contrat

Aucun. Le plafond (o02) et la règle « si et seulement si » (o01) ne sont pas incompatibles : seule l'implémentation choisit de sacrifier o01 (voir q01).

## Risques

- **logic-p01-104, low, measured** (src/trace.ts:248). Dans S1, le morceau est arrêté normalement (état « done »), mais le repère « stop » a été refusé au plafond. Le rapport affiche « durée inconnue … départ non écrit … ni retour ni arrêt notés : l'app a pu être arrêtée par le système ». La ligne de troncature figure à côté. Or le protocole (l. 75) lit « ni retour ni arrêt notés » comme un échec de la version web.
- **logic-p01-105, low, measured** (src/trace.ts:199). Avec la graine P1, un journal complet d'exactement 5 000 entrées (la dernière est l'écriture finale) donne `truncated=true` et la ligne « la suite du morceau n'est pas notée ». Sur un morceau interrompu, la même condition masquerait la ligne « clos à la réouverture ».
- **logic-a01-101, low, measured** (src/trace.ts:269). Cas : un morceau de cette version tué avant sa première tranche, après une écriture initiale réussie avec `trace: []`. La graine P2 donne « sans journal d'essai (enregistré avant le journal, ou aucune écriture réussie) » : les deux causes annoncées sont fausses, et la ligne « clos à la réouverture » est absente. La partie enregistreur est raisonnée (recorder.ts:314, 395-399), et la réouverture n'a pas été retracée.

## Questions

- **q01** : au plafond, laquelle des deux entrées doit être sacrifiée, l'entrée « save » déjà stockée ou le repère noté pendant l'écriture ? Le test ajouté (enregistreur.test.ts:939) n'affirme que la longueur et accepte les deux.
- **q02** : après une clôture sur écritures bloquées, le verrou est rendu mais les écritures en file continuent de modifier la fiche. Est-ce voulu ? (Antérieur au diff.)
- **q03** : si `listSessions` ne se règle jamais, le champ reste sur « Lecture du journal… » sans délai, et le bouton de copie copie ce texte. Faut-il un délai ?

## Chemins non couverts et ignorés

- p02 n'a donné aucun contre-exemple. Ce résultat est raisonné : le test e2e n'a pas été exécuté, car Playwright était exclu.
- Le vrai IndexedDB n'a pas été exercé (doublures en mémoire seulement).
- La conservation de `trace: []` à la réouverture n'a pas été retracée.
- L'ordre réel des événements `visibilitychange`, `freeze` et `resume` sur téléphone n'a pas été observé.
- Ignorés : CHANGELOG.md (texte seulement) et les résultats sous visual-tests/_results.
