import 'dart:convert';
import 'dart:io';
import 'dart:ui';

import 'package:easysubway_mobile/features/journey/presentation/result/journey_result_view_model.dart';
import 'package:easysubway_mobile/generated/journey_v3/journey_v3_contract.dart';
import 'package:easysubway_mobile/generated/l10n/app_localizations.dart';
import 'package:flutter_test/flutter_test.dart';

import '../../../../support/dart_code_mask.dart';

const _locales = <String>['ko', 'en', 'ja', 'zh'];
const _nonKoreanLocales = <String>['en', 'ja', 'zh'];

/// 모바일이 계약 문구 대신 전용 문구·행동으로 치환하는 `mobileResourceKey`.
const _mobileOverrideArbKeys = <String, List<String>>{
  'journeyErrorAccessibilityConstraintUnsatisfied': <String>[
    'journeyFailureStairFree',
    'journeyFailureStairFreeDetail',
  ],
};

/// 같은 `mobileResourceKey`를 연산별로 다른 ARB 키로 분기하는 예외 매핑.
const _operationSpecificArbKeys = <String, String>{
  'searchStationTimetables|journeyErrorInvalidJourneyRequest':
      'journeyErrorInvalidStationTimetableRequest',
};

/// 현재 프로덕션 view model switch와 4개 언어 ARB에 미등록된 계약 키 기준선(빈 집합).
///
/// 새 미등록 키가 생기면 즉시 실패하도록 양방향 집합 일치로 검증한다.
const _knownUnregisteredMobileResourceKeys = <String>{};

final _hangulPattern = RegExp(r'[가-힣]');

class _ContractDispositionEntry {
  const _ContractDispositionEntry({
    required this.contextKey,
    required this.operationWire,
    required this.httpStatus,
    required this.codeWire,
    required this.mobileResourceKey,
    required this.canonicalKoreanCopy,
  });

  final String contextKey;
  final String operationWire;
  final int httpStatus;
  final String codeWire;
  final String mobileResourceKey;
  final String canonicalKoreanCopy;
}

List<_ContractDispositionEntry> _parseContractDispositions(String source) {
  final blockPattern = RegExp(
    r"'([^']+)':\s*JourneyErrorDisposition\(([\s\S]*?)\n\s*\),",
  );
  final rawCount = RegExp(
    r'JourneyErrorDisposition\(',
  ).allMatches(source).length;
  // 생성자 선언 1건 + 맵 항목 N건이 정확히 일치해야 파서 누락이 없다.
  final expectedEntryCount = rawCount - 1;

  final entries = <_ContractDispositionEntry>[];
  for (final match in blockPattern.allMatches(source)) {
    final contextKey = match.group(1)!;
    final body = match.group(2)!;
    final parts = contextKey.split('|');
    if (parts.length != 3) {
      throw StateError('Unexpected disposition context key: $contextKey');
    }
    final mobileResourceKey = RegExp(
      r'mobileResourceKey:\s*"([^"]+)"',
    ).firstMatch(body)?.group(1);
    final canonicalKoreanCopy = RegExp(
      r'canonicalKoreanCopy:\s*"([^"]+)"',
    ).firstMatch(body)?.group(1);
    if (mobileResourceKey == null || canonicalKoreanCopy == null) {
      throw StateError('Missing disposition fields in $contextKey');
    }
    entries.add(
      _ContractDispositionEntry(
        contextKey: contextKey,
        operationWire: parts[0],
        httpStatus: int.parse(parts[1]),
        codeWire: parts[2],
        mobileResourceKey: mobileResourceKey,
        canonicalKoreanCopy: canonicalKoreanCopy,
      ),
    );
  }
  expect(
    entries.length,
    expectedEntryCount,
    reason:
        'journey_v3_error.dart의 모든 JourneyErrorDisposition 항목을 빠짐없이 파싱해야 한다.',
  );
  return entries;
}

Map<String, String> _parseViewModelSwitchMap(String source) {
  final masked = maskDartSource(source);
  final fnMatch = RegExp(
    r'String _journeyFailureMessageOf\([\s\S]*?\n\}',
  ).firstMatch(masked.code);
  expect(
    fnMatch,
    isNotNull,
    reason:
        '_journeyFailureMessageOf 함수가 journey_result_view_model.dart에 있어야 한다.',
  );
  final fnStart = fnMatch!.start;
  final fnEnd = fnMatch.end;
  final switchMap = <String, String>{};
  final arrowPattern = RegExp(
    r'''^['"][^'"]*['"]\s*=>\s*l10n\.([A-Za-z0-9_]+)''',
  );

  for (final literal in masked.literals) {
    if (literal.start < fnStart || literal.start >= fnEnd) {
      continue;
    }
    if (!literal.text.startsWith('journeyError')) {
      continue;
    }
    final arrowMatch = arrowPattern.firstMatch(
      masked.code.substring(literal.start, fnEnd),
    );
    if (arrowMatch != null) {
      switchMap[literal.text] = arrowMatch.group(1)!;
    }
  }
  return switchMap;
}

Map<String, Object?> _readArb(String locale) {
  final file = File('lib/l10n/app_$locale.arb');
  expect(file.existsSync(), isTrue, reason: '${file.path} missing');
  return jsonDecode(file.readAsStringSync()) as Map<String, Object?>;
}

String? _nonEmptyString(Map<String, Object?> arb, String key) {
  final value = arb[key];
  if (value is! String) return null;
  return value.trim().isEmpty ? null : value;
}

void main() {
  late final List<_ContractDispositionEntry> contractEntries;
  late final Set<String> contractMobileResourceKeys;
  late final Map<String, String> viewModelSwitchMap;
  late final Map<String, Map<String, Object?>> arbs;

  setUpAll(() {
    final contractSource = File(
      'lib/generated/journey_v3/journey_v3_error.dart',
    ).readAsStringSync();
    final viewModelSource = File(
      'lib/features/journey/presentation/result/journey_result_view_model.dart',
    ).readAsStringSync();
    contractEntries = _parseContractDispositions(contractSource);
    contractMobileResourceKeys = {
      for (final entry in contractEntries) entry.mobileResourceKey,
    };
    viewModelSwitchMap = _parseViewModelSwitchMap(viewModelSource);
    arbs = {for (final locale in _locales) locale: _readArb(locale)};
  });

  group('journey_v3 mobileResourceKey와 view model·ARB 패리티 가드', () {
    test('계약 처분 전수 목록이 런타임 lookup과 일치한다', () {
      expect(contractEntries, isNotEmpty);
      for (final entry in contractEntries) {
        final disposition = JourneyErrorDispositions.lookup(
          JourneyOperationWire.fromWire(entry.operationWire),
          entry.httpStatus,
          JourneyErrorCodeWire.fromWire(entry.codeWire),
        );
        expect(
          disposition.mobileResourceKey,
          entry.mobileResourceKey,
          reason: entry.contextKey,
        );
        expect(
          disposition.canonicalKoreanCopy,
          entry.canonicalKoreanCopy,
          reason: entry.contextKey,
        );
      }
    });

    test('계약 mobileResourceKey의 view model switch 미등록 집합이 기준선과 정확히 일치한다', () {
      final unhandledInViewModel = contractMobileResourceKeys
          .where(
            (key) =>
                !viewModelSwitchMap.containsKey(key) &&
                !_mobileOverrideArbKeys.containsKey(key),
          )
          .toSet();

      expect(
        unhandledInViewModel,
        _knownUnregisteredMobileResourceKeys,
        reason:
            '미등록 mobileResourceKey가 새로 생겼거나 기존 미등록 키가 등록됐다. '
            '현재 미등록=$unhandledInViewModel, 기준선=$_knownUnregisteredMobileResourceKeys',
      );

      final staleSwitchKeys = viewModelSwitchMap.keys
          .where((key) => !contractMobileResourceKeys.contains(key))
          .toSet();
      expect(
        staleSwitchKeys,
        isEmpty,
        reason: '계약에 없는 죽은 switch 키가 view model에 남아 있다: $staleSwitchKeys',
      );

      final mismatchedSwitchTargets = viewModelSwitchMap.entries
          .where((entry) => entry.key != entry.value)
          .map((entry) => '${entry.key} => l10n.${entry.value}')
          .toList();
      expect(
        mismatchedSwitchTargets,
        isEmpty,
        reason:
            'view model switch가 자신의 mobileResourceKey와 다른 ARB getter에 연결됐다: '
            '$mismatchedSwitchTargets',
      );
    });

    test('계약 mobileResourceKey의 4개 언어 ARB 미등록 집합이 기준선과 정확히 일치한다', () {
      for (final locale in _locales) {
        final arb = arbs[locale]!;
        final missingInArb = <String>{};

        for (final key in contractMobileResourceKeys) {
          final requiredArbKeys = _mobileOverrideArbKeys[key] ?? <String>[key];
          final allPresent = requiredArbKeys.every(
            (arbKey) => _nonEmptyString(arb, arbKey) != null,
          );
          if (!allPresent) {
            missingInArb.add(key);
          }
        }

        expect(
          missingInArb,
          _knownUnregisteredMobileResourceKeys,
          reason:
              '$locale ARB 미등록 집합이 기준선과 다르다. '
              '현재 미등록=$missingInArb, 기준선=$_knownUnregisteredMobileResourceKeys',
        );

        for (final entry in _operationSpecificArbKeys.entries) {
          expect(
            _nonEmptyString(arb, entry.value),
            isNotNull,
            reason: '$locale ARB에 연산별 분기 키 ${entry.value} (${entry.key})가 없다.',
          );
        }

        for (final entry in viewModelSwitchMap.entries) {
          expect(
            _nonEmptyString(arb, entry.value),
            isNotNull,
            reason:
                '$locale ARB에 switch 대상 키 ${entry.value} (${entry.key})가 없다.',
          );
        }
      }
    });

    test('등록된 처분은 4개 언어 모두 ARB 문구를 반환하고 비한국어에 한글 폴백이 새지 않는다', () {
      final localizations = <String, AppLocalizations>{
        for (final locale in _locales)
          locale: lookupAppLocalizations(Locale(locale)),
      };

      for (final entry in contractEntries) {
        final disposition = JourneyErrorDispositions.lookup(
          JourneyOperationWire.fromWire(entry.operationWire),
          entry.httpStatus,
          JourneyErrorCodeWire.fromWire(entry.codeWire),
        );

        if (_knownUnregisteredMobileResourceKeys.contains(
          entry.mobileResourceKey,
        )) {
          for (final locale in _nonKoreanLocales) {
            final copy = journeyFailureCopy(
              disposition,
              l10n: localizations[locale],
            );
            expect(
              copy.message,
              disposition.canonicalKoreanCopy,
              reason:
                  '기준선 미등록 키 ${entry.mobileResourceKey}가 $locale에서 '
                  '이미 번역됐다면 _knownUnregisteredMobileResourceKeys에서 제거해야 한다.',
            );
          }
          continue;
        }

        final overrideKeys = _mobileOverrideArbKeys[entry.mobileResourceKey];
        final splitKey =
            _operationSpecificArbKeys['${entry.operationWire}|${entry.mobileResourceKey}'];
        final expectedMessageArbKey =
            overrideKeys?.first ?? splitKey ?? entry.mobileResourceKey;
        final expectedDetailArbKey =
            overrideKeys != null && overrideKeys.length > 1
            ? overrideKeys[1]
            : null;

        for (final locale in _locales) {
          final copy = journeyFailureCopy(
            disposition,
            l10n: localizations[locale],
          );
          final expectedMessage = _nonEmptyString(
            arbs[locale]!,
            expectedMessageArbKey,
          );
          expect(
            expectedMessage,
            isNotNull,
            reason: '$locale ARB에 $expectedMessageArbKey 문구가 없다.',
          );
          expect(
            copy.message,
            expectedMessage,
            reason: '${entry.contextKey} ($locale) message mismatch',
          );
          if (expectedDetailArbKey != null) {
            expect(
              copy.detail,
              arbs[locale]![expectedDetailArbKey]! as String,
              reason: '${entry.contextKey} ($locale) detail mismatch',
            );
            expect(copy.offersStandardRoutes, isTrue);
          } else {
            expect(
              copy.detail,
              isNull,
              reason: '${entry.contextKey} ($locale)',
            );
            expect(copy.offersStandardRoutes, isFalse);
          }

          if (locale == 'ko' && overrideKeys == null) {
            expect(
              copy.message,
              disposition.canonicalKoreanCopy,
              reason:
                  '${entry.contextKey} ko ARB must match canonicalKoreanCopy',
            );
          }
          if (locale != 'ko') {
            expect(
              _hangulPattern.hasMatch(copy.message),
              isFalse,
              reason:
                  '${entry.contextKey} ($locale)에 한국어 폴백이 남았다: ${copy.message}',
            );
            if (copy.detail != null) {
              expect(
                _hangulPattern.hasMatch(copy.detail!),
                isFalse,
                reason:
                    '${entry.contextKey} ($locale) detail에 한국어가 남았다: ${copy.detail}',
              );
            }
          }
        }
      }
    });
  });
}
