# Documentation du domaine

Comment les skills d'ingénierie lisent la documentation du domaine de ce dépôt. Organisation : **un seul contexte**.

## Avant d'explorer, lire

- `GLOSSARY.md` à la racine du dépôt.
- `docs/adr/` : les décisions d'architecture qui touchent la zone de travail.

Si ces fichiers n'existent pas encore, continuer sans le signaler. Ils sont créés au fil de l'eau, quand un terme ou une décision est tranché.

## Utiliser le vocabulaire du glossaire

Quand une sortie nomme un concept du domaine (titre d'issue, proposition, hypothèse, nom de test), employer le terme défini dans `GLOSSARY.md`, sans dériver vers des synonymes qu'il écarte. Un concept absent du glossaire signale soit un vocabulaire inventé, soit un vrai manque à combler.

## Signaler les conflits avec un ADR

Si une sortie contredit un ADR existant, le dire explicitement au lieu de passer outre :

> _Contredit l'ADR-0002 (moteur CPU imposé), mais mérite d'être rouvert parce que…_
