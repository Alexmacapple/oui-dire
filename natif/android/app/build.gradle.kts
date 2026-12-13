plugins {
    id("com.android.application")
}

// Annexes du modèle partagées avec la web app (source unique : app/assets à la racine du dépôt).
// Le modèle lui-même (293 Mo utiles) n'est pas embarqué : l'app le télécharge sur geste de l'utilisateur,
// ou il est poussé par adb (voir README).
val annexesWeb = rootProject.file("../../app/assets")
abstract class CopierAnnexes : DefaultTask() {
    @get:InputFiles abstract val fichiers: ConfigurableFileCollection
    @get:OutputDirectory abstract val sortie: DirectoryProperty

    @TaskAction
    fun copier() {
        val dossier = sortie.get().asFile
        dossier.deleteRecursively(); dossier.mkdirs()
        fichiers.forEach { it.copyTo(File(dossier, it.name)) }
    }
}
val copierAnnexes = tasks.register<CopierAnnexes>("copierAnnexesModele") {
    fichiers.from(listOf("model.json", "tokenizer.json", "mel_filters.bin").map { File(annexesWeb, it) })
}

android {
    namespace = "fr.ouidire.natif"
    compileSdk = 36
    buildToolsVersion = "36.0.0"

    defaultConfig {
        applicationId = "fr.ouidire.natif"
        minSdk = 31
        targetSdk = 36
        versionCode = 2
        versionName = "0.2-proto"
        // L'image de l'émulateur et les téléphones visés sont arm64 : pas d'autre ABI dans l'APK.
        ndk { abiFilters += "arm64-v8a" }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    testOptions {
        unitTests.all {
            // Fichiers partagés avec la web app, lus par le test de parité des log-mel.
            it.systemProperty("annexes", annexesWeb.absolutePath)
            it.systemProperty("referenceLogmel", rootProject.file("app/build/reference/fr-courte-logmel.f32").absolutePath)
            // Sources et build de l'app, lus par le test qui garde le composant réseau unique.
            it.systemProperty("sourcesApp", file("src").absolutePath)
            it.systemProperty("buildApp", file("build.gradle.kts").absolutePath)
        }
    }
}

androidComponents {
    onVariants { variant ->
        variant.sources.assets?.addGeneratedSourceDirectory(copierAnnexes, CopierAnnexes::sortie)
    }
}

dependencies {
    implementation("com.microsoft.onnxruntime:onnxruntime-android:1.32.0")
    testImplementation("junit:junit:4.13.2")
}
