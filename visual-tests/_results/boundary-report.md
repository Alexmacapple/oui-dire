# Audit des frontières : 84cb9e9...64392a5

Périmètre : `git diff 84cb9e9...64392a5` (head 64392a54852df74e8bec5135a8850b03f5410c79), base imposée par la demande. Le travail non committé est hors périmètre.

## Constats (par gravité)

- **B-001, faible, sortie de données** : `app/diagnostic.html:69` affirme « seulement des heures, des durées et des compteurs ». Le journal copié contient aussi l'agent utilisateur (`src/diagnostic.ts:117`) et les fins d'énoncés (`segmentEnds`, `src/trace.ts:259`), donc le rythme de la parole. Ni texte, ni audio, ni titre de séance. Constat antérieur au diff, non aggravé : les nouvelles lignes « Morceau i sur N : sans journal » ne portent aucune donnée.
- **B-002, faible, sortie de données** : `src/diagnostic.ts:110-112` retient la séance la plus récente qui a un journal, qui peut être une vraie réunion et non l'essai. Seule garde : l'avertissement `app/diagnostic.html:70`. Inchangé par le diff.

## Sorties sans approbation établie

- Presse-papiers puis ticket public : le clic de la personne et l'avertissement établissent l'approbation du geste, pas celle du contenu exact (agent utilisateur et fins d'énoncés non masqués).
- Réseau : aucune sortie ajoutée. Recherche sur `src/` des motifs `fetch(`, `sendBeacon`, `XMLHttpRequest`, `WebSocket` : seules des lectures de fichiers statiques et du modèle (`diagnostic.ts:81`, `transcription.ts:22`, `engine/tokenizer.ts:16`, `engine/modelstore.ts:195`), aucune ne reçoit le journal. La CSP des pages limite `connect-src` à l'origine et aux hôtes du modèle.

## Frontières

- **Sortie et approbation** : traitée ci-dessus.
- **Rendu de données reçues** : le rapport est inséré comme texte. `traceText.value = ...` sur un `<textarea readonly>` (`src/diagnostic.ts:107-121`), y compris le message d'erreur `Journal illisible : ...`. Recherche de `innerHTML`, `insertAdjacentHTML`, `outerHTML` dans `src/` : une seule occurrence, `src/main.ts:138`, avec des tracés d'icône écrits en dur, hors diff et sans donnée du journal. Aucun chemin HTML.
- **Modes qui coupent un contrôle** : le faux `IDBFactory.prototype.open` n'existe que dans `tests/e2e/diagnostic.spec.ts:111-125`, injecté par `page.addInitScript` à l'exécution du test, jamais dans le code livré. Recherche de `IDBFactory` dans `src/`, `app/`, `scripts/` et `site/` : aucune occurrence. La publication (`.github/workflows/pages.yml`) ne téléverse que `site/`, produit par `scripts/build.mjs` (aucune référence à `tests/`), et les tests Playwright n'y tournent pas. Le faux ne coupe d'ailleurs aucun contrôle de sécurité : il retarde l'ouverture de la base `oui-dire`. Pas de fuite possible dans le site publié.
- **Identité** : hors périmètre, aucune identité, rôle ni permission dans l'app ni dans le diff.
- **Identifiant lié à son propriétaire** : hors périmètre, aucun identifiant issu d'une requête ou d'un fichier externe ; les séances viennent du stockage local de même origine.

## Couverture

- Lus en entier : `src/trace.ts` (types, `traceReport`, `piecesTraceReport`), `src/diagnostic.ts` (55-175), hunk de `tests/e2e/diagnostic.spec.ts`, `app/diagnostic.html` (55-85).
- Lus par le diff : `src/recorder.ts` (plafond du journal, sans frontière), `tests/unit/enregistreur.test.ts`, `tests/unit/journal-essai.test.ts`.
- Non lus : `docs/`, `CHANGELOG.md`, `visual-tests/_results/*` (aucune frontière) ; `src/store.ts` hors diff.
- Non exécuté : aucun build, test ni Playwright, comme demandé ; le contenu réel de `site/` n'a pas été inspecté au-delà de la recherche textuelle de `IDBFactory`.
