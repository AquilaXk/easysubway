pluginManagement {
    // .tool-versions (java temurin-21.0.13.1)와 동일한 JDK 21 런타임을 요구한다.
    // pluginManagement 최상단(includeBuild 이전)에서 즉시 차단해야 호스트 기본 JDK(예: JDK 27)로
    // flutter_tools/gradle을 컴파일하느라 70초 이상 소비하는 지연 실패를 막을 수 있다.
    val runningJavaVersion = org.gradle.api.JavaVersion.current()
    if (runningJavaVersion != org.gradle.api.JavaVersion.VERSION_21) {
        throw org.gradle.api.GradleException(
            "EasySubway Android Gradle requires JDK 21 (found Java $runningJavaVersion at ${System.getProperty("java.home")}). " +
                "Set JAVA_HOME to JDK 21 (macOS: JAVA_HOME=\$(/usr/libexec/java_home -v 21)) matching .tool-versions (temurin-21.0.13.1)."
        )
    }

    val flutterSdkPath =
        run {
            val properties = java.util.Properties()
            file("local.properties").inputStream().use { properties.load(it) }
            val flutterSdkPath = properties.getProperty("flutter.sdk")
            require(flutterSdkPath != null) { "flutter.sdk not set in local.properties" }
            flutterSdkPath
        }

    includeBuild("$flutterSdkPath/packages/flutter_tools/gradle")

    repositories {
        google()
        mavenCentral()
        gradlePluginPortal()
    }
}

plugins {
    id("dev.flutter.flutter-plugin-loader") version "1.0.0"
    id("com.android.application") version "9.0.1" apply false
    id("org.jetbrains.kotlin.android") version "2.3.20" apply false
    // Firebase Crashlytics — google-services.json 있을 때만 app 모듈에서 apply.
    id("com.google.gms.google-services") version "4.4.3" apply false
    id("com.google.firebase.crashlytics") version "3.0.6" apply false
}

include(":app")
