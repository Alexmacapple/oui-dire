# Android — L’économiseur d’énergie recharge une web app ouverte depuis son icône et coupe le micro

Brouillon du 13 décembre 2026 pour le [suivi de Chromium](https://issues.chromium.org/issues/new), lié à [Ouï-dire #28](https://github.com/Alexmacapple/oui-dire/issues/28). Aucun envoi effectué.

## Comportement observé

Au passage en mode économie d’énergie, Chrome recharge la page qui enregistre depuis le micro. L’utilisateur n’a demandé ni arrêt ni navigation. L’app revient à l’accueil avec une séance interrompue. Le texte et l’audio déjà sauvegardés sont accessibles, mais aucune parole prononcée pendant la coupure ne peut être récupérée. Relancer le micro exige un geste.

**Résultat attendu** — Le document actif et la prise en cours devraient survivre au changement de mode, comme lors du témoin en onglet ordinaire.

**Environnement reproduit** — Pixel 7 émulé, Android 16 (API 36), Chrome 133.0.6943.137, sans compte Google. L’icône est un raccourci épinglé qui lance `WebappActivity` en mode `standalone`. L’essai du 13 décembre utilise Ouï-dire `6a5cd22`, cache `oui-dire-app-c32d12bf1dba`. Le micro virtuel est silencieux. Le défaut mesuré est la destruction du document pendant la prise.

## Reproduction

1. Sur un appareil de test, économiseur désactivé, ouvrir <https://alexmacapple.github.io/oui-dire/> dans Chrome. Préparer le modèle, ajouter l’app à l’écran d’accueil et la lancer depuis son icône.
2. Autoriser le micro, démarrer une prise avec des paroles fictives et laisser l’app au premier plan. Attendre une première sauvegarde. Relever les valeurs ci-dessous depuis l’inspecteur distant, puis le déconnecter.
3. Activer l’économiseur depuis les réglages rapides ou, sur l’émulateur dédié, lancer les deux premières commandes ADB. Vérifier l’état ON et le nom de l’activité.
4. Attendre le retour à l’accueil. Relever les mêmes valeurs. Vérifier si l’enregistrement a continué et si une action de reprise est proposée.
5. Pour isoler le deuxième rechargement, reprendre et arrêter la séance avant de désactiver l’économiseur. Remettre ensuite la batterie dans son état normal, même en cas d’échec.
6. Refaire l’essai sur le même appareil, dans un onglet Chrome ordinaire, et comparer les origines temporelles.

```js
({
  standalone: matchMedia('(display-mode: standalone)').matches,
  origine: performance.timeOrigin,
  navigation: performance.getEntriesByType('navigation')[0]?.type
})
```

```sh
adb shell dumpsys battery unplug
adb shell settings put global low_power 1
adb shell dumpsys power | grep 'Battery Saver is currently'
adb shell dumpsys window | grep mCurrentFocus
adb shell pidof com.android.chrome

# Après la reprise et l’arrêt de la prise
adb shell settings put global low_power 0
adb shell dumpsys battery reset
```

## Mesures du 13 décembre

| Moment | Origine du document en ms | Navigation | État de la séance |
|---|---:|---|---|
| Avant activation | 1797177808439,74 | `navigate` | Enregistrement en cours |
| Économiseur activé | 1797177855589 | `reload` | Interrompue à 27,52 s |
| Après reprise manuelle, arrêt et désactivation | 1797177907691,5 | `reload` | Deux morceaux dans la même séance |

Le processus principal de Chrome garde le PID 4734 lors de l’activation. Les traces montrent la recréation de l’activité environ 34 ms après la commande. L’origine temporelle change à deux reprises. Une simple nouvelle peinture de l’interface n’expliquerait pas ces deux nouveaux documents.

**Pièces du même essai** — [Avant l’activation](../preuves/ticket-28-chromium-avant.png), [après le rechargement](../preuves/ticket-28-chromium-apres.png), [extrait de logcat](../preuves/ticket-28-chromium-logcat.txt) et [relevés du navigateur](../preuves/ticket-28-chromium-mesures.json). Aucune captation de réunion n’est jointe.

## Comparaison et piste à examiner

Les [trois reproductions des 11 et 12 décembre](https://github.com/Alexmacapple/oui-dire/issues/28) incluent un témoin en onglet qui garde son document. Sur le raccourci, la sonde du 12 décembre a mesuré un changement de processus de rendu de 18131 à 18217. Elle a aussi relevé le message suivant.

```text
E cr_ReparentingTask: WebContents was null when detaching a tab for reparenting.
```

Cette erreur précise ne figure pas dans l’extrait du 13 décembre. La piste à vérifier côté Chromium est le transfert de la page lors de la recréation de `WebappActivity` au changement de thème. La page rapportait toujours `prefers-color-scheme: light` sur la sonde du 12 décembre.

## À compléter avant dépôt

- Relever la version stable de Chrome, le modèle et la version Android sur téléphone réel. Consigner séparément les résultats en onglet, depuis un raccourci et depuis une WebAPK, ainsi que le nombre de reproductions pour chaque mode.
- Sur l’émulateur Android 17 avec Chrome 149.0.7827.5, l’installation n’a pas abouti. Cette tentative ne permet aucune conclusion sur le mode installé.
- Joindre seulement les captures et les extraits nécessaires. Écarter toute donnée de séance réelle. Le [test de reprise avec voix synthétique](../protocoles/continuite-android-2026-12-13.md) est une expérience distincte.
