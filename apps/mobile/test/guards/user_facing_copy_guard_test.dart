// #443: 사용자에게 보이는 문구에 개발·내부 용어가 들어오지 못하게 막는 회귀 검사.
//
// lib/ 의 Dart 문자열 리터럴(주석 제외, 생성 코드 제외) 가운데 한글이 들어간
// 것을 모두 검사한다. 한글 리터럴은 화면 문구·스크린리더 라벨·스낵바·오류
// 안내가 되기 쉬우므로, 금지어가 들어 있으면 실패한다.
//
// 화면에 보이지 않는 문자열(로그·예외 진단·원천 데이터 매칭 키)은
// [_allowlist]에 파일·부분 문자열·사유를 적어 예외로 둔다. 사용자에게 보이는
// 문구는 여기에 넣지 말고 쉬운 말로 고친다. 예외가 더 이상 쓰이지 않으면 이
// 테스트가 실패해 목록에서 지우게 한다.
import 'dart:convert';
import 'dart:io';
import 'dart:math';

import 'package:easysubway_mobile/features/attribution/presentation/data_source_attribution_screen.dart';
import 'package:flutter_test/flutter_test.dart';

import '../support/dart_code_mask.dart';

/// 금지어. 한글이 포함된 리터럴에서만 찾는다. 영문은 대소문자를 구분하지 않는다.
const _bannedTerms = <String>[
  // 이동 조건·경로 내부 분류
  '계단회피', '무단차', '미확정', 'STEP_FREE', 'UNDETERMINED',
  // 데이터 품질·거버넌스
  '데이터 품질', 'Level', 'pilot', '파일럿', '검증', '게이트', '구간만 구현',
  // 데이터·시스템 구현 용어
  'asset', '근거', '원천', '스냅샷', '데이터팩', '무결성', '서명', '판정',
  '서버', 'API', '캐시', 'payload', 'action', 'Last Connection',
  // 면책·불확실성 안내(#443 QA): 상용 지하철 서비스는 확인되지 않은 것에 대해
  // 말하지 않고, 고장·점검이 확인된 시설만 사실로 표시한다.
  '반영하지 못', '반영되지 않', '정확하지 않', '확인되지 않았', '확인되지 않은', '보장하지 않',
  // 추정·미지원 표현과 "~와 다를 수 있어요" 면책(#443 리뷰 F4).
  '다를 수 있', '추정', '미지원',
  // 기능 설명·능력 안내·일반 설명조 종결(2026-12-20 QA): 행동이나 사실만 짧게 쓴다.
  '볼 수 있어요', '알 수 있어요', '확인할 수 있습니다', '이용할 수 있습니다',
  '사용할 수 있습니다', '받아요', '알려드려요', '있을 수 있어요', '안내해요',
  '계산해요', '좋아요', '바탕으로 해요', '찾아줘요',
  // 빈 상태 설명 부제 패턴(2026-12-20 QA): 빈 상태는 단일 사실 문구만 노출한다.
  '여기에 표시됩니다', '여기에 표시돼요', '여기에 나타납니다', '여기에 보여요',
  '여기에 쌓여요', '여기에서 확인', '여기에서 보',
  // 설정 자동 저장·적용 설명 및 능력 안내 문구(2026-12-20 QA):
  // 자동 동작은 설명하지 않고 "~할 수 있어요" 류 능력 안내도 내보내지 않는다.
  '자동으로 저장', '자동 저장', '저장됩니다', '저장돼요',
  '자동으로 적용', '자동 적용', '적용됩니다', '적용돼요',
  '자동으로 반영', '자동 반영', '반영됩니다', '반영돼요',
  '변경 시 자동', '할 수 있어요',
  // 폐지된 고속철도 브랜드(2026-09-01 코레일 통합 → KTX-산천)
  'SRT',
];

/// 화면에 보이지 않는 문자열만 예외로 둔다(파일 경로 접미사, 리터럴 전문, 사유).
/// 리터럴 전문이 정확히 같아야 통과한다. 보간식(`${...}`)은 뺀 형태로 적는다.
const _allowlist = <_Allowed>[
  _Allowed(
    'lib/app/app_endpoints.dart',
    'production 빌드에 이동 정보 서명 공개키가 주입되지 않아 업데이트를 시작하지 않았습니다.',
    '업데이트 중단 진단 로그. 화면에 표시하지 않는다.',
  ),
  _Allowed(
    'lib/app/app_endpoints.dart',
    'production 빌드의 이동 정보 서명 공개키 형식이 올바르지 않아 업데이트를 시작하지 않았습니다.',
    '업데이트 중단 진단 로그. 화면에 표시하지 않는다.',
  ),
  _Allowed(
    'lib/core/database/catalog/catalog_schema_diagnostics.dart',
    r'설치 팩 무결성 대조 실패로 재활성화하지 않고 강등함: pack=$artifact expected= actual=',
    '로컬 DB 진단 로그. 화면에 표시하지 않는다.',
  ),
  _Allowed(
    'lib/features/stations/data/composite_station_timetable_repository.dart',
    '서버 시간표 조회 실패',
    '오류 보고 context. 화면에 표시하지 않는다.',
  ),
  _Allowed(
    'lib/features/stations/data/composite_station_timetable_repository.dart',
    r'서버에 연결할 수 없어 로컬 저장 시간표로 전환합니다: $stationId ($lineId)',
    '오류 보고 context. 화면에 표시하지 않는다.',
  ),
  _Allowed(
    'lib/features/stations/data/composite_station_timetable_repository.dart',
    '서버 일자별 시간표 조회 실패',
    '오류 보고 context. 화면에 표시하지 않는다.',
  ),
  _Allowed(
    'lib/features/stations/data/composite_station_timetable_repository.dart',
    r'서버에 연결할 수 없어 일자별 로컬 저장 시간표로 전환합니다: $stationId ($lineId)',
    '오류 보고 context. 화면에 표시하지 않는다.',
  ),
  _Allowed(
    'lib/features/stations/data/composite_station_timetable_repository.dart',
    '서버 다음 열차 시간표 조회 실패',
    '오류 보고 context. 화면에 표시하지 않는다.',
  ),
  _Allowed(
    'lib/features/stations/data/composite_station_timetable_repository.dart',
    r'서버에 연결할 수 없어 다음 열차 로컬 저장 시간표로 전환합니다: $stationId ($lineId)',
    '오류 보고 context. 화면에 표시하지 않는다.',
  ),
  _Allowed(
    'lib/features/stations/data/composite_station_timetable_repository.dart',
    r'서버 시간표를 불러올 수 없습니다: $stationId ($lineId)',
    '예외 메시지. 화면은 예외 종류만 보고 별도 쉬운 문구를 쓴다.',
  ),
  _Allowed(
    'lib/features/stations/data/station_api_repository.dart',
    '역 정보 API 요청 처리 중 예외가 발생했습니다.',
    '오류 보고 context. 화면에 표시하지 않는다.',
  ),
  _Allowed(
    'lib/features/account/user_data_deletion.dart',
    '사용자 정보 삭제 API 응답 처리 중 예외가 발생했습니다.',
    '오류 보고 context. 화면에 표시하지 않는다.',
  ),
  _Allowed(
    'lib/features/notifications/notification_settings.dart',
    '알림 설정 API 요청 처리 중 예외가 발생했습니다.',
    '오류 보고 context. 화면에 표시하지 않는다.',
  ),
  _Allowed(
    'lib/features/service_notice/data/notice_repository.dart',
    '운행 공지 캐시를 읽는 중 예외가 발생했습니다.',
    '오류 보고 context. 화면에 표시하지 않는다.',
  ),
  _Allowed(
    'lib/features/service_notice/data/notice_repository.dart',
    '운행 공지 캐시를 저장하는 중 예외가 발생했습니다.',
    '오류 보고 context. 화면에 표시하지 않는다.',
  ),
  _Allowed(
    'lib/features/stations/presentation/station_detail_body.dart',
    '게이트 안',
    '시설 원문에서 안/밖을 가려내는 매칭 키. 화면에는 개찰구 안/밖으로 표시한다.',
  ),
  _Allowed(
    'lib/features/stations/presentation/station_detail_body.dart',
    '게이트 밖',
    '시설 원문에서 안/밖을 가려내는 매칭 키. 화면에는 개찰구 안/밖으로 표시한다.',
  ),
  _Allowed(
    'lib/features/stations/presentation/station_facility_card.dart',
    '게이트 안',
    '시설 원문에서 안/밖을 가려내는 매칭 키. 화면에는 표시하지 않는다.',
  ),
];

class _Allowed {
  const _Allowed(this.file, this.literal, this.reason);
  final String file;
  final String literal;
  final String reason;
}

class _Literal {
  const _Literal(this.line, this.text, [this.context = '']);
  final int line;
  final String text;

  /// 리터럴 바로 앞 코드 조각. 한글 없는 리터럴이 화면에 쓰이는지 가릴 때 쓴다.
  final String context;
}

const _contextLength = 60;

/// 주석을 건너뛰며 Dart 문자열 리터럴 본문을 뽑는다. 렉서는 support/dart_code_mask.dart 하나를 함께 쓴다.
/// - `${...}` 보간식 안의 리터럴은 별도 리터럴로 뽑는다.
/// - 사이에 쉼표 등 없이 붙어 있는 리터럴(`'계단' '회피'`)은 하나로 잇는다.
List<_Literal> _extractStringLiterals(String source) => [
  for (final literal in maskDartSource(source).literals)
    _Literal(literal.line, literal.text, _contextBefore(source, literal.start)),
];

String _contextBefore(String source, int offset) => source
    .substring(max(0, offset - _contextLength), offset)
    .replaceAll(RegExp(r'\s+'), ' ');

final _hangul = RegExp('[가-힣]');

/// 한글 없는 리터럴이 화면에 쓰이는 자리(Text, 스크린리더 라벨, 툴팁 등)인지.
final _visibleArgContext = RegExp(
  r'(Text\(|Text\.rich\(|semanticsLabel:|label:|tooltip:|hint:|hintText:|'
  r'labelText:|title:|subtitle:|message:|content:|value:|helperText:|'
  r'errorText:)\s*(const\s+)?$',
);
final _latin = RegExp('[A-Za-z]');

List<String> _bannedTermsIn(String text, {String context = ''}) {
  // 보간된 변수 이름(`$actionLabel`)은 화면에 찍히는 글자가 아니므로 뺀다.
  final stripped = text.replaceAll(RegExp(r'\$\w+'), '');
  final lower = stripped.toLowerCase();
  if (_hangul.hasMatch(text)) {
    return [
      for (final term in _bannedTerms)
        if (lower.contains(term.toLowerCase())) term,
    ];
  }
  // 한글이 없는 리터럴은 식별자·경로가 대부분이라, 화면에 쓰이는 인자일 때만
  // 영문 금지어를 단어 단위로 찾는다.
  if (!_latin.hasMatch(text) || !_visibleArgContext.hasMatch(context)) {
    return const [];
  }
  return [
    for (final term in _bannedTerms)
      if (_latin.hasMatch(term) &&
          !_hangul.hasMatch(term) &&
          RegExp(
            '(^|[^A-Za-z0-9])${RegExp.escape(term)}(\$|[^A-Za-z0-9])',
            caseSensitive: false,
          ).hasMatch(stripped))
        term,
  ];
}

bool _matchesAllowed(_Allowed allowed, String file, String text) =>
    file.endsWith(allowed.file) && text == allowed.literal;

Iterable<File> _libSources() sync* {
  for (final entity in Directory('lib').listSync(recursive: true)) {
    if (entity is! File || !entity.path.endsWith('.dart')) continue;
    final path = entity.path;
    if (path.endsWith('.g.dart') ||
        path.endsWith('.freezed.dart') ||
        path.contains('lib/generated/')) {
      continue;
    }
    yield entity;
  }
}

void main() {
  group('검사기 자체', () {
    test('주석은 건너뛰고 문자열 안의 금지어는 찾는다', () {
      const source = '''
// '계단회피' 주석은 무시한다
final a = Text('무단차 경로');
/* '미확정' 블록 주석 */
final b = '일반 문구 \${x.length}개';
''';
      final literals = _extractStringLiterals(source);
      expect(literals.map((l) => l.text), ['무단차 경로', '일반 문구 개']);
      expect(literals.first.line, 2);
      expect(_bannedTermsIn(literals.first.text), ['무단차']);
      expect(_bannedTermsIn(literals.last.text), isEmpty);
    });

    test('허용 목록은 리터럴 전문이 같을 때만 통과시킨다', () {
      const entry = _Allowed('lib/a/card.dart', '게이트 안', '테스트용 매칭 키');
      expect(_matchesAllowed(entry, 'lib/a/card.dart', '게이트 안'), isTrue);
      // 허용 문자열을 일부로 품은 다른 문구(우회 시도)는 통과하지 못한다.
      expect(
        _matchesAllowed(entry, 'lib/a/card.dart', '엘리베이터 게이트 안 정보를 반영하지 못했어요'),
        isFalse,
      );
      expect(_matchesAllowed(entry, 'lib/b/other.dart', '게이트 안'), isFalse);
    });

    test('보간식 안의 리터럴도 별도 리터럴로 찾는다', () {
      const source = r'''
final a = '${flag ? '무단차 경로' : ''}';
final b = '$label ${isAvailable ? '있음' : '없음'}';
''';
      final texts = _extractStringLiterals(source).map((l) => l.text).toList();
      expect(texts, containsAll(['무단차 경로', '있음', '없음']));
      expect(texts.where((t) => _bannedTermsIn(t).isNotEmpty), ['무단차 경로']);
    });

    test('붙어 있는 리터럴은 하나로 이어 검사한다', () {
      const source = r'''
final a = Text('계단' '회피 경로');
final b = const [
  '정보를 ' // 줄 끝 주석
  '반영하지 못했어요',
];
''';
      final texts = _extractStringLiterals(source).map((l) => l.text).toList();
      expect(texts, ['계단회피 경로', '정보를 반영하지 못했어요']);
      expect(_bannedTermsIn(texts.first), ['계단회피']);
      expect(_bannedTermsIn(texts.last), ['반영하지 못']);
    });

    test('중첩된 블록 주석은 바깥 주석이 끝날 때까지 건너뛴다', () {
      const source = '''
/* a /* b */ it's */ final y = '계단회피';
/* 바깥 /* 안쪽 '무단차' */ 아직 주석 '미확정' */
final z = Text('일반 문구');
''';
      final texts = _extractStringLiterals(source).map((l) => l.text).toList();
      expect(texts, ['계단회피', '일반 문구']);
      expect(_bannedTermsIn(texts.first), ['계단회피']);
    });

    test('한글 없는 리터럴도 화면에 쓰이는 자리면 영문 금지어를 찾는다', () {
      const source = r'''
final a = Text('Last Connection');
final b = Semantics(label: 'Level 2', child: x);
final c = const Text('payload');
final d = 'STEP_FREE';
final e = Text('OK');
final f = Tooltip(message: 'asset', child: x);
''';
      final flagged = <String>[
        for (final l in _extractStringLiterals(source))
          if (_bannedTermsIn(l.text, context: l.context).isNotEmpty) l.text,
      ];
      expect(flagged, ['Last Connection', 'Level 2', 'payload', 'asset']);
    });

    test('한글이 없는 식별자 문자열은 검사하지 않는다', () {
      expect(_bannedTermsIn('STEP_FREE'), isEmpty);
      expect(_bannedTermsIn('assets/datapacks/source-inventory.json'), isEmpty);
    });

    test('빈 상태 설명 부제 패턴은 금지어로 잡는다', () {
      expect(_bannedTermsIn('즐겨찾기 시설과 제보 상태가 바뀌면 알림이 여기에 표시됩니다.'), [
        '여기에 표시됩니다',
      ]);
      expect(_bannedTermsIn('운행 장애나 안내가 생기면 여기에 표시돼요'), ['여기에 표시돼요']);
      expect(_bannedTermsIn('새 알림이 없습니다'), isEmpty);
      expect(_bannedTermsIn('지금은 공지사항이 없어요'), isEmpty);
    });

    test('설정 자동 저장·적용 설명과 능력 안내 패턴은 금지어로 잡는다', () {
      expect(
        _bannedTermsIn('변경 시 자동으로 저장됩니다'),
        containsAll(['자동으로 저장', '저장됩니다', '변경 시 자동']),
      );
      expect(_bannedTermsIn('설정이 자동으로 적용돼요'), containsAll(['자동으로 적용', '적용돼요']));
      expect(_bannedTermsIn('바꾼 값은 바로 반영됩니다'), contains('반영됩니다'));
      expect(_bannedTermsIn('알림을 설정할 수 있어요'), contains('할 수 있어요'));
      expect(_bannedTermsIn('푸시 알림 받기'), isEmpty);
      expect(_bannedTermsIn('알림 설정'), isEmpty);
    });
  });

  test('사용자 문구에 개발·내부 용어가 없다(허용 목록 외)', () {
    final violations = <String>[];
    final used = <_Allowed>{};
    for (final file in _libSources()) {
      for (final literal in _extractStringLiterals(file.readAsStringSync())) {
        final terms = _bannedTermsIn(literal.text, context: literal.context);
        if (terms.isEmpty) continue;
        final allowed = _allowlist.where(
          (a) => file.path.endsWith(a.file) && literal.text.contains(a.literal),
        );
        if (allowed.isNotEmpty) {
          used.addAll(allowed);
          continue;
        }
        violations.add(
          '${file.path}:${literal.line} ${terms.join(', ')} -> "${literal.text}"',
        );
      }
    }
    expect(
      violations,
      isEmpty,
      reason:
          '사용자에게 보이는 문구는 쉬운 말로 고치고, 화면에 보이지 않는 문자열만 '
          'user_facing_copy_guard_test.dart 의 _allowlist에 사유와 함께 등록하세요.',
    );
    final unused = _allowlist.where((a) => !used.contains(a)).toList();
    expect(
      unused.map((a) => '${a.file} "${a.literal}"'),
      isEmpty,
      reason: '더 이상 쓰이지 않는 허용 목록 항목은 지우세요.',
    );
    // 허용 목록 사유는 반드시 적는다.
    expect(_allowlist.every((a) => a.reason.trim().isNotEmpty), isTrue);
  });

  test('출처 화면에 보일 자료 이름에 내부 꼬리표나 금지어가 남지 않는다', () {
    final inventory =
        jsonDecode(
              File('assets/datapacks/source-inventory.json').readAsStringSync(),
            )
            as Map<String, Object?>;
    final internalTag = RegExp(
      r'membership|admission|canary|route_map|_positions|\(KRIC|snapshot|검증',
      caseSensitive: false,
    );
    final problems = <String>[];
    var checked = 0;
    for (final source
        in (inventory['sources']! as List).cast<Map<String, Object?>>()) {
      if (!isListedDataSource(source)) continue;
      checked++;
      final rawUserDisplayName = source['userDisplayName'];
      expect(
        rawUserDisplayName,
        isA<String>(),
        reason: '${source['id']} missing userDisplayName',
      );
      final name = (rawUserDisplayName as String).trim();
      expect(name, isNotEmpty, reason: '${source['id']} empty userDisplayName');
      if (internalTag.hasMatch(name) || _bannedTermsIn(name).isNotEmpty) {
        problems.add('${source['id']}: $name');
      }
    }
    expect(checked, greaterThan(50));
    expect(problems, isEmpty);
  });

  test('폐지된 SRT 문자열·예매 링크·앱 스킴이 사용자 코드와 매니페스트에 없다', () {
    final srtPattern = RegExp(
      r'\bsrt\b|srt://|srail\.kr',
      caseSensitive: false,
    );
    const legacyMapperSuffix =
        'lib/features/train_search/domain/train_search_scope_policy.dart';
    final violations = <String>[];
    var legacyMapperHits = 0;

    for (final file in _libSources()) {
      for (final literal in _extractStringLiterals(file.readAsStringSync())) {
        if (!srtPattern.hasMatch(literal.text)) continue;
        // 원천/구 서버가 레거시 'SRT'를 내려줄 때 KTX-산천으로 매핑하는 단일 경계만 허용.
        if (file.path.endsWith(legacyMapperSuffix) && literal.text == 'SRT') {
          legacyMapperHits++;
          continue;
        }
        violations.add('${file.path}:${literal.line} -> "${literal.text}"');
      }
    }

    final androidManifest = File(
      'android/app/src/main/AndroidManifest.xml',
    ).readAsStringSync();
    if (RegExp(
      r'android:scheme="srt"',
      caseSensitive: false,
    ).hasMatch(androidManifest)) {
      violations.add('android/app/src/main/AndroidManifest.xml -> scheme=srt');
    }

    final iosPlist = File('ios/Runner/Info.plist').readAsStringSync();
    if (RegExp(
      r'<string>\s*srt\s*</string>',
      caseSensitive: false,
    ).hasMatch(iosPlist)) {
      violations.add(
        'ios/Runner/Info.plist -> LSApplicationQueriesSchemes srt',
      );
    }

    expect(
      violations,
      isEmpty,
      reason: 'SRT는 2026-09-01 폐지됐다. KTX-산천 및 코레일+ 기준으로 표기해야 한다.',
    );
    expect(
      legacyMapperHits,
      1,
      reason: 'train_search_scope_policy.dart의 레거시 SRT 매핑 리터럴은 정확히 1건이어야 한다.',
    );
  });

  test('기차 예매 코드는 미접속 레거시 도메인(m.korail.com)과 가짜 좌석·운임 문구를 쓰지 않는다', () {
    final forbiddenPatterns = <String, RegExp>{
      'm.korail.com': RegExp(r'm\.korail\.com', caseSensitive: false),
      '일반 예매가능': RegExp(r'일반 예매가능'),
    };
    final violations = <String>[];
    for (final file in _libSources()) {
      if (!file.path.contains('features/train_search/')) continue;
      for (final literal in _extractStringLiterals(file.readAsStringSync())) {
        for (final entry in forbiddenPatterns.entries) {
          if (entry.value.hasMatch(literal.text)) {
            violations.add(
              '${file.path}:${literal.line} (${entry.key}) -> "${literal.text}"',
            );
          }
        }
      }
    }
    expect(
      violations,
      isEmpty,
      reason: '기차 예매는 공식 www.korail.com 경로를 쓰고, 원천에 없는 좌석 가용 여부는 표시하지 않는다.',
    );

    final androidManifest = File(
      'android/app/src/main/AndroidManifest.xml',
    ).readAsStringSync();
    expect(
      RegExp(r'android:scheme="https"').hasMatch(androidManifest),
      isTrue,
      reason: 'Android 11+ 외부 https 예매 페이지 실행을 위해 queries에 https 스킴을 선언해야 한다.',
    );
  });
}
