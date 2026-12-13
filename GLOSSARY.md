# Glossaire d'Ouï-dire

Vocabulaire du domaine, à employer tel quel dans l'interface, le code commenté, les tickets et les tests. Source : [`PRODUCT.md`](PRODUCT.md) et la spec ([issue #1](https://github.com/Alexmacapple/oui-dire/issues/1)).

- **Séance** : une réunion, une dictée ou un fichier importé, avec son texte et son audio. Une séance est faite d'un ou plusieurs morceaux. Son état, dérivé de ses morceaux, est « en cours », « interrompue » ou « terminée ». Code : `Session` (`src/sessions.ts`).
- **Morceau** : un enregistrement continu, du démarrage à l'arrêt ou à une coupure. Code : `Piece`.
- **Direct** — L’audio de la piste principale et sa transcription au fil de la prise. Pour vérifier le direct en arrière-plan, le journal distingue les énoncés produits et sauvegardés pendant l’absence de ceux rattrapés ensuite.
- **Copie de secours** — Piste audio compressée facultative, issue du même micro. « Transcrire la copie » crée une séance distincte et conserve le texte de la séance d’origine.
- **Passage à vérifier** — Intervalle où une anomalie a été détectée. L’écoute de chaque piste disponible permet de vérifier si des paroles manquent.
- **Tranche** : un bloc d'audio sauvegardé dans sa propre transaction, 5 secondes à l'enregistrement, 30 secondes à l'import. Les tranches déjà validées restent disponibles après une coupure. Le son que le système n’a livré à aucune piste ne peut pas être reconstitué. Code : magasin `slices`.
- **Coupure** : l'arrêt involontaire d'un morceau (app fermée, rechargée ou tuée, micro coupé, plus de place). Le morceau devient « interrompu ». Dans le texte, un repère « Coupure de … à … » sépare deux morceaux.
- **Reprise** : l'ajout d'un nouveau morceau à une séance interrompue, par « Reprendre l'enregistrement ». Une séance terminée ne se reprend pas.
- **Arriéré** : l'audio sauvegardé mais pas encore transcrit. Code : `backlogSeconds`.
- **Rattrapage** : la transcription de l'arriéré, à l'arrêt, à la réouverture après une coupure, ou pour un fichier importé. Code : `src/catchup.ts`.
- **Guide d'installation** : l'écran qui, dans un onglet de téléphone neuf, montre comment ajouter l'app à l'écran d'accueil avant tout téléchargement ; dans un onglet déjà utilisé, un bandeau. Code : `src/install.ts`.
- **Dictée** : une séance ordinaire, simplement courte. Pas de mode à part.
- **Journal d'essai** : pour chaque morceau, les heures des passages à l'arrière-plan, des événements du micro, de l'entrée dans l'arrêt et des sauvegardes, sans audio ni texte ; lu dans la page de diagnostic. Code : `src/trace.ts`.
- **Locuteur** : une voix reconnue dans une séance, numérotée « Locuteur 1 », « Locuteur 2 », puis renommable. Fonction livrée masquée derrière un drapeau.
