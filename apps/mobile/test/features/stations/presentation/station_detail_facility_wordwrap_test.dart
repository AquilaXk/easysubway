import 'package:easysubway_mobile/accessible_design.dart';
import 'package:easysubway_mobile/core/external/kakao_map_launcher.dart';
import 'package:easysubway_mobile/core/l10n/l10n.dart';
import 'package:easysubway_mobile/core/ui/word_joiner_text.dart';
import 'package:easysubway_mobile/features/stations/application/station_detail_controller.dart';
import 'package:easysubway_mobile/features/stations/domain/station_line.dart';
import 'package:easysubway_mobile/features/stations/domain/station_models.dart';
import 'package:easysubway_mobile/features/stations/presentation/station_detail_body.dart';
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

const _facilities = [
  StationFacilityInfo(
    id: 'ev-broken',
    stationId: 'station-jeongja',
    exitId: 'exit-jeongja-1',
    type: 'ELEVATOR',
    name: '정자역 방면 엘리베이터 3호기',
    floorFrom: 'B1',
    floorTo: '1F',
    description: '(B1) 6번, 7번 출입구 사이',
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
    id: 'lift-jeongja-3',
    stationId: 'station-jeongja',
    exitId: 'exit-jeongja-1',
    type: 'WHEELCHAIR_LIFT',
    name: '휠체어 리프트 1호기',
    floorFrom: 'B1',
    floorTo: '1F',
    description: '1번 출구 계단',
    status: 'NORMAL',
    dataConfidence: 'HIGH',
    lastUpdatedAt: '2026-12-28',
  ),
  StationFacilityInfo(
    id: 'tourist-1',
    stationId: 'station-jeongja',
    exitId: '',
    type: 'TOURIST_CENTER',
    name: '관광안내소',
    floorFrom: 'B1',
    floorTo: 'B1',
    description: '대합실',
    status: 'NORMAL',
    dataConfidence: 'HIGH',
    lastUpdatedAt: '2026-12-28',
  ),
  StationFacilityInfo(
    id: 'train-1',
    stationId: 'station-jeongja',
    exitId: '',
    type: 'TRAIN_OFFICE',
    name: '기차표예매소',
    floorFrom: 'B1',
    floorTo: 'B1',
    description: '대합실',
    status: 'NORMAL',
    dataConfidence: 'HIGH',
    lastUpdatedAt: '2026-12-28',
  ),
  StationFacilityInfo(
    id: 'meeting-1',
    stationId: 'station-jeongja',
    exitId: '',
    type: 'MEETING_POINT',
    name: '만남의장소',
    floorFrom: 'B1',
    floorTo: 'B1',
    description: '대합실 중앙',
    status: 'NORMAL',
    dataConfidence: 'HIGH',
    lastUpdatedAt: '2026-12-28',
  ),
];

const _expectedSummaryPlain =
    '엘리베이터 고장, 환승주차장, 자전거보관소 점검 중, 고객안내센터, 휠체어, 관광안내소, 기차표예매소, 만남의장소';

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
    final raw = widget.data ?? widget.textSpan?.toPlainText() ?? '';
    final plain = raw.replaceAll('\u2060', '');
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

  testWidgets('설치 시설 쉼표 나열 목록은 좁은 너비에서도 어절 중간에서 줄바꿈되지 않는다', (tester) async {
    for (final width in const [320.0, 340.0, 360.0, 375.0, 390.0, 412.0]) {
      await _pumpStationDetail(tester, logicalWidth: width);

      final infoSection = find.byKey(const Key('stationInfoSection'));
      final summaryParagraph = _findParagraphIn(
        tester,
        infoSection,
        _expectedSummaryPlain,
      );
      final lines = _renderedVisualLines(summaryParagraph);
      expect(
        lines.length,
        greaterThanOrEqualTo(2),
        reason: 'width=$width should wrap the facility list',
      );
      expect(
        lines.join(' '),
        _expectedSummaryPlain,
        reason: 'width=$width broke a word: ${lines.join(' / ')}',
      );
      for (final word in const [
        '엘리베이터',
        '환승주차장',
        '자전거보관소',
        '고객안내센터',
        '관광안내소',
        '기차표예매소',
        '만남의장소',
      ]) {
        expect(
          lines.any((line) => line.contains(word)),
          isTrue,
          reason: 'width=$width split "$word": ${lines.join(' / ')}',
        );
      }
    }
  });

  testWidgets('시설정보 태그와 쉼표 나열 목록은 340px 1.25x에서 어절을 지키고 비참조 섹션·문구가 없다', (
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

    final summaryParagraph = _findParagraphIn(
      tester,
      infoSection,
      _expectedSummaryPlain,
    );
    final summaryLines = _renderedVisualLines(summaryParagraph);
    expect(
      summaryLines.join(' '),
      _expectedSummaryPlain,
      reason: 'Mid-word break in summary: ${summaryLines.join(' / ')}',
    );

    // 참조 구조에 없는 섹션·상세 시트·라벨 행·슬롭·구 "공사 중" 문구가 없다.
    expect(find.byKey(const Key('stationFacilityDetailSheet')), findsNothing);
    expect(find.byKey(const Key('stationAccessibilitySection')), findsNothing);
    for (final forbidden in const [
      '편의시설',
      '교통약자정보',
      '역 안 이동',
      '공사 중',
      '운행 상태',
      '층수',
      '연결 출구',
      '고장 제보',
      '가기 전에 확인해 주세요',
      '이용할 수 없어요',
      '없음',
    ]) {
      expect(find.textContaining(forbidden), findsNothing, reason: forbidden);
      expect(
        find.textContaining(keepWordsWholeIfSpaced(forbidden)),
        findsNothing,
        reason: forbidden,
      );
    }
  });
}
