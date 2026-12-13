# Étude : transcription native Android pour Ouï-dire (#20)

Date : 11 décembre 2026. Dépôt lu à `1a3e731` (lecture seule, rien modifié). Question traitée : peut-on exécuter dans une app Kotlin, avec ONNX Runtime pour Android sur CPU, la transcription que fait aujourd'hui la web app, et comment conduire l'étape 2 du prototype ?

**Verdict : faisable, sans conversion du modèle.** Les trois fichiers ONNX tournent tels quels avec ONNX Runtime natif CPU 1.32.0 et donnent le texte exact de l'extrait de référence ; l'AAR Android 1.32.0 est un build complet qui contient les cinq opérateurs non standard du modèle. Le travail est un portage d'environ 400 lignes de TypeScript utiles (traits acoustiques, boucle de décodage, tokenizer, découpage en énoncés), l'alignement des mots pouvant être reporté.

Légende : **[F]** fait vérifié (fichier:ligne ou commande exécutée), **[H]** hypothèse ou estimation à vérifier.

Fichiers de preuve, tous dans `/private/tmp/claude-501/s/803046726393/scratchpad/natif-etude/` :

- `inventaire_onnx.py`, `taille_poids.py` → `inventaire-onnx.txt` ;
- `essai_ort_natif.py`, `essai_align.py` → `essai-ort-natif.txt` ;
- `essai_reperes.py`, `reperes.txt`, `reperes.wav` → `essai-reperes.txt` ;
- `aar/` : l'AAR `onnxruntime-android-1.32.0` téléchargé depuis Maven Central et décompressé.

---

## 1. Inventaire du modèle

### Fichiers [F]

`models/nano-q4/` (manifeste épinglé `app/assets/model.json`, dépôt `rjwittams/cohere-transcribe-2-nano-onnx-q4`, révision `9cc0018…`, licence Apache-2.0 selon `NOTICE:19-26`) :

| Fichier | Taille | Poids float32 | Poids uint8 (4 bits) |
|---|---|---|---|
| `encoder.onnx` + `.data` | 0,86 Mo + 237,5 Mo | 48,7 Mo | 188,8 Mo |
| `decoder.onnx` + `.data` | 0,04 Mo + 54,9 Mo | 7,9 Mo | 47,0 Mo |
| `align.onnx` + `.data` | 0,02 Mo + 14,5 Mo | 8,5 Mo | 5,9 Mo |
| **Total** | **307,8 Mo** | | |

Les poids sont en données externes (`<nom>.onnx.data`), chargées à part du graphe (`src/engine/asr.ts:131-159`).

Annexes réutilisables telles quelles (`app/assets/`) : `tokenizer.json` (174 ko, 16 384 pièces, 255 spéciales, clés `vocab`, `special`, `ids`, `languages`), `mel_filters.bin` (131 ko, 128 × 257 float32), `ctc_tokenizer.json` (494 ko, 14 716 pièces, 21 107 fusions BPE, pour l'alignement seulement), `reference/fr-courte.wav`.

Hors périmètre de l'étape 2 : `models/wespeaker-resnet34-lm/voxceleb_resnet34_LM.onnx` (26,5 Mo, opset 14, opérateurs standard seulement : Conv, Relu, Gemm…), qui sert à distinguer les locuteurs.

### Entrées, sorties, opset [F] (`inventaire-onnx.txt`)

Les trois graphes : IR 10, opset `ai.onnx` 21 + `com.microsoft` 1.

- **encoder** : `features` float [1, frames, 128] → `cross_k`, `cross_v` float [4, 8, enc_len, 128], `h_ts`, `h_wb` float [1, enc_len, 768]. enc_len ≈ frames / 8 (1 052 trames → 132).
- **decoder** (décodeur fusionné, 4 couches) : `input_ids` int64 [1, n], `past_k_i` / `past_v_i` float [1, 4, past, 128] pour i = 0..3, `cross_k`, `cross_v`, `seqlens_k` int32 [1], `total_seq_len` int32 scalaire → `logits` float [1, 16384], `present_k_i` / `present_v_i`.
- **align** : `h_ts`, `h_wb`, `features`, `labels` int64 [n] → `ctc` [enc_len, n+1], `boundary` [frames, 2].

### Opérateurs [F]

- encoder (5 405 nœuds) : opérateurs standard (Add, Conv, MatMul, Softmax, ReduceMean, Sigmoid…) et **298 `com.microsoft.MatMulNBits`** (bits 4, block_size 32).
- decoder (135 nœuds) : **37 `MatMulNBits`** (bits 4, block_size 64), **4 `GroupQueryAttention`** (num_heads 8, kv_num_heads 4, do_rotary 1), **4 `MultiHeadAttention`** (attention croisée), **12 `SkipSimplifiedLayerNormalization`**, **13 `SimplifiedLayerNormalization`** (déclaré dans le domaine `ai.onnx` mais implémenté par ONNX Runtime, pas par la norme ONNX).
- align (126 nœuds) : standard seulement (Conv, Gelu, InstanceNormalization, MatMul…).

L'attribut `accuracy_level` des `MatMulNBits` est absent, donc à sa valeur par défaut 0 : les produits sont calculés en float32 après déquantification. Voir le levier d'optimisation au § 3.

### Compatibilité avec ONNX Runtime Android [F]

- Version : `com.microsoft.onnxruntime:onnxruntime-android` **1.32.0** est la dernière publiée (`maven-metadata.xml` lu sur Maven Central). La web app utilise `onnxruntime-web` 1.31.1 (`package.json`).
- **Exécution native vérifiée** : ONNX Runtime 1.32.0 pour Python, fournisseur `CPUExecutionProvider`, sur un Mac M1 Ultra. Les trois graphes chargent et tournent. L'extrait de référence donne exactement « La principale religion en Moldavie est le christianisme orthodoxe. ». `align.onnx` rend des sorties finies, testé avec des entrées factices. Le fournisseur CPU et ses noyaux contrib sont le même code dans le paquet Android ; seules les routines MLAS diffèrent selon l'architecture (ARM64 NEON des deux côtés).
- **AAR Android** : `jni/arm64-v8a/libonnxruntime.so` (36,3 Mo) contient les noms `GroupQueryAttention`, `MatMulNBits`, `MultiHeadAttention`, `SimplifiedLayerNormalization` et `SkipSimplifiedLayerNormalization` (`strings`). Ce n'est pas une preuve d'exécution : elle reste à faire sur l'émulateur, à l'étape 2.1.
- **Format** : le paquet `onnxruntime-android` est le build complet. Il lit le format `.onnx` et les données externes ; aucun format ORT ni build réduit n'est nécessaire. Le build réduit (`onnxruntime-mobile`, format ORT seul) n'a pas été évalué : son seul intérêt serait la taille de la bibliothèque. [F pour le contenu de l'AAR ; H pour l'utilisation de `.onnx` + `.data` depuis Java, à confirmer à l'étape 2.1]
- **API Java** : `OrtSession.SessionOptions` expose `setIntraOpNumThreads`, `addExternalInitializers`, `addXnnpack` et `addNnapi` (noms lus dans `classes.jar`). La voie la plus simple est `env.createSession(cheminFichier, options)`, avec le `.data` dans le même dossier ; ONNX Runtime le trouve alors par son chemin relatif. [H : comportement standard d'ONNX Runtime, non exécuté sur Android]
- XNNPACK et NNAPI n'apportent rien ici : `MatMulNBits` et les opérateurs d'attention ne sont pris que par le fournisseur CPU. NNAPI est en outre déprécié depuis Android 15. Rester sur le CPU, comme la web app. [H]

---

## 2. Chaîne de traitement à porter

| Étape | Source | Rôle | Portage Kotlin | Dépendances |
|---|---|---|---|---|
| Capture et rééchantillonnage | `src/engine/live.ts:98-137` (worklet, `makeResampler`) | 16 kHz mono float | Fait par l'autre agent (capture native). `AudioRecord` à 16 kHz évite le rééchantillonnage. [H] | aucune |
| Détection de parole et énoncés | `live.ts:72-96`, `:240-320` | VAD par énergie : trames de 30 ms, seuil max(0,002 ; 3 × bruit au 10e centile sur 100 trames), pré-roll 0,5 s, fin après 1 s de silence, parole ≥ 0,25 s, coupe forcée à 20 s au point le plus calme 5 à 2 s avant la fin | **Moyenne** : machine à états (~150 lignes) plus la file (`MAX_QUEUED_SECONDS` 120, `ENGINE_TIMEOUT_MS` 180 s, une relance). Relectures provisoires (toutes les 0,3 s, `PARTIAL_DUTY` 0,6) à reporter | coroutines |
| Découpage d'un audio long | `asr.ts:73-96` (`splitAudio`) | morceaux de 35 s coupés à la fenêtre de 0,1 s la plus calme des 5 dernières s | **Faible** (25 lignes) ; sert au rattrapage et à l'import | aucune |
| Traits log-mel | `src/engine/features.ts:108-153` | préaccentuation 0,97 ; Hann symétrique de 400 échantillons centrée dans une FFT de 512 ; pas de 160 ; puissance ; 128 filtres mel de `mel_filters.bin` ; log(x + 2⁻²⁴) ; normalisation par bande (écart-type non biaisé) | **Faible** (~120 lignes avec la FFT réelle 512 déjà écrite à la main). Référence de contrôle : `essai_ort_natif.py`, fonction `logmel` (numpy), qui reproduit le texte exact | aucune (FFT incluse) ou JTransforms |
| Encodeur | `asr.ts:195-199` | `features` [1, frames, 128] → `cross_k`, `cross_v` (+ `h_ts`, `h_wb` si horodatage) | **Faible** | ORT |
| Boucle de décodage | `asr.ts:201-252` | prompt `[13764 "▁", <\|startofcontext\|>, <\|startoftranscript\|>, <\|pnc\|>, <\|verbatim\|>, <\|fr\|>?]` ; argmax glouton ; EOS = 3 ; 512 tokens au plus ; cache KV par couche, vide au départ [1, 4, 0, 128] ; `seqlens_k` = past + n − 1, `total_seq_len` = past + n | **Faible à moyenne** : ~80 lignes. Le soin porte sur la fermeture des `OnnxTensor` (les `present_*` d'un pas deviennent les `past_*` du suivant sans copie) et sur le scalaire int32 de forme `[]` | ORT |
| Langue entendue | `asr.ts:178-182` (`heard`) | sans langue imposée, le 1er token est `<\|xx\|>` | **Faible** | — |
| Tokenizer (décodage seul) | `src/engine/tokenizer.ts:41-53` | ignore les spéciaux, `▁` → espace, repli octet `<0xXX>`, UTF-8, retire l'espace initial | **Très faible** (20 lignes) ; `tokenizer.json` réutilisé tel quel. Aucun encodeur BPE nécessaire pour la transcription | lecteur JSON |
| Post-traitement | `asr.ts:260` (`trim`), `live.ts:152-153`, `:405-430` | reprise sans majuscule d'une phrase coupée d'office (`endsSentence`, `decapitalize`), décalage des temps d'énoncé | **Faible** | — |
| Segments | `asr.ts:289-310`, `live.ts:420-430` | `{start, end, text, language?, words?}`, en secondes depuis le début du morceau | **Faible** | — |
| Alignement des mots (option) | `src/engine/align.ts` (317 lignes), `asr.ts:262-285` | encodage BPE du texte dans le vocabulaire CTC, `align.onnx`, alignement forcé, frontières de mots | **Moyenne à élevée**. **À reporter** : les mots horodatés sont « accessoires » (`asr.ts:277-278`) ; le rattrapage s'en passe (`src/catchup.ts:80`, repli sans `words`) | `ctc_tokenizer.json` |
| Locuteurs | `fbank.ts`, `speaker.ts`, `speakers.ts` | empreintes WeSpeaker | Hors étape 2 | — |

Total à porter pour l'étape 2, sans alignement ni locuteurs : environ 400 lignes de TypeScript, soit 500 à 700 lignes de Kotlin, tests compris. [H]

---

## 3. Ressources

### Débit [F pour le Mac, H pour le téléphone]

Mesuré sur le Mac M1 Ultra, ONNX Runtime natif 1.32.0, extrait de 10,5 s, 3e exécution (`essai-ort-natif.txt`) :

| Fils | Encodeur | Décodeur (20 tokens) | Total | Rapport temps / parole |
|---|---|---|---|---|
| 1 | 1 212 ms | 360 ms (18 ms/token) | 1,58 s | 0,150 |
| 2 | 675 ms | 191 ms (9,5 ms/token) | 0,87 s | 0,083 |
| 4 | 350 ms | 99 ms (4,9 ms/token) | 0,45 s | 0,043 |

Dix repères (39,9 s, voix `Thomas` de `say`, 2 morceaux), 4 fils : 2,79 s, soit un rapport de 0,070, et **10 repères sur 10** dans le texte (`essai-reperes.txt`). Le modèle écrit les nombres en chiffres (« Repère 1. », « 18h30 », « 12 minutes ») : tout comptage automatique des repères doit accepter les chiffres.

Comparaison :

- Navigateur sur le même Mac, ONNX Runtime Web en WebAssembly, 4 fils : 2 à 3,4 s pour le même extrait, rapport de 0,2 à 0,3 (issue #5). Le natif est donc **environ 5 à 7 fois plus rapide** sur la même machine. Limite : les deux mesures ne passent pas par le même chemin de code ; la page de diagnostic compte peut-être l'horodatage.
- iPhone 12 Pro Max, Safari, 2 fils : rapport de 0,48 (issue #5).
- Téléphone Android de milieu de gamme (cœurs Cortex-A7x, 2 à 4 gros cœurs) : en natif, un cœur y est 2 à 3 fois plus lent qu'un cœur M1. **Estimation : rapport de 0,1 à 0,3 à 2 à 4 fils.** Il faut ajouter l'étranglement thermique sur une heure, et l'ordonnancement sur petits cœurs à l'arrière-plan. [H, sans mesure ni source chiffrée publique sur ce modèle]
- **L'émulateur ne mesure pas le débit d'un téléphone** : l'image arm64 tourne sur les cœurs du M1 Ultra, presque à leur vitesse native. Il prouve la justesse et le comportement en arrière-plan, pas la vitesse.

Levier d'optimisation, non nécessaire a priori : réexporter les `MatMulNBits` avec `accuracy_level=4` (produits en int8, plus rapides sur ARM). Cela demande de recontrôler le WER sur `tests/fixtures/audio/`. [H]

### Mémoire [F pour le Mac, H pour Android]

- Poids : 307,8 Mo sur disque, dont 243 Mo en 4 bits.
- Pic de RSS du processus Python, avec les trois sessions, numpy et l'interpréteur : 487 à 572 Mo (`ru_maxrss`). Sur Android, on peut attendre 350 à 550 Mo de PSS, selon le préconditionnement des poids par MLAS. [H, à mesurer par `adb shell dumpsys meminfo <paquet>`]
- Activations faibles : pour un énoncé de 20 s, cross_k + cross_v font 4 × 8 × 250 × 128 × 4 o × 2 ≈ 8 Mo, et le cache du décodeur moins de 2 Mo.
- Risque : un processus de 500 Mo en arrière-plan est exposé au tueur de mémoire (LMK). Un service de premier plan (`foregroundServiceType="microphone"`) relève sa priorité. Ne charger `align.onnx` que si l'alignement est porté économise environ 15 Mo.

### Taille de l'APK

- Bibliothèque ORT : `libonnxruntime.so` arm64 fait 36,3 Mo non compressés [F]. Avec `abiFilters "arm64-v8a"`, l'APK gagne environ 15 à 20 Mo [H]. L'AAR complet (4 ABI) pèse 59 Mo. L'image d'émulateur étant arm64, x86_64 est inutile.
- Modèle embarqué : APK d'environ 330 Mo. Les poids en 4 bits se compressent mal. Google Play refuse un module de base de plus de 200 Mo compressés : il faudrait Play Asset Delivery [H : limite documentée par Google, non revérifiée aujourd'hui]. Autre inconvénient : un asset compressé de l'APK ne s'ouvre pas par chemin ; il faut le copier dans `filesDir`, ce qui double l'espace occupé.
- **Recommandé** : ne pas embarquer le modèle. Pour le prototype, `adb push` dans le dossier de l'app (ou téléchargement à la première ouverture). Pour une version utilisable, télécharger depuis Hugging Face à la révision épinglée, avec contrôle de taille et de sha256 par le manifeste existant `app/assets/model.json`, comme `src/engine/modelstore.ts`. APK attendu : environ 20 à 25 Mo.

---

## 4. Plan de l'étape 2 : transcription native

Prérequis : l'étape 1, la capture micro native par service de premier plan, menée par l'autre agent, livre un flux PCM 16 kHz mono et passe l'essai B1 de capture. L'étape 2 s'y branche sans modifier la capture.

1. **Chargement et fumée.** Ajouter `onnxruntime-android:1.32.0` (`abiFilters arm64-v8a`). Pousser les six fichiers du modèle par `adb push` dans `files/models/nano-q4/`, puis vérifier taille et sha256 contre `model.json`. Créer les sessions encodeur et décodeur (4 fils, `ORT_ENABLE_ALL`) et logger le temps de création. Preuve : sessions créées sans erreur d'opérateur, dans logcat.
2. **Traits log-mel en Kotlin.** Porter `features.ts` et charger `mel_filters.bin`. Test JVM : sur `fr-courte.wav`, écart maximal inférieur à 1e-3 avec la sortie de `essai_ort_natif.py` (exporter la matrice en `.npy` ou en binaire).
3. **Décodage et tokenizer.** Porter `transcribeChunk` sans horodatage, plus `Tokenizer.decode` et `heard`. Test instrumenté sur l'émulateur : `fr-courte.wav` donne exactement la phrase de référence ; les trois fichiers de `tests/fixtures/audio/` ont un WER d'au plus 15 %, le seuil de la web app, avec les textes de `references.json`.
4. **Énoncés en direct.** Porter la VAD et la file de `live.ts`, avec les validations finales seulement, sans relectures provisoires. Le moteur tourne dans un thread unique (ou un `Dispatcher` à un seul fil) du service de premier plan, jamais sur le thread principal. Les règles de la web app sont gardées : file bornée à 120 s, puis arriéré ; délai moteur de 180 s ; une seule relance.
5. **Sortie et journal.** Écrire chaque énoncé validé (start, end, texte, heure de production, audio reçu à cet instant) dans un fichier JSONL de l'app, plus une ligne de log `OUIDIRE_SEG`. Le délai entre la parole et le texte écrit se calcule comme dans le journal d'essai web.
6. **Essai du protocole sur l'émulateur**, dans les conditions du commentaire d'émulation de #20 (Pixel 7, API 36, BlackHole, `say -v Thomas -f reperes.txt`) : T2 natif (premier plan), puis départ vers Réglages Android à 15 s et retour à 45 s, puis écran éteint de 15 à 45 s.
7. **Mesures.** Rapport temps / parole par énoncé, PSS par `dumpsys meminfo` au repos et en pic, taille de l'APK.
8. **Téléphone réel**, hors émulateur : un Android de milieu de gamme, 10 min puis 1 h, avec batterie, chauffe et rapport mesurés. C'est la seule mesure de débit valable.

### Critère de réussite mesurable sur l'émulateur

Pour l'essai « départ vers Réglages » **et** l'essai « écran éteint », chacun joué deux fois :

- **10 repères sur 10** dans le texte produit en direct, comptés en acceptant les chiffres (`Repère (un|1)`, …, `Repère (dix|10)`) ; les repères 4 à 7, dits pendant l'absence, sont présents ;
- les repères 5, 6 et 7 sont **écrits pendant l'absence** : leur heure de production dans le JSONL tombe entre le départ et le retour ;
- délai médian parole → texte écrit à l'arrière-plan d'au plus 1,5 fois celui du témoin T2 natif ;
- aucune ligne `App op 27 missing, silencing record` pour le paquet de l'app dans `adb logcat -b all` ; aucun redémarrage du processus (PID constant) ;
- WER d'au plus 15 % sur les trois fixtures (étape 3).

Rappel : ce critère prouve la justesse et la continuité en arrière-plan, pas la vitesse sur un téléphone (étape 8).

### Réutilisable tel quel

Les six fichiers ONNX et le manifeste `model.json` (sha256) ; `tokenizer.json` ; `mel_filters.bin` ; `ctc_tokenizer.json`, plus tard, pour l'alignement ; les fixtures audio et `references.json` ; `reperes.txt` du protocole ; les constantes et algorithmes de `features.ts`, `asr.ts` et `live.ts` comme spécification. Les scripts Python de cette étude servent d'implémentation de référence pour les tests de parité.

### Risques

| Risque | Effet | Parade |
|---|---|---|
| Un opérateur contrib absent ou différent dans l'AAR (présent par son nom, non exécuté) | échec de création de session | étape 1 dès le premier jour ; repli sur la version 1.31.x, celle de la web app |
| Écart numérique des traits Kotlin | texte dégradé | test de parité (étape 2) et WER des fixtures (étape 3) |
| Fuite de `OnnxTensor` dans la boucle de décodage (1 tenseur par couche et par token) | mémoire croissante sur une heure | `use {}` systématique ; PSS mesuré avant et après 10 min |
| Mémoire de 400 à 550 Mo | processus tué par LMK à l'arrière-plan | service de premier plan ; mesure `dumpsys meminfo` ; ne pas charger `align.onnx` |
| Débit insuffisant sur un vrai téléphone (petits cœurs, chauffe) | arriéré, rattrapage à l'arrêt | fils = nombre de gros cœurs ; mesure à l'étape 8 ; `accuracy_level=4` en réserve |
| Émulateur trop rapide | faux sentiment de temps réel | ne tirer aucune conclusion de débit de l'émulateur |
| Restrictions Android 14+ sur les services de premier plan micro (démarrage depuis l'arrière-plan interdit) et économiseurs d'énergie des constructeurs | capture coupée | relève de l'étape 1 ; l'essai « économiseur activé » de #20 est à rejouer en natif |
| Économiseur d'énergie qui recrée l'activité (constaté sur la web app installée) | état perdu si le moteur vit dans l'activité | moteur et file dans le service, pas dans l'activité |
| Taille du modèle pour une diffusion par Play | APK refusé | téléchargement épinglé et contrôlé, pas d'embarquement |

### Ce qui reste non vérifié

- L'exécution du modèle **sur ORT Android** : seuls le contenu de l'AAR et l'exécution par ORT natif sur macOS arm64 sont prouvés.
- Le chargement des données externes depuis Java.
- La mémoire et le débit sur Android, l'émulateur compris.
- Le comportement en arrière-plan d'une app native.
- L'effet de `accuracy_level=4` sur le WER et la vitesse.
