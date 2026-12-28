#!/usr/bin/env bash
set -euo pipefail

repo_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
cd "${repo_root}/apps/mobile"

flutter test --no-pub \
  test/guards/home_widget_contract_guard_test.dart \
  test/features/home_widget/next_train_widget_channel_contract_test.dart \
  test/features/home_widget/next_train_widget_service_test.dart \
  test/features/home_widget/next_train_widget_repository_test.dart \
  test/features/home_widget/next_train_widget_clear_test.dart \
  test/features/home_widget/next_train_widget_ui_test.dart \
  test/app/next_train_widget_timetable_composition_test.dart

cd android
if [[ ! -x ./gradlew ]]; then
  echo "Gradle wrapper is missing; run this gate after the Flutter release build injects it." >&2
  exit 1
fi
./gradlew :app:testDebugUnitTest
