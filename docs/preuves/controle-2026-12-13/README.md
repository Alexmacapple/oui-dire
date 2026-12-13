# Comparaison des parcours web du 13 décembre 2026

Le témoin est le commit `43573e2` et la correction applicative est `8f8b29b`. Les captures proviennent de Playwright sur Mac, avec les profils Pixel 7 sous Chromium et iPhone 12 Pro Max sous WebKit. Les séances sont fictives. Les opérations différées utilisent une promesse contrôlée pour imposer l’ordre de résolution. La page et le stockage sont ceux de l’application.

| Manipulation sous Chromium | Avant | Après |
|---|---|---|
| Confirmer la suppression complète, suspendre le contrôle du verrou, demander la suppression audio et faire échouer le premier contrôle | [Demande](temoin-chromium-suppression-demande.png) | [Demande](corrige-chromium-suppression-demande.png) |
| Confirmer alors la suppression du son | [Séance disparue](temoin-chromium-suppression-resultat.png) | [Texte conservé](corrige-chromium-suppression-resultat.png) |
| Retarder l’ouverture d’une fiche, démarrer une prise, débloquer la fiche | [Arrêt masqué](temoin-chromium-direct.png) | [Arrêt visible](corrige-chromium-direct.png) |
| Refuser la lecture du témoin local du modèle | [Démarrage bloqué](temoin-chromium-lecture.png) | [Prête](corrige-chromium-lecture.png) |
| Simuler un dépassement de quota à l’écriture du témoin | [Chargement bloqué](temoin-chromium-quota.png) | [Prête](corrige-chromium-quota.png) |
| Refuser le micro depuis le navigateur Android simulé | [Consignes Safari](temoin-chromium-micro.png) | [Autorisations du site](corrige-chromium-micro.png) |
| Réussir une mesure, puis rendre l’extrait indisponible | [Ancien résultat](temoin-chromium-diagnostic.png) | [Échec seul](corrige-chromium-diagnostic.png) |
| Ajouter une fiche dont les segments sont illisibles puis recharger | [Liste vide](temoin-chromium-endommagee.png) | [Fiche valide lisible](corrige-chromium-endommagee.png) |

Sous WebKit, comparer la [demande initiale](temoin-webkit-suppression-demande.png) et [son effet](temoin-webkit-suppression-resultat.png) avec la [demande corrigée](corrige-webkit-suppression-demande.png) et [son effet](corrige-webkit-suppression-resultat.png).

Les [relevés avant](temoin.txt) et [après](corrige.txt) donnent les résultats des deux moteurs, dont le nombre de fiches et de tranches dans IndexedDB. Après suppression du son, il reste une fiche et zéro tranche. En présence d’une fiche abîmée, les deux fiches restent en base.

Pour le cache, retirer `diagnostic.html` du cache actif, modifier le fichier servi dans une copie locale du site puis demander `fetch("./diagnostic.html?essai=1", {cache: "no-store"})`. Refaire la demande après restauration du fichier. Les deux moteurs [servaient la copie modifiée](cache-avant.txt) et [la refusent désormais](cache-apres.txt). L’original reste accessible.

## Contrôle du premier lancement en ligne

Sur le site `c32d12bf1dba` en ligne avant la publication, l’ancien test voyait le bouton d’enregistrement encore désactivé avant l’apparition du guide. Le [relevé des deux profils](initialisation.txt) montre cette transition. Le nouveau test attend le [guide](guide-en-ligne.png), choisit le navigateur et exige un [accueil utilisable](accueil-en-ligne.png) après téléchargement. Le diagnostic doit ensuite transcrire l’extrait sans retélécharger le modèle. Neutraliser le clic laisse le guide visible et fait échouer le contrôle.
