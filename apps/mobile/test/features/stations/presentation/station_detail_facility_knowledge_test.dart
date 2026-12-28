import 'package:easysubway_mobile/core/external/kakao_map_launcher.dart';
import 'package:easysubway_mobile/core/ui/word_joiner_text.dart';
import 'package:easysubway_mobile/core/ui/app_svg_icon.dart';
import 'package:easysubway_mobile/features/stations/application/station_detail_controller.dart';
import 'package:easysubway_mobile/features/stations/domain/station_line.dart';
import 'package:easysubway_mobile/features/stations/domain/station_models.dart';
import 'package:easysubway_mobile/features/stations/presentation/station_detail_body.dart';
import 'package:flutter/material.dart';
import 'package:flutter/rendering.dart';
import 'package:flutter_test/flutter_test.dart';

const _geumnamno = StationDetail(
  id: 'station-geumnamno-4ga',
  nameKo: '금남로4가',
  nameEn: 'Geumnamno 4-ga',
  region: '광주권',
  dataQualityLevel: 'LEVEL_1',
  lastVerifiedAt: '2026-09-09',
  lines: [
    StationSearchLine(
      id: 'gwangju-1',
      name: '광주 1호선',
      color: '#009088',
      stationCode: '105',
    ),
  ],
);

StationFacilityInfo _installed(String type, String name) {
  return StationFacilityInfo(
    id: 'facility-geumnamno-$type',
    stationId: _geumnamno.id,
    exitId: '',
    type: type,
    name: name,
    floorFrom: '',
    floorTo: '',
    description: '',
    status: 'UNKNOWN',
    dataConfidence: 'HIGH',
    lastUpdatedAt: '2026-09-09',
  );
}

StationDetail _withAbsences(Set<String> absentTypes, {String nameSub = ''}) {
  return StationDetail(
    id: _geumnamno.id,
    nameKo: _geumnamno.nameKo,
    nameEn: _geumnamno.nameEn,
    nameSub: nameSub,
    region: _geumnamno.region,
    dataQualityLevel: _geumnamno.dataQualityLevel,
    lastVerifiedAt: _geumnamno.lastVerifiedAt,
    lines: _geumnamno.lines,
    confirmedAbsentFacilityTypes: absentTypes,
  );
}

final _geumnamnoFacilities = [
  _installed('ELEVATOR', '금남로4가역 엘리베이터 설치 정보'),
  _installed('BICYCLE', '금남로4가역 자전거 보관대'),
];

const _uncoveredLabels = ['물품보관소'];

const _summaryLabelsInOrder = [
  '고객안내센터',
  '엘리베이터',
  '환승주차장',
  '자전거보관소',
  '휠체어 리프트',
  '만남의장소',
  '문화공간',
  '민원발급기',
];

const _accessibilityLabelsInOrder = ['장애인 화장실', '수유시설', '휠체어 충전', '휠체어 리프트'];

Finder get _summary => find.byKey(const Key('stationFacilitySummary'));

Finder _summaryItem(String label) =>
    find.byKey(Key('stationFacilitySummaryItem-$label'));

Finder _accessibilityItem(String label) =>
    find.byKey(Key('stationAccessibilityItem-$label'));

List<String> _labelsInLayoutOrder(
  WidgetTester tester,
  List<String> candidates,
  Finder Function(String label) itemOf,
) {
  final labels = [
    for (final label in candidates)
      if (itemOf(label).evaluate().isNotEmpty) label,
  ];
  labels.sort((a, b) {
    final rectA = tester.getRect(itemOf(a));
    final rectB = tester.getRect(itemOf(b));
    final byTop = rectA.top.compareTo(rectB.top);
    return byTop != 0 ? byTop : rectA.left.compareTo(rectB.left);
  });
  return labels;
}

List<String> _accessibilityLabels(WidgetTester tester) => _labelsInLayoutOrder(
  tester,
  _accessibilityLabelsInOrder,
  _accessibilityItem,
);

List<String> _summaryLabels(WidgetTester tester) =>
    _labelsInLayoutOrder(tester, _summaryLabelsInOrder, _summaryItem);

Future<void> _pumpDetail(
  WidgetTester tester, {
  StationDetail detail = _geumnamno,
  List<StationFacilityInfo>? facilities,
  List<StationExitInfo> exits = const [],
  Size size = const Size(800, 2600),
  double textScale = 1.0,
}) async {
  tester.view.physicalSize = size;
  tester.view.devicePixelRatio = 1.0;
  addTearDown(tester.view.resetPhysicalSize);
  addTearDown(tester.view.resetDevicePixelRatio);

  await tester.pumpWidget(
    MaterialApp(
      key: UniqueKey(),
      home: Builder(
        builder: (context) => MediaQuery(
          data: MediaQuery.of(
            context,
          ).copyWith(textScaler: TextScaler.linear(textScale)),
          child: Scaffold(
            body: StationDetailBody(
              state: StationDetailState(
                status: StationDetailStatus.success,
                detail: detail,
                exits: exits,
                facilities: facilities ?? _geumnamnoFacilities,
              ),
              onRetryRealtime: () {},
              onOpenFacilityReport: (_) async {},
              mapLauncher: const UrlLauncherKakaoMapLauncher(),
            ),
          ),
        ),
      ),
    ),
  );
  await tester.pumpAndSettle();
}

void main() {
  testWidgets('설치 시설을 편의시설 묶음과 아이콘 항목으로 그리고 원천에 없는 유형은 없음 문구를 넣지 않는다', (
    tester,
  ) async {
    await _pumpDetail(tester);

    expect(find.text('시설정보'), findsNothing);
    expect(find.text('편의시설'), findsOneWidget);
    expect(_summaryLabels(tester), ['엘리베이터', '자전거보관소']);
    expect(find.text('교통약자정보'), findsNothing);
    expect(
      find.descendant(
        of: _summaryItem('엘리베이터'),
        matching: find.byType(AppSvgIcon),
      ),
      findsOneWidget,
    );
    expect(find.text('-'), findsNothing);
    for (final label in _uncoveredLabels) {
      expect(_summaryItem(label), findsNothing);
      expect(find.textContaining('없음'), findsNothing, reason: label);
    }
  });

  testWidgets('원천이 미설치를 확인한 유형은 묶음에서 빠진다', (tester) async {
    await _pumpDetail(tester, detail: _withAbsences(const {'WHEELCHAIR_LIFT'}));

    expect(_summaryLabels(tester), ['엘리베이터', '자전거보관소']);
    expect(_summaryItem('휠체어 리프트'), findsNothing);
    expect(find.text('편의시설'), findsOneWidget);
    expect(find.textContaining('없음'), findsNothing);
  });

  testWidgets('시설 요약 항목은 정적 목록이며 탭 동작과 상세 시트 진입이 없다', (tester) async {
    await _pumpDetail(
      tester,
      detail: _withAbsences(const {'WHEELCHAIR_LIFT'}),
      facilities: [
        const StationFacilityInfo(
          id: 'facility-geumnamno-ELEVATOR',
          stationId: 'station-geumnamno-4ga',
          exitId: '',
          type: 'ELEVATOR',
          name: '금남로4가역 엘리베이터 설치 정보',
          floorFrom: 'B1',
          floorTo: '1F',
          description: '1번 출구 앞',
          status: 'UNKNOWN',
          dataConfidence: 'HIGH',
          lastUpdatedAt: '2026-09-09',
        ),
      ],
    );

    final summary = _summaryItem('엘리베이터');
    expect(
      tester
          .getSemantics(summary)
          .getSemanticsData()
          .hasAction(SemanticsAction.tap),
      isFalse,
    );
    expect(
      find.descendant(of: summary, matching: find.byType(InkWell)),
      findsNothing,
    );
    await tester.tap(summary);
    await tester.pumpAndSettle();
    expect(find.byKey(const Key('stationFacilityDetailSheet')), findsNothing);
  });

  testWidgets('설치 기록이 있는 유형은 미설치 증거보다 우선해 묶음에 남는다', (tester) async {
    await _pumpDetail(tester, detail: _withAbsences(const {'ELEVATOR'}));

    expect(_summaryLabels(tester), ['엘리베이터', '자전거보관소']);
  });

  testWidgets('시설 행도 미설치 증거도 없는 유형은 시설정보를 그리지 않는다', (tester) async {
    await _pumpDetail(tester, facilities: const []);

    expect(find.text('시설정보'), findsNothing);
    expect(find.text('편의시설'), findsNothing);
    expect(find.text('교통약자정보'), findsNothing);
    expect(_summary, findsNothing);
    expect(find.text('엘리베이터'), findsNothing);
    expect(find.text('휠체어 리프트'), findsNothing);
  });

  testWidgets('태그가 없으면 시설정보 제목을 빼고 편의시설 묶음만 둔다', (tester) async {
    await _pumpDetail(
      tester,
      facilities: [_installed('BICYCLE', '금남로4가역 자전거 보관대')],
    );

    expect(find.text('시설정보'), findsNothing);
    expect(find.text('편의시설'), findsOneWidget);
    expect(_summaryLabels(tester), ['자전거보관소']);
    expect(find.text('그 밖의 시설'), findsNothing);
  });

  testWidgets('시설 행이 없고 미설치 증거만 있는 역은 시설정보 제목까지 뺀다', (tester) async {
    await _pumpDetail(
      tester,
      detail: _withAbsences(const {'ELEVATOR', 'WHEELCHAIR_LIFT'}),
      facilities: const [],
    );

    expect(find.text('시설정보'), findsNothing);
    expect(find.text('편의시설'), findsNothing);
    expect(find.text('교통약자정보'), findsNothing);
    expect(_summary, findsNothing);
    expect(find.text('엘리베이터'), findsNothing);
    expect(find.text('휠체어 리프트'), findsNothing);
    expect(find.textContaining('없음'), findsNothing);
  });

  testWidgets('설치가 확인된 항목만 묶음에 남고 모두 미설치면 교통약자정보 표를 뺀다', (tester) async {
    await _pumpDetail(
      tester,
      detail: _withAbsences(const {'ELEVATOR', 'WHEELCHAIR_LIFT'}),
      facilities: [
        _installed('BICYCLE', '자전거 보관대'),
        _installed('CUSTOMER_CENTER', '고객 안내 센터'),
      ],
    );

    expect(_summaryLabels(tester), ['고객안내센터', '자전거보관소']);
    expect(find.text('편의시설'), findsOneWidget);
    expect(find.text('교통약자정보'), findsNothing);
    expect(_summaryItem('엘리베이터'), findsNothing);
    expect(_summaryItem('휠체어 리프트'), findsNothing);

    await _pumpDetail(
      tester,
      detail: _withAbsences(const {'ELEVATOR', 'WHEELCHAIR_LIFT'}),
      facilities: [_installed('BICYCLE', '자전거 보관대')],
    );

    expect(find.text('시설정보'), findsNothing);
    expect(_summaryItem('고객안내센터'), findsNothing);
    expect(_summaryLabels(tester), ['자전거보관소']);
  });

  testWidgets('원천이 확인한 시설을 참조 앱 편의시설 순서와 이름으로 렌더한다', (tester) async {
    await _pumpDetail(
      tester,
      facilities: [
        _installed('CULTURE_SPACE', '문화 공간'),
        _installed('MEETING_POINT', '만남의 장소'),
        _installed('TRAIN_OFFICE', '기차표 예매소'),
        _installed('TOURIST_CENTER', '관광 안내소'),
        _installed('WHEELCHAIR_LIFT', '휠체어 리프트'),
        _installed('CUSTOMER_CENTER', '고객 안내 센터'),
        _installed('DOCUMENT_MACHINE', '무인 민원 발급기'),
        _installed('BICYCLE', '자전거 보관대'),
        _installed('PARKING', '환승 주차장'),
        _installed('ELEVATOR', '엘리베이터'),
      ],
    );

    expect(_summaryLabels(tester), [
      '고객안내센터',
      '엘리베이터',
      '환승주차장',
      '자전거보관소',
      '휠체어 리프트',
      '만남의장소',
      '문화공간',
      '민원발급기',
    ]);
    expect(find.text('편의시설'), findsOneWidget);
    expect(find.text('교통약자정보'), findsOneWidget);
    expect(_accessibilityLabels(tester), ['휠체어 리프트']);
    expect(
      find.descendant(of: _summary, matching: find.text('관광안내소')),
      findsNothing,
    );
    expect(
      find.descendant(of: _summary, matching: find.text('기차표예매소')),
      findsNothing,
    );
  });

  testWidgets('교통약자 시설은 참조 앱 교통약자정보 표의 라벨·값·아이콘으로 렌더한다', (tester) async {
    await _pumpDetail(
      tester,
      facilities: [
        _installed('ACCESSIBLE_TOILET', '장애인 화장실'),
        _installed('NURSING_ROOM', '수유실'),
        _installed('LOST_ITEM', '유실물 센터'),
        _installed('LOCKER', '물품 보관함'),
        _installed('ESCALATOR', '에스컬레이터'),
      ],
    );

    expect(_summaryLabels(tester), isEmpty);
    expect(_summaryItem('에스컬레이터'), findsNothing);
    expect(find.text('편의시설'), findsNothing);
    expect(_accessibilityLabels(tester), ['장애인 화장실', '수유시설']);
    expect(find.text('교통약자정보'), findsOneWidget);
    expect(
      find.descendant(
        of: _accessibilityItem('장애인 화장실'),
        matching: find.text(keepWordsWholeIfSpaced('장애인 화장실')),
      ),
      findsOneWidget,
    );
    expect(
      find.descendant(
        of: _accessibilityItem('장애인 화장실'),
        matching: find.text('설치'),
      ),
      findsOneWidget,
    );
    expect(
      find.descendant(
        of: _accessibilityItem('수유시설'),
        matching: find.byType(AppSvgIcon),
      ),
      findsOneWidget,
    );
  });

  testWidgets('교통약자정보 행은 고장·공사 상태를 값으로 보여 주고 탭 동작이 없다', (tester) async {
    await _pumpDetail(
      tester,
      facilities: const [
        StationFacilityInfo(
          id: 'facility-acc-toilet-broken',
          stationId: 'station-geumnamno-4ga',
          exitId: '',
          type: 'ACCESSIBLE_TOILET',
          name: '장애인 화장실',
          floorFrom: 'B1',
          floorTo: 'B1',
          description: '1번 출구 앞',
          status: 'BROKEN',
          dataConfidence: 'HIGH',
          lastUpdatedAt: '2026-12-23',
        ),
      ],
    );

    final row = _accessibilityItem('장애인 화장실');
    expect(row, findsOneWidget);
    expect(find.descendant(of: row, matching: find.text('고장')), findsOneWidget);
    expect(tester.getSemantics(row).label, contains('고장'));
    expect(
      tester
          .getSemantics(row)
          .getSemanticsData()
          .hasAction(SemanticsAction.tap),
      isFalse,
    );
    expect(
      find.descendant(of: row, matching: find.byType(InkWell)),
      findsNothing,
    );
    await tester.tap(row);
    await tester.pumpAndSettle();
    expect(find.byKey(const Key('stationFacilityDetailSheet')), findsNothing);

    await _pumpDetail(
      tester,
      facilities: const [
        StationFacilityInfo(
          id: 'facility-acc-toilet-caution',
          stationId: 'station-geumnamno-4ga',
          exitId: '',
          type: 'ACCESSIBLE_TOILET',
          name: '장애인 화장실',
          floorFrom: 'B1',
          floorTo: 'B1',
          description: '1번 출구 앞',
          status: 'UNDER_CONSTRUCTION',
          dataConfidence: 'HIGH',
          lastUpdatedAt: '2026-12-23',
        ),
      ],
    );
    expect(
      find.descendant(
        of: _accessibilityItem('장애인 화장실'),
        matching: find.text(keepWordsWhole('공사 중')),
      ),
      findsOneWidget,
    );
  });

  testWidgets('환승주차장만 편의시설 묶음에 두고 유실물센터·물품보관소는 그리지 않는다', (tester) async {
    await _pumpDetail(
      tester,
      facilities: [
        _installed('PARKING', '환승 주차장'),
        _installed('LOST_ITEM', '유실물 센터'),
        _installed('LOCKER', '물품 보관함'),
      ],
    );

    expect(_summaryLabels(tester), ['환승주차장']);
    expect(find.text('편의시설'), findsOneWidget);
    expect(find.text('교통약자정보'), findsNothing);
    expect(_summaryItem('자전거보관소'), findsNothing);
    expect(_summaryItem('유실물센터'), findsNothing);
    expect(_summaryItem('물품보관소'), findsNothing);
  });

  testWidgets('설치 시설 이름은 편의시설과 교통약자정보에서 한 번씩만 읽고 개별 카드 라벨을 만들지 않는다', (
    tester,
  ) async {
    await _pumpDetail(
      tester,
      detail: _withAbsences(const {'WHEELCHAIR_LIFT'}),
      facilities: [
        _installed('ELEVATOR', '금남로4가역 엘리베이터 설치 정보'),
        _installed('BICYCLE', '자전거 보관대'),
        _installed('ACCESSIBLE_TOILET', '장애인 화장실'),
        _installed('NURSING_ROOM', '수유실'),
      ],
    );

    expect(_summaryLabels(tester), ['엘리베이터', '자전거보관소']);
    for (final label in const ['엘리베이터', '자전거보관소']) {
      expect(
        find.descendant(of: _summaryItem(label), matching: find.text(label)),
        findsOneWidget,
        reason: label,
      );
    }
    expect(_accessibilityLabels(tester), ['장애인 화장실', '수유시설']);
    expect(_summaryItem('휠체어 리프트'), findsNothing);
    expect(find.textContaining('있음'), findsNothing);
    expect(find.textContaining('없음'), findsNothing);
  });

  testWidgets('화면에 그릴 항목이 없는 미설치 증거만 있는 역은 시설정보 구역과 여백을 두지 않는다', (
    tester,
  ) async {
    const guide = '대합실 공사 안내';
    await _pumpDetail(
      tester,
      detail: _withAbsences(const {}, nameSub: guide),
      facilities: const [],
    );
    final noEvidenceTop = tester.getTopLeft(find.text('안내')).dy;

    await _pumpDetail(
      tester,
      detail: _withAbsences(const {'ESCALATOR'}, nameSub: guide),
      facilities: const [],
    );

    expect(find.text('시설정보'), findsNothing);
    expect(find.text(guide), findsOneWidget);
    expect(tester.getTopLeft(find.text('안내')).dy, noEvidenceTop);
  });

  testWidgets('엘리베이터 연결이 확인되지 않은 출구는 엘리베이터 없음을 읽지 않는다', (tester) async {
    const exit = StationExitInfo(
      id: 'exit-geumnamno-1',
      stationId: 'station-geumnamno-4ga',
      exitNumber: '1',
      name: '1번 출구',
      description: '금남로 방면',
      hasElevatorConnection: false,
      hasStairOnlyPath: StairOnlyPathStatus.unknown,
      dataConfidence: 'HIGH',
    );

    await _pumpDetail(tester, exits: const [exit]);

    expect(find.text(keepWordsWholeIfSpaced('1번 출구')), findsWidgets);
    expect(find.bySemanticsLabel(RegExp('엘리베이터 없음')), findsNothing);
    expect(exit.semanticLabel, isNot(contains('엘리베이터')));
  });

  testWidgets('장애인 리프트 이름과 안내·대합실·출구 설명만으로 장애인화장실이나 개찰구 안/밖을 오판하지 않는다', (
    tester,
  ) async {
    await _pumpDetail(
      tester,
      facilities: const [
        StationFacilityInfo(
          id: 'facility-lift-1',
          stationId: 'station-geumnamno-4ga',
          exitId: '',
          type: 'WHEELCHAIR_LIFT',
          name: '장애인 휠체어 리프트 1호기',
          floorFrom: 'B1',
          floorTo: 'B2',
          description: '승강장 이동용',
          status: 'NORMAL',
          dataConfidence: 'HIGH',
          lastUpdatedAt: '2026-09-09',
        ),
        StationFacilityInfo(
          id: 'facility-toilet-1',
          stationId: 'station-geumnamno-4ga',
          exitId: '',
          type: 'TOILET',
          name: '화장실',
          floorFrom: 'B1',
          floorTo: 'B1',
          description: '개찰구 밖 역무실 안내 표지 옆 (1번 출구 대합실 방향)',
          status: 'NORMAL',
          dataConfidence: 'HIGH',
          lastUpdatedAt: '2026-09-09',
        ),
      ],
    );

    expect(_summaryLabels(tester), ['휠체어 리프트']);
    expect(find.textContaining('장애인화장실'), findsNothing);
    expect(find.text(keepWordsWholeIfSpaced('화장실 개찰구 밖')), findsOneWidget);
    expect(find.text(keepWordsWholeIfSpaced('화장실 개찰구 안/밖')), findsNothing);
    expect(find.text(keepWordsWholeIfSpaced('화장실 개찰구 안')), findsNothing);
  });

  testWidgets('원천 facilityType 코드가 명시된 경우 이름·설명 키워드보다 원천 유형을 최우선으로 판정한다', (
    tester,
  ) async {
    await _pumpDetail(
      tester,
      facilities: [
        const StationFacilityInfo(
          id: 'f-bike-rack',
          stationId: 'station-geumnamno-4ga',
          exitId: '',
          type: 'BICYCLE_RACK',
          name: '보관대 1호',
          floorFrom: '1F',
          floorTo: '1F',
          description: '1번 출구 옆',
          status: 'NORMAL',
          dataConfidence: 'HIGH',
          lastUpdatedAt: '2026-09-09',
        ),
        const StationFacilityInfo(
          id: 'f-elev-1',
          stationId: 'station-geumnamno-4ga',
          exitId: '',
          type: 'ELEVATOR',
          name: '승강기 1호기',
          floorFrom: 'B1',
          floorTo: '1F',
          description: '환승 주차장 및 자전거 보관함 연결 통로',
          status: 'NORMAL',
          dataConfidence: 'HIGH',
          lastUpdatedAt: '2026-09-09',
        ),
      ],
    );
    expect(_summaryLabels(tester), ['엘리베이터', '자전거보관소']);
    expect(_summaryItem('환승주차장'), findsNothing);
    expect(_accessibilityLabels(tester), isEmpty);

    await _pumpDetail(
      tester,
      facilities: [
        const StationFacilityInfo(
          id: 'f-toilet-keyword',
          stationId: 'station-geumnamno-4ga',
          exitId: '',
          type: 'TOILET',
          name: '장애인 화장실 겸용',
          floorFrom: 'B1',
          floorTo: 'B1',
          description: '개찰구 내',
          status: 'NORMAL',
          dataConfidence: 'HIGH',
          lastUpdatedAt: '2026-09-09',
        ),
        const StationFacilityInfo(
          id: 'f-acc-toilet-explicit',
          stationId: 'station-geumnamno-4ga',
          exitId: '',
          type: 'ACCESSIBLE_TOILET',
          name: '전용 화장실',
          floorFrom: 'B1',
          floorTo: 'B1',
          description: '개찰구 내',
          status: 'NORMAL',
          dataConfidence: 'HIGH',
          lastUpdatedAt: '2026-09-09',
        ),
      ],
    );
    expect(_summaryLabels(tester), isEmpty);
    expect(_accessibilityLabels(tester), ['장애인 화장실']);
    expect(find.text(keepWordsWholeIfSpaced('화장실 개찰구 안')), findsOneWidget);

    await _pumpDetail(
      tester,
      facilities: [
        const StationFacilityInfo(
          id: 'f-toilet-acc-name',
          stationId: 'station-geumnamno-4ga',
          exitId: '',
          type: 'TOILET',
          name: '장애인 화장실',
          floorFrom: 'B1',
          floorTo: 'B1',
          description: '개찰구 내',
          status: 'NORMAL',
          dataConfidence: 'HIGH',
          lastUpdatedAt: '2026-09-09',
        ),
      ],
    );
    expect(_summaryLabels(tester), isEmpty);
    expect(_accessibilityLabels(tester), isEmpty);
    expect(find.text('장애인 화장실'), findsNothing);

    await _pumpDetail(
      tester,
      facilities: [
        const StationFacilityInfo(
          id: 'f-other-parking',
          stationId: 'station-geumnamno-4ga',
          exitId: '',
          type: 'OTHER',
          name: '역세권 환승시설',
          floorFrom: '1F',
          floorTo: '1F',
          description: '공영 주차장 연계',
          status: 'NORMAL',
          dataConfidence: 'HIGH',
          lastUpdatedAt: '2026-09-09',
        ),
        const StationFacilityInfo(
          id: 'f-other-toilet',
          stationId: 'station-geumnamno-4ga',
          exitId: '',
          type: 'OTHER',
          name: '공중 화장실',
          floorFrom: 'B1',
          floorTo: 'B1',
          description: '개찰구 안',
          status: 'NORMAL',
          dataConfidence: 'HIGH',
          lastUpdatedAt: '2026-09-09',
        ),
      ],
    );
    expect(_summaryLabels(tester), ['환승주차장']);
    expect(_accessibilityLabels(tester), isEmpty);
    expect(find.text(keepWordsWholeIfSpaced('화장실 개찰구 안')), findsOneWidget);
  });

  testWidgets('시설정보 태그 규칙(_TagRule)을 표 기반으로 검증한다', (tester) async {
    const cases =
        <
          ({
            String name,
            List<StationFacilityInfo> facilities,
            List<String> expectedTags,
            List<String> unexpectedTags,
          })
        >[
          (
            name: '단선 플랫폼 키워드와 왼쪽 내리는문, 반대편 이동불가 판정',
            facilities: [
              StationFacilityInfo(
                id: 'f-platform-single',
                stationId: 'station-geumnamno-4ga',
                exitId: '',
                type: 'PLATFORM',
                name: '승강장',
                floorFrom: 'B2',
                floorTo: 'B2',
                description: '단선 승강장, 내리는문 왼쪽, 반대편 이동불가',
                status: 'NORMAL',
                dataConfidence: 'HIGH',
                lastUpdatedAt: '2026-09-09',
              ),
            ],
            expectedTags: ['승강장 한쪽', '내리는 문 왼쪽', '반대편 이동 불가능'],
            unexpectedTags: ['승강장 중앙', '승강장 양쪽', '내리는 문 오른쪽', '반대편 이동 가능'],
          ),
          (
            name: '한 텍스트 안에서는 _TagRule 정의 순서대로 뒤 규칙이 앞 규칙을 덮어쓴다',
            facilities: [
              StationFacilityInfo(
                id: 'f-rule-order',
                stationId: 'station-geumnamno-4ga',
                exitId: '',
                type: 'PLATFORM',
                name: '승강장 안내',
                floorFrom: 'B2',
                floorTo: 'B2',
                description: '단선 구간 및 섬식·상대식 복합, 왼쪽/오른쪽 문, 횡단불가 및 횡단가능',
                status: 'NORMAL',
                dataConfidence: 'HIGH',
                lastUpdatedAt: '2026-09-09',
              ),
            ],
            expectedTags: ['승강장 양쪽', '내리는 문 오른쪽', '반대편 이동 가능'],
            unexpectedTags: [
              '승강장 단선',
              '승강장 한쪽',
              '승강장 중앙',
              '내리는 문 왼쪽',
              '반대편 이동 불가능',
            ],
          ),
          (
            name: '명시적 PLATFORM 행이 비-PLATFORM 행의 부수 설명보다 우선한다',
            facilities: [
              StationFacilityInfo(
                id: 'f-platform-island',
                stationId: 'station-geumnamno-4ga',
                exitId: '',
                type: 'PLATFORM',
                name: '승강장',
                floorFrom: 'B2',
                floorTo: 'B2',
                description: '섬식 승강장',
                status: 'NORMAL',
                dataConfidence: 'HIGH',
                lastUpdatedAt: '2026-09-09',
              ),
              StationFacilityInfo(
                id: 'f-elev-later',
                stationId: 'station-geumnamno-4ga',
                exitId: '',
                type: 'ELEVATOR',
                name: '엘리베이터',
                floorFrom: 'B1',
                floorTo: 'B2',
                description: '상대식 환승 통로 인근',
                status: 'NORMAL',
                dataConfidence: 'HIGH',
                lastUpdatedAt: '2026-09-09',
              ),
            ],
            expectedTags: ['승강장 중앙'],
            unexpectedTags: ['승강장 양쪽'],
          ),
          (
            name:
                '화장실 개찰구 안과 개찰구 밖이 모두 확인되면 개찰구 안/밖으로 표시하고 출구 키워드만으로는 판정하지 않는다',
            facilities: [
              StationFacilityInfo(
                id: 'f-toilet-inside',
                stationId: 'station-geumnamno-4ga',
                exitId: '',
                type: 'TOILET',
                name: '화장실 1',
                floorFrom: 'B1',
                floorTo: 'B1',
                description: '운임구역 내 대합실',
                status: 'NORMAL',
                dataConfidence: 'HIGH',
                lastUpdatedAt: '2026-09-09',
              ),
              StationFacilityInfo(
                id: 'f-toilet-outside',
                stationId: 'station-geumnamno-4ga',
                exitId: '',
                type: 'ACCESSIBLE_TOILET',
                name: '장애인 화장실',
                floorFrom: 'B1',
                floorTo: 'B1',
                description: '게이트 밖 2번 출구 방향',
                status: 'NORMAL',
                dataConfidence: 'HIGH',
                lastUpdatedAt: '2026-09-09',
              ),
            ],
            expectedTags: ['화장실 개찰구 안/밖'],
            unexpectedTags: ['화장실 개찰구 안', '화장실 개찰구 밖'],
          ),
        ];

    for (final c in cases) {
      await _pumpDetail(tester, facilities: c.facilities);
      for (final tag in c.expectedTags) {
        expect(
          find.text(keepWordsWholeIfSpaced(tag)),
          findsOneWidget,
          reason: '${c.name} / $tag',
        );
      }
      for (final tag in c.unexpectedTags) {
        expect(
          find.text(keepWordsWholeIfSpaced(tag)),
          findsNothing,
          reason: '${c.name} / $tag',
        );
      }
    }
  });

  testWidgets('설치 시설 요약은 편의시설 묶음과 교통약자정보 표의 제목·아이콘·라벨 구조로 렌더한다', (
    tester,
  ) async {
    await _pumpDetail(
      tester,
      facilities: [
        _installed('ELEVATOR', '승강기'),
        _installed('WHEELCHAIR_LIFT', '휠체어 리프트 1호기'),
        _installed('PARKING', '환승 주차장'),
        _installed('ACCESSIBLE_TOILET', '장애인 화장실'),
      ],
    );

    expect(find.text('편의시설'), findsOneWidget);
    expect(find.text('교통약자정보'), findsOneWidget);
    expect(_summary, findsOneWidget);
    expect(_summaryLabels(tester), ['엘리베이터', '환승주차장', '휠체어 리프트']);
    expect(_accessibilityLabels(tester), ['장애인 화장실', '휠체어 리프트']);
    final expectedIcons = {
      '엘리베이터': 'assets/icons/elevator.svg',
      '휠체어 리프트': 'assets/icons/wheelchair_lift.svg',
      '환승주차장': 'assets/icons/tabler/parking.svg',
    };
    for (final MapEntry(:key, :value) in expectedIcons.entries) {
      final item = _summaryItem(key);
      expect(item, findsOneWidget, reason: key);
      expect(
        find.descendant(
          of: item,
          matching: find.text(keepWordsWholeIfSpaced(key)),
        ),
        findsOneWidget,
        reason: key,
      );
      final icon = tester.widget<AppSvgIcon>(
        find.descendant(of: item, matching: find.byType(AppSvgIcon)).first,
      );
      expect(icon.assetPath, value, reason: key);
    }
    final toiletRow = _accessibilityItem('장애인 화장실');
    expect(toiletRow, findsOneWidget);
    final toiletIcon = tester.widget<AppSvgIcon>(
      find.descendant(of: toiletRow, matching: find.byType(AppSvgIcon)).first,
    );
    expect(toiletIcon.assetPath, 'assets/icons/diabled_toilet.svg');
    expect(
      find.descendant(of: toiletRow, matching: find.text('설치')),
      findsOneWidget,
    );
    expect(
      tester.getTopLeft(find.text('편의시설')).dy,
      lessThan(tester.getTopLeft(_summaryItem('엘리베이터')).dy),
    );
    expect(
      tester.getTopLeft(_summaryItem('엘리베이터')).dy,
      lessThan(tester.getTopLeft(find.text('교통약자정보')).dy),
    );
    expect(
      tester.getTopLeft(find.text('교통약자정보')).dy,
      lessThan(tester.getTopLeft(toiletRow).dy),
    );
  });

  testWidgets('시설정보 묶음은 1.0x/1.3x/1.5x 좁은 폭에서 겹치거나 잘리지 않는다', (tester) async {
    final facilities = [
      for (final type in const [
        'ELEVATOR',
        'WHEELCHAIR_LIFT',
        'ACCESSIBLE_TOILET',
        'NURSING_ROOM',
        'PARKING',
        'BICYCLE',
        'DOCUMENT_MACHINE',
        'CUSTOMER_CENTER',
        'TOURIST_CENTER',
        'TRAIN_OFFICE',
        'MEETING_POINT',
        'CULTURE_SPACE',
      ])
        _installed(type, '$type 안내'),
    ];
    for (final scale in const [1.0, 1.3, 1.5]) {
      await _pumpDetail(
        tester,
        facilities: facilities,
        size: const Size(360, 5000),
        textScale: scale,
      );
      expect(tester.takeException(), isNull, reason: scale.toString());
      expect(_summaryLabels(tester), hasLength(8), reason: scale.toString());
      expect(
        _accessibilityLabels(tester),
        hasLength(3),
        reason: scale.toString(),
      );
      final finders = [
        for (final label in _summaryLabels(tester)) _summaryItem(label),
        for (final label in _accessibilityLabels(tester))
          _accessibilityItem(label),
      ];
      final items = <Rect>[];
      for (final itemFinder in finders) {
        final itemRect = tester.getRect(itemFinder);
        expect(itemRect.left, greaterThanOrEqualTo(0));
        expect(itemRect.right, lessThanOrEqualTo(360));
        final iconRect = tester.getRect(
          find
              .descendant(of: itemFinder, matching: find.byType(AppSvgIcon))
              .first,
        );
        expect(iconRect.width, lessThanOrEqualTo(itemRect.width));
        items.add(itemRect);
      }
      for (var i = 0; i < items.length; i++) {
        for (var j = i + 1; j < items.length; j++) {
          expect(
            items[i].overlaps(items[j]),
            isFalse,
            reason: '$scale ${i + 1} / ${j + 1}',
          );
        }
      }
    }
  });

  testWidgets('참조 앱 유형만 표시하고 에스컬레이터·경사로·미노출 유형은 그리지 않는다', (tester) async {
    await _pumpDetail(
      tester,
      facilities: [
        _installed('ELEVATOR', '엘리베이터'),
        _installed('ESCALATOR', '에스컬레이터'),
        _installed('RAMP', '경사로'),
        _installed('PARKING', '환승 주차장'),
        _installed('BICYCLE', '자전거 보관대'),
        _installed('CUSTOMER_CENTER', '고객 안내 센터'),
        _installed('WHEELCHAIR_LIFT', '휠체어 리프트'),
        _installed('MEETING_POINT', '만남의 장소'),
        _installed('CULTURE_SPACE', '문화 공간'),
        _installed('DOCUMENT_MACHINE', '무인 민원 발급기'),
        _installed('TOURIST_CENTER', '관광 안내소'),
        _installed('TRAIN_OFFICE', '기차표 예매소'),
        _installed('LOST_ITEM', '유실물 센터'),
        _installed('LOCKER', '물품 보관함'),
      ],
    );

    expect(_summaryLabels(tester), [
      '고객안내센터',
      '엘리베이터',
      '환승주차장',
      '자전거보관소',
      '휠체어 리프트',
      '만남의장소',
      '문화공간',
      '민원발급기',
    ]);
    expect(_accessibilityLabels(tester), ['휠체어 리프트']);
    for (final label in const [
      '에스컬레이터',
      '경사로',
      '관광안내소',
      '기차표예매소',
      '유실물센터',
      '물품보관소',
    ]) {
      expect(
        find.descendant(of: _summary, matching: find.text(label)),
        findsNothing,
        reason: label,
      );
    }
  });

  testWidgets('시설 항목은 참조 앱 행 높이와 글자 크기를 따른다', (tester) async {
    await _pumpDetail(
      tester,
      facilities: const [
        StationFacilityInfo(
          id: 'facility-platform-1',
          stationId: 'station-geumnamno-4ga',
          exitId: '',
          type: 'PLATFORM',
          name: '승강장',
          floorFrom: 'B2',
          floorTo: 'B2',
          description: '상대식 승강장',
          status: 'NORMAL',
          dataConfidence: 'HIGH',
          lastUpdatedAt: '2026-09-09',
        ),
        StationFacilityInfo(
          id: 'facility-elevator-1',
          stationId: 'station-geumnamno-4ga',
          exitId: '',
          type: 'ELEVATOR',
          name: '엘리베이터',
          floorFrom: '',
          floorTo: '',
          description: '',
          status: 'UNKNOWN',
          dataConfidence: 'HIGH',
          lastUpdatedAt: '2026-09-09',
        ),
        StationFacilityInfo(
          id: 'facility-toilet-1',
          stationId: 'station-geumnamno-4ga',
          exitId: '',
          type: 'ACCESSIBLE_TOILET',
          name: '장애인 화장실',
          floorFrom: '',
          floorTo: '',
          description: '',
          status: 'UNKNOWN',
          dataConfidence: 'HIGH',
          lastUpdatedAt: '2026-09-09',
        ),
      ],
    );

    expect(_summaryItem('엘리베이터'), findsOneWidget);
    expect(tester.getSize(_summaryItem('엘리베이터')).height, 34);
    expect(
      find.byKey(const Key('stationFacilityTagItem-승강장 양쪽')),
      findsOneWidget,
    );
    expect(
      tester
          .getSize(find.byKey(const Key('stationFacilityTagItem-승강장 양쪽')))
          .height,
      35,
    );
    final toiletRow = _accessibilityItem('장애인 화장실');
    expect(toiletRow, findsOneWidget);
    expect(tester.getSize(toiletRow).height, 44);

    final title = tester.widget<Text>(find.text('편의시설'));
    expect(title.style?.fontSize, 17);
    final itemLabel = tester.widget<Text>(
      find.descendant(of: _summaryItem('엘리베이터'), matching: find.text('엘리베이터')),
    );
    expect(itemLabel.style?.fontSize, 15);
  });

  testWidgets('교통약자정보 행과 편의시설 항목은 정해진 순서를 유지하고 탭 동작이 없다', (tester) async {
    await _pumpDetail(
      tester,
      facilities: [
        _installed('ELEVATOR', '1번 출구 엘리베이터'),
        _installed('ACCESSIBLE_TOILET', '장애인 화장실'),
        _installed('NURSING_ROOM', '수유실'),
        _installed('WHEELCHAIR_CHARGER', '휠체어 충전기'),
        _installed('WHEELCHAIR_LIFT', '휠체어 리프트'),
      ],
    );

    final rows = [
      '장애인 화장실',
      '수유시설',
      '휠체어 충전',
      '휠체어 리프트',
    ].map(_accessibilityItem).toList();
    for (final row in rows) {
      expect(row, findsOneWidget);
    }
    for (var i = 1; i < rows.length; i++) {
      expect(
        tester.getTopLeft(rows[i - 1]).dy,
        lessThan(tester.getTopLeft(rows[i]).dy),
      );
    }

    final summary = _summaryItem('엘리베이터');
    expect(
      find.descendant(of: summary, matching: find.byType(InkWell)),
      findsNothing,
    );
    expect(
      tester
          .getSemantics(summary)
          .getSemanticsData()
          .hasAction(SemanticsAction.tap),
      isFalse,
    );
    for (final row in rows) {
      expect(
        find.descendant(of: row, matching: find.byType(InkWell)),
        findsNothing,
      );
      expect(
        tester
            .getSemantics(row)
            .getSemanticsData()
            .hasAction(SemanticsAction.tap),
        isFalse,
      );
    }
  });
}
