// 광고 정책 회귀 가드 테스트.
//
// 이 저장소의 광고 정책을 정적·런타임 계약으로 고정한다.
// 1. AdPlacement는 routeResultBottom·stationDetailBottom 두 곳으로 닫혀 있다.
// 2. 전면 광고·앱 오픈·보상형·제3자 광고 SDK·AD_ID/추적 선언은 금지한다.
// 3. 광고는 조회 흐름 중간이나 검색/오류/모달 다이얼로그에 끼워 넣지 않는다.
// 4. 현재 저장소에는 광고 제거 인앱 상품·결제·구독 기능이 없다(0건 고정).
//    향후 광고 제거 상품을 도입할 때는 이 검사를 지우지 말고, 모든 슬롯·배치에서
//    렌더링 중단 및 fetchActive/recordEvent 미호출을 보장하는 동작 테스트로 대체한다.
import 'dart:convert';
import 'dart:io';

import 'package:easysubway_mobile/features/ads/ad_repository.dart';
import 'package:flutter_test/flutter_test.dart';

import '../support/dart_code_mask.dart';

const _allowedAdsFeatureFiles = <String>{
  'lib/features/ads/active_ad_banner.dart',
  'lib/features/ads/ad_repository.dart',
  'lib/features/ads/ad_slot.dart',
};

const _allowedActiveAdAndPlacementFiles = <String>{
  'lib/features/ads/active_ad_banner.dart',
  'lib/features/ads/ad_repository.dart',
  'lib/app/home_screen.dart',
  'lib/app/network_map_screen.dart',
  'lib/main.dart',
};

const _allowedAdBannerSlotFiles = <String>{
  'lib/features/ads/ad_slot.dart',
  'lib/features/ads/active_ad_banner.dart',
  'lib/app/network_map_screen.dart',
};

const _allowedAdRepositoryFiles = <String>{
  'lib/features/ads/ad_repository.dart',
  'lib/features/ads/active_ad_banner.dart',
  'lib/app/app_dependencies.dart',
  'lib/app/home_screen.dart',
  'lib/app/network_map_screen.dart',
  'lib/main.dart',
};

const _allowedBottomAdBuilderFiles = <String>{
  'lib/app/home_screen.dart',
  'lib/app/home_screen_navigation.dart',
  'lib/app/network_map_screen.dart',
  'lib/main.dart',
  'lib/features/stations/presentation/station_detail_body.dart',
  'lib/features/stations/presentation/station_detail_screen.dart',
  'lib/features/stations/presentation/station_search_screen.dart',
};

const _allowedLookupFlowPrefixes = <String>[
  'lib/features/journey/',
  'lib/features/route_draft/',
  'lib/features/train_search/',
  'lib/features/favorites/',
  'lib/features/service_notice/',
  'lib/features/notifications/',
  'lib/features/get_off_alarm/',
  'lib/features/facility_report/',
  'lib/features/account/',
  'lib/features/attribution/',
  'lib/features/mobility_profile/',
  'lib/features/onboarding/',
  'lib/features/settings/',
];

final _forbiddenAdSdkCodePattern = RegExp(
  r'\b(?:'
  r'InterstitialAd|AdManagerInterstitialAd|AppOpenAd|RewardedAd|'
  r'RewardedInterstitialAd|NativeAd|BannerAd|FullScreenContentCallback|'
  r'MobileAds|google_mobile_ads|com\.google\.android\.gms\.ads'
  r')\b',
);

final _forbiddenAdSdkManifestOrPubPattern = RegExp(
  r'google_mobile_ads|com\.google\.android\.gms\.ads|'
  r'com\.google\.android\.gms\.permission\.AD_ID|'
  r'ca-app-pub|GADApplicationIdentifier|SKAdNetworkItems|'
  r'NSUserTrackingUsageDescription|AppTrackingTransparency',
);

final _forbiddenAdRemovalOrIapPattern = RegExp(
  r'\b(?:'
  r'in_app_purchase|purchases_flutter|com\.android\.billingclient|'
  r'BillingClient|StoreKit|SKPaymentQueue|'
  r'removeAds|remove_ads|adFree|ad_free|adRemove|ad_remove|'
  r'adsRemoved|ads_removed|noAds|no_ads'
  r')\b',
  caseSensitive: false,
);

final _adSurfaceSymbolPattern = RegExp(
  r'\b(?:'
  r'ActiveAdBanner|AdBannerSlot|AdPlacement|AdRepository|'
  r'NetworkMapBottomAdBanner|bottomAdBuilder'
  r')\b',
);

final _modalOrOverlayCallPattern = RegExp(
  r'\b(?:showDialog|showGeneralDialog|showModalBottomSheet|OverlayEntry)\b|'
  r'\bfullscreenDialog\s*:\s*true\b',
);

final _adWidgetInModalPattern = RegExp(
  r'\b(?:ActiveAdBanner|AdBannerSlot|AdPlacement|AdRepository|'
  r'NetworkMapBottomAdBanner)\b',
);

String _normalizePath(String path) => path.replaceAll(r'\', '/');

Map<String, String> _loadLibSources() {
  final result = <String, String>{};
  for (final entity in Directory('lib').listSync(recursive: true)) {
    if (entity is! File || !entity.path.endsWith('.dart')) continue;
    final path = _normalizePath(entity.path);
    if (path.endsWith('.g.dart') ||
        path.endsWith('.freezed.dart') ||
        path.startsWith('lib/generated/') ||
        path.startsWith('lib/l10n/')) {
      continue;
    }
    result[path] = entity.readAsStringSync();
  }
  return result;
}

List<String> _findMatches(
  Map<String, String> sources,
  RegExp pattern, {
  bool checkLiterals = true,
}) {
  final hits = <String>[];
  for (final entry in sources.entries) {
    final masked = maskDartSource(entry.value);
    if (pattern.hasMatch(masked.code)) {
      hits.add('${entry.key} (code)');
      continue;
    }
    if (checkLiterals) {
      for (final literal in masked.literals) {
        if (pattern.hasMatch(literal.text)) {
          hits.add('${entry.key}:${literal.line} (literal)');
          break;
        }
      }
    }
  }
  return hits..sort();
}

Set<String> _filesMatchingCode(Map<String, String> sources, RegExp pattern) {
  final files = <String>{};
  for (final entry in sources.entries) {
    if (pattern.hasMatch(maskDartSource(entry.value).code)) {
      files.add(entry.key);
    }
  }
  return files;
}

List<String> _extractBalancedCalls(String code, RegExp startPattern) {
  final blocks = <String>[];
  for (final match in startPattern.allMatches(code)) {
    final openParen = code.indexOf('(', match.start);
    if (openParen < 0) continue;
    var depth = 0;
    for (var i = openParen; i < code.length; i++) {
      final ch = code[i];
      if (ch == '(') {
        depth++;
      } else if (ch == ')') {
        depth--;
        if (depth == 0) {
          blocks.add(code.substring(match.start, i + 1));
          break;
        }
      }
    }
  }
  return blocks;
}

List<String> _findBottomAdBuilderPlacementViolations(String maskedCode) {
  final violations = <String>[];
  final invocations = RegExp(
    r'\bif\s*\(\s*bottomAdBuilder\s+case\s+final\s+builder\?\s*\)',
  ).allMatches(maskedCode).toList();
  if (invocations.length != 2) {
    violations.add(
      'expected exactly 2 bottomAdBuilder render sites, found ${invocations.length}',
    );
    return violations;
  }
  for (final match in invocations) {
    final start = match.start;
    final precedingWindow = maskedCode.substring(
      (start - 260).clamp(0, start),
      start,
    );
    if (!precedingWindow.contains('_StationDetailScrollToTopButton()')) {
      violations.add(
        'bottomAdBuilder at offset $start must follow _StationDetailScrollToTopButton()',
      );
    }
  }
  return violations;
}

void main() {
  late final Map<String, String> libSources;
  late final Map<String, MaskedDart> maskedLib;

  setUpAll(() {
    libSources = _loadLibSources();
    maskedLib = {
      for (final entry in libSources.entries)
        entry.key: maskDartSource(entry.value),
    };
  });

  group('검사기 자체', () {
    test('주석은 무시하고 실제 전면 광고 SDK 코드와 문자열은 잡는다', () {
      const clean = '''
// InterstitialAd 주석은 무시한다.
/* AppOpenAd 블록 주석 */
final a = 1;
''';
      const badCode = 'final ad = InterstitialAd.load();';
      const badLiteral = "final id = 'google_mobile_ads';";
      expect(
        _findMatches({'lib/a.dart': clean}, _forbiddenAdSdkCodePattern),
        isEmpty,
      );
      expect(
        _findMatches({'lib/a.dart': badCode}, _forbiddenAdSdkCodePattern),
        ['lib/a.dart (code)'],
      );
      expect(
        _findMatches({'lib/a.dart': badLiteral}, _forbiddenAdSdkCodePattern),
        ['lib/a.dart:1 (literal)'],
      );
    });

    test('AdBannerSlot에 child가 붙거나 bottomAdBuilder가 목록 중간에 오면 잡는다', () {
      const slotWithChild = "AdBannerSlot(slotKey: Key('x'), child: Text('a'))";
      final slots = _extractBalancedCalls(
        slotWithChild,
        RegExp(r'\bAdBannerSlot\('),
      );
      expect(slots.single, contains('child:'));

      const midList = '''
final children = [
  if (bottomAdBuilder case final builder?) ...[builder(context)],
  const _StationDetailScrollToTopButton(),
];
''';
      expect(
        _findBottomAdBuilderPlacementViolations(maskDartSource(midList).code),
        isNotEmpty,
      );
    });

    test('광고 제거·IAP 심볼을 코드와 문자열에서 모두 잡는다', () {
      const bad = 'final bool adFree = false;';
      const clean = 'final angle = lerpAngleRadians(0.1, 0.2, 0.5);';
      expect(
        _findMatches({'lib/a.dart': bad}, _forbiddenAdRemovalOrIapPattern),
        ['lib/a.dart (code)'],
      );
      expect(
        _findMatches({'lib/a.dart': clean}, _forbiddenAdRemovalOrIapPattern),
        isEmpty,
      );
    });
  });

  test('AdPlacement와 AdEventType은 허용된 닫힌 집합으로 고정한다', () {
    expect(AdPlacement.values, [
      AdPlacement.routeResultBottom,
      AdPlacement.stationDetailBottom,
    ]);
    expect(AdPlacement.values.map((p) => p.id), [
      'route-result-bottom',
      'station-detail-bottom',
    ]);
    expect(AdEventType.values.map((e) => e.wireValue), ['IMPRESSION', 'CLICK']);
  });

  test('features/ads 디렉터리에는 배너/저장소/슬롯 세 파일만 존재한다', () {
    final files = Directory('lib/features/ads')
        .listSync(recursive: true)
        .whereType<File>()
        .where((file) => file.path.endsWith('.dart'))
        .map((file) => _normalizePath(file.path))
        .toSet();
    expect(files, _allowedAdsFeatureFiles);
  });

  test('전면 광고·앱 오픈·보상형·제3자 광고 SDK와 추적 선언이 없다', () {
    expect(
      _findMatches(libSources, _forbiddenAdSdkCodePattern),
      isEmpty,
      reason: '전면 광고 및 제3자 광고 SDK 사용은 금지된다.',
    );

    final platformFiles = <String>[
      'pubspec.yaml',
      'pubspec.lock',
      'android/app/src/main/AndroidManifest.xml',
      'android/app/build.gradle.kts',
      'ios/Runner/Info.plist',
    ];
    final platformHits = <String>[];
    for (final path in platformFiles) {
      final file = File(path);
      expect(file.existsSync(), isTrue, reason: 'Missing $path');
      final content = file.readAsStringSync();
      if (_forbiddenAdSdkManifestOrPubPattern.hasMatch(content) ||
          _forbiddenAdRemovalOrIapPattern.hasMatch(content)) {
        platformHits.add(path);
      }
    }
    expect(
      platformHits,
      isEmpty,
      reason: '패키지·매니페스트에 제3자 광고 SDK, AD_ID, 추적, IAP 선언이 있으면 안 된다.',
    );
  });

  test('ActiveAdBanner는 외부 브라우저 열기만 사용하고 허용된 API 경로만 호출한다', () {
    final repoCode = maskedLib['lib/features/ads/ad_repository.dart']!.code;
    final repoLiterals = maskedLib['lib/features/ads/ad_repository.dart']!
        .literals
        .map((l) => l.text)
        .toList();
    expect(repoLiterals, contains('/api/ads/active?placement='));
    expect(repoLiterals, contains('/api/ads/events'));
    expect(repoCode, isNot(contains('webview')));

    final bannerCode =
        maskedLib['lib/features/ads/active_ad_banner.dart']!.code;
    expect(bannerCode, contains('LaunchMode.externalApplication'));
    expect(bannerCode, isNot(contains('LaunchMode.inAppWebView')));
    expect(bannerCode, isNot(contains('LaunchMode.inAppBrowserView')));
    expect(bannerCode, isNot(contains('showDialog')));
    expect(bannerCode, isNot(contains('showGeneralDialog')));
    expect(bannerCode, isNot(contains('showModalBottomSheet')));
    expect(bannerCode, isNot(contains('OverlayEntry')));
  });

  test('광고 위젯·배치·저장소는 허용된 파일과 조회 흐름 밖에서만 쓴다', () {
    expect(
      _filesMatchingCode(
        libSources,
        RegExp(r'\b(?:ActiveAdBanner|AdPlacement)\b'),
      ),
      _allowedActiveAdAndPlacementFiles,
    );
    expect(
      _filesMatchingCode(libSources, RegExp(r'\bAdBannerSlot\b')),
      _allowedAdBannerSlotFiles,
    );
    expect(
      _filesMatchingCode(libSources, RegExp(r'\bAdRepository\b')),
      _allowedAdRepositoryFiles,
    );
    expect(
      _filesMatchingCode(libSources, RegExp(r'\bbottomAdBuilder\b')),
      _allowedBottomAdBuilderFiles,
    );

    final lookupViolations = <String>[];
    for (final entry in maskedLib.entries) {
      if (_allowedLookupFlowPrefixes.any(entry.key.startsWith)) {
        if (_adSurfaceSymbolPattern.hasMatch(entry.value.code)) {
          lookupViolations.add(entry.key);
        }
      }
    }
    expect(
      lookupViolations,
      isEmpty,
      reason: '경로/열차/검색/설정 등 조회·관리 흐름 파일에는 광고 심볼을 넣을 수 없다.',
    );

    // 앱 조합 진입점 3곳은 stationDetailBottom만 바인딩한다.
    for (final path in [
      'lib/main.dart',
      'lib/app/home_screen.dart',
      'lib/app/network_map_screen.dart',
    ]) {
      final placementUsages = RegExp(
        r'AdPlacement\.(\w+)',
      ).allMatches(maskedLib[path]!.code).map((m) => m.group(1)).toSet();
      expect(placementUsages, {'stationDetailBottom'}, reason: path);
    }
  });

  test('역 상세 광고는 본문 최하단에만 붙고 검색 화면·다이얼로그 중간에 끼어들지 않는다', () {
    final stationDetailBody =
        maskedLib['lib/features/stations/presentation/station_detail_body.dart']!
            .code;
    expect(_findBottomAdBuilderPlacementViolations(stationDetailBody), isEmpty);

    // 역 검색 화면은 자체 목록에 광고를 렌더링하지 않고 시트 열기에만 전달한다.
    final stationSearchCode =
        maskedLib['lib/features/stations/presentation/station_search_screen.dart']!
            .code;
    expect(
      RegExp(r'bottomAdBuilder\s*\(').hasMatch(stationSearchCode),
      isFalse,
    );
    expect(
      stationSearchCode,
      contains('bottomAdBuilder: widget.bottomAdBuilder'),
    );

    // showDialog / showGeneralDialog / showModalBottomSheet / OverlayEntry 내부 광고 금지.
    // 유일한 예외는 사용자가 여는 우측 메뉴 패널(network_map_screen.dart)의 미연동
    // AdBannerSlot(child 없음, release에서 collapse)이다.
    final modalViolations = <String>[];
    for (final entry in maskedLib.entries) {
      final calls = _extractBalancedCalls(
        entry.value.code,
        _modalOrOverlayCallPattern,
      );
      for (final call in calls) {
        if (!_adWidgetInModalPattern.hasMatch(call)) continue;
        final modalSlotCalls = _extractBalancedCalls(
          call,
          RegExp(r'\bAdBannerSlot\('),
        );
        final isAllowedMenuPlaceholder =
            entry.key == 'lib/app/network_map_screen.dart' &&
            call.startsWith('showGeneralDialog') &&
            call.contains('NetworkMapMenuPanel(') &&
            !call.contains('ActiveAdBanner') &&
            !call.contains('AdPlacement') &&
            !call.contains('AdRepository') &&
            !call.contains('NetworkMapBottomAdBanner') &&
            modalSlotCalls.length == 1 &&
            !modalSlotCalls.single.contains('child:');
        if (!isAllowedMenuPlaceholder) {
          modalViolations.add(entry.key);
        }
      }
    }
    expect(
      modalViolations,
      isEmpty,
      reason: '다이얼로그·바텀시트·오버레이 내부에는 광고를 삽입할 수 없다.',
    );
  });

  test('노선도 미연동 AdBannerSlot은 조회 중 숨겨지고 release에서 collapse한다', () {
    final adSlotCode = maskedLib['lib/features/ads/ad_slot.dart']!.code;
    expect(
      adSlotCode,
      contains('bool get collapses => child == null && kReleaseMode;'),
    );
    expect(adSlotCode, contains('if (collapses) {'));
    expect(adSlotCode, contains('return const SizedBox.shrink();'));

    final networkMapCode = maskedLib['lib/app/network_map_screen.dart']!.code;
    final slotCalls = _extractBalancedCalls(
      networkMapCode,
      RegExp(r'\bAdBannerSlot\('),
    );
    expect(slotCalls, hasLength(2));
    for (final call in slotCalls) {
      expect(
        call,
        isNot(contains('child:')),
        reason: '노선도 고정 슬롯은 미연동 placeholder로 남아 release에서 접혀야 한다.',
      );
    }
    expect(
      networkMapCode,
      contains('bottomNavigationBar: _searchMode || _nearbyPanelVisible'),
    );
  });

  test('현재 저장소에는 광고 제거 상품·결제·구독 코드가 없다', () {
    expect(
      _findMatches(libSources, _forbiddenAdRemovalOrIapPattern),
      isEmpty,
      reason:
          '광고 제거 상품이 새로 추가되면 이 가드를 삭제하지 말고 '
          '모든 슬롯의 실제 제거 동작(미렌더링·미조회·이벤트 미전송)을 검증하는 테스트로 전환한다.',
    );
  });

  test('스토어 개인정보 인벤토리의 광고 선언이 자체 서빙·비개인화·무추적과 일치한다', () {
    final inventory =
        jsonDecode(
              File('release/store-privacy-inventory.json').readAsStringSync(),
            )
            as Map<String, Object?>;
    final advertising = inventory['advertising']! as Map<String, Object?>;
    expect(advertising['included'], isTrue);
    expect(advertising['servingModel'], 'first-party-self-served');
    expect(advertising['personalized'], isFalse);
    expect(advertising['adId'], isFalse);
    expect(advertising['thirdPartyAdSdk'], isFalse);
    expect(advertising['tracking'], isFalse);
    expect(advertising['collectedDataTypeIds'], isEmpty);
  });
}
