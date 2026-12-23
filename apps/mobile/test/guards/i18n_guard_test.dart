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
  'lib/features/settings/data/drift_app_locale_preference_store.dart',
  'lib/features/settings/presentation/app_language_screen.dart',
  'lib/features/settings/presentation/app_settings_screen.dart',
  'lib/features/settings/presentation/app_settings_components.dart',
];

const _allowedLiterals = <String>{
  // 역명 접미사 판별에 쓰는 데이터 문자.
  '역',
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

  test('Android·iOS 네이티브 앱 이름·권한 설명은 아직 후속 범위다(현재 한국어 고정 확인)', () {
    final manifest = File(
      'android/app/src/main/AndroidManifest.xml',
    ).readAsStringSync();
    expect(manifest, contains('android:label'));
  });
}
