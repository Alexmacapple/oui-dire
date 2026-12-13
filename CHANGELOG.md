# Journal des changements

Les changements visibles par les personnes qui utilisent Ouï-dire. Le détail technique est dans l'historique Git et dans [le bilan de la v1](docs/bilan-v1.md).

## Protection des séances du 13 décembre 2026

- Une ancienne confirmation de suppression ne peut plus effacer le texte quand on demande de supprimer uniquement le son. Une fiche qui finit de charger pendant une prise laisse le bouton d’arrêt visible.
- Si le navigateur refuse de mémoriser le chargement du modèle, l’enregistrement reste disponible une fois le modèle prêt. Sur Android, les consignes en cas de refus du micro correspondent au navigateur ou à l’application installée.
- Les séances lisibles restent accessibles si une autre fiche est abîmée. Après une mesure en échec, le diagnostic ne reprend plus le texte de la mesure précédente.

Voir les [captures avant et après correction](docs/preuves/controle-2026-12-13/README.md).

## Hors connexion et clavier du 13 décembre 2026

- Au démarrage, Ouï-dire tente de récupérer les fichiers manquants si le réseau est disponible. L’indication « Prête, hors connexion. » exige désormais la présence des fichiers de l’application et du modèle.
- Dans la confirmation de suppression du son ou de la séance, Échap annule la demande et ramène le focus au bouton de départ.

Voir le [bilan des essais web et les captures](docs/audit-ux/qualite-web-2026-12-13.md).

## Premier lancement et enregistrement du 13 décembre 2026

- Sur le web, « Réessayer le téléchargement » relance le chargement depuis le message d’erreur, sans repasser par le guide d’installation. L’app explique quand le modèle doit être téléchargé à nouveau.
- Le prototype Android propose de télécharger le modèle à la demande et de reprendre un téléchargement interrompu. Les commandes restent accessibles en paysage avec le texte agrandi. Le message de refus du micro reste affiché et indique comment rétablir l’accès.

Voir la [revue des parcours mobiles et les captures avant et après correction](.unslop-anything/visits/2026-12-13-1604-ouverture-enregistrement.md).

## Mises à jour publiées du 11 au 13 décembre 2026

[Déploiement du 13 décembre](https://github.com/Alexmacapple/oui-dire/actions/runs/49124010900) · [Suivi des issues](docs/suivi.md)

La qualification en arrière-plan ([#20](https://github.com/Alexmacapple/oui-dire/issues/20)) et le rechargement de l’app installée sous Android ([#28](https://github.com/Alexmacapple/oui-dire/issues/28)) restent ouverts.

### Ajouts

- Reprise du direct après une suspension prolongée dans Chrome et conseil d’écran partagé sur Android.
- Alerte après cinq secondes de silence numérique continu. La séance indique les passages à vérifier et propose de les réécouter sur chaque piste disponible.
- Sélection de la séance dans le diagnostic et journal abrégé par défaut. Les informations détaillées restent disponibles sur demande.

- Copie de secours du micro en option dans Réglages. Après une bascule d’application, Ouï-dire signale une perte de son possible. On peut comparer les pistes dans le lecteur et transcrire la copie dans une séance distincte. La continuité des prises longues et du texte en direct reste à mesurer ([#20](https://github.com/Alexmacapple/oui-dire/issues/20)).

- Journal d'essai dans la page Diagnostic : pour la séance choisie, passages à l'arrière-plan, sauvegardes faites pendant, retard du texte et audio manquant, sans audio ni texte. Il sert à qualifier l'enregistrement avec l'app à l'arrière-plan ([#20](https://github.com/Alexmacapple/oui-dire/issues/20)).
- Après une coupure récente (moins de 30 minutes), l'accueil propose directement « Reprendre l'enregistrement » : un seul geste suffit, sans ouvrir la séance. Ce cas a été observé sur émulateur Android quand l’économiseur d’énergie a relancé l’app installée et coupé l’enregistrement. Le guide conseille de le désactiver pendant une réunion et de garder l'app à l'écran ([#28](https://github.com/Alexmacapple/oui-dire/issues/28)).

### Corrections

- Le bouton « Arrêter » remplace l’appui long. Toucher « Oui, arrêter » pour terminer la prise ou « Continuer » pour la poursuivre sans interruption.
- Après réouverture, la séance et le diagnostic signalent les copies de secours incomplètes ou anciennes. Les fragments disponibles restent accessibles.
- La réécoute inclut le début d’une coupure survenue en arrière-plan. Un silence de cinq secondes reste signalé même si la parole reprend dans le même paquet audio.
- Le journal exclut du bilan de l’absence la tranche enregistrée au départ et les écritures validées après le retour. Les horaires estimés sont signalés.
- Après une réunion, le rappel de partage reste disponible quand des passages sont à vérifier.

- Le journal d'essai ne présente plus comme captée une absence pendant laquelle le système a rendu le micro muet en livrant du silence, comme Android le fait à l'arrière-plan : il mesure l'audio fait de longues suites d'échantillons exactement nuls, le dit pour le morceau, pour chaque absence (« capture non prouvée ») et pour le premier plan, comme un indice et non une preuve, et signale un journal plus ancien qui ne le mesure pas. Le protocole exige de compter les repères avant toute conclusion ([#27](https://github.com/Alexmacapple/oui-dire/issues/27)).
- Un import dont l'audio de la séance est supprimé dans un autre onglet pendant son enregistrement s'arrête et le dit, au lieu d'annoncer une transcription qui n'aura pas lieu ; si l'accueil est encore affiché, il montre la séance restante, sans audio. Quand l'audio d'un enregistrement est supprimé dans un autre onglet alors que du texte restait à rattraper (transcription muette à l'arrêt ou arrêtée en direct), le message dit aussi que le texte de la fin n'a pas pu être transcrit, y compris quand l'audio est supprimé pendant l'attente de la transcription à l'arrêt, qui affirmait jusqu'ici l'audio sauvegardé et le texte rattrapable ([#26](https://github.com/Alexmacapple/oui-dire/issues/26)).
- Après un arrêt abandonné parce que le stockage ne répondait plus, les sauvegardes qui aboutissent plus tard gardent l'audio sans recréer une séance supprimée entre-temps, sans remettre « en cours » un morceau déjà interrompu ou fini et sans effacer le texte rattrapé. Elles ne réécrivent plus l'audio d'une séance dont l'audio a été supprimé. Une reprise dont la séance vient d'être supprimée est refusée. Un enregistrement s'arrête et le dit quand sa séance (retour à l'accueil) ou son audio (retour à la séance) est supprimé dans un autre onglet, même après un échec de sauvegarde ou un moteur muet ; l'audio supprimé n'est plus réécrit, en direct non plus, et un import dont la séance est supprimée pendant son enregistrement s'arrête et le dit au lieu d'ouvrir une séance absente ([#25](https://github.com/Alexmacapple/oui-dire/issues/25)).
- Page Diagnostic : le bouton « Copier le journal » attend la fin de la lecture, la page dit quand le stockage tarde à répondre, un libellé « copié » ne survit plus à un changement du contenu, un enregistrement en cours dans un autre onglet n'est plus décrit comme une app arrêtée, un journal illisible n'empêche plus de lire les autres, la page n'écrit plus rien dans le stockage et décrit exactement le contenu du journal ([#23](https://github.com/Alexmacapple/oui-dire/issues/23)).
- Le journal d'essai note les sauvegardes qui aboutissent après un arrêt abandonné sur stockage bloqué, compte le délai du texte jusqu'à la réussite de la sauvegarde, garde son repère de début même si l'app est arrêtée avant la première tranche, et la sauvegarde faite au départ à l'arrière-plan contient le texte déjà transcrit ([#22](https://github.com/Alexmacapple/oui-dire/issues/22)).
- Au bout de près de 7 h d'enregistrement, quand le journal d'essai est plein, il n'efface plus une sauvegarde déjà notée, note toujours l'arrêt et dit « Journal plein à … », même quand la dernière sauvegarde de l'arrêt n'a plus de place, au lieu de déduire la troncature de sa longueur ([#21](https://github.com/Alexmacapple/oui-dire/issues/21)).
- Le journal d'essai ne crédite plus au direct le texte transcrit au rattrapage de l'arrêt, ne compte plus ce rattrapage dans l'audio non capté, ne date plus une parole à travers une capture suspendue et ne compte plus l'écriture faite au départ à l'arrière-plan comme preuve que la capture a continué. Une absence sans retour ni arrêt notés est dite de durée inconnue, une app arrêtée par le système puis rouverte est dite telle quelle, et un journal tenu par la version précédente est signalé. Chaque morceau garde son rang dans la séance, un morceau sans journal est signalé, le journal ne dépasse plus ses 5 000 entrées et la page de diagnostic charge le moteur sans attendre sa lecture ([#20](https://github.com/Alexmacapple/oui-dire/issues/20)).
- Quand le modèle n'a pas pu être conservé, l'accueil n'annonce plus « Prête, hors connexion » à côté de l'avertissement contraire : il indique « Prête pour cette séance. Connexion nécessaire au prochain démarrage. » Si l'état du modèle ne peut pas être vérifié, il indique seulement « Prête. » ([#19](https://github.com/Alexmacapple/oui-dire/issues/19))

## 1.0 - 10 décembre 2026

Première version publiée sur <https://alexmacapple.github.io/oui-dire/>.

### Ajouts

- Transcription d'une réunion sur le téléphone, en direct, sans connexion après le premier téléchargement du modèle (308 Mo).
- Séances sauvegardées au fil de l'eau : texte et audio, à l'abri d'une coupure ou d'une fermeture de l'app ; reprise d'une séance interrompue.
- Copie et partage du texte, espace occupé et suppressions.
- Import d'un fichier audio ou vidéo.
- Premier lancement guidé et messages de panne en clair.
- Guide d'installation : sur un téléphone, l'app montre d'abord comment l'ajouter à l'écran d'accueil, sans rien télécharger ; bouton d'installation sur Android quand Chrome le propose.
- Avis quand une mise à jour attend la fermeture de l'app.
- Locuteurs, derrière un drapeau (`?locuteurs=1`), en essai.

### Corrections

- Une écriture refusée puis rattrapée ne fait plus échouer l'arrêt, et son alerte disparaît dès que la sauvegarde reprend.
- Une sauvegarde figée déclenche une alerte après 30 secondes, et l'arrêt dit la durée non sauvegardée.
- Le texte rattrapé garde les bons temps et ses paragraphes, quel que soit le point de départ.
- Un moteur figé ou arrêté ne bloque plus l'écran, l'arrêt ni le rattrapage.
- Une séance abîmée n'empêche plus d'afficher les autres.
- L'annonce « Enregistrement démarré » n'est plus écrasée par l'avertissement d'écran.

### Sécurité

- Rien ne quitte le téléphone : connexions limitées au site et aux deux dépôts de modèles.
- Modèle vérifié par empreinte sha256, y compris la copie déjà en cache.
- L'app refuse de démarrer dans le cadre d'un autre site.
