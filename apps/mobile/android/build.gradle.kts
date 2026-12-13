allprojects {
    repositories {
        google()
        mavenCentral()
    }
}

// Gradle 데몬·컴파일 JDK는 .tool-versions(temurin-21.0.13.1)와 settings.gradle.kts 가드로 JDK 21을 고정하고,
// Android AGP·Kotlin 바이트코드 호환 타깃은 Java 17로 유지한다.
extra["easysubwayJvmVersion"] = 17

// 추적되는 lockfile은 apps/mobile/android/app/gradle.lockfile 하나다.
// Flutter 플러그인 서브프로젝트에 lockAllConfigurations를 걸면 pub-cache 쪽
// 미커밋 lock 상태가 필요해지므로 :app에만 적용한다.
subprojects {
    if (name == "app") {
        dependencyLocking {
            lockAllConfigurations()
            ignoredDependencies.add("io.flutter:*")
        }
    }
}

val newBuildDir: Directory =
    rootProject.layout.buildDirectory
        .dir("../../build")
        .get()
rootProject.layout.buildDirectory.value(newBuildDir)

subprojects {
    val newSubprojectBuildDir: Directory = newBuildDir.dir(project.name)
    project.layout.buildDirectory.value(newSubprojectBuildDir)
}
subprojects {
    project.evaluationDependsOn(":app")
}

tasks.register<Delete>("clean") {
    delete(rootProject.layout.buildDirectory)
}
