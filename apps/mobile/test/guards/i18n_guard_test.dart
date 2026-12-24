import 'dart:convert';
import 'dart:io';

import 'package:flutter_test/flutter_test.dart';

import '../support/dart_code_mask.dart';

/// l10n 인프라와 1차 전환한 설정·언어 화면 파일에 하드코딩 한글이 남지 않게 막는다.
///
/// 내부 오류 보고 context와 역명 접미사 매칭용 리터럴만 허용 목록으로 둔다.
const _checkedFiles = <String>[
  'lib/app/app_locale_host.dart',
  'lib/app/app_components.dart',
  'lib/core/l10n/app_locale_preference.dart',
  'lib/core/l10n/l10n.dart',
  'lib/core/l10n/station_name_l10n.dart',
  'lib/core/l10n/drift_app_locale_preference_store.dart',
  'lib/features/settings/presentation/app_language_screen.dart',
  'lib/features/settings/presentation/app_settings_screen.dart',
  'lib/features/settings/presentation/app_settings_components.dart',
];

const _allowedLiterals = <String>{
  // 역명 접미사 판별에 쓰는 데이터 문자.
  '역',
  // 시간표 방면 원천 표기 토큰. 표시 문구는 ARB 값을 쓴다.
  '방면',
  '상행',
  '하행',
  '내선',
  '외선',
  // 내부 오류 보고 진단 context(화면에 표시하지 않는다).
  '앱 언어 설정 저장 중 예외가 발생했습니다.',
  '설정 화면 길찾기 옵션 저장 중 예외가 발생했습니다.',
  '설정 화면 보기 옵션 저장 중 예외가 발생했습니다.',
};

void main() {
  test('l10n.yaml과 pubspec이 ARB 생성 설정을 선언한다', () {
    final l10nYaml = File('l10n.yaml').readAsStringSync();
    expect(l10nYaml, contains('arb-dir: lib/l10n'));
    expect(l10nYaml, contains('template-arb-file: app_ko.arb'));
    expect(l10nYaml, contains('output-dir: lib/generated/l10n'));
    expect(
      l10nYaml,
      contains('header: "// GENERATED CODE - DO NOT MODIFY BY HAND"'),
    );
    expect(
      l10nYaml,
      contains('output-localization-file: app_localizations.dart'),
    );
    expect(l10nYaml, contains('nullable-getter: false'));

    const generatedHeader = '// GENERATED CODE - DO NOT MODIFY BY HAND';
    for (final name in <String>[
      'app_localizations.dart',
      'app_localizations_en.dart',
      'app_localizations_ja.dart',
      'app_localizations_ko.dart',
      'app_localizations_zh.dart',
    ]) {
      final file = File('lib/generated/l10n/$name');
      expect(file.existsSync(), isTrue, reason: '$name missing');
      expect(
        file.readAsLinesSync().first,
        generatedHeader,
        reason: '$name must stay classified as generated output',
      );
    }

    final pubspec = File('pubspec.yaml').readAsStringSync();
    expect(pubspec, contains('generate: true'));
    expect(pubspec, contains('flutter_localizations:'));
  });

  test('전환한 l10n 인프라·설정 화면 코드에 하드코딩 한글이 없다', () {
    final hangul = RegExp('[가-힣]');
    final violations = <String>[];
    for (final path in _checkedFiles) {
      final file = File(path);
      expect(file.existsSync(), isTrue, reason: '$path missing');
      final source = file.readAsStringSync();
      for (final literal in maskDartSource(source).literals) {
        if (!hangul.hasMatch(literal.text)) {
          continue;
        }
        if (_allowedLiterals.contains(literal.text)) {
          continue;
        }
        violations.add('$path:${literal.line}: ${literal.text}');
      }
    }
    expect(
      violations,
      isEmpty,
      reason:
          '사용자 노출 문구는 lib/l10n ARB로 옮기고 위젯은 context.l10n을 쓴다.\n'
          '${violations.join('\n')}',
    );
  });

  test('Android·iOS 네이티브 앱 이름·위젯·권한 설명이 4개 언어 리소스로 분리돼 있다', () {
    final arbs = <String, Map<String, Object?>>{
      for (final locale in _locales)
        locale: _readJsonMap('lib/l10n/app_$locale.arb'),
    };

    // Android 앱 이름은 매니페스트 하드코딩 대신 strings 리소스를 읽는다.
    final manifest = _readText('android/app/src/main/AndroidManifest.xml');
    expect(manifest, contains('android:label="@string/app_name"'));
    expect(
      RegExp(r'android:label="[^"]*[가-힣]').hasMatch(manifest),
      isFalse,
      reason: 'AndroidManifest의 android:label에 한글을 직접 쓰지 않는다.',
    );

    // 위젯 색상 리소스 파일에는 표시 문자열이 남지 않는다.
    final widgetResources = _readText(
      'android/app/src/main/res/values/next_train_widget.xml',
    );
    expect(widgetResources, isNot(contains('<string')));

    const androidKeys = <String>[
      'app_name',
      'next_train_widget_description',
      'next_train_widget_select_station',
      'next_train_widget_status_unavailable',
      'original_route_map_reload_failed',
    ];
    const androidDirs = <String>[
      'values',
      'values-ko',
      'values-en',
      'values-ja',
      'values-zh',
    ];
    final androidStrings = <String, Map<String, String>>{
      for (final dir in androidDirs)
        dir: _xmlStrings(
          _readText('android/app/src/main/res/$dir/strings.xml'),
        ),
    };
    for (final dir in androidDirs) {
      final strings = androidStrings[dir]!;
      expect(
        strings.keys.toSet(),
        androidKeys.toSet(),
        reason: '$dir/strings.xml 키 집합이 기준과 다르다.',
      );
      for (final key in androidKeys) {
        expect(
          strings[key]!.trim(),
          isNotEmpty,
          reason: '$dir/strings.xml $key가 비어 있다.',
        );
      }
    }
    for (final locale in const ['ko', 'en', 'ja', 'zh']) {
      final dir = 'values-$locale';
      expect(
        androidStrings[dir]!['app_name'],
        arbs[locale]!['appTitle'],
        reason: '$dir app_name은 ARB appTitle과 같아야 한다.',
      );
      expect(
        androidStrings[dir]!['next_train_widget_status_unavailable'],
        arbs[locale]!['nextTrainWidgetStatusUnavailable'],
        reason: '$dir 위젯 기본 상태 문구는 ARB와 같아야 한다.',
      );
    }
    expect(
      androidStrings['values']!['app_name'],
      androidStrings['values-ko']!['app_name'],
      reason: '기본 values는 한국어 폴백과 같아야 한다.',
    );
    expect(
      androidStrings['values']!['next_train_widget_description'],
      androidStrings['values-ko']!['next_train_widget_description'],
    );
    expect(
      androidStrings['values']!['next_train_widget_select_station'],
      androidStrings['values-ko']!['next_train_widget_select_station'],
    );
    expect(
      androidStrings['values']!['next_train_widget_status_unavailable'],
      androidStrings['values-ko']!['next_train_widget_status_unavailable'],
    );
    expect(
      androidStrings['values']!['original_route_map_reload_failed'],
      androidStrings['values-ko']!['original_route_map_reload_failed'],
    );
    final hangul = RegExp('[가-힣]');
    for (final dir in const ['values-en', 'values-ja', 'values-zh']) {
      for (final entry in androidStrings[dir]!.entries) {
        expect(
          hangul.hasMatch(entry.value),
          isFalse,
          reason: '$dir ${entry.key}에 한글이 남아 있다: ${entry.value}',
        );
      }
    }

    // Kotlin 위젯 기본값은 하드코딩 대신 리소스를 읽고, Dart 저장 status_label을 우선한다.
    final widgetProvider = _readText(
      'android/app/src/main/kotlin/com/easysubway/easysubway_mobile/'
      'NextTrainWidgetProvider.kt',
    );
    expect(
      widgetProvider,
      contains('R.string.next_train_widget_select_station'),
    );
    expect(
      widgetProvider,
      contains('R.string.next_train_widget_status_unavailable'),
    );
    for (final literal in const ['역을 선택해 주세요', '시간표를 확인할 수 없어요.']) {
      expect(
        widgetProvider,
        isNot(contains('"$literal"')),
        reason: 'NextTrainWidgetProvider.kt에 하드코딩 문구가 남아 있다: $literal',
      );
    }
    expect(
      RegExp(
        r'getString\(\s*"\$\{prefix\}status_label"\s*,\s*'
        r'context\.getString\(R\.string\.next_train_widget_status_unavailable\)\s*,?\s*\)',
        dotAll: true,
      ).hasMatch(widgetProvider),
      isTrue,
      reason: 'status_label이 있으면 우선하고 없을 때만 리소스 기본값을 쓴다.',
    );

    // SVG 노선도 WebView 렌더러 복구 실패 문구는 하드코딩 대신 리소스를 읽는다.
    final routeMapAssetView = _readText(
      'android/app/src/main/kotlin/com/easysubway/easysubway_mobile/'
      'OriginalRouteMapAssetView.kt',
    );
    expect(
      routeMapAssetView,
      contains('context.getString(R.string.original_route_map_reload_failed)'),
    );
    expect(
      routeMapAssetView,
      isNot(contains('노선도를 다시 불러오지 못했습니다')),
      reason: 'OriginalRouteMapAssetView.kt에 하드코딩 문구가 남아 있다.',
    );

    // iOS InfoPlist.strings는 4개 로케일에서 앱 이름·권한 설명 3종을 제공한다.
    const iosKeys = <String>[
      'CFBundleDisplayName',
      'NSLocationWhenInUseUsageDescription',
      'NSPhotoLibraryUsageDescription',
      'NSCameraUsageDescription',
    ];
    const lprojLocales = <String, String>{
      'ko': 'ko',
      'en': 'en',
      'ja': 'ja',
      'zh-Hans': 'zh',
    };
    final infoPlistStrings = <String, Map<String, String>>{
      for (final lproj in lprojLocales.keys)
        lproj: _stringsDictionary(
          _readText('ios/Runner/$lproj.lproj/InfoPlist.strings'),
        ),
    };
    for (final lproj in lprojLocales.keys) {
      final entries = infoPlistStrings[lproj]!;
      expect(
        entries.keys.toSet(),
        iosKeys.toSet(),
        reason: '$lproj.lproj/InfoPlist.strings 키 집합이 기준과 다르다.',
      );
      for (final key in iosKeys) {
        expect(
          entries[key]!.trim(),
          isNotEmpty,
          reason: '$lproj.lproj/InfoPlist.strings $key가 비어 있다.',
        );
      }
      expect(
        entries['CFBundleDisplayName'],
        arbs[lprojLocales[lproj]]!['appTitle'],
        reason: '$lproj.lproj 표시 이름은 ARB appTitle과 같아야 한다.',
      );
    }
    for (final lproj in const ['en', 'ja', 'zh-Hans']) {
      for (final entry in infoPlistStrings[lproj]!.entries) {
        expect(
          hangul.hasMatch(entry.value),
          isFalse,
          reason: '$lproj.lproj ${entry.key}에 한글이 남아 있다: ${entry.value}',
        );
      }
    }

    // Info.plist 기본값은 ko와 같아야 한다(로케일 일치 전 폴백).
    final basePlist = _plistValues(_readText('ios/Runner/Info.plist'));
    for (final key in iosKeys) {
      expect(
        basePlist[key],
        infoPlistStrings['ko']![key],
        reason: 'Info.plist $key 기본값이 ko InfoPlist.strings와 다르다.',
      );
    }

    // Xcode 프로젝트가 4개 로케일과 InfoPlist.strings 파일 참조를 등록한다.
    final pbxproj = _readText('ios/Runner.xcodeproj/project.pbxproj');
    final knownRegionsMatch = RegExp(
      r'knownRegions\s*=\s*\((.*?)\);',
      dotAll: true,
    ).firstMatch(pbxproj);
    expect(knownRegionsMatch, isNotNull);
    final knownRegions = knownRegionsMatch!
        .group(1)!
        .split(',')
        .map((entry) => entry.trim())
        .where((entry) => entry.isNotEmpty)
        .toSet();
    for (final lproj in lprojLocales.keys) {
      expect(
        knownRegions,
        contains(lproj),
        reason: 'Xcode knownRegions에 $lproj가 없다.',
      );
    }
    expect(
      pbxproj,
      contains('/* InfoPlist.strings */'),
      reason: 'Xcode 프로젝트에 InfoPlist.strings 변형 그룹이 없다.',
    );
    for (final lproj in lprojLocales.keys) {
      expect(
        pbxproj,
        contains('$lproj.lproj/InfoPlist.strings'),
        reason: 'Xcode 프로젝트에 $lproj InfoPlist.strings 파일 참조가 없다.',
      );
    }
    final variantGroup = RegExp(
      r'/\* InfoPlist\.strings \*/ = \{.*?isa = PBXVariantGroup;.*?\};',
      dotAll: true,
    ).firstMatch(pbxproj);
    expect(variantGroup, isNotNull);
    final resourcesPhase = RegExp(
      r'97C146EC1CF9000F007C117D /\* Resources \*/ = \{.*?files = \((.*?)\);',
      dotAll: true,
    ).firstMatch(pbxproj);
    expect(resourcesPhase, isNotNull);
    expect(
      resourcesPhase!.group(1),
      contains('InfoPlist.strings in Resources'),
      reason: 'InfoPlist.strings가 Runner Resources 빌드 단계에 없다.',
    );
  });
}

const _locales = <String>['ko', 'en', 'ja', 'zh'];

String _readText(String path) {
  final file = File(path);
  expect(file.existsSync(), isTrue, reason: '$path missing');
  return file.readAsStringSync();
}

Map<String, Object?> _readJsonMap(String path) =>
    jsonDecode(_readText(path)) as Map<String, Object?>;

Map<String, String> _xmlStrings(String content) {
  final result = <String, String>{};
  final pattern = RegExp(
    r'<string\s+name="([^"]+)"[^>]*>(.*?)</string>',
    dotAll: true,
  );
  for (final match in pattern.allMatches(content)) {
    result[match.group(1)!] = _unescapeXml(
      match.group(2)!.trim(),
    ).replaceAll(r"\'", "'");
  }
  return result;
}

String _unescapeXml(String value) => value
    .replaceAll('&amp;', '&')
    .replaceAll('&lt;', '<')
    .replaceAll('&gt;', '>')
    .replaceAll('&quot;', '"')
    .replaceAll('&apos;', "'");

Map<String, String> _stringsDictionary(String content) {
  final result = <String, String>{};
  final pattern = RegExp(
    r'^\s*"([^"]+)"\s*=\s*"((?:[^"\\]|\\.)*)"\s*;',
    multiLine: true,
  );
  for (final match in pattern.allMatches(content)) {
    result[match.group(1)!] = match
        .group(2)!
        .replaceAll('\\"', '"')
        .replaceAll('\\\\', '\\');
  }
  return result;
}

Map<String, String> _plistValues(String content) {
  final result = <String, String>{};
  final pattern = RegExp(
    r'<key>([^<]+)</key>\s*<string>(.*?)</string>',
    dotAll: true,
  );
  for (final match in pattern.allMatches(content)) {
    result[match.group(1)!] = _unescapeXml(match.group(2)!.trim());
  }
  return result;
}
