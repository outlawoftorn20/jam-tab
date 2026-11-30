plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

android {
    namespace = "com.jamtab.app"
    compileSdk = 34
    defaultConfig {
        applicationId = "com.jamtab.app"      // chosen once, keep stable (updates only install over the same id + signing key)
        minSdk = 26
        targetSdk = 34
        versionCode = (System.getenv("JT_VERSION_CODE") ?: "1").toInt()
        versionName = System.getenv("JT_VERSION_NAME") ?: "1.0.0"
    }
    signingConfigs {
        val ks = System.getenv("JT_KEYSTORE")
        if (ks != null) create("release") {
            storeFile = file(ks)
            storePassword = System.getenv("JT_KEYSTORE_PASSWORD")
            keyAlias = System.getenv("JT_KEY_ALIAS")
            keyPassword = System.getenv("JT_KEY_PASSWORD")
        }
    }
    buildTypes {
        release {
            isMinifyEnabled = false
            signingConfig = signingConfigs.findByName("release") ?: signingConfigs.getByName("debug")
        }
    }
    // The whole app UI is the web player in ../../web, bundled into the APK as assets (fully offline).
    sourceSets["main"].assets.srcDirs("../../web")
    packaging { resources.excludes += "**/*.md" }
    compileOptions { sourceCompatibility = JavaVersion.VERSION_17; targetCompatibility = JavaVersion.VERSION_17 }
    kotlinOptions { jvmTarget = "17" }
    androidResources { noCompress += listOf("sf2", "woff2", "woff") }
}

dependencies {
    implementation("androidx.core:core-ktx:1.13.1")
    implementation("androidx.appcompat:appcompat:1.7.0")
    implementation("androidx.webkit:webkit:1.11.0")
}
