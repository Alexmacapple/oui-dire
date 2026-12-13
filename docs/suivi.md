# Ouï-dire · Suivi des issues et des essais

Point du 13 décembre 2026 sur la web app. [GitHub](https://github.com/Alexmacapple/oui-dire/issues) compte **5 issues ouvertes et 23 fermées**. La version web testée est [`6a5cd22`](https://github.com/Alexmacapple/oui-dire/commit/6a5cd22ea4c7bb1ea4e0aa3b7e5bccc850f1f774), [publiée sur GitHub Pages](https://github.com/Alexmacapple/oui-dire/actions/runs/49128156099).

## Issues ouvertes

| Issue | Étiquette | État observé | Pour conclure |
|---|---|---|---|
| [#15](https://github.com/Alexmacapple/oui-dire/issues/15) Réunion d’une heure | `ready-for-human` | Un retour favorable sur iPhone figure dans le ticket. Les relevés restent incomplets. | Consigner les mesures de la [réunion d’une heure](protocoles/reunion-une-heure-iphone.md), dont le retard, la chauffe, la batterie, le stockage, l’appel et la reprise. |
| [#16](https://github.com/Alexmacapple/oui-dire/issues/16) Locuteurs | `ready-for-human` | La fonction est livrée et masquée par défaut. | [Tester deux voix sur iPhone](protocoles/locuteurs-iphone.md), consigner la qualité et décider de l’activation. |
| [#18](https://github.com/Alexmacapple/oui-dire/issues/18) Installation guidée | `ready-for-human` | L’app a été utilisée depuis l’écran d’accueil sur iPhone. Il reste à vérifier toutes les étapes du guide. | Vérifier le parcours guidé de bout en bout sur iPhone et Android physiques. |
| [#20](https://github.com/Alexmacapple/oui-dire/issues/20) Changement d’app | `enhancement` | Des passages prononcés dans Notes ont été retrouvés sur iPhone. Les résultats varient selon l’essai. | Vérifier la continuité du son et les écritures de texte pendant l’absence sur les deux plateformes. Voir les [essais ci-dessous](#essais-en-arrière-plan). |
| [#28](https://github.com/Alexmacapple/oui-dire/issues/28) Économiseur Android | `bug` | Après le rechargement sous Chrome 133, [la reprise en un geste](preuves/ticket-28-eco-apres.png) a conservé les deux morceaux dans la même séance. | Rejouer sur Chrome stable, sur téléphone réel et avec une WebAPK. Le [signalement Chromium](signalements/chromium-rechargement-app-installee.md) reste au stade de brouillon. |

## Essais en arrière-plan

**iPhone, retours du 13 décembre.** Ces essais ont précédé le remplacement de l’appui long. Le modèle exact, la version d’iOS et les journaux horodatés de ces prises n’ont pas été fournis. Le téléphone de référence du projet est l’iPhone 12 Pro Max.

| Ouverture et essai | Résultat rapporté |
|---|---|
| Onglet Safari, passage dans Notes | Aucune perte signalée. |
| App installée, premier passage dans Notes | Le texte du direct omettait le passage. La copie de secours contenait les paroles à l’écoute. Le résultat de sa transcription séparée reste incertain. |
| App installée, nouvel essai avec trois repères | Les trois repères prononcés dans Notes figurent dans la transcription originale. |
| Prise de cinq minutes avec plusieurs allers-retours | À l’arrêt, environ 50 secondes d’audio restaient à transcrire. Les cinq minutes ont été retrouvées après rattrapage. La durée cumulée des absences n’a pas été mesurée. |

**Android, émulation.** Les essais en onglet sous [Chrome 133](https://github.com/Alexmacapple/oui-dire/issues/20#issuecomment-7636910699) et [Chrome 149](https://github.com/Alexmacapple/oui-dire/issues/20#issuecomment-7640179197) montrent que le flux peut continuer à livrer du silence. Le [journal corrigé](preuves/ticket-27-android-b1-journal-apres.png) le signale. L’économiseur d’énergie peut aussi provoquer un rechargement de l’app installée. La [reprise proposée à l’accueil](preuves/ticket-28-reprise-accueil-prete.png) nécessite un geste. Les résultats du prototype Android natif sont distincts des essais web.

**Prototype Android natif.** Après les [essais courts](protocoles/continuite-android-2026-12-13.md), l’[essai de dix minutes](protocoles/endurance-android-2026-12-13.md) retrouve les 94 repères de la veille sur disque avant le retour. Le son disparaît après le réveil de l’émulateur. Une phrase est tronquée et les deux dernières manquent. La continuité de la prise complète reste à démontrer sur appareil réel.

**Ce qui manque pour la #20.** Le texte final ne permet pas de dater la sauvegarde de chaque phrase. Le [protocole](protocoles/arriere-plan-telephone.md) compare chaque essai à un témoin au premier plan. Il faut écouter les repères sur chaque piste et retrouver des énoncés produits et sauvegardés avant le retour, avec des délais comparables au témoin. Une heure d’endurance, le hors connexion, les interruptions réelles et l’accessibilité sur appareil restent à vérifier. Les diagnostics partagés doivent exclure toute parole et tout texte de réunion.

## Issues fermées

| Lot | Issues |
|---|---|
| Spécification, première version, premières mesures iPhone et audit UX | [#1](https://github.com/Alexmacapple/oui-dire/issues/1), [#2](https://github.com/Alexmacapple/oui-dire/issues/2), [#3](https://github.com/Alexmacapple/oui-dire/issues/3), [#4](https://github.com/Alexmacapple/oui-dire/issues/4), [#5](https://github.com/Alexmacapple/oui-dire/issues/5), [#6](https://github.com/Alexmacapple/oui-dire/issues/6), [#7](https://github.com/Alexmacapple/oui-dire/issues/7), [#8](https://github.com/Alexmacapple/oui-dire/issues/8), [#9](https://github.com/Alexmacapple/oui-dire/issues/9), [#10](https://github.com/Alexmacapple/oui-dire/issues/10), [#11](https://github.com/Alexmacapple/oui-dire/issues/11), [#12](https://github.com/Alexmacapple/oui-dire/issues/12), [#13](https://github.com/Alexmacapple/oui-dire/issues/13), [#14](https://github.com/Alexmacapple/oui-dire/issues/14) |
| Guide d’installation et indication du mode hors connexion | [#17](https://github.com/Alexmacapple/oui-dire/issues/17), [#19](https://github.com/Alexmacapple/oui-dire/issues/19) |
| Journal d’essai, diagnostic et couverture des tests | [#21](https://github.com/Alexmacapple/oui-dire/issues/21), [#22](https://github.com/Alexmacapple/oui-dire/issues/22), [#23](https://github.com/Alexmacapple/oui-dire/issues/23), [#24](https://github.com/Alexmacapple/oui-dire/issues/24) |
| Écritures tardives, suppression et import | [#25](https://github.com/Alexmacapple/oui-dire/issues/25), [#26](https://github.com/Alexmacapple/oui-dire/issues/26) |
| Détection des plages de silence numérique sur Android | [#27](https://github.com/Alexmacapple/oui-dire/issues/27) |

Le [bilan de la première version](bilan-v1.md) conserve les résultats de la livraison initiale. Le [journal des changements](../CHANGELOG.md) décrit les évolutions publiées depuis.
