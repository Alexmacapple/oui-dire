plugins {
    id("com.android.application")
}

android {
    namespace = "fr.ouidire.natif"
    compileSdk = 36
    buildToolsVersion = "36.0.0"

    defaultConfig {
        applicationId = "fr.ouidire.natif"
        minSdk = 31
        targetSdk = 36
        versionCode = 1
        versionName = "0.1-proto"
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
}
