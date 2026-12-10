# Bilan de la première version d'Ouï-dire

État au 10 décembre 2026. Ce bilan reprend le récapitulatif final publié sur la spec, [issue #1](https://github.com/Alexmacapple/oui-dire/issues/1#issuecomment-7597787536), nettoyé pour un lecteur extérieur. Le fonctionnement technique est décrit dans [`fonctionnement.md`](fonctionnement.md) ; la mission de livraison dans [`goal-v1.md`](goal-v1.md).

Les identifiants entre parenthèses (B-001, logic-005, m4…) renvoient aux relectures internes du code (relecture Fable, audits ShipGuard), qui ne sont pas publiées dans le dépôt.

## État en bref

- Les douze tickets confiés aux agents (#2 à #4, #6 à #14) sont fermés, chacun avec un commentaire de preuve.
- Premier lot, commit `22bd83a` : 144 tests de bout en bout sur 144 et 79 tests unitaires sur 79, déployé par le [run Pages 48616483920](https://github.com/Alexmacapple/oui-dire/actions/runs/48616483920). Test de fumée contre le site publié : 2 sur 2, WER 0,0 %.
- Second lot de correctifs, commit `c8e16cf`, déployé par le [run Pages 48627601166](https://github.com/Alexmacapple/oui-dire/actions/runs/48627601166) : 152 tests de bout en bout sur 154 sur `ae20d1b`. Les deux échecs venaient de l'ancienne version du test logic-004, corrigée dans `c8e16cf` puis rejouée avec succès (2 sur 2). 129 tests unitaires sur 129. Test de fumée en ligne : 2 sur 2, WER 0,0 %, CSP active.
- Dans les deux cas, la version publiée est identique à la version testée.
- Restent ouverts : les deux tickets humains #15 et #16 ; les réserves listées plus bas.

## Tickets fermés

| Ticket | Objet | Preuve | Résultat décisif |
|---|---|---|---|
| [#2](https://github.com/Alexmacapple/oui-dire/issues/2) | Dictée locale sur le moteur CPU | [preuve](https://github.com/Alexmacapple/oui-dire/issues/2#issuecomment-7579203603), [inspection d'Earshot](https://github.com/Alexmacapple/oui-dire/issues/2#issuecomment-7578483323) | WER 7,1 % dans les deux navigateurs, isolé et à un seul fil ; fichier du modèle altéré refusé |
| [#3](https://github.com/Alexmacapple/oui-dire/issues/3) | Direction visuelle | [preuve](https://github.com/Alexmacapple/oui-dire/issues/3#issuecomment-7579817439) | `DESIGN.md`, contrastes de texte d'au moins 4,5:1, maquettes des quatre écrans ; geste d'arrêt « non vérifié » à la fermeture |
| [#4](https://github.com/Alexmacapple/oui-dire/issues/4) | GitHub Pages et isolation | [preuve](https://github.com/Alexmacapple/oui-dire/issues/4#issuecomment-7579816551) | Isolation par service worker en un seul rechargement, WebKit et Chromium, 12 sur 12 |
| [#6](https://github.com/Alexmacapple/oui-dire/issues/6) | Hors connexion et installation | [preuve](https://github.com/Alexmacapple/oui-dire/issues/6#issuecomment-7580456842) | Réseau coupé, WER 0,0 % ; mise à jour de l'app sans retéléchargement du modèle |
| [#7](https://github.com/Alexmacapple/oui-dire/issues/7) | Séance sauvegardée au fil de l'eau | [preuve](https://github.com/Alexmacapple/oui-dire/issues/7#issuecomment-7582256796) | Écritures dans IndexedDB toutes les 5,07 à 5,17 s ; WER 7,1 % |
| [#8](https://github.com/Alexmacapple/oui-dire/issues/8) | Coupure et reprise | [preuve](https://github.com/Alexmacapple/oui-dire/issues/8#issuecomment-7588588492) | 0,8 s perdue dans WebKit au rechargement brutal ; arriéré rattrapé avant la reprise (WER 1,5 %) |
| [#9](https://github.com/Alexmacapple/oui-dire/issues/9) | Copier et partager | [preuve](https://github.com/Alexmacapple/oui-dire/issues/9#issuecomment-7589615062) | Presse-papiers relu dans Chromium, appel seul constaté dans WebKit ; feuille de partage simulée |
| [#10](https://github.com/Alexmacapple/oui-dire/issues/10) | Espace et suppression | [preuve](https://github.com/Alexmacapple/oui-dire/issues/10#issuecomment-7591145916) | ADR du format audio (115,2 Mo par heure, mesuré) ; supprimer l'audio garde le texte |
| [#11](https://github.com/Alexmacapple/oui-dire/issues/11) | Import audio ou vidéo | [preuve](https://github.com/Alexmacapple/oui-dire/issues/11#issuecomment-7592108924) et [rectificatif](https://github.com/Alexmacapple/oui-dire/issues/11#issuecomment-7592124759), qui fait foi | WAV et MP4 importés, WER 7,1 % |
| [#12](https://github.com/Alexmacapple/oui-dire/issues/12) | Premier lancement, erreurs, mentions | [preuve](https://github.com/Alexmacapple/oui-dire/issues/12#issuecomment-7593806210) | Test de fumée 2 sur 2 ; une mutation tuée par critère |
| [#13](https://github.com/Alexmacapple/oui-dire/issues/13) | Locuteurs, livrés masqués | [preuve](https://github.com/Alexmacapple/oui-dire/issues/13#issuecomment-7596309053) | Étiquetage identique dans les deux navigateurs, mais 3 numéros pour 2 voix réelles ; 9 mutations sur 9 tuées |
| [#14](https://github.com/Alexmacapple/oui-dire/issues/14) | Audit UX | [preuve](https://github.com/Alexmacapple/oui-dire/issues/14#issuecomment-7596309712) | 1 bloquant et 8 majeurs corrigés ; 18 mineurs, dont 15 justifiés sans ticket séparé (voir [`audit-ux/ticket-14.md`](audit-ux/ticket-14.md)) |

Le ticket [#5](https://github.com/Alexmacapple/oui-dire/issues/5), premières mesures sur l'iPhone, était un ticket humain. Il a été fermé à la demande d'Alex : isolation cross-origin active dans Safari et dans l'app de l'écran d'accueil (iOS 27.2.1), rapport temps de transcription sur durée de parole de 0,48 sur l'extrait de 10,5 s, environ dix minutes de dictée sans plantage.

## Tickets humains restants

- [#15](https://github.com/Alexmacapple/oui-dire/issues/15), réunion réelle d'une heure : iPhone posé, app de l'écran d'accueil ; un appel vers 30 minutes ; relever l'écran, le retard, la batterie, la chauffe, l'espace, la perte à la coupure, le mode avion et la qualité sur environ 300 mots. Protocole : [`protocoles/reunion-une-heure-iphone.md`](protocoles/reunion-une-heure-iphone.md).
- [#16](https://github.com/Alexmacapple/oui-dire/issues/16), locuteurs sur l'iPhone : dans Safari avec `?locuteurs=1`, une conversation à deux voix de cinq minutes, puis une séance d'une heure ; noter plantage, durées, part des paragraphes bien attribués, puis décider d'activer la fonction ou de la garder masquée. Protocole : [`protocoles/locuteurs-iphone.md`](protocoles/locuteurs-iphone.md).

## Avant la première vraie réunion

1. Après la mise à jour du second lot, fermer complètement l'app (sélecteur d'apps) puis la rouvrir avec réseau : le service worker attend la fermeture de l'app pour prendre la main. Faire ensuite une dictée d'essai. La version n'est affichée nulle part dans l'app ; le bouton « Réessayer le rattrapage », visible seulement après un rattrapage en échec, est le seul indice visible du second lot.
2. N'utiliser que l'app de l'écran d'accueil, jamais Safari en alternance : les deux ont des stockages séparés.
3. Régler Verrouillage automatique sur Jamais, et vérifier d'un coup d'œil que le minuteur avance : le Wake Lock n'est prouvé qu'en WebKit sur Mac.
4. Activer Ne pas déranger ou le mode avion. Si le micro est pris (appel, Siri), l'enregistrement continue avec une alerte ; seule la fin de la piste clôt le morceau, et l'app revient alors à la séance pour « Reprendre l'enregistrement » (non vérifié sur iPhone).
5. N'importer aucun fichier de plus d'une heure (prudence : trente minutes) avant la réunion. Si l'app plante à chaque ouverture, supprimer la séance importée depuis l'accueil. Ouvrir l'app une minute avant : le modèle se recharge à chaque ouverture.

En fin de réunion, partager le texte vers Notes ou Mail : le navigateur ne garantit pas le stockage.

## Non vérifié

- Tout comportement sur l'iPhone réel en usage de réunion : Wake Lock, mise en page de l'enregistrement et de la séance, VoiceOver, icône de l'écran d'accueil, vraie feuille de partage et presse-papiers, réponse de la demande de stockage persistant, qualité dans une autre langue. Renvoyés à #15.
- Mémoire d'un import d'une heure, et lecture en un bloc de l'audio d'un morceau (environ 115 Mo pour une heure).
- Lecture et suppression d'une séance importée : déduites du code commun aux autres séances.
- Forme réelle de l'erreur de quota dans WebKit sur iOS : le code la remonte, le message sur le téléphone n'est pas observé.
- Garde réseau des tests : contrôle final sous Chromium seulement ; rien ne prouve que les requêtes du worker du moteur sont vues.
- Reprise dans un autre onglet pendant une identification des locuteurs : pas de test propre.
- Les tests de mutation des deux lots ont été rejoués sous Chromium seulement.
- Second lot : en ligne, seul le test de fumée (page de diagnostic, CSP active) est prouvé. Les événements `mute` et `ended` d'iOS sont fabriqués par les tests.
- Web Locks : le risque lié aux iOS antérieurs à 15.4 est écarté par déduction (iOS 27.2.1 relevé dans #5), non par test.

## Écarts à la spec

- #5, ticket humain, a été fermé à la demande d'Alex ([commentaire](https://github.com/Alexmacapple/oui-dire/issues/5#issuecomment-7581345179)), alors que la définition de terminé voulait ces tickets ouverts. Relevés transmis en texte, sans captures ; vitesse mesurée sur l'extrait de 10,5 s, non sur 30 s.
- Le test de fumée passe par la page de diagnostic, pas par l'enregistrement, les séances ni l'import.
- « Pas de CI » : le workflow Pages lance la vérification des types et les tests unitaires avant publication ; les tests de bout en bout restent locaux.
- « Aucune requête réseau pendant une transcription » : tenu par test pour la dictée, la séance et l'import, sous Chromium seulement.
- Migration de schéma : `SCHEMA_VERSION = 1`, aucune migration réelle exercée ; le test de mise à jour de l'app ne crée aucune séance avant la mise à jour.
- Drapeau des locuteurs (B-004) : allumable sur le site publié par `?locuteurs=1`, gardé dans `localStorage`, ce qui contourne le verrou humain prévu par la spec.
- « Un bon test vérifie le comportement visible » : plusieurs tests lisent IndexedDB.
- Intégrité du modèle : taille et sha256 au téléchargement ; une copie relue du stockage n'est recontrôlée qu'en taille (B-003).
- Import : le message d'erreur annonce m4a, mp3, wav, mp4 et mov ; seuls WAV et MP4 sont testés.
- Mineurs de l'audit UX : justifiés dans la synthèse au lieu de tickets séparés, le mandat n'autorisant pas de créer des issues.

## Réserves non corrigées

### Majeure

- **Origine partagée (B-001)** : `alexmacapple.github.io` est partagée avec les autres sites GitHub Pages du même compte, qui peuvent lire l'IndexedDB et l'OPFS d'Ouï-dire. Report décidé par Alex ; voie retenue : une organisation GitHub dédiée, donc une adresse propre. Tant que ce n'est pas fait, les données ne sont pas isolées.

### Moyennes

- Le worker du moteur n'a pas de CSP propre : la balise `meta` couvre les pages, pas le worker (à confirmer par test).
- Mémoire : le rattrapage lit encore l'audio du morceau entier, environ 115 Mo pour une heure ; non mesuré sur l'iPhone.

### Faibles

- B-003 : copies du modèle recontrôlées par la taille seule.
- B-004 : `?locuteurs=1` allume durablement la fonction sur le site publié.
- Constats de relecture justifiés sans correctif : trou sans repère « Coupure » après un micro muet bref ou une page gelée (m4) ; fiche entière réécrite au marquage « interrompu » (m5) ; moteur partagé entre rattrapage et enregistrement (m6) ; aucune garde à la sortie de page (m7) ; texte entier réécrit quatre fois par seconde (m10) ; micro laissé ouvert si le verrou d'enregistrement est refusé (m11).
- Constats bas des audits ShipGuard (par exemple un double appui sur « Oui, supprimer », une assertion qui peut passer à vide) : leur état après le second lot n'a pas été revérifié.

### Preuves qui surestiment le test

- #8 : « perte maximale » mesurée une seule fois, par un rechargement de page.
- #7 : cadence de 5 s contrôlée sur l'audio, pas sur le texte ; arrêt joué à la souris.
- #6 : « sans perdre les données » déduit, aucune séance créée avant la mise à jour.
- #4 et suivants : le test en ligne prouve le diagnostic, pas le parcours de l'app publiée.
- #2 : intégrité prouvée au téléchargement seulement.

Rien de cette liste n'est vérifié sur iPhone.

## Corrigé dans les deux lots, pour mémoire

- Premier lot : arriéré non rattrapé après une coupure, suppression d'audio sans avertissement d'arriéré, marquage « interrompu » à tort par un second onglet, absence de version de schéma, erreur de quota masquée, micro coupé, séances inaccessibles sans modèle.
- Second lot : CSP, `?threads` borné, `globalThis.ouiDire` et `?models=local` réservés au poste de développement, rattrapage sans relance en boucle et par blocs de 300 s, import décodé à 16 kHz, audio d'une tranche refusée gardé et réécrit, micro muet, arrêt qui ne peut plus rester bloqué, worker mort, connexion IndexedDB rouverte, téléchargement du modèle bloqué, Wake Lock tenu jusqu'à la fin de la transcription.

## Audit de mise en production

À compléter.
