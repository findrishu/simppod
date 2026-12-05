plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

val versionText = file("../../VERSION").takeIf { it.exists() }?.readText()?.trim() ?: "1.1.0"
val verParts = versionText.split(".").mapNotNull { it.filter { ch -> ch.isDigit() }.toIntOrNull() }
val computedCode = (verParts.getOrElse(0) { 1 } * 10000) + (verParts.getOrElse(1) { 1 } * 100) + verParts.getOrElse(2) { 0 }

val admobAppId = System.getenv("SIMPPOD_ADMOB_APP_ID")?.takeIf { it.isNotBlank() }
    ?: "ca-app-pub-3940256099942544~3347511713"
val admobBannerId = System.getenv("SIMPPOD_ADMOB_BANNER_ID")?.takeIf { it.isNotBlank() }
    ?: "ca-app-pub-3940256099942544/6300978111"
val defaultServerUrl = System.getenv("SIMPPOD_SERVER_URL")?.takeIf { it.isNotBlank() }
    ?: "https://simppodmusicplayer.vercel.app/player"

android {
    namespace = "com.simppod.player"
    compileSdk = 35

    defaultConfig {
        applicationId = "com.simppod.player"
        minSdk = 24
        targetSdk = 35
        versionCode = computedCode
        versionName = versionText

        manifestPlaceholders["admobAppId"] = admobAppId
        buildConfigField("String", "DEFAULT_SERVER_URL", "\"$defaultServerUrl\"")
        buildConfigField("String", "ADMOB_BANNER_ID", "\"$admobBannerId\"")
    }

    buildFeatures {
        buildConfig = true
    }

    signingConfigs {
        val ksPath = System.getenv("SIMPPOD_KEYSTORE_PATH")?.takeIf { it.isNotBlank() }
            ?: file("../release.keystore").takeIf { it.exists() }?.absolutePath
        val ksPass = System.getenv("SIMPPOD_KEYSTORE_PASS")?.takeIf { it.isNotBlank() }
        val ksAlias = System.getenv("SIMPPOD_KEY_ALIAS")?.takeIf { it.isNotBlank() }
        val ksKeyPass = System.getenv("SIMPPOD_KEY_PASS")?.takeIf { it.isNotBlank() } ?: ksPass
        if (ksPath != null && ksPass != null && ksAlias != null && ksKeyPass != null && file(ksPath).exists()) {
            create("release") {
                storeFile = file(ksPath)
                storePassword = ksPass
                keyAlias = ksAlias
                keyPassword = ksKeyPass
            }
        }
    }

    buildTypes {
        release {
            isMinifyEnabled = false
            signingConfig = signingConfigs.findByName("release") ?: signingConfigs.getByName("debug")
        }
        debug {
            isMinifyEnabled = false
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    kotlinOptions {
        jvmTarget = "17"
    }
}

dependencies {
    implementation("androidx.core:core-ktx:1.15.0")
    implementation("androidx.appcompat:appcompat:1.7.0")
    implementation("androidx.webkit:webkit:1.12.1")
    implementation("com.google.android.material:material:1.12.0")
    implementation("com.google.android.gms:play-services-ads:23.6.0")
}
