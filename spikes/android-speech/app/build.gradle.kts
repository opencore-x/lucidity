plugins {
    id("com.android.application")
}
android {
    namespace = "my.lucidity.speechprobe"
    compileSdk = 37
    ndkVersion = "27.1.12297006"
    defaultConfig {
        applicationId = "my.lucidity.speechprobe"
        minSdk = 26
        targetSdk = 36
        versionCode = 1
        versionName = "0.1"
        ndk { abiFilters += "arm64-v8a" }
    }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
}
val bridge = rootProject.projectDir.resolve("../../apps/mobile/modules/parakeet-stt-android/android")
extensions.extraProperties["speechBridgeDir"] = bridge
apply(from = bridge.resolve("speech-native.gradle"))
android.sourceSets["main"].kotlin.srcDir(bridge.resolve("src/main/java/my/lucidity/parakeet/core"))
kotlin {
    compilerOptions { jvmTarget = org.jetbrains.kotlin.gradle.dsl.JvmTarget.JVM_17 }
}
dependencies {
    implementation("audio.soniqo:speech:0.0.22")
    implementation("org.jetbrains.kotlinx:kotlinx-coroutines-android:1.11.0")
}
