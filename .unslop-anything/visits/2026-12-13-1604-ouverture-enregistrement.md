# Ouï-dire · Revue du premier lancement et de l’enregistrement

13 décembre 2026 · Révision `cd7ebec3b6f5b2efcece7d943dfd0466172b5c98` · unslop-anything 3.5.0, mode `review`.

## Vérification après correction

Les quatre défauts relevés ci-dessous ont été corrigés dans `b554f05`. La révision `f72b390` intègre aussi le téléchargement du modèle Android. Les notes en fin de rapport décrivent la version initiale.

| Parcours | Résultat observé |
|---|---|
| Arrêter en paysage à 200 % | Le bouton reste accessible en [thème clair](../../docs/preuves/revue-2026-12-13/integre/paysage-grand.png) et [sombre](../../docs/preuves/revue-2026-12-13/integre/paysage-sombre.png). Un appui [arrête la séance](../../docs/preuves/revue-2026-12-13/integre/fin.png) sans rotation. |
| Reprendre le premier téléchargement | [Réessayer](../../docs/preuves/revue-2026-12-13/apres/webkit/echec.png) reçoit le focus dans l’alerte. Un clic relance les six requêtes sans retour au guide et rend [l’enregistrement disponible](../../docs/preuves/revue-2026-12-13/apres/webkit/prete.png). |
| Refuser le micro | Le message reste lisible [après rotation](../../docs/preuves/revue-2026-12-13/integre/refus-paysage.png). Il disparaît quand l’accès est accordé. |
| Comprendre le stockage | La [promesse initiale](../../docs/preuves/revue-2026-12-13/avant/stockage.png) est remplacée par une [explication des cas de téléchargement](../../docs/preuves/revue-2026-12-13/apres/stockage.png). |

Les 298 tests unitaires web et les 37 parcours ciblés sous WebKit et Chromium réussissent. Trois combinaisons sont réservées à l’autre navigateur. Les 26 tests JVM réussissent. Sur l’émulateur Android 16, l’enregistrement est désactivé quand le modèle est [absent](../../docs/preuves/revue-2026-12-13/integre/absent.png) et disponible une fois les fichiers [en place](../../docs/preuves/revue-2026-12-13/integre/complet.png). La vérification sur téléphone physique reste à faire.

## Visite initiale

**Priorité au bouton d’arrêt du prototype Android.** En paysage sur un petit écran, avec le texte agrandi, une personne peut enregistrer sans pouvoir atteindre la commande d’arrêt. Sur le web, le parcours nominal fonctionne. Une panne initiale renvoie cependant au guide au lieu de relancer le téléchargement.

## 1. Android natif · Blocage de l’arrêt

| Taille normale | Taille de police réglée à 200 % |
|---|---|
| ![Les boutons de démarrage et d’arrêt sont visibles.](../../docs/preuves/revue-2026-12-13/avant/android/actifnormal.png) | ![Le texte d’état remplit la fenêtre. La commande d’arrêt a disparu.](../../docs/preuves/revue-2026-12-13/avant/android/actifgrand.png) |

**Reproduction.** Émulateur Android 16, API 36, 420 ppp. Démarrer en portrait, puis passer en paysage à 1 540 × 840 pixels. Régler la taille de police sur 2,0. Le texte d’état occupe l’espace disponible. Le bouton « Arrêter l’enregistrement » disparaît en [thème clair](../../docs/preuves/revue-2026-12-13/avant/android/actifgrand.png) et [sombre](../../docs/preuves/revue-2026-12-13/avant/android/actifsombre.png). Un [balayage vertical](../../docs/preuves/revue-2026-12-13/avant/android/glisser.png) ne le révèle pas. Dans la [hiérarchie Android](../../docs/preuves/revue-2026-12-13/avant/android/structure.txt), aucun conteneur ne défile et seule la commande de démarrage figure encore parmi les boutons.

**Contre-épreuve.** À 1,0, le bouton est présent à taille d’écran identique. Il réapparaît aussi à 2,0 en [portrait](../../docs/preuves/revue-2026-12-13/avant/android/portrait.png) et sur [grand écran](../../docs/preuves/revue-2026-12-13/avant/android/tablette.png). Le retour en portrait a permis de [terminer l’enregistrement](../../docs/preuves/revue-2026-12-13/avant/android/fin.png).

**Correction recommandée.** Dans [MainActivity.kt, lignes 59 à 68](https://github.com/Alexmacapple/oui-dire/blob/cd7ebec3b6f5b2efcece7d943dfd0466172b5c98/natif/android/app/src/main/java/fr/ouidire/natif/MainActivity.kt#L59), le titre, l’état, les deux boutons et le texte partagent une colonne fixe. Réserver la place de l’action active et rendre le contenu secondaire défilable. Le test doit permettre d’arrêter effectivement la séance sans changer d’orientation ni réduire la police.

## 2. Web · « Réessayer » redemande le choix du navigateur

**Gêne importante.** Ouvrir un onglet neuf sur téléphone, guide activé, et choisir « Utiliser dans le navigateur ». Interrompre les six demandes du modèle avant le premier fichier conservé, rétablir le réseau puis choisir « Réessayer le téléchargement ».

- WebKit et Chromium reviennent au guide. Le compteur reste à six requêtes. Il passe à douze après un second choix de « Utiliser dans le navigateur ». L’application devient alors prête. Voir les [mesures WebKit](../../docs/preuves/revue-2026-12-13/avant/reprise.log) et [Chromium](../../docs/preuves/revue-2026-12-13/avant/reprise-pixel.log).
- Sur WebKit à 428 × 746 pixels, [le panneau inférieur masque la commande de reprise](../../docs/preuves/revue-2026-12-13/avant/complements/avant-defilement.png). Son centre reçoit le bouton de démarrage désactivé. [Après défilement](../../docs/preuves/revue-2026-12-13/avant/complements/apres-defilement.png), la commande est accessible. Au [retour du guide](../../docs/preuves/revue-2026-12-13/avant/complements/apres-reessayer.png), le choix du navigateur commence juste sous le bord inférieur de l’écran. Sur [Pixel 7 émulé](../../docs/preuves/revue-2026-12-13/avant/pixel/avant-defilement.png), la commande de reprise est visible immédiatement.

**Explication.** [main.ts, ligne 1078](https://github.com/Alexmacapple/oui-dire/blob/cd7ebec3b6f5b2efcece7d943dfd0466172b5c98/src/main.ts#L1078) recharge la page. Sans séance, sans modèle déjà chargé et sans fichier conservé, [install.ts, lignes 42 à 58](https://github.com/Alexmacapple/oui-dire/blob/cd7ebec3b6f5b2efcece7d943dfd0466172b5c98/src/install.ts#L42) traite l’onglet comme neuf. Le [bouton de reprise](https://github.com/Alexmacapple/oui-dire/blob/cd7ebec3b6f5b2efcece7d943dfd0466172b5c98/app/index.html#L136) se trouve sous les consignes, loin de l’alerte, derrière le [panneau collant](https://github.com/Alexmacapple/oui-dire/blob/cd7ebec3b6f5b2efcece7d943dfd0466172b5c98/app/style.css#L443).

**Correction recommandée.** Conserver le choix du navigateur pour cette tentative, placer la reprise près de l’erreur et relancer le chargement en un geste. Vérifier que les requêtes repartent après ce seul clic. Dans un nouvel onglet sans choix préalable, le guide doit continuer à précéder tout téléchargement.

## 3. Android natif · Le motif du refus disparaît

**Gêne importante.** Après refus du micro et des notifications sur l’émulateur, [le motif du refus](../../docs/preuves/revue-2026-12-13/avant/android/refus.png) est remplacé [deux secondes plus tard](../../docs/preuves/revue-2026-12-13/avant/android/apres.png) par « Enregistrement arrêté ». Le message ne donne plus la cause de l’échec.

[MainActivity.kt, lignes 22 à 25, 85 à 92 et 101 à 107](https://github.com/Alexmacapple/oui-dire/blob/cd7ebec3b6f5b2efcece7d943dfd0466172b5c98/natif/android/app/src/main/java/fr/ouidire/natif/MainActivity.kt#L85) réécrit le même champ toutes les secondes. Conserver le motif et la marche à suivre jusqu’à une nouvelle action. Contrôler le texte après plusieurs rafraîchissements et lors d’un nouvel essai. La version web fournit déjà [des étapes de récupération](../../docs/preuves/revue-2026-12-13/avant/webkit/refus.png).

## 4. Web · Alléger la promesse de stockage

**Mineur.** [index.html, ligne 149](https://github.com/Alexmacapple/oui-dire/blob/cd7ebec3b6f5b2efcece7d943dfd0466172b5c98/app/index.html#L149) promet « puis plus jamais », alors que les lignes 123 à 125 et 164 à 166 prévoient un effacement ou un échec de conservation. Proposition de texte pour l’usage sur iPhone — « L’app installée a son propre stockage. Elle télécharge le modèle à la première ouverture et le conserve tant que l’appareil garde ses données. »

## Ce qui fonctionne et mérite d’être conservé

- La [date de l’accueil](../../docs/preuves/revue-2026-12-13/avant/webkit/accueil.png), le [minuteur](../../docs/preuves/revue-2026-12-13/avant/webkit/enregistrement.png) et la [confirmation d’arrêt](../../docs/preuves/revue-2026-12-13/avant/webkit/confirmation.png) distinguent bien les étapes. Le vermillon identifie l’enregistrement, doublé par du texte et un pictogramme.
- WebKit et Chromium ont transcrit le fichier témoin de 10,52 secondes à l’identique. La [séance terminée](../../docs/preuves/revue-2026-12-13/avant/webkit/seance.png) affiche le texte. Une séance fictive distincte a permis de contrôler le [contenu transmis à un presse-papiers simulé](../../docs/preuves/revue-2026-12-13/avant/complements/copie.png).
- Sur la liste à 320 pixels de large dans Chromium, les liens, l’import et le démarrage ont reçu un focus visible au clavier. Le retour depuis les réglages ramène à la liste.
- La sonde relève une case de 22 × 22 pixels. Son [libellé associé](https://github.com/Alexmacapple/oui-dire/blob/cd7ebec3b6f5b2efcece7d943dfd0466172b5c98/app/index.html#L343) mesurait 440 × 48 au [zoom de 200 %](../../docs/preuves/revue-2026-12-13/avant/zoom.log). Un clic à côté de la case, sur le libellé, l’a bien activée. Aucune correction retenue pour ce signal.

## Comparaison des outils

Sur les mêmes sources web, [unslop-anything](../../docs/preuves/revue-2026-12-13/avant/scan-web.json) signale uniquement les capitales espacées du mois, prescrites par [DESIGN.md, ligne 249](https://github.com/Alexmacapple/oui-dire/blob/cd7ebec3b6f5b2efcece7d943dfd0466172b5c98/DESIGN.md#L249). [Impeccable](../../docs/preuves/revue-2026-12-13/avant/impeccable.json) relève trois tailles à 1,375 rem dans [style.css](https://github.com/Alexmacapple/oui-dire/blob/cd7ebec3b6f5b2efcece7d943dfd0466172b5c98/app/style.css#L335), lignes 335, 599 et 1284. Les deux premières correspondent à la [sous-échelle des durées](https://github.com/Alexmacapple/oui-dire/blob/cd7ebec3b6f5b2efcece7d943dfd0466172b5c98/DESIGN.md#L243). La troisième concerne un repère temporel, dont l’usage peut être précisé dans la charte. Le [scan natif](../../docs/preuves/revue-2026-12-13/avant/scan-android.json) ne remonte aucune alerte.

Les deux détecteurs ont été comparés sur le web. Les essais sur écran ont révélé les problèmes de parcours. Aucune seconde revue visuelle complète avec Impeccable n’a été menée. Le précédent audit du [ticket 14](../../docs/audit-ux/ticket-14.md) utilisait UX Checklist.

## Grille de la visite

Notes de jugement limitées aux parcours testés, après prise en compte des réserves. Les deux produits ont des finalités différentes. Le prototype natif sert à expérimenter la capture en arrière-plan.

| Dimension sur 4 | Web | Android natif |
|---|---|---|
| Parcours | 2 · dictée aboutie, mais la relance exige de refaire le choix du navigateur | 1 · arrêt inaccessible dans une configuration |
| Exactitude | 3 · promesse de conservation excessive | 2 · cause du refus perdue |
| Conventions de plateforme | 3 · guide adapté, choix à répéter | 2 · boutons natifs, colonne rigide |
| États et saisie | 2 · erreur explicite, action cachée | 1 · message transitoire, sans aide persistante |
| Accessibilité | 3 · clavier et zoom vérifiés en partie | 1 · perte d’une commande avec le texte agrandi |
| Identité | 4 · éphéméride et minuteur distinctifs | 2 · écran de test standard |
| **Total** | **17/24** | **9/24** |

## Conditions et limites

- Web recompilé, version `be2cc9e3947f`, identique au site local. [WebKit](../../docs/preuves/revue-2026-12-13/avant/webkit/mesures.json) en émulation iPhone 12 Pro Max, [Chromium](../../docs/preuves/revue-2026-12-13/avant/chromium/mesures.json) à 320, 375, 640, 768, 1 280 et 1 920 pixels. Préférences claire et sombre, thème web clair volontaire. [Guides mobiles et zoom réel de Chromium à 200 %](../../docs/preuves/revue-2026-12-13/avant/complements/mesures.json) testés séparément. Les 105 relevés de la sonde ne signalent aucun débordement horizontal ni défaut de contraste du texte analysé. La sonde ne mesure pas toutes les superpositions.
- Modèle local, service worker désactivé, faux micro sur le web. Guide activé pour les essais de première ouverture et de reprise. Le parcours de dictée a aussi été joué sans le guide. Les [journaux WebKit](../../docs/preuves/revue-2026-12-13/avant/wk.log) signalent un refus de style en ligne pendant les captures. Le [test témoin](../../docs/preuves/revue-2026-12-13/avant/styles.log) en compte zéro sur la page seule, puis un de plus par capture automatisée. Aucun défaut de l’application n’en est déduit.
- Prototype Android 0.2 recompilé en mode débogage, émulateur temporaire sans audio hôte. Les essais portent sur les commandes et les états, sans validation de la transcription native.
- Performances non profilées. Aucun essai sur téléphone physique, avec VoiceOver ou TalkBack, en réunion longue, en installation réelle ou en partage système. Cette visite ne constitue pas un audit RGAA. La visite initiale précède les corrections.
