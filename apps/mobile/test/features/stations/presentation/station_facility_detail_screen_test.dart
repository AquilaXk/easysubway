import 'package:easysubway_mobile/core/ui/word_joiner_text.dart';
import 'package:easysubway_mobile/features/stations/domain/station_models.dart';
import 'package:easysubway_mobile/features/stations/presentation/station_facility_detail_screen.dart';
import 'package:flutter/material.dart';
import 'package:flutter/rendering.dart';
import 'package:flutter_test/flutter_test.dart';

const _station = StationDetail(
  id: 'station-sangnoksu',
  nameKo: '상록수',
  nameEn: 'Sangnoksu',
  region: '수도권',
  dataQualityLevel: 'VERIFIED',
  lastVerifiedAt: '2026-08-12T00:00:00Z',
  lines: [],
);

void main() {
  testWidgets('UNKNOWN 상태 시설 상세는 상태를 단정하지 않고 시설정보만 표로 보여 준다', (tester) async {
    const facility = StationFacilityInfo(
      id: 'facility-sangnoksu-unknown-1',
      stationId: 'station-sangnoksu',
      exitId: 'exit-sangnoksu-1',
      type: 'ELEVATOR',
      name: '1번 출구 엘리베이터',
      floorFrom: 'B1',
      floorTo: '1F',
      description: '1번 출구 앞',
      status: 'UNKNOWN',
      dataConfidence: 'LOW',
      lastUpdatedAt: '2026-06-12',
    );

    await tester.pumpWidget(
      MaterialApp(
        home: FacilityDetailScreen(
          station: _station,
          facility: facility,
          onReportTap: () {},
        ),
      ),
    );

    expect(find.text('시설정보'), findsOneWidget);
    expect(find.text('종류'), findsOneWidget);
    expect(find.text('엘리베이터'), findsOneWidget);
    expect(find.text('역'), findsOneWidget);
    expect(find.text('상록수역'), findsOneWidget);
    expect(find.text('위치'), findsOneWidget);
    expect(find.text(keepWordsWhole('1번 출구 앞')), findsOneWidget);
    expect(find.text('연결 층'), findsOneWidget);
    expect(find.text(keepWordsWhole('B1 ↔ 1F')), findsOneWidget);
    expect(find.text('최근 확인'), findsOneWidget);
    expect(find.text('2026-06-12'), findsOneWidget);

    expect(find.text('정상 운행'), findsNothing);
    expect(find.text('미확인'), findsNothing);
    expect(
      find.byKey(
        const Key('facilityDetailStatusNotice-facility-sangnoksu-unknown-1'),
      ),
      findsNothing,
    );
    expect(find.text('이용 안내'), findsNothing);
    expect(find.text('현장 안내를 확인해 주세요.'), findsNothing);
    expect(find.text('시설 안내가 다르면 시설 제보로 알려 주세요.'), findsNothing);
    expect(find.text('연결 위치 안내 참조'), findsNothing);
    expect(find.text('역내 위치 안내 참조'), findsNothing);
  });

  testWidgets('주의 상태 시설 상세는 상태 안내와 시설정보 표만 남기고 일반 안내 문구를 넣지 않는다', (
    tester,
  ) async {
    const facility = StationFacilityInfo(
      id: 'facility-sangnoksu-broken-1',
      stationId: 'station-sangnoksu',
      exitId: 'exit-sangnoksu-2',
      type: 'ELEVATOR',
      name: '2번 출구 엘리베이터',
      floorFrom: 'B1',
      floorTo: '1F',
      description: '2번 출구 앞',
      status: 'BROKEN',
      dataConfidence: 'HIGH',
      lastUpdatedAt: '2026-06-14',
    );

    await tester.pumpWidget(
      MaterialApp(
        home: FacilityDetailScreen(
          station: _station,
          facility: facility,
          onReportTap: () {},
        ),
      ),
    );

    final statusNoticeFinder = find.byKey(
      const Key('facilityDetailStatusNotice-facility-sangnoksu-broken-1'),
    );
    expect(statusNoticeFinder, findsOneWidget);
    expect(find.text('이용할 수 없어요'), findsOneWidget);
    expect(find.text('고장·폐쇄, 고장'), findsOneWidget);
    expect(find.text('이동 전 다른 출구와 역무원 안내를 확인하세요.'), findsOneWidget);
    expect(find.text('시설 안내가 다르면 시설 제보로 알려 주세요.'), findsNothing);
    expect(find.text('이용 안내'), findsNothing);
    expect(find.text('현장 안내를 확인해 주세요.'), findsNothing);

    final semantics = tester.getSemantics(statusNoticeFinder);
    expect(semantics.label, contains('이용할 수 없어요'));
    expect(semantics.label, contains('이동 전 다른 출구와 역무원 안내를 확인하세요.'));
    expect(semantics.label, isNot(contains('시설 제보로 알려 주세요')));
  });

  testWidgets('시설 상세 표는 상세 위치·층·최근 확인을 정리해 보여 주고 제보 버튼을 둔다', (tester) async {
    const facility = StationFacilityInfo(
      id: 'facility-gangnam-elevator-2',
      stationId: 'station-gangnam',
      exitId: '',
      type: 'ELEVATOR',
      name: '강남역 ELEVATOR 2',
      floorFrom: 'B3',
      floorTo: '',
      description: '(B2)2호선역삼방향승강장7-1출입문근처,(B3)환승통로잠실방면근처',
      status: 'UNKNOWN',
      dataConfidence: 'HIGH',
      lastUpdatedAt: '2026-06-12',
    );

    await tester.pumpWidget(
      MaterialApp(
        home: FacilityDetailScreen(
          station: _station,
          facility: facility,
          onReportTap: () {},
        ),
      ),
    );

    expect(find.text(keepWordsWhole('2호선 역삼 방면 엘리베이터 2호기')), findsOneWidget);
    expect(
      find.text(
        keepWordsWhole('(B2) 2호선 역삼 방향 승강장 7-1 출입문 근처, (B3) 환승통로 잠실 방면 근처'),
      ),
      findsOneWidget,
    );
    expect(find.text('B3'), findsOneWidget);
    expect(
      find.byKey(
        const Key('facilityDetailReportButton-facility-gangnam-elevator-2'),
      ),
      findsOneWidget,
    );
    expect(find.text('시설 제보'), findsOneWidget);
  });

  testWidgets('1.5배 글자에서 역삼 시설 제목은 말줄임 없이 전부 보인다', (tester) async {
    tester.view.physicalSize = const Size(360, 800);
    tester.view.devicePixelRatio = 1.0;
    addTearDown(tester.view.reset);

    const facility = StationFacilityInfo(
      id: 'facility-gangnam-elevator-2',
      stationId: 'station-gangnam',
      exitId: '',
      type: 'ELEVATOR',
      name: '강남역 ELEVATOR 2',
      floorFrom: 'B3',
      floorTo: '',
      description: '(B2)2호선역삼방향승강장7-1출입문근처',
      status: 'UNKNOWN',
      dataConfidence: 'HIGH',
      lastUpdatedAt: '2026-06-12',
    );

    await _pumpFacilityDetailAt150(tester, facility: facility);

    final titleFinder = _facilityTitleFinder();
    expect(titleFinder, findsOneWidget);
    final title = tester.widget<Text>(titleFinder);
    expect(title.data, keepWordsWhole('2호선 역삼 방면 엘리베이터 2호기'));
    expect(title.overflow, isNot(TextOverflow.ellipsis));
    final paragraph = tester.renderObject<RenderParagraph>(titleFinder);
    expect(paragraph.didExceedMaxLines, isFalse);
    expect(tester.takeException(), isNull);
  });

  testWidgets('1.5배 글자에서 청계산입구 긴 시설 제목과 위치 문구가 말줄임·붙은 글자 없이 보인다', (
    tester,
  ) async {
    tester.view.physicalSize = const Size(360, 800);
    tester.view.devicePixelRatio = 1.0;
    addTearDown(tester.view.reset);

    const facility = StationFacilityInfo(
      id: 'facility-cheonggyesan-elevator-3',
      stationId: 'station-cheonggyesan',
      exitId: '',
      type: 'ELEVATOR',
      name: '청계산입구역 ELEVATOR 3',
      floorFrom: '',
      floorTo: '',
      description:
          '(B1)표내는곳안쪽양재시민의숲역방향에스컬레이터'
          '(B3)양재시민의숲역방향승강장4-4출입문앞',
      status: 'UNKNOWN',
      dataConfidence: 'HIGH',
      lastUpdatedAt: '2026-12-23',
    );

    await _pumpFacilityDetailAt150(tester, facility: facility);

    final titleFinder = _facilityTitleFinder();
    expect(titleFinder, findsOneWidget);
    final title = tester.widget<Text>(titleFinder);
    expect(title.data, keepWordsWhole('양재시민의숲역 방면 엘리베이터 3호기'));
    expect(title.data, isNot(contains('곳안쪽')));
    expect(title.overflow, isNot(TextOverflow.ellipsis));
    final paragraph = tester.renderObject<RenderParagraph>(titleFinder);
    expect(paragraph.didExceedMaxLines, isFalse);
    expect(
      find.text(
        keepWordsWhole(
          '(B1) 표 내는 곳 안쪽 양재시민의숲역 방향 에스컬레이터 (B3) 양재시민의숲역 방향 승강장 4-4 출입문 앞',
        ),
      ),
      findsOneWidget,
    );
    expect(tester.takeException(), isNull);
  });

  testWidgets('1.5배 글자에서 세 줄 이상 긴 시설 제목도 말줄임 없이 전부 보인다', (tester) async {
    tester.view.physicalSize = const Size(360, 800);
    tester.view.devicePixelRatio = 1.0;
    addTearDown(tester.view.reset);

    const facility = StationFacilityInfo(
      id: 'facility-long-title',
      stationId: 'station-cheonggyesan',
      exitId: '',
      type: 'TOILET',
      name: '대합실 표 내는 곳 안쪽 양재시민의숲역 방향 에스컬레이터 양재시민의숲역 방면 승강기 3호기',
      floorFrom: '',
      floorTo: '',
      description: '',
      status: 'UNKNOWN',
      dataConfidence: 'HIGH',
      lastUpdatedAt: '2026-12-23',
    );

    await _pumpFacilityDetailAt150(tester, facility: facility);

    final titleFinder = _facilityTitleFinder();
    final paragraph = tester.renderObject<RenderParagraph>(titleFinder);
    expect(paragraph.didExceedMaxLines, isFalse);
    expect(
      paragraph.size.height,
      greaterThan(paragraph.preferredLineHeight * 2.5),
      reason: '긴 제목은 세 줄 이상으로 줄바꿈되어야 한다',
    );
    final appBarSize = tester.getSize(
      find.byKey(const Key('facilityDetailAppBar')),
    );
    expect(appBarSize.height, greaterThan(100));
    expect(
      tester.widget<Text>(titleFinder).overflow,
      isNot(TextOverflow.ellipsis),
    );
    expect(tester.takeException(), isNull);
  });
}

Finder _facilityTitleFinder() => find.descendant(
  of: find.byKey(const Key('facilityDetailAppBar')),
  matching: find.byType(Text),
);

Future<void> _pumpFacilityDetailAt150(
  WidgetTester tester, {
  required StationFacilityInfo facility,
}) async {
  await tester.pumpWidget(
    MaterialApp(
      home: MediaQuery(
        data: const MediaQueryData(
          size: Size(360, 800),
          textScaler: TextScaler.linear(1.5),
        ),
        child: FacilityDetailScreen(
          station: _station,
          facility: facility,
          onReportTap: () {},
        ),
      ),
    ),
  );
  await tester.pumpAndSettle();
}
