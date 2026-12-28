import 'package:easysubway_mobile/accessible_design.dart';
import 'package:easysubway_mobile/core/external/kakao_map_launcher.dart';
import 'package:easysubway_mobile/core/l10n/l10n.dart';
import 'package:easysubway_mobile/core/ui/word_joiner_text.dart';
import 'package:easysubway_mobile/features/stations/application/station_detail_controller.dart';
import 'package:easysubway_mobile/features/stations/domain/station_line.dart';
import 'package:easysubway_mobile/features/stations/domain/station_models.dart';
import 'package:easysubway_mobile/features/stations/presentation/station_detail_body.dart';
import 'package:easysubway_mobile/features/stations/presentation/station_layout_summary.dart';
import 'package:flutter/material.dart';
import 'package:flutter/rendering.dart';
import 'package:flutter_test/flutter_test.dart';

import '../../../support/korean_test_font.dart';

const _jeongjaStation = StationDetail(
  id: 'station-jeongja',
  nameKo: '정자',
  nameEn: 'Jeongja',
  region: '수도권',
  dataQualityLevel: 'LEVEL_1',
  lastVerifiedAt: '2026-12-28',
  lines: [
    StationSearchLine(
      id: 'seoul-sinbundang',
      name: '신분당선',
      color: '#D4003B',
      stationCode: 'D12',
      platformInfo: StationPlatformInfo(
        platformType: '상대식',
        unloadDoor: 'RIGHT',
        toiletGate: 'BOTH',
        oppositeCrossing: 'N',
      ),
    ),
  ],
);

const _exit1 = StationExitInfo(
  id: 'exit-jeongja-1',
  stationId: 'station-jeongja',
  exitNumber: '1',
  name: '1번 출구',
  description: '정자역 방면',
  hasElevatorConnection: true,
  hasStairOnlyPath: StairOnlyPathStatus.absent,
  dataConfidence: 'HIGH',
);

const _jeongjaLocationDescription =
    '(B1) 6번, 7번 출입구 사이 (B2) 수인분당선 정자역 방향 환승통로 표 내는 곳 앞 (B3) E/V #5호기 옆';

const _toiletLocationDescription =
    '(1F) 개집표구 진입 후 오이도, 인천 방향 에스컬레이터 근처 양재시민의숲역 방면';

const _facilities = [
  StationFacilityInfo(
    id: 'cc-1',
    stationId: 'station-jeongja',
    exitId: '',
    type: 'CUSTOMER_CENTER',
    name: '고객안내센터',
    floorFrom: 'B1',
    floorTo: 'B1',
    description: '대합실 중앙',
    status: 'NORMAL',
    dataConfidence: 'HIGH',
    lastUpdatedAt: '2026-12-28',
  ),
  StationFacilityInfo(
    id: 'ev-broken',
    stationId: 'station-jeongja',
    exitId: 'exit-jeongja-1',
    type: 'ELEVATOR',
    name: '정자역 방면 엘리베이터 3호기',
    floorFrom: 'B1',
    floorTo: '1F',
    description: _jeongjaLocationDescription,
    status: 'BROKEN',
    dataConfidence: 'HIGH',
    lastUpdatedAt: '2026-12-28',
  ),
  StationFacilityInfo(
    id: 'parking-unknown',
    stationId: 'station-jeongja',
    exitId: '',
    type: 'PARKING',
    name: '환승주차장',
    floorFrom: '1F',
    floorTo: '1F',
    description: '2번 출구 앞',
    status: 'UNKNOWN',
    dataConfidence: 'HIGH',
    lastUpdatedAt: '2026-12-28',
  ),
  StationFacilityInfo(
    id: 'bike-construction',
    stationId: 'station-jeongja',
    exitId: '',
    type: 'BICYCLE',
    name: '자전거보관소',
    floorFrom: '1F',
    floorTo: '1F',
    description: '3번 출구 앞',
    status: 'UNDER_CONSTRUCTION',
    dataConfidence: 'HIGH',
    lastUpdatedAt: '2026-12-28',
  ),
  StationFacilityInfo(
    id: 'acc-toilet-1',
    stationId: 'station-jeongja',
    exitId: '',
    type: 'ACCESSIBLE_TOILET',
    name: '장애인 화장실',
    floorFrom: 'B1',
    floorTo: 'B1',
    description: _toiletLocationDescription,
    status: 'NORMAL',
    dataConfidence: 'HIGH',
    lastUpdatedAt: '2026-12-28',
  ),
  StationFacilityInfo(
    id: 'nursing-broken',
    stationId: 'station-jeongja',
    exitId: '',
    type: 'NURSING_ROOM',
    name: '수유실',
    floorFrom: 'B1',
    floorTo: 'B1',
    description: '고객안내센터 옆',
    status: 'BROKEN',
    dataConfidence: 'HIGH',
    lastUpdatedAt: '2026-12-28',
  ),
  StationFacilityInfo(
    id: 'charger-unknown',
    stationId: 'station-jeongja',
    exitId: '',
    type: 'WHEELCHAIR_CHARGER',
    name: '전동휠체어 충전기',
    floorFrom: 'B1',
    floorTo: 'B1',
    description: '(B1) 고객안내센터 옆 수인분당선 정자역 방향 대합실',
    status: 'UNKNOWN',
    dataConfidence: 'HIGH',
    lastUpdatedAt: '2026-12-28',
  ),
  StationFacilityInfo(
    id: 'lift-jeongja-3',
    stationId: 'station-jeongja',
    exitId: 'exit-jeongja-1',
    type: 'WHEELCHAIR_LIFT',
    name: '휠체어 리프트 1호기',
    floorFrom: 'B1',
    floorTo: '1F',
    description: _jeongjaLocationDescription,
    status: 'NORMAL',
    dataConfidence: 'HIGH',
    lastUpdatedAt: '2026-12-28',
  ),
];

List<String> _renderedVisualLines(RenderParagraph paragraph) {
  final raw = paragraph.text.toPlainText();
  final linesByTop = <int, StringBuffer>{};
  for (var i = 0; i < raw.length; i++) {
    final ch = raw[i];
    if (ch == '\u2060' || ch == '\n') {
      continue;
    }
    final boxes = paragraph.getBoxesForSelection(
      TextSelection(baseOffset: i, extentOffset: i + 1),
    );
    if (boxes.isEmpty) {
      continue;
    }
    final lineKey = boxes.first.top.round();
    (linesByTop[lineKey] ??= StringBuffer()).write(ch);
  }
  final sortedTops = linesByTop.keys.toList()..sort();
  return [
    for (final top in sortedTops)
      if (linesByTop[top]!.toString().trim().isNotEmpty)
        linesByTop[top]!.toString().trim(),
  ];
}

Future<void> _pumpStationDetail(
  WidgetTester tester, {
  required double logicalWidth,
  double textScale = 1.0,
}) async {
  tester.view.physicalSize = Size(logicalWidth, 2200);
  tester.view.devicePixelRatio = 1.0;
  addTearDown(tester.view.reset);

  await tester.pumpWidget(
    MaterialApp(
      key: ValueKey('facility-wordwrap-$logicalWidth-$textScale'),
      locale: const Locale('ko'),
      supportedLocales: AppLocalizations.supportedLocales,
      localizationsDelegates: AppLocalizations.localizationsDelegates,
      theme: ThemeData(
        useMaterial3: true,
        fontFamily: koreanTestFontFamily,
        extensions: const [EasySubwayPalette.light],
      ),
      builder: (context, child) => MediaQuery(
        data: MediaQuery.of(
          context,
        ).copyWith(textScaler: TextScaler.linear(textScale)),
        child: child!,
      ),
      home: Scaffold(
        body: StationDetailBody(
          showRealtimeSection: false,
          state: const StationDetailState(
            status: StationDetailStatus.success,
            detail: _jeongjaStation,
            exits: [_exit1],
            facilities: _facilities,
          ),
          onRetryRealtime: () {},
          onOpenFacilityReport: (_) async {},
          mapLauncher: const UrlLauncherKakaoMapLauncher(),
        ),
      ),
    ),
  );
  await tester.pumpAndSettle();
}

RenderParagraph _findParagraphIn(
  WidgetTester tester,
  Finder scope,
  String expectedPlainText,
) {
  final texts = tester.widgetList<Text>(
    find.descendant(of: scope, matching: find.byType(Text)),
  );
  for (final widget in texts) {
    final plain = (widget.data ?? '').replaceAll('\u2060', '');
    if (plain == expectedPlainText) {
      final element = find
          .descendant(of: scope, matching: find.byWidget(widget))
          .evaluate()
          .first;
      final renderObject = element.renderObject;
      if (renderObject is RenderParagraph) {
        return renderObject;
      }
      final richText = find
          .descendant(
            of: find.byWidget(widget),
            matching: find.byType(RichText),
          )
          .evaluate()
          .first;
      return richText.renderObject! as RenderParagraph;
    }
  }
  fail('Could not find Text with plain content "$expectedPlainText"');
}

void main() {
  setUpAll(() async {
    TestWidgetsFlutterBinding.ensureInitialized();
    await loadKoreanTestFont();
  });

  testWidgets('교통약자정보 위치 설명은 좁은 너비에서도 방향·에스컬레이터·역명 어절 중간에서 줄바꿈되지 않는다', (
    tester,
  ) async {
    for (final width in const [320.0, 340.0, 360.0, 375.0, 390.0, 412.0]) {
      await _pumpStationDetail(tester, logicalWidth: width);

      final liftRow = find.byKey(const Key('stationAccessibilityItem-휠체어 리프트'));
      final liftParagraph = _findParagraphIn(
        tester,
        liftRow,
        _jeongjaLocationDescription,
      );
      final liftLines = _renderedVisualLines(liftParagraph);
      expect(
        liftLines.length,
        greaterThanOrEqualTo(2),
        reason: 'width=$width should wrap the long location description',
      );
      expect(
        liftLines.join(' '),
        _jeongjaLocationDescription,
        reason: 'width=$width broke a word: ${liftLines.join(' / ')}',
      );
      expect(
        liftLines.any((line) => line.contains('방향')),
        isTrue,
        reason: 'width=$width split "방향": ${liftLines.join(' / ')}',
      );

      final toiletRow = find.byKey(
        const Key('stationAccessibilityItem-장애인 화장실'),
      );
      final toiletParagraph = _findParagraphIn(
        tester,
        toiletRow,
        _toiletLocationDescription,
      );
      final toiletLines = _renderedVisualLines(toiletParagraph);
      expect(
        toiletLines.join(' '),
        _toiletLocationDescription,
        reason: 'width=$width broke a word: ${toiletLines.join(' / ')}',
      );
      expect(
        toiletLines.any((line) => line.contains('에스컬레이터')),
        isTrue,
        reason: 'width=$width split "에스컬레이터": ${toiletLines.join(' / ')}',
      );
      expect(
        toiletLines.any((line) => line.contains('양재시민의숲역')),
        isTrue,
        reason: 'width=$width split "양재시민의숲역": ${toiletLines.join(' / ')}',
      );
    }
  });

  testWidgets('시설정보 태그·편의시설·교통약자정보 라벨과 역 안 이동 카드도 340px 1.25x에서 어절을 지킨다', (
    tester,
  ) async {
    await _pumpStationDetail(tester, logicalWidth: 340.0, textScale: 1.25);

    final infoSection = find.byKey(const Key('stationInfoSection'));
    for (final tagText in const [
      '승강장 양쪽',
      '내리는 문 오른쪽',
      '화장실 개찰구 안/밖',
      '반대편 이동 불가능',
    ]) {
      final paragraph = _findParagraphIn(tester, infoSection, tagText);
      final lines = _renderedVisualLines(paragraph);
      expect(
        lines.join(' '),
        tagText,
        reason: 'Mid-word break in tag "$tagText": ${lines.join(' / ')}',
      );
    }

    final accSection = find.byKey(const Key('stationAccessibilitySection'));
    for (final labelText in const ['장애인 화장실', '휠체어 충전', '휠체어 리프트']) {
      final paragraph = _findParagraphIn(tester, accSection, labelText);
      final lines = _renderedVisualLines(paragraph);
      expect(
        lines.join(' '),
        labelText,
        reason: 'Mid-word break in label "$labelText": ${lines.join(' / ')}',
      );
    }

    final layoutSummary = find.byType(StationLayoutSummary);
    for (final stepText in const ['1번 출구', '휠체어 리프트', '장애인 화장실']) {
      final paragraph = _findParagraphIn(tester, layoutSummary, stepText);
      final lines = _renderedVisualLines(paragraph);
      expect(
        lines.join(' '),
        stepText,
        reason: 'Mid-word break in layout "$stepText": ${lines.join(' / ')}',
      );
    }

    // 한 단어 상태는 원문을 유지하고 2어절 상태만 WORD JOINER로 보호한다.
    expect(find.text('고장'), findsNWidgets(2));
    expect(find.text(keepWordsWholeIfSpaced('공사 중')), findsOneWidget);

    // 최신 main 정적 시설 UI에는 상세 시트·비참조 라벨 행·고장 제보 버튼·슬롭 문구가 없다.
    expect(find.byKey(const Key('stationFacilityDetailSheet')), findsNothing);
    for (final forbidden in const [
      '운행 상태',
      '층수',
      '연결 출구',
      '고장 제보',
      '가기 전에 확인해 주세요',
      '이용할 수 없어요',
    ]) {
      expect(find.textContaining(forbidden), findsNothing, reason: forbidden);
      expect(
        find.textContaining(keepWordsWholeIfSpaced(forbidden)),
        findsNothing,
        reason: forbidden,
      );
    }

    // 미확인(UNKNOWN) 시설인 환승주차장에는 상태 문구가 붙지 않는다.
    final parkingItem = find.byKey(
      const Key('stationFacilitySummaryItem-환승주차장'),
    );
    expect(
      tester.widgetList<Text>(
        find.descendant(of: parkingItem, matching: find.byType(Text)),
      ),
      hasLength(1),
    );
  });
}
