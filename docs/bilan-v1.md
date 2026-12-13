# Bilan de la première version d'Ouï-dire

> Pour les évolutions ultérieures, consulter le [suivi des issues et des essais](suivi.md).

État au 10 décembre 2026. Ce bilan reprend le récapitulatif final publié sur la spec, [issue #1](https://github.com/Alexmacapple/oui-dire/issues/1#issuecomment-7597787536), nettoyé pour un lecteur extérieur. Le fonctionnement technique est décrit dans [`fonctionnement.md`](fonctionnement.md) ; la mission de livraison dans [`goal-v1.md`](goal-v1.md).

Les identifiants entre parenthèses (B-001, logic-005, m4…) renvoient aux relectures internes du code (relecture Fable, audits ShipGuard), qui ne sont pas publiées dans le dépôt.

## État en bref

- Les douze tickets confiés aux agents (#2 à #4, #6 à #14) sont fermés, chacun avec un commentaire de preuve.
- Premier lot, commit `22bd83a` : 144 tests de bout en bout sur 144 et 79 tests unitaires sur 79, déployé par le [run Pages 48616483920](https://github.com/Alexmacapple/oui-dire/actions/runs/48616483920). Test de fumée contre le site publié : 2 sur 2, WER 0,0 %.
- Second lot de correctifs, commit `c8e16cf`, déployé par le [run Pages 48627601166](https://github.com/Alexmacapple/oui-dire/actions/runs/48627601166) : 152 tests de bout en bout sur 154 sur `ae20d1b`. Les deux échecs venaient de l'ancienne version du test logic-004, corrigée dans `c8e16cf` puis rejouée avec succès (2 sur 2). 129 tests unitaires sur 129. Test de fumée en ligne : 2 sur 2, WER 0,0 %, CSP active.
- Dans les deux cas, la version publiée est identique à la version testée.
- Après la v1 : guide d'installation sur téléphone ([#17](https://github.com/Alexmacapple/oui-dire/issues/17)) et correctifs de la relecture finale (voir « Audit de mise en production »).
- Restent ouverts : les trois tickets humains #15, #16 et #18 ; les réserves listées plus bas.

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
- [#18](https://github.com/Alexmacapple/oui-dire/issues/18), installation guidée : sur un iPhone et un Android réels, vérifier l'écran d'installation, les étapes affichées et le téléchargement unique depuis l'icône.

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

- Le worker du moteur n'a pas de CSP propre : la balise `meta` couvre les pages, pas le worker (GitHub Pages n'envoie pas d'en-têtes).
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

Audit en cinq voies sur le commit `c8e16cf`, avant la mise en production, puis quatre commits de correction (`e01703c`, `8aacff2`, `c79f945`, `9edae20`). Aucune voie n'a trouvé de bloquant. Une relecture finale indépendante a suivi ces correctifs (voir plus bas).

### Verdict

**GO avec réserves**, sur les cinq voies. Aucune donnée ne quitte l'appareil hors du téléchargement du modèle. Aucun chemin lu ne détruit de l'audio déjà sauvegardé. Les constats majeurs portaient sur des messages faux, des attentes sans fin et la mémoire. Les réserves restantes tiennent à l'absence d'essai sur iPhone réel, pas à un défaut connu.

### Ce que l'audit a vérifié

- **Bogues du code** : lecture de `src/`, `app/`, des scripts et du déploiement, avec des sondes exécutées sur le vrai code. 64 constats : 6 majeurs, 58 mineurs.
- **Logique** : six invariants (rien de perdu au-delà de 5 s, audio aligné sur le texte, arrêt qui aboutit, un seul enregistreur, pas de suppression pendant un enregistrement, pas de sortie réseau). Tous tenus dans l'analyse bornée ; trois failles mesurées.
- **Frontières de confiance** : la promesse « rien ne quitte l'appareil » est tenue. Le modèle est épinglé et vérifié par sha256 ; le site publié est identique au code audité.
- **Règles du produit et solidité des tests** : inventaire des règles imposées par le code, avec le test qui les tient ou l'absence de test.
- **Comportement avant et après** : comparaison de 22bd83a à c8e16cf, pour vérifier que les correctifs du second lot n'ont pas cassé un usage ordinaire.

### Constats majeurs et leur correction

| Constat | Correction |
|---|---|
| Une écriture refusée puis rattrapée laissait « Arrêtez l'enregistrement » à l'écran et faisait échouer l'arrêt, alors que tout était sauvegardé (relevé par trois voies) | Corrigé en deux temps. `e01703c` : l'enregistreur efface l'échec quand l'écriture reprend, l'arrêt n'échoue que si de l'audio reste non écrit ; l'alerte, elle, restait affichée. Constat L-02 : l'écran retire l'alerte posée par l'enregistreur dès que l'échec est levé et annonce « La sauvegarde a repris. » (`src/main.ts`, `renderRecording`). |
| Worker du moteur mort : direct figé sans message, appels suivants et rattrapage en attente sans fin | Corrigé, `8aacff2` (état « mort » du worker, délais du moteur) et `9edae20` (délai de garde du rattrapage). |
| Délai d'arrêt de 120 s absolu : un moteur lent mais actif était déclaré muet | Corrigé, `e01703c` : le délai est réarmé à chaque énoncé rendu. |
| File des énoncés sans limite : environ 230 Mo par heure si le moteur est figé | Corrigé, `8aacff2` : file bornée, le reste passe au rattrapage depuis l'audio sauvegardé. |
| Enregistrement lancé pendant un rattrapage : les deux se partagent le moteur | Corrigé, `9edae20` : le rattrapage se met en pause pendant un enregistrement. |

### Constats mineurs corrigés

- Réseau : message d'erreur du modèle qui prétendait « hors connexion » en cas de refus du navigateur (`c79f945`).
- Sécurité : CSP restreinte aux deux dépôts de modèles, garde contre l'affichage de l'app dans le cadre d'un autre site, copie du modèle en cache recontrôlée par sha256 avant sa migration (`c79f945`).
- Stockage : reconnexion à IndexedDB étendue à la liste des séances, aux amendements, à la lecture et à la suppression (`e01703c`).
- Mise à jour : avis affiché quand une nouvelle version attend la fermeture de l'app ; zone « Enregistrement » rendue accessible (`9edae20`).
- Rattrapage : texte rattrapé ou importé découpé en paragraphes aux pauses ; bon message quand une reprise est refusée ; un rattrapage qui ne progresse pas ne se relance plus en boucle (`9edae20`).
- Liste des séances : une fiche abîmée ne fait plus échouer toute la liste, elle est signalée à part (`4eabb55`).
- Annonces : l'avertissement d'écran non maintenu ne remplace plus l'annonce « Enregistrement démarré » (`f2be8cd`).

### Constats mineurs non corrigés

- **Origine partagée et intégrité (B-001, B-003)** : les sites du même compte GitHub Pages partagent le stockage ; une copie du modèle relue de l'OPFS n'est contrôlée que par sa taille. Seule une origine dédiée y répond ; report décidé par Alex.
- **Worker sans CSP propre, `blob:` dans `script-src`** : GitHub Pages n'envoie pas d'en-têtes ; le blob sert au processeur audio, et aucun point d'injection n'a été trouvé.
- **Mémoire de l'import et du rattrapage** : l'audio d'un morceau est lu d'un bloc (environ 115 Mo pour une heure) ; réserve assumée, non mesurée sur iPhone.
- **Reprise après un rattrapage qui échoue toujours** (T-02) : la reprise reste refusée tant que de l'audio n'est pas transcrit ; le message dit maintenant de fermer et rouvrir l'app, et une nouvelle séance reste possible.
- **Petits défauts sans effet sur les données** : cache de l'app sans empreinte dans les noms de fichiers, suppression non atomique face à une reprise dans un autre onglet, canal entre onglets absent, quelques bornes non mesurées sur iPhone (délai de 30 s pour une écriture bloquée, file de 120 s, délai de 180 s par appel au moteur).
- **Publication** : tout push sur main est publié après les seuls tests unitaires ; la suite de bout en bout reste locale.

### Relecture finale

Deux relecteurs indépendants ont relu tout ce qui a changé depuis `c8e16cf`, guide d'installation compris : **GO avec réserves** pour l'interface et la sécurité, **GO avec réserves** pour la logique. Trois constats majeurs, corrigés avant la publication :

- **L-01, régression de `9edae20`** : un rattrapage qui ne part pas du début stockait des temps faux, parce que les mots n'étaient pas décalés comme les segments ; corrigé, `eca94e5`.
- **L-02** : l'alerte d'une écriture refusée puis rattrapée restait à l'écran ; corrigé, `f2be8cd`.
- **L-03** : une écriture figée pendant l'enregistrement ne déclenchait aucune alerte, et l'arrêt parlait des « dernières secondes » ; l'alerte part après 30 s non sauvegardées, et l'arrêt dit la durée perdue, `fb7f53a`.

Restent deux mineurs : la pause du rattrapage pendant un enregistrement n'arrive qu'à la fin du morceau de 35 s en cours ; six gardes de l'enregistreur et du direct n'ont pas de test qui les voie.

### Mesures

| Moment | Résultat |
|---|---|
| Avant correctifs (`c8e16cf`) | 154/154 tests de bout en bout, 129/129 unitaires, test en ligne 2/2 (WER 0,0 %) |
| Après correctifs (`9edae20`) | 164/168 tests de bout en bout : 4 échecs de tests devenus faux ou instables, réparés ensuite (`f2be8cd`) ; 177/177 unitaires |
| Après la relecture finale (`c4943e4`) | 187/187 tests de bout en bout (39,4 min), 192/192 unitaires, `npm run check` : sortie 0 ; les 9 mutations visées par les tests nouveaux ou modifiés sont tuées |

### Non vérifié

- Tout comportement sur iPhone réel : mort du worker sans mort de la page, perte de connexion IndexedDB, événements `mute` et `ended` de la piste, mise à jour du service worker sur l'app de l'écran d'accueil. Si un essai montrait que la perte d'IndexedDB ou la mort du worker survient en usage courant, le verdict deviendrait NO-GO.
- Android : aucun essai.
- Mesures de mémoire : seuils de l'import d'une heure, du rattrapage et de la file du moteur, tous déduits ou mesurés hors iOS.
- Les correctifs ne sont couverts que par les tests exécutés sous Chromium et WebKit sur Mac, et par la relecture finale ; les cinq voies n'ont pas été rejouées en entier.
- Le guide d'installation : simulé dans Playwright ; l'essai sur un iPhone et un Android réels est l'issue #18.
