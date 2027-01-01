// 최근 검색 목록은 `clock.now()`로 올해와 다른 해의 날짜 표기를 가른다. 올해는
// `10. 23.`, 다른 해는 `2026. 10. 23.`이라 표기 폭이 달라지고 같은 1.0배에서도
// 역 이름이 쓸 수 있는 폭이 달라진다. 위젯 테스트가 시계를 고정하지 않으면 해가
// 바뀌는 날짜 경계에 레이아웃 계약이 깨진다(2027-01-01 회귀). 그래서
// [StationRecentSearchSection]을 렌더하는 테스트는 `withClock`으로 시계를 고정한다.
import 'dart:io';

import 'package:flutter_test/flutter_test.dart';

import '../support/dart_code_mask.dart';

void main() {
  test('StationRecentSearchSection을 렌더하는 테스트는 시계를 고정한다', () {
    final sectionCall = RegExp(r'\bStationRecentSearchSection\s*\(');
    final pinnedClock = RegExp(r'\bwithClock\s*\(');
    final violations = <String>[];
    for (final entity in Directory('test').listSync(recursive: true)) {
      if (entity is! File || !entity.path.endsWith('_test.dart')) {
        continue;
      }
      final path = entity.path.replaceAll(r'\', '/');
      if (path.startsWith('test/guards/') || path.startsWith('test/support/')) {
        continue;
      }
      final masked = maskDartSource(entity.readAsStringSync());
      if (!sectionCall.hasMatch(masked.code)) {
        continue;
      }
      if (!pinnedClock.hasMatch(masked.code)) {
        violations.add(path);
      }
    }
    expect(
      violations,
      isEmpty,
      reason:
          '시계를 고정하지 않은 테스트:\n${violations.join('\n')}\n'
          'withClock(Clock.fixed(...), () async { ... })로 감싼다.',
    );
  });
}
