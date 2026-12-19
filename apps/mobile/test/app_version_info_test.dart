import 'package:easysubway_mobile/core/app_info/app_version_info.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  test('버전과 빌드가 모두 있으면 함께 표시한다', () {
    const info = AppVersionInfo(version: '1.0.5', buildNumber: '10006');

    expect(info.displayLabel, '앱 버전 1.0.5 · 빌드 10006');
  });

  test('버전만 있으면 빌드 항목을 생략한다', () {
    const info = AppVersionInfo(version: '1.0.5', buildNumber: '');

    expect(info.displayLabel, '앱 버전 1.0.5');
  });

  test('빌드만 있으면 버전 항목을 생략한다', () {
    const info = AppVersionInfo(version: '', buildNumber: '10006');

    expect(info.displayLabel, '빌드 10006');
  });

  test('버전과 빌드가 비어 있으면 표시하지 않는다', () {
    const info = AppVersionInfo(version: '  ', buildNumber: '\t');

    expect(info.displayLabel, isEmpty);
  });

  test('앞뒤 공백을 제거한 값으로 표시한다', () {
    const info = AppVersionInfo(version: ' 1.0.5 ', buildNumber: ' 10006 ');

    expect(info.displayLabel, '앱 버전 1.0.5 · 빌드 10006');
  });
}
