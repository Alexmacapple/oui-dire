# Audit des frontières : e3f8f88..de6e794

Périmètre : ce qui a été livré depuis e3f8f88, jusqu'à de6e794 (version publiée sur Pages). Tranche récente seulement.

## Constats

- **B-001, faible, sortie de données** : `app/diagnostic.html:69` affirme « seulement des heures, des durées et des compteurs ». Le journal copié contient aussi l'agent utilisateur (modèle et version du système) et les fins d'énoncés (`segmentEnds`, le rythme de parole). Il ne contient ni texte, ni audio, ni titre de séance.
- **B-002, faible, sortie de données** : `src/diagnostic.ts:101` retient la séance la plus récente qui a un journal. Elle peut être une vraie réunion et non l'essai. Seule garde : l'avertissement de la page.

## Sorties sans approbation établie

- Presse-papiers, puis ticket public : la copie se fait par l'action de la personne, avec un avertissement à lire. L'agent utilisateur et les fins d'énoncés ne sont pas masqués.
- Réseau : aucune sortie ajoutée.

## Frontières hors périmètre

- **Identité** : aucune dans l'app.
- **Rendu** : `textarea.value` et `textContent`, aucune insertion de HTML.
- **Propriété** : identifiants lus en local uniquement.
- **Modes** : aucun mode ajouté.

## Fichiers non lus

- `tests/` : aucune frontière de confiance.
