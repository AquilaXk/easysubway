import 'package:easysubway_mobile/core/external/kakao_map_launcher.dart';
import 'package:easysubway_mobile/core/ui/word_joiner_text.dart';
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

StationFacilityInfo _installed(
  String type,
  String name, {
  String status = 'UNKNOWN',
  String description = '',
}) {
  return StationFacilityInfo(
    id: 'facility-geumnamno-$type-$status',
    stationId: _geumnamno.id,
    exitId: '',
    type: type,
    name: name,
    floorFrom: '',
    floorTo: '',
    description: description,
    status: status,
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

Finder get _summary => find.byKey(const Key('stationFacilitySummary'));

String _summaryPlainText(WidgetTester tester) {
  final widget = tester.widget<Text>(_summary);
  final raw = widget.data ?? widget.textSpan?.toPlainText() ?? '';
  return raw.replaceAll('\u2060', '');
}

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
  testWidgets('설치 시설을 시설정보 아래 쉼표 나열 목록으로 그리고 원천에 없는 유형은 없음 문구를 넣지 않는다', (
    tester,
  ) async {
    await _pumpDetail(tester);

    expect(find.text('시설정보'), findsOneWidget);
    expect(find.text('편의시설'), findsNothing);
    expect(find.text('교통약자정보'), findsNothing);
    expect(find.text('역 안 이동'), findsNothing);
    expect(_summaryPlainText(tester), '엘리베이터, 자전거보관소');
    expect(find.text('-'), findsNothing);
    expect(find.textContaining('없음'), findsNothing);
  });

  testWidgets('원천이 미설치를 확인한 유형은 목록에서 빠진다', (tester) async {
    await _pumpDetail(tester, detail: _withAbsences(const {'WHEELCHAIR_LIFT'}));

    expect(_summaryPlainText(tester), '엘리베이터, 자전거보관소');
    expect(_summaryPlainText(tester), isNot(contains('휠체어')));
    expect(find.textContaining('없음'), findsNothing);
  });

  testWidgets('시설 요약 목록은 정적 텍스트이며 탭 동작과 상세 시트 진입이 없다', (tester) async {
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

    expect(_summary, findsOneWidget);
    expect(
      tester
          .getSemantics(_summary)
          .getSemanticsData()
          .hasAction(SemanticsAction.tap),
      isFalse,
    );
    expect(
      find.descendant(of: _summary, matching: find.byType(InkWell)),
      findsNothing,
    );
    await tester.tap(_summary);
    await tester.pumpAndSettle();
    expect(find.byKey(const Key('stationFacilityDetailSheet')), findsNothing);
  });

  testWidgets('설치 기록이 있는 유형은 미설치 증거보다 우선해 목록에 남는다', (tester) async {
    await _pumpDetail(tester, detail: _withAbsences(const {'ELEVATOR'}));

    expect(_summaryPlainText(tester), '엘리베이터, 자전거보관소');
  });

  testWidgets('시설 행도 미설치 증거도 없는 역은 시설정보 섹션을 그리지 않는다', (tester) async {
    await _pumpDetail(tester, facilities: const []);

    expect(find.text('시설정보'), findsNothing);
    expect(find.text('편의시설'), findsNothing);
    expect(find.text('교통약자정보'), findsNothing);
    expect(_summary, findsNothing);
  });

  testWidgets('태그가 없어도 설치 시설이 있으면 시설정보 제목 아래 구분선 없이 나열 목록을 둔다', (tester) async {
    await _pumpDetail(
      tester,
      facilities: [_installed('BICYCLE', '금남로4가역 자전거 보관대')],
    );

    expect(find.text('시설정보'), findsOneWidget);
    expect(find.byKey(const Key('stationFacilityDivider')), findsNothing);
    expect(_summaryPlainText(tester), '자전거보관소');
    expect(find.text('편의시설'), findsNothing);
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
    expect(find.textContaining('없음'), findsNothing);
  });

  testWidgets('원천이 확인한 시설을 참조 순서와 이름으로 쉼표 나열한다', (tester) async {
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

    expect(
      _summaryPlainText(tester),
      '엘리베이터, 환승주차장, 자전거보관소, 무인민원발급기, 고객안내센터, 휠체어, 관광안내소, 기차표예매소, 만남의장소, 문화공간',
    );
    expect(find.text('편의시설'), findsNothing);
    expect(find.text('교통약자정보'), findsNothing);
  });

  testWidgets('참조 목록에 없는 시설(장애인 화장실·수유실·유실물·물품보관·에스컬레이터·경사로)은 쉼표 나열에 넣지 않는다', (
    tester,
  ) async {
    await _pumpDetail(
      tester,
      facilities: [
        _installed('ACCESSIBLE_TOILET', '장애인 화장실'),
        _installed('NURSING_ROOM', '수유실'),
        _installed('WHEELCHAIR_CHARGER', '전동휠체어 충전기'),
        _installed('LOST_ITEM', '유실물 센터'),
        _installed('LOCKER', '물품 보관함'),
        _installed('ESCALATOR', '에스컬레이터'),
        _installed('RAMP', '경사로'),
      ],
    );

    expect(_summary, findsNothing);
    expect(find.text('시설정보'), findsNothing);
    expect(find.text('편의시설'), findsNothing);
    expect(find.text('교통약자정보'), findsNothing);
  });

  testWidgets('고장·점검 중·폐쇄·제보됨 상태만 시설 이름 뒤에 붙고 정상·미확인은 이름만 표시한다', (
    tester,
  ) async {
    await _pumpDetail(
      tester,
      facilities: [
        _installed('ELEVATOR', '엘리베이터', status: 'BROKEN'),
        _installed('PARKING', '환승 주차장', status: 'UNKNOWN'),
        _installed('BICYCLE', '자전거 보관대', status: 'UNDER_CONSTRUCTION'),
        _installed('CUSTOMER_CENTER', '고객 안내 센터', status: 'NORMAL'),
        _installed('WHEELCHAIR_LIFT', '휠체어 리프트', status: 'CLOSED'),
        _installed('MEETING_POINT', '만남의 장소', status: 'USER_REPORTED'),
      ],
    );

    expect(
      _summaryPlainText(tester),
      '엘리베이터 고장, 환승주차장, 자전거보관소 점검 중, 고객안내센터, 휠체어 폐쇄, 만남의장소 제보됨',
    );
    expect(
      tester.getSemantics(_summary).label,
      '엘리베이터 고장, 환승주차장, 자전거보관소 점검 중, 고객안내센터, 휠체어 폐쇄, 만남의장소 제보됨',
    );
    expect(_summaryPlainText(tester), isNot(contains('공사 중')));
    expect(_summaryPlainText(tester), isNot(contains('정상')));
    expect(_summaryPlainText(tester), isNot(contains('미확인')));
  });

  testWidgets('같은 유형에 고장과 점검 중이 함께 있으면 우선순위가 높은 고장을 표시한다', (tester) async {
    await _pumpDetail(
      tester,
      facilities: [
        _installed('ELEVATOR', '1번 출구 엘리베이터', status: 'UNDER_CONSTRUCTION'),
        _installed('ELEVATOR', '2번 출구 엘리베이터', status: 'BROKEN'),
      ],
    );

    expect(_summaryPlainText(tester), '엘리베이터 고장');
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

    expect(
      find.byKey(const Key('stationExitSection-station-geumnamno-4ga')),
      findsOneWidget,
    );
    expect(find.text('번 출구'), findsOneWidget);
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

    expect(_summaryPlainText(tester), '휠체어');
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
    expect(_summaryPlainText(tester), '엘리베이터, 자전거보관소');
    expect(_summaryPlainText(tester), isNot(contains('환승주차장')));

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
    expect(_summaryPlainText(tester), '환승주차장');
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

  testWidgets('시설정보 태그와 쉼표 나열 목록 사이 구분선과 1.0x/1.3x/1.5x 폭 정합을 유지한다', (
    tester,
  ) async {
    final facilities = [
      const StationFacilityInfo(
        id: 'platform-1',
        stationId: 'station-geumnamno-4ga',
        exitId: '',
        type: 'PLATFORM',
        name: '승강장',
        floorFrom: 'B2',
        floorTo: 'B2',
        description: '상대식 승강장, 내리는문 오른쪽, 반대편 이동불가',
        status: 'NORMAL',
        dataConfidence: 'HIGH',
        lastUpdatedAt: '2026-09-09',
      ),
      const StationFacilityInfo(
        id: 'toilet-1',
        stationId: 'station-geumnamno-4ga',
        exitId: '',
        type: 'TOILET',
        name: '화장실',
        floorFrom: 'B1',
        floorTo: 'B1',
        description: '개찰구 밖',
        status: 'NORMAL',
        dataConfidence: 'HIGH',
        lastUpdatedAt: '2026-09-09',
      ),
      for (final type in const [
        'ELEVATOR',
        'PARKING',
        'BICYCLE',
        'DOCUMENT_MACHINE',
        'CUSTOMER_CENTER',
        'WHEELCHAIR_LIFT',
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
      final titleRect = tester.getRect(find.text('시설정보'));
      final tagRect = tester.getRect(
        find.byKey(const Key('stationFacilityTagItem-승강장 양쪽')),
      );
      final dividerRect = tester.getRect(
        find.byKey(const Key('stationFacilityDivider')),
      );
      final summaryRect = tester.getRect(_summary);

      expect(titleRect.bottom, lessThanOrEqualTo(tagRect.top));
      expect(tagRect.bottom, lessThanOrEqualTo(dividerRect.top));
      expect(dividerRect.bottom, lessThanOrEqualTo(summaryRect.top));
      expect(summaryRect.left, greaterThanOrEqualTo(0));
      expect(summaryRect.right, lessThanOrEqualTo(360));
    }
  });
}
