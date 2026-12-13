pluginManagement {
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

// .tool-versions (java temurin-21.0.13.1)와 동일한 JDK 21 런타임을 요구한다.
// 호스트 기본 JDK(예: JDK 27)로 진입하면 AGP jlink 단계에서 80초 이상 지난 뒤 실패하므로
// 설정 단계에서 즉시 차단하고 해결 명령을 안내한다.
val runningJavaVersion = JavaVersion.current()
if (runningJavaVersion != JavaVersion.VERSION_21) {
    throw GradleException(
        "EasySubway Android Gradle requires JDK 21 (found Java $runningJavaVersion at ${System.getProperty("java.home")}). " +
            "Set JAVA_HOME to JDK 21 (macOS: JAVA_HOME=\$(/usr/libexec/java_home -v 21)) matching .tool-versions (temurin-21.0.13.1)."
    )
}

include(":app")
