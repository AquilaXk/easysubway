// 홈 위젯(다음 열차) 교차 계층 회귀 가드 테스트.
//
// OS/앱/플러그인 업데이트 시 조용히 깨지는 계약을 Dart·Kotlin·XML·Manifest·ARB 간
// 단일 기준으로 고정한다.
// 1. AOT/R8 트리셰이킹 방지를 위한 `@pragma('vm:entry-point')` 및 provider 식별자 일치.
// 2. Dart 저장/삭제 키와 Kotlin 읽기/삭제 키(11개) 완전 일치 및 String 직렬화 강제.
// 3. 상태 enum 이름·WorkManager task/uniqueName·제약 조건 일치.
// 4. Android Manifest/appwidget-provider/PendingIntent FLAG_IMMUTABLE/RemoteViews ID·색상·문자열 일치.
// 5. Dart·Kotlin 딥링크 검증기(스킴·식별자 패턴·허용 host/path/query) 계약 일치.
import 'dart:convert';
import 'dart:io';

import 'package:easysubway_mobile/features/home_widget/next_train_widget_repository.dart';
import 'package:easysubway_mobile/features/home_widget/next_train_widget_runtime.dart';
import 'package:flutter_test/flutter_test.dart';

import '../support/dart_code_mask.dart';

const _expectedFeatureFiles = <String>{
  'home_widget_link_handler.dart',
  'next_train_widget_configuration_screen.dart',
  'next_train_widget_repository.dart',
  'next_train_widget_runtime.dart',
  'next_train_widget_service.dart',
};

const _expectedWidgetStringKeys = <String>[
  'next_train_widget_description',
  'next_train_widget_select_station',
  'next_train_widget_status_unavailable',
  'next_train_widget_refresh',
];

const _expectedWidgetArbKeys = <String>[
  'nextTrainWidgetConfigTitle',
  'nextTrainWidgetConfigEmpty',
  'nextTrainWidgetConfigPrompt',
  'nextTrainWidgetConfigFailed',
  'nextTrainWidgetStatusUnavailable',
];

const _expectedStringLocales = <String>[
  'values',
  'values-ko',
  'values-en',
  'values-ja',
  'values-zh',
];

const _expectedStorageKeys = <String>{
  'station_id',
  'line_id',
  'station_name',
  'line_name',
  'direction_1',
  'departure_1',
  'direction_2',
  'departure_2',
  'status',
  'status_label',
  'updated_at',
};

File _mobileFile(String relativePath) {
  final file = File(relativePath);
  expect(file.existsSync(), isTrue, reason: '필수 파일이 없습니다: $relativePath');
  return file;
}

String _read(String relativePath) =>
    _mobileFile(relativePath).readAsStringSync();

Set<String> _extractDartSaveKeys(String serviceSource) {
  final match = RegExp(
    r'final values = <String, Object\?>\{([\s\S]*?)\n    \};',
  ).firstMatch(serviceSource);
  expect(
    match,
    isNotNull,
    reason: 'NextTrainWidgetService._save values 맵을 찾지 못했습니다.',
  );
  return RegExp(
    r"'\$\{prefix\}([a-z0-9_]+)'\s*:",
  ).allMatches(match!.group(1)!).map((m) => m.group(1)!).toSet();
}

Set<String> _extractDartClearKeys(String runtimeSource) {
  final match = RegExp(
    r'const _nextTrainWidgetDataKeys = <String>\[([\s\S]*?)\];',
  ).firstMatch(runtimeSource);
  expect(match, isNotNull, reason: '_nextTrainWidgetDataKeys 목록을 찾지 못했습니다.');
  return RegExp(
    r"'([a-z0-9_]+)'",
  ).allMatches(match!.group(1)!).map((m) => m.group(1)!).toSet();
}

Set<String> _extractKotlinReadKeys(String providerSource) {
  final prefixKeys = RegExp(
    r'getString\(\s*"\$\{prefix\}([a-z0-9_]+)"',
  ).allMatches(providerSource).map((m) => m.group(1)!);
  final literalKeys = RegExp(
    r'getString\(\s*"widget_\$\{widgetId\}_([a-z0-9_]+)"',
  ).allMatches(providerSource).map((m) => m.group(1)!);
  return {...prefixKeys, ...literalKeys};
}

String _extractKotlinConst(String source, String name) {
  final match = RegExp('const val $name\\s*=\\s*"([^"]+)"').firstMatch(source);
  expect(match, isNotNull, reason: 'Kotlin 상수 $name 를 찾지 못했습니다.');
  return match!.group(1)!;
}

void main() {
  const kotlinBase =
      'android/app/src/main/kotlin/com/easysubway/easysubway_mobile';

  group('feature surface & AOT entrypoints', () {
    test('home_widget feature 디렉터리 파일 목록이 고정돼 있다', () {
      final dir = Directory('lib/features/home_widget');
      expect(dir.existsSync(), isTrue);
      final files = dir
          .listSync()
          .whereType<File>()
          .map((file) => file.uri.pathSegments.last)
          .toSet();
      expect(files, _expectedFeatureFiles);
    });

    test('configureMain과 nextTrainWidgetCallbackDispatcher에 vm:entry-point가 유지된다', () {
      final mainSource = _read('lib/main.dart');
      expect(
        RegExp(
          r"@pragma\('vm:entry-point'\)\s*Future<void>\s+configureMain\(",
        ).hasMatch(mainSource),
        isTrue,
        reason:
            'configureMain에서 @pragma(vm:entry-point)가 빠지면 release AOT에서 제거된다.',
      );
      expect(
        RegExp(
          r"@pragma\('vm:entry-point'\)\s*void\s+nextTrainWidgetCallbackDispatcher\(",
        ).hasMatch(mainSource),
        isTrue,
        reason:
            'nextTrainWidgetCallbackDispatcher에서 @pragma(vm:entry-point)가 빠지면 백그라운드 갱신이 죽는다.',
      );

      final configActivity = _read(
        '$kotlinBase/WidgetConfigurationActivity.kt',
      );
      expect(
        configActivity,
        contains(
          'override fun getDartEntrypointFunctionName(): String = "configureMain"',
        ),
      );
    });

    test(
      'provider 정규화 클래스명이 Gradle namespace·Manifest·appwidget-provider와 일치한다',
      () {
        final gradle = _read('android/app/build.gradle.kts');
        final namespaceMatch = RegExp(
          r'namespace\s*=\s*"([^"]+)"',
        ).firstMatch(gradle);
        expect(namespaceMatch, isNotNull);
        final namespace = namespaceMatch!.group(1)!;
        expect(
          nextTrainWidgetProviderName,
          '$namespace.NextTrainWidgetProvider',
        );

        final manifest = _read('android/app/src/main/AndroidManifest.xml');
        expect(manifest, contains('android:name=".NextTrainWidgetProvider"'));
        expect(
          manifest,
          contains('android:name=".WidgetConfigurationActivity"'),
        );

        final widgetInfo = _read(
          'android/app/src/main/res/xml/next_train_widget_info.xml',
        );
        expect(
          widgetInfo,
          contains(
            'android:configure="$namespace.WidgetConfigurationActivity"',
          ),
        );
      },
    );
  });

  group('storage key schema & status parity', () {
    test('Dart 저장 키·Dart 삭제 키·Kotlin 읽기 키(11개)가 정확히 일치한다', () {
      final serviceSource = _read(
        'lib/features/home_widget/next_train_widget_service.dart',
      );
      final runtimeSource = _read(
        'lib/features/home_widget/next_train_widget_runtime.dart',
      );
      final providerSource = _read('$kotlinBase/NextTrainWidgetProvider.kt');

      final saveKeys = _extractDartSaveKeys(serviceSource);
      final clearKeys = _extractDartClearKeys(runtimeSource);
      final readKeys = _extractKotlinReadKeys(providerSource);

      expect(saveKeys, _expectedStorageKeys);
      expect(clearKeys, _expectedStorageKeys);
      expect(readKeys, _expectedStorageKeys);
    });

    test('Dart는 모든 위젯 값을 String으로 저장하고 Kotlin은 double 메타 키까지 함께 삭제한다', () {
      final runtimeSource = _read(
        'lib/features/home_widget/next_train_widget_runtime.dart',
      );
      expect(
        runtimeSource,
        contains('HomeWidget.saveWidgetData<String>(key, value?.toString())'),
        reason:
            '비-String 저장은 Android SharedPreferences.getString에서 ClassCastException을 유발한다.',
      );
      expect(runtimeSource, contains('HomeWidget.getWidgetData<String>(key)'));
      expect(
        runtimeSource,
        contains(
          'HomeWidget.updateWidget(\n    qualifiedAndroidName: nextTrainWidgetProviderName,',
        ),
      );

      final factorySource = _read(
        '$kotlinBase/NextTrainWidgetIntentFactory.kt',
      );
      expect(
        factorySource,
        contains('keys.add("home_widget.double.\$key")'),
        reason: 'home_widget 플러그인이 기록하는 double 보조 키까지 함께 지워야 한다.',
      );
    });

    test('NextTrainWidgetStatus enum 값과 Kotlin 상태 비교 문자열이 일치한다', () {
      expect(NextTrainWidgetStatus.values.map((value) => value.name).toList(), [
        'available',
        'timetableUnavailable',
      ]);
      final providerSource = _read('$kotlinBase/NextTrainWidgetProvider.kt');
      final factorySource = _read(
        '$kotlinBase/NextTrainWidgetIntentFactory.kt',
      );
      expect(
        providerSource,
        contains('getString("\${prefix}status", "timetableUnavailable")'),
      );
      expect(
        providerSource,
        contains('NextTrainWidgetIntentFactory.resolveRenderState('),
      );
      expect(
        providerSource,
        contains('NextTrainWidgetIntentFactory.readSafeString'),
      );
      expect(
        factorySource,
        contains('const val STATUS_AVAILABLE = "available"'),
      );
      expect(
        factorySource,
        contains('const val STATUS_UNAVAILABLE = "timetableUnavailable"'),
      );
      expect(factorySource, contains('const val SNAPSHOT_MAX_AGE_MINUTES ='));
      expect(factorySource, contains('catch (_: ClassCastException)'));
      expect(factorySource, contains('DeepLinkValidator.isValidIdentifier('));
      expect(factorySource, contains('isSnapshotExpired('));
    });
  });

  group('WorkManager task & lifecycle contract', () {
    test('Dart·Kotlin WorkManager task 및 unique work 이름이 일치한다', () {
      final factorySource = _read(
        '$kotlinBase/NextTrainWidgetIntentFactory.kt',
      );
      expect(
        nextTrainWidgetRefreshTask,
        _extractKotlinConst(factorySource, 'REFRESH_DART_TASK_NAME'),
      );
      expect(
        nextTrainWidgetRefreshUniqueName,
        _extractKotlinConst(factorySource, 'PERIODIC_REFRESH_UNIQUE_WORK_NAME'),
      );

      final providerSource = _read('$kotlinBase/NextTrainWidgetProvider.kt');
      expect(providerSource, contains('BackgroundWorker.DART_TASK_KEY'));
      expect(
        providerSource,
        contains('OneTimeWorkRequest.Builder(BackgroundWorker::class.java)'),
      );
      expect(providerSource, contains('NetworkType.NOT_REQUIRED'));
      expect(providerSource, contains('ExistingWorkPolicy.REPLACE'));
      expect(
        providerSource,
        contains(
          'workManager.cancelUniqueWork(NextTrainWidgetIntentFactory.PERIODIC_REFRESH_UNIQUE_WORK_NAME)',
        ),
      );
      expect(
        providerSource,
        contains(
          'workManager.cancelUniqueWork(MANUAL_REFRESH_UNIQUE_WORK_NAME)',
        ),
      );
      expect(
        providerSource,
        contains('Intent(context, NextTrainWidgetRefreshReceiver::class.java)'),
      );
      final refreshReceiverSource = _read(
        '$kotlinBase/NextTrainWidgetRefreshReceiver.kt',
      );
      expect(
        refreshReceiverSource,
        contains('NextTrainWidgetProvider.enqueueManualRefresh(context)'),
      );
    });

    test('Dart periodic 등록은 30분·update·network notRequired 계약을 유지한다', () {
      final masked = maskDartSource(
        _read('lib/features/home_widget/next_train_widget_runtime.dart'),
      );
      expect(masked.code, contains('registerPeriodicTask('));
      expect(masked.code, contains('frequency: const Duration(minutes: 30)'));
      expect(
        masked.code,
        contains('existingWorkPolicy: ExistingPeriodicWorkPolicy.update'),
      );
      expect(
        masked.code,
        contains(
          'constraints: Constraints(networkType: NetworkType.notRequired)',
        ),
      );
      expect(masked.code, contains('cancelByUniqueName('));
    });

    test(
      'WorkmanagerDispatcher는 main.dart에서 1회 초기화하고 사용자 데이터 삭제 시 위젯 정리와 연결된다',
      () {
        final mainSource = _read('lib/main.dart');
        expect(mainSource, contains('initializeWorkManagerDispatcher'));
        expect(mainSource, contains('nextTrainWidgetCallbackDispatcher'));

        final onboardingState = _read(
          'lib/app/easy_subway_onboarding_state.dart',
        );
        expect(onboardingState, contains('clearAllNextTrainWidgetData'));
      },
    );

    test(
      'refreshInstalledNextTrainWidgets의 필수 키와 KST 오프셋(+09:00)이 Kotlin과 일치한다',
      () {
        final runtimeSource = _read(
          'lib/features/home_widget/next_train_widget_runtime.dart',
        );
        for (final requiredKey in [
          'station_id',
          'line_id',
          'station_name',
          'line_name',
        ]) {
          expect(runtimeSource, contains("'\${prefix}$requiredKey'"));
        }
        final repositorySource = _read(
          'lib/features/home_widget/next_train_widget_repository.dart',
        );
        expect(repositorySource, contains('Duration(hours: 9)'));
        final factorySource = _read(
          '$kotlinBase/NextTrainWidgetIntentFactory.kt',
        );
        expect(factorySource, contains('ZoneId.of("Asia/Seoul")'));
      },
    );
  });

  group('Android OS compatibility & resources', () {
    test(
      'Manifest exported·permission·intent-filter 및 appwidget-provider 속성을 유지한다',
      () {
        final manifest = _read('android/app/src/main/AndroidManifest.xml');
        final mainActivity = RegExp(
          r'<activity\s+android:name="\.MainActivity"[\s\S]*?</activity>',
        ).firstMatch(manifest);
        expect(mainActivity, isNotNull);
        expect(mainActivity!.group(0), contains('android:exported="true"'));
        expect(
          mainActivity.group(0),
          contains('android:launchMode="singleTop"'),
        );
        expect(mainActivity.group(0), contains('android:scheme="easysubway"'));
        expect(mainActivity.group(0), contains('android:host="journey"'));

        final configActivity = RegExp(
          r'<activity\s+android:name="\.WidgetConfigurationActivity"[\s\S]*?</activity>',
        ).firstMatch(manifest);
        expect(configActivity, isNotNull);
        expect(configActivity!.group(0), contains('android:exported="true"'));
        expect(
          configActivity.group(0),
          contains('android.appwidget.action.APPWIDGET_CONFIGURE'),
        );

        final provider = RegExp(
          r'<receiver\s+android:name="\.NextTrainWidgetProvider"[\s\S]*?</receiver>',
        ).firstMatch(manifest);
        expect(provider, isNotNull);
        expect(provider!.group(0), contains('android:exported="true"'));
        expect(
          provider.group(0),
          contains('android:permission="android.permission.BIND_APPWIDGET"'),
        );
        expect(
          provider.group(0),
          contains('android.appwidget.action.APPWIDGET_UPDATE'),
        );
        expect(
          provider.group(0),
          contains('android:resource="@xml/next_train_widget_info"'),
        );

        final refreshReceiver = RegExp(
          r'<receiver\s+android:name="\.NextTrainWidgetRefreshReceiver"[\s\S]*?/>',
        ).firstMatch(manifest);
        expect(refreshReceiver, isNotNull);
        expect(refreshReceiver!.group(0), contains('android:exported="false"'));
        expect(
          refreshReceiver.group(0),
          isNot(contains('android:permission=')),
          reason:
              '위젯 새로고침 PendingIntent는 앱 UID로 전송되므로 BIND_APPWIDGET 권한 receiver면 차단된다.',
        );

        final info = _read(
          'android/app/src/main/res/xml/next_train_widget_info.xml',
        );
        expect(
          info,
          contains('android:initialLayout="@layout/next_train_widget"'),
        );
        expect(
          info,
          contains('android:previewLayout="@layout/next_train_widget"'),
        );
        expect(info, contains('android:updatePeriodMillis="0"'));
        expect(info, contains('android:widgetFeatures="reconfigurable"'));
      },
    );

    test('PendingIntent는 API 23+에서 FLAG_IMMUTABLE을 강제한다(Android 12+ 필수)', () {
      final providerSource = _read('$kotlinBase/NextTrainWidgetProvider.kt');
      expect(
        providerSource,
        contains('NextTrainWidgetIntentFactory.pendingIntentFlags('),
      );
      expect(providerSource, contains('PendingIntent.FLAG_IMMUTABLE'));
      expect(providerSource, contains('PendingIntent.FLAG_UPDATE_CURRENT'));
      expect(
        RegExp(
          r'PendingIntent\.get(?:Activity|Broadcast)\([^)]*,\s*0\s*\)',
        ).hasMatch(providerSource),
        isFalse,
      );

      final factorySource = _read(
        '$kotlinBase/NextTrainWidgetIntentFactory.kt',
      );
      expect(
        factorySource,
        contains(
          'flagUpdateCurrent or if (sdkInt >= marshmallowApiLevel) flagImmutable else 0',
        ),
      );
    });

    test(
      'NextTrainWidgetProvider가 참조하는 모든 RemoteViews ID가 layout XML에 존재한다',
      () {
        final providerSource = _read('$kotlinBase/NextTrainWidgetProvider.kt');
        final layoutXml = _read(
          'android/app/src/main/res/layout/next_train_widget.xml',
        );

        final referencedIds = RegExp(
          r'R\.id\.([a-z0-9_]+)',
        ).allMatches(providerSource).map((m) => m.group(1)!).toSet();
        final declaredIds = RegExp(
          r'android:id="@\+id/([a-z0-9_]+)"',
        ).allMatches(layoutXml).map((m) => m.group(1)!).toSet();

        expect(referencedIds, isNotEmpty);
        expect(
          referencedIds.difference(declaredIds),
          isEmpty,
          reason: 'layout XML에 누락된 RemoteViews ID가 있습니다.',
        );
        // 48dp 터치 영역 하한 유지(접근성).
        expect(layoutXml, contains('android:minWidth="48dp"'));
        expect(layoutXml, contains('android:minHeight="48dp"'));
      },
    );

    test('위젯 리소스 색상(day/night)과 5개 strings.xml·4개 ARB 키가 누락 없이 존재한다', () {
      final layoutXml = _read(
        'android/app/src/main/res/layout/next_train_widget.xml',
      );
      final bgXml = _read(
        'android/app/src/main/res/drawable/next_train_widget_background.xml',
      );
      final iconXml = _read(
        'android/app/src/main/res/drawable/ic_widget_refresh.xml',
      );
      final referencedColors = RegExp(r'@color/(next_train_widget_[a-z0-9_]+)')
          .allMatches('$layoutXml\n$bgXml\n$iconXml')
          .map((m) => m.group(1)!)
          .toSet();
      expect(referencedColors, isNotEmpty);

      for (final file in [
        'android/app/src/main/res/values/next_train_widget.xml',
        'android/app/src/main/res/values-night/next_train_widget.xml',
      ]) {
        final xml = _read(file);
        for (final color in referencedColors) {
          expect(
            xml,
            contains('<color name="$color">'),
            reason: '$file 누락 색상: $color',
          );
        }
      }

      for (final localeDir in _expectedStringLocales) {
        final xml = _read('android/app/src/main/res/$localeDir/strings.xml');
        for (final key in _expectedWidgetStringKeys) {
          expect(
            xml,
            contains('<string name="$key">'),
            reason: '$localeDir/strings.xml 누락 키: $key',
          );
        }
      }

      for (final locale in ['ko', 'en', 'ja', 'zh']) {
        final arb =
            jsonDecode(_read('lib/l10n/app_$locale.arb'))
                as Map<String, dynamic>;
        for (final key in _expectedWidgetArbKeys) {
          final value = arb[key];
          expect(
            value is String && value.trim().isNotEmpty,
            isTrue,
            reason: 'app_$locale.arb 누락/빈 위젯 키: $key',
          );
        }
      }
    });
  });

  group('deep link validator cross-language parity', () {
    test(
      'Dart app_deep_link.dart와 Kotlin DeepLinkValidator.kt가 핵심 검증 계약을 공유한다',
      () {
        final dartSource = _read('lib/core/navigation/app_deep_link.dart');
        final kotlinSource = _read('$kotlinBase/DeepLinkValidator.kt');
        const sharedPattern = r'^[A-Za-z0-9._:-]{1,64}$';

        expect(dartSource, contains("uri.scheme != 'easysubway'"));
        expect(kotlinSource, contains('const val SCHEME = "easysubway"'));
        expect(dartSource, contains("r'$sharedPattern'"));
        expect(kotlinSource, contains('Regex("$sharedPattern")'));

        for (final token in [
          'journey',
          'origin',
          'dest',
          'station',
          '/detail',
          'stationId',
          'lineId',
        ]) {
          expect(
            dartSource,
            contains(token),
            reason: 'Dart 딥링크 검증기 누락 토큰: $token',
          );
          expect(
            kotlinSource,
            contains(token),
            reason: 'Kotlin 딥링크 검증기 누락 토큰: $token',
          );
        }

        expect(dartSource, contains('uri.userInfo.isNotEmpty'));
        expect(dartSource, contains('uri.hasPort'));
        expect(dartSource, contains('uri.hasFragment'));
        expect(kotlinSource, contains('uri.userInfo != null'));
        expect(kotlinSource, contains('uri.port != -1'));
        expect(kotlinSource, contains('uri.encodedFragment != null'));
      },
    );

    test(
      'MainActivity는 ACTION_VIEW에서 journey만 허용하고 HOME_WIDGET_LAUNCH_ACTION에서 두 타입만 허용한다',
      () {
        final mainActivity = _read('$kotlinBase/MainActivity.kt');
        expect(
          mainActivity,
          contains('HomeWidgetLaunchIntent.HOME_WIDGET_LAUNCH_ACTION'),
        );
        expect(
          mainActivity,
          contains('isValidStationDetailUri(targetIntent.data)'),
        );
        expect(
          mainActivity,
          contains('isValidJourneyDeepLinkUri(targetIntent.data)'),
        );
        expect(mainActivity, contains('Intent.ACTION_VIEW'));
      },
    );

    test('WidgetConfigurationActivity는 widget ID와 소유 provider 검증을 모두 수행한다', () {
      final configActivity = _read(
        '$kotlinBase/WidgetConfigurationActivity.kt',
      );
      expect(configActivity, contains('AppWidgetManager.EXTRA_APPWIDGET_ID'));
      expect(
        configActivity,
        contains(
          'DeepLinkValidator.isValidWidgetConfigureUri(uri, appWidgetId)',
        ),
      );
      expect(
        configActivity,
        contains('ComponentName(this, NextTrainWidgetProvider::class.java)'),
      );
      expect(configActivity, contains('setResult(RESULT_CANCELED)'));
    });
  });

  group('AGP 9 plugin compatibility markers', () {
    test('gradle.properties는 플러그인 이전 전 AGP 9 opt-out 플래그를 유지한다', () {
      final gradleProperties = _read('android/gradle.properties');
      expect(gradleProperties, contains('android.newDsl=false'));
      expect(gradleProperties, contains('android.builtInKotlin=false'));
      expect(gradleProperties, contains('home_widget'));
      expect(gradleProperties, contains('workmanager_android'));
    });
  });
}
