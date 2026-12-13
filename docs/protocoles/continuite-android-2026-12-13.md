# Ouï-dire sur Android, essais du 13 décembre 2026

Sur un Pixel 7 émulé sous Android 16, **Chrome coupe la prise** quand l’économiseur recharge l’app installée. La reprise conserve les deux morceaux. **Le prototype natif** a transcrit les quatre phrases de l’absence avant le réveil sur deux essais avec une voix injectée. L’entrée audio de l’émulateur a aussi connu des coupures. Les deux tickets restent ouverts.

## [#28](https://github.com/Alexmacapple/oui-dire/issues/28) — Reprendre après l’activation de l’économiseur

Version publiée `6a5cd22`, cache `oui-dire-app-c32d12bf1dba`, Chrome 133, raccourci lancé depuis l’écran d’accueil en mode autonome (`WebappActivity`). Le test remplace le micro par `fr-courte.wav` à chaque démarrage. La phrase courte est suivie de silence, d’où l’avertissement visible sur les captures.

1. [Démarrer la prise](../preuves/ticket-28-eco-debut.png). Débrancher virtuellement la batterie avec `adb shell dumpsys battery unplug`, puis activer l’économiseur avec `adb shell settings put global low_power 1`. Le pilote est déconnecté pendant le basculement.
2. Vérifier [l’état ON et le processus Chrome](../preuves/ticket-28-eco-activation.txt). Le PID reste à 4322, mais l’origine temporelle du document change. [L’accueil indique la coupure](../preuves/ticket-28-eco-apres.png). Le premier morceau contient 19,80 s. Le micro ne redémarre pas seul.
3. Toucher une fois [« Reprendre l’enregistrement »](../preuves/ticket-28-eco-reprise.png), puis arrêter la prise. [La séance affiche deux morceaux](../preuves/ticket-28-eco-fin.png). Le second dure 20,78 s.
4. Désactiver l’économiseur avec `adb shell settings put global low_power 0` et rétablir la batterie avec `adb shell dumpsys battery reset`. Un second rechargement conserve l’identifiant, les deux morceaux et les 18 séances. La comparaison de chaque transcription avec la référence donne 0 % d’erreur sur les mots.

Le [relevé des cinq étapes](../preuves/ticket-28-eco.json) donne l’origine temporelle, le nombre de séances et l’identifiant de la dernière. Chaque morceau indique, dans l’ordre, l’état, les secondes sauvegardées, les secondes transcrites et le nombre de segments. Les deux essais avec le micro virtuel silencieux confirment uniquement la reprise de la séance. Aucune parole prononcée entre la coupure et la reprise ne peut être récupérée.

Les 26 tests de `tests/e2e/continuite.spec.ts` et `tests/e2e/reprise.spec.ts` passent sur Chromium et WebKit à la révision `da2ee28`. Il reste à rejouer le scénario sur téléphone, avec Chrome stable et une WebAPK, avant le [signalement Chromium](../signalements/chromium-rechargement-app-installee.md).

## [#20](https://github.com/Alexmacapple/oui-dire/issues/20) — Vérifier l’écriture avant le réveil

Prototype Android de `da2ee28`, moteur local, voix Thomas et [dix phrases de référence](../../natif/android/outils/reperes.txt) sur 58 s. Pour le témoin et les deux répétitions, l’émulateur reçoit le son par `injectAudio` en PCM mono 48 kHz. Écran éteint à 15 s, veille profonde forcée deux secondes plus tard, lecture du fichier de transcription à 44 s, état `IDLE` vérifié, réveil à 45 s. Le témoin reste au premier plan.

Le critère exploratoire fixé avant la comparaison demandait les repères 4 à 7 écrits avant le réveil, une séance continue pendant l’absence et des délais dépassant au plus de 0,30 s la médiane du témoin et de 0,50 s son 95ᵉ centile. Les deux répétitions satisfont ces critères sur la fenêtre étudiée.

| Essai | Repères relus entre 15 et 45 s | Médiane | 95ᵉ centile | Numéros exacts sur la prise |
|---|---|---:|---:|---:|
| [Premier plan](../../natif/android/preuves/veille/temoin-bis/analyse-asr.json) | 3 à 7 | 0,45 s | 0,84 s | 8/10 |
| [Veille 1](../../natif/android/preuves/veille/doze-confirmation/analyse-asr.json) | 3 à 7 | 0,39 s | 0,57 s | 8/10 |
| [Veille 2](../../natif/android/preuves/veille/doze-repetition/analyse-asr.json) | 3 à 7 | 0,36 s | 0,69 s | 8/10 |

La troisième phrase commence avant le départ. Les quatre suivantes sont entièrement prononcées pendant l’absence. Le délai mesure les secondes d’audio reçues entre la fin de l’énoncé et l’écriture. Sur cinq valeurs, le 95ᵉ centile au rang supérieur est le maximum. Les [captures avant](../../natif/android/preuves/veille/doze-confirmation/vue-avant.png) et [après](../../natif/android/preuves/veille/doze-confirmation/vue-retour.png) illustrent l’essai. C’est le [fichier lu avant le réveil](../../natif/android/preuves/veille/doze-confirmation/avant-retour.jsonl) qui atteste la présence du texte.

### Limites observées

- Les trois prises contiennent dix mots-clés. Les numéros 1 et 2 sont mal reconnus. Le modèle écrit aussi « égaré » pour « est garé ». Après le second réveil, la [dernière phrase](../../natif/android/preuves/veille/doze-repetition/segments.jsonl) s’arrête à « La réunion en ». Son délai atteint 2,73 s. Le mot-clé seul masquait cette perte.
- Sur un [essai supplémentaire avec BlackHole](../../natif/android/preuves/veille/mesure-doze/analyse.json), le son disparaît à l’extinction de l’écran. Les 29 secondes mesurées pendant l’absence sont entièrement nulles. La [première erreur audio](../../natif/android/preuves/veille/mesure-doze/premiere-erreur.txt) précède le passage forcé en veille. Seul le repère 3 est écrit après le départ. La cause sur téléphone reste inconnue.
- D’autres tentatives étaient déjà muettes avant le départ. Une prise a perdu le son au réveil. Ces essais ne permettent pas d’estimer un taux de réussite. Les mesures sur émulateur ne valident ni la web app en arrière-plan ni une réunion d’une heure sur téléphone. Poursuivre avec le [protocole sur appareils réels](arriere-plan-telephone.md).

### Refaire l’analyse

À la révision `da2ee28`, l’analyse de la première veille indique « écrits pendant l’absence [3, 4, 5, 6, 7] » à partir des horaires finaux. À la révision `0162e1b`, elle vérifie aussi que les lignes complètes lues avant le réveil sont le début du fichier final. Le relevé manquant, divergent ou tardif donne « non mesuré ». Les journaux audio complets et les enregistrements restent hors du dépôt.

Depuis `natif/android`, les commandes suivantes reproduisent les mesures sur une copie des preuves.

```bash
temporaire=$(mktemp -d)
cp -R preuves/veille/. "$temporaire/"
python3 outils/analyse_asr.py "$temporaire/doze-confirmation" "$temporaire/temoin-bis"
python3 outils/analyse_asr.py "$temporaire/doze-repetition" "$temporaire/temoin-bis"
```

Les deux sorties indiquent « énoncés relus sur disque pendant la fenêtre : 5, repères [3, 4, 5, 6, 7] ». La seconde signale aussi « fins à vérifier : [10] ». Les six tests de l’analyse couvrent notamment une lecture partielle, un relevé absent et une phrase tronquée.
