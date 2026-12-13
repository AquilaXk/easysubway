# Local Development Onboarding

EasySubway is organized as a single monorepo covering the Flutter mobile app, Spring Boot backend, shared contracts, infrastructure manifests, and data/build tooling.

## Repository Layout

- `apps/mobile/` — Flutter mobile app (Android/iOS, localization in `apps/mobile/lib/core/l10n`)
- `backend/` — Spring Boot backend (JDK 21, Gradle wrapper in `backend/gradlew`)
- `contracts/` — OpenAPI, datapack, mobile, and release contracts
- `infra/` — Local dependencies Compose (`infra/docker-compose.local-deps.yml`), homeserver k3s manifests (`infra/homeserver/k3s/`), Terraform (`infra/terraform/`)
- `tools/` — Datapack, route-map, CI, ops, platform, and release scripts

## Required Toolchains (`.tool-versions`)

| Tool | Pinned Version | Notes |
| --- | --- | --- |
| Java (Temurin) | `21.0.13.1` | Required by `backend/build.gradle` and `apps/mobile/android/settings.gradle.kts` fail-fast guard. On macOS: `export JAVA_HOME=$(/usr/libexec/java_home -v 21)` |
| Flutter | `3.44.0` | Matches `apps/mobile/pubspec.lock` (`dart format`, `flutter analyze`, `flutter test`) |
| Node.js | `24.19.0` | Required for byte-deterministic SQLite (`3.53.3`) datapack and `.vec` builds |

## Quick Start

### 1. Local Infrastructure Dependencies (PostgreSQL & MinIO)

```bash
docker compose -f infra/docker-compose.local-deps.yml up -d
```

If you run the full `infra/docker-compose.yml` stack instead, create the external Compose network once first:

```bash
node tools/platform/ensure-compose-network.mjs --project easysubway
```

### 2. Backend (Spring Boot / JDK 21)

Always run Gradle from `backend/`:

```bash
cd backend
./gradlew test --no-daemon
./gradlew check --no-daemon
```

Target a single test class without Gradle cache reuse:

```bash
cd backend
./gradlew test --tests com.easysubway.common.web.EdgeRateLimitFilterTest --rerun-tasks --no-daemon
```

### 3. Mobile (Flutter)

```bash
cd apps/mobile
flutter pub get
dart format --output=none --set-exit-if-changed lib test
flutter analyze
flutter test
```

### 4. Monorepo Tools & Contract Checks

```bash
npm test
npm run check:all
npm run test:k3s
```

## Android AGP 9 Built-in Kotlin Tracking

`apps/mobile/android/gradle.properties` currently keeps `android.builtInKotlin=false` and `android.newDsl=false` because the following plugins still rely on legacy `org.jetbrains.kotlin.android` / pre-AGP-9 DSL:

- `home_widget` (`0.10.0`, pub.dev)
- `workmanager_android` (`0.10.9`, pub.dev)
- `apps/mobile/packages/play_integrity_channel` (local plugin; must stay aligned with `android.builtInKotlin` while the upstream plugins above remain on `false`)

Once both `home_widget` and `workmanager_android` publish AGP 9 Built-in Kotlin compatible releases, migrate `play_integrity_channel/android/build.gradle` off `org.jetbrains.kotlin.android` and remove the two opt-out flags in `apps/mobile/android/gradle.properties` together.
