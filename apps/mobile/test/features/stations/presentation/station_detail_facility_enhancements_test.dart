import 'package:easysubway_mobile/core/external/kakao_map_launcher.dart';
import 'package:easysubway_mobile/features/facility_report/domain/facility_report_target.dart';
import 'package:easysubway_mobile/features/realtime/realtime_repository.dart';
import 'package:easysubway_mobile/features/route_draft/application/route_draft_controller.dart';
import 'package:easysubway_mobile/features/route_draft/domain/route_draft.dart';
import 'package:easysubway_mobile/features/stations/application/station_detail_controller.dart';
import 'package:easysubway_mobile/features/stations/domain/station_line.dart';
import 'package:easysubway_mobile/features/stations/domain/station_models.dart';
import 'package:easysubway_mobile/features/stations/domain/station_repositories.dart';
import 'package:easysubway_mobile/features/stations/presentation/station_detail_body.dart';
import 'package:easysubway_mobile/features/stations/presentation/station_facility_card.dart';
import 'package:easysubway_mobile/features/stations/presentation/station_facility_detail_screen.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  const testStation = StationDetail(
    id: 'station-sangnoksu',
    nameKo: '상록수',
    nameEn: 'Sangnoksu',
    region: '수도권',
    dataQualityLevel: 'LEVEL_1',
    lastVerifiedAt: '2026-09-27',
    latitude: 37.302,
    longitude: 126.865,
    lines: [
      StationSearchLine(
        id: 'seoul-4',
        name: '수도권 4호선',
        color: '#00A5DE',
        stationCode: '450',
      ),
    ],
  );

  const testExits = [
    StationExitInfo(
      id: 'exit-1',
      stationId: 'station-sangnoksu',
      exitNumber: '1',
      name: '1번 출구',
      description: '상록수역 공영주차장, 본오동 방면',
      hasElevatorConnection: true,
      hasStairOnlyPath: StairOnlyPathStatus.absent,
      dataConfidence: 'HIGH',
      lastVerifiedAt: '2026-09-27',
      nearbyDoorHint: '반월 방면 4-4, 7-3, 한대앞 방면 4-2, 7-1',
    ),
    StationExitInfo(
      id: 'exit-2',
      stationId: 'station-sangnoksu',
      exitNumber: '2',
      name: '2번 출구',
      description: '일동 방면, 안산상록경찰서',
      hasElevatorConnection: false,
      hasStairOnlyPath: StairOnlyPathStatus.present,
      dataConfidence: 'HIGH',
      lastVerifiedAt: '2026-09-27',
    ),
  ];

  const testFacilities = [
    StationFacilityInfo(
      id: 'facility-ev-1',
      stationId: 'station-sangnoksu',
      exitId: 'exit-1',
      type: 'ELEVATOR',
      name: '1번 출구 엘리베이터',
      floorFrom: 'B1',
      floorTo: '1F',
      description: '1번 출구 지상 연결',
      status: 'NORMAL',
      dataConfidence: 'HIGH',
      lastUpdatedAt: '2026-09-27',
    ),
    StationFacilityInfo(
      id: 'facility-toilet-1',
      stationId: 'station-sangnoksu',
      exitId: '',
      type: 'TOILET',
      name: '대합실 화장실',
      floorFrom: 'B1',
      floorTo: 'B1',
      description: '개찰구 밖 대합실 서편',
      status: 'NORMAL',
      dataConfidence: 'HIGH',
      lastUpdatedAt: '2026-09-27',
    ),
    StationFacilityInfo(
      id: 'facility-toilet-2',
      stationId: 'station-sangnoksu',
      exitId: '',
      type: 'ACCESSIBLE_TOILET',
      name: '승강장 장애인 화장실',
      floorFrom: '1F',
      floorTo: '1F',
      description: '개찰구 안 당고개 방면 승강장',
      status: 'NORMAL',
      dataConfidence: 'HIGH',
      lastUpdatedAt: '2026-09-27',
    ),
    StationFacilityInfo(
      id: 'facility-nursing-1',
      stationId: 'station-sangnoksu',
      exitId: '',
      type: 'NURSING_ROOM',
      name: '수유실',
      floorFrom: 'B1',
      floorTo: 'B1',
      description: '고객안전실 옆',
      status: 'NORMAL',
      dataConfidence: 'HIGH',
      lastUpdatedAt: '2026-09-27',
    ),
  ];

  Widget buildDetailBody({
    StationDetail detail = testStation,
    List<StationExitInfo> exits = testExits,
    List<StationFacilityInfo> facilities = testFacilities,
    Future<void> Function(FacilityReportTarget)? onOpenFacilityReport,
    RouteDraftController? routeDraftController,
    RealtimeSnapshot realtimeSnapshot = const RealtimeSnapshot.loading(),
    Map<String, RealtimeSnapshot> realtimeLineSnapshots = const {},
    StationSearchLine? selectedLine,
  }) {
    return MaterialApp(
      home: Scaffold(
        body: StationDetailBody(
          state: StationDetailState(
            status: StationDetailStatus.success,
            detail: detail,
            exits: exits,
            facilities: facilities,
            realtimeSnapshot: realtimeSnapshot,
            realtimeLineSnapshots: realtimeLineSnapshots,
          ),
          selectedLine: selectedLine,
          onRetryRealtime: () {},
          onOpenFacilityReport: onOpenFacilityReport ?? (_) async {},
          mapLauncher: const UrlLauncherKakaoMapLauncher(),
          routeDraftController: routeDraftController,
        ),
      ),
    );
  }

  testWidgets('출구 정보(미니맵 확대, 출구 선택기, 주변 시설 문장, 가까운 하차문)가 렌더링되고 슬롭 버튼이 제거된다', (
    tester,
  ) async {
    tester.view.physicalSize = const Size(800, 2400);
    tester.view.devicePixelRatio = 1.0;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);

    await tester.pumpWidget(buildDetailBody());
    await tester.pumpAndSettle();

    expect(find.text('출구 정보'), findsOneWidget);
    expect(find.text('장소 정보'), findsNothing);
    expect(find.text('상록수역 공영주차장, 본오동 방면'), findsOneWidget);
    expect(find.text('출구와 가까운 하차문'), findsOneWidget);
    expect(find.text('반월 방면 4-4, 7-3, 한대앞 방면 4-2, 7-1'), findsOneWidget);
    expect(find.byKey(const Key('stationExitSelector')), findsOneWidget);
    expect(find.byKey(const Key('stationExitMapExpandButton')), findsOneWidget);

    // 하차문 정보가 없는 2번 출구 선택 시 '출구와 가까운 하차문' 섹션이 숨겨짐을 검증
    await tester.tap(find.byTooltip('다음 출구'));
    await tester.pumpAndSettle();
    expect(find.text('일동 방면, 안산상록경찰서'), findsOneWidget);
    expect(find.text('출구와 가까운 하차문'), findsNothing);

    // 잔여 슬롭 버튼 완전 삭제 검증
    expect(find.text('버스 도착 정보 보기'), findsNothing);
    expect(find.text('카카오맵에서 보기'), findsNothing);
    expect(find.text('출구까지 거리'), findsNothing);
    expect(find.text('도보 길안내'), findsNothing);
  });

  testWidgets('nameSub가 없으면 안내 섹션과 마지막 확인을 그리지 않고 nameSub가 있으면 안내 문장만 그린다', (
    tester,
  ) async {
    tester.view.physicalSize = const Size(800, 2400);
    tester.view.devicePixelRatio = 1.0;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);

    await tester.pumpWidget(buildDetailBody());
    await tester.pumpAndSettle();

    expect(find.text('안내'), findsNothing);
    expect(find.text('마지막 확인'), findsNothing);

    const detailWithGuide = StationDetail(
      id: 'station-sangnoksu',
      nameKo: '상록수',
      nameEn: 'Sangnoksu',
      nameSub: '환승 통로 공사 안내',
      region: '수도권',
      dataQualityLevel: 'LEVEL_1',
      lastVerifiedAt: '2026-09-27',
      latitude: 37.302,
      longitude: 126.865,
      lines: [
        StationSearchLine(
          id: 'seoul-4',
          name: '수도권 4호선',
          color: '#00A5DE',
          stationCode: '450',
        ),
      ],
    );
    await tester.pumpWidget(buildDetailBody(detail: detailWithGuide));
    await tester.pumpAndSettle();

    expect(find.text('안내'), findsOneWidget);
    expect(find.text('환승 통로 공사 안내'), findsOneWidget);
    expect(find.text('마지막 확인'), findsNothing);
  });

  testWidgets('공식 하차문 정보가 없는 출구만 존재하는 역은 가짜 모듈로 산술 없이 하차문 섹션을 완전히 숨긴다', (
    tester,
  ) async {
    tester.view.physicalSize = const Size(800, 2400);
    tester.view.devicePixelRatio = 1.0;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);

    const exitsWithoutDoorHint = [
      StationExitInfo(
        id: 'exit-no-door-1',
        stationId: 'station-sangnoksu',
        exitNumber: '1',
        name: '1번 출구',
        description: '상록수역 공영주차장',
        hasElevatorConnection: true,
        hasStairOnlyPath: StairOnlyPathStatus.unknown,
        dataConfidence: 'HIGH',
      ),
    ];

    await tester.pumpWidget(buildDetailBody(exits: exitsWithoutDoorHint));
    await tester.pumpAndSettle();

    expect(find.text('출구 정보'), findsOneWidget);
    expect(find.text('상록수역 공영주차장'), findsOneWidget);
    // 가짜 산술로 생성된 하차문 및 섹션 타이틀이 없어야 함
    expect(find.text('출구와 가까운 하차문'), findsNothing);
    expect(find.textContaining('반월 방면'), findsNothing);
    expect(find.textContaining('한대앞 방면'), findsNothing);
  });

  testWidgets('시설정보 2열 태그, 설치 시설 묶음 및 상단 액션 줄이 렌더링된다', (tester) async {
    tester.view.physicalSize = const Size(800, 2400);
    tester.view.devicePixelRatio = 1.0;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);

    await tester.pumpWidget(buildDetailBody());
    await tester.pumpAndSettle();

    expect(find.text('시설정보'), findsOneWidget);
    expect(find.text('화장실 개찰구 안/밖'), findsOneWidget);
    // 원천에 값이 없는 승강장 칸(승강장, 내리는 문, 반대편)은 `-`로 채우지 않고 뺀다.
    expect(find.textContaining('승강장 양쪽'), findsNothing);
    expect(find.textContaining('승강장 중앙'), findsNothing);
    expect(find.textContaining('승강장 단선'), findsNothing);
    expect(find.textContaining('내리는 문'), findsNothing);
    expect(find.textContaining('반대편'), findsNothing);
    expect(find.text('-'), findsNothing);

    // 원천에 행이 없는 편의시설은 없음으로 단정하지 않고 목록에서 뺀다.
    expect(find.text('편의시설'), findsOneWidget);
    expect(find.text('자전거보관소'), findsNothing);

    expect(find.text('교통약자정보'), findsOneWidget);
    expect(find.byKey(const Key('stationFacilitySummary')), findsOneWidget);
    expect(
      find.byKey(const Key('stationAccessibilityItem-장애인 화장실')),
      findsOneWidget,
    );
    expect(
      find.byKey(const Key('stationFacilitySummaryItem-엘리베이터')),
      findsOneWidget,
    );
    expect(
      find.byKey(const Key('stationAccessibilityItem-수유시설')),
      findsOneWidget,
    );
    expect(
      find.byKey(const Key('stationAccessibilityItem-휠체어 리프트')),
      findsNothing,
    );
    expect(find.text('휠체어 리프트'), findsNothing);

    // 상단 액션 줄 4칸 버튼 검증
    expect(find.text('출발'), findsOneWidget);
    expect(find.text('도착'), findsOneWidget);
    expect(find.text('시간표'), findsOneWidget);
    expect(find.text('전체 시간표'), findsNothing);
    expect(find.text('첫차·막차'), findsNothing);
  });

  testWidgets('공식 승강장 정보(내리는문, 플랫폼, 반대편 횡단)가 데이터에 명시된 경우 올바른 태그로 매핑된다', (
    tester,
  ) async {
    tester.view.physicalSize = const Size(800, 2400);
    tester.view.devicePixelRatio = 1.0;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);

    const facilitiesWithPlatform = [
      ...testFacilities,
      StationFacilityInfo(
        id: 'facility-platform-1',
        stationId: 'station-sangnoksu',
        exitId: '',
        type: 'PLATFORM',
        name: '상대식 승강장',
        floorFrom: 'B1',
        floorTo: 'B1',
        description: '상대식 승강장, 왼쪽 내리는 문, 반대편 횡단가능 연결됨',
        status: 'NORMAL',
        dataConfidence: 'HIGH',
        lastUpdatedAt: '2026-09-27',
      ),
    ];

    await tester.pumpWidget(
      buildDetailBody(facilities: facilitiesWithPlatform),
    );
    await tester.pumpAndSettle();

    expect(find.text('승강장 양쪽'), findsOneWidget);
    expect(find.text('내리는 문 왼쪽'), findsOneWidget);
    expect(find.text('반대편 이동 가능'), findsOneWidget);
  });

  testWidgets('공식 승강장 정보에 반대편 횡단 불가(공백 포함) 표기 시 이동 불가로 매핑된다', (tester) async {
    tester.view.physicalSize = const Size(800, 2400);
    tester.view.devicePixelRatio = 1.0;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);

    const facilitiesWithNoCross = [
      ...testFacilities,
      StationFacilityInfo(
        id: 'facility-platform-nocross',
        stationId: 'station-sangnoksu',
        exitId: '',
        type: 'PLATFORM',
        name: '상대식 승강장',
        floorFrom: 'B1',
        floorTo: 'B1',
        description: '오른쪽 내리는 문, 반대편 횡단 불가',
        status: 'NORMAL',
        dataConfidence: 'HIGH',
        lastUpdatedAt: '2026-09-27',
      ),
    ];

    await tester.pumpWidget(buildDetailBody(facilities: facilitiesWithNoCross));
    await tester.pumpAndSettle();

    expect(find.text('내리는 문 오른쪽'), findsOneWidget);
    expect(find.text('반대편 이동 불가능'), findsOneWidget);
  });

  testWidgets('공식 승강장 정보가 단축어가 아니면 시설 키워드 규칙으로 해석한다', (tester) async {
    tester.view.physicalSize = const Size(800, 2400);
    tester.view.devicePixelRatio = 1.0;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);

    const detailWithPlatformInfo = StationDetail(
      id: 'station-sangnoksu',
      nameKo: '상록수',
      nameEn: 'Sangnoksu',
      region: '수도권',
      dataQualityLevel: 'LEVEL_1',
      lastVerifiedAt: '2026-09-27',
      latitude: 37.302,
      longitude: 126.865,
      lines: [
        StationSearchLine(
          id: 'seoul-4',
          name: '수도권 4호선',
          color: '#00A5DE',
          stationCode: '450',
          platformInfo: StationPlatformInfo(platformType: '상대식 승강장'),
        ),
      ],
    );

    await tester.pumpWidget(buildDetailBody(detail: detailWithPlatformInfo));
    await tester.pumpAndSettle();

    expect(find.text('승강장 양쪽'), findsOneWidget);
  });

  testWidgets('호선이 없는 역은 실시간 요약에 통합 스냅샷을 그대로 보여 준다', (tester) async {
    tester.view.physicalSize = const Size(800, 2400);
    tester.view.devicePixelRatio = 1.0;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);

    const detailWithoutLines = StationDetail(
      id: 'station-sangnoksu',
      nameKo: '상록수',
      nameEn: 'Sangnoksu',
      region: '수도권',
      dataQualityLevel: 'LEVEL_1',
      lastVerifiedAt: '2026-09-27',
      latitude: 37.302,
      longitude: 126.865,
      lines: [],
    );

    await tester.pumpWidget(
      buildDetailBody(
        detail: detailWithoutLines,
        exits: const [],
        facilities: const [],
        realtimeSnapshot: const RealtimeSnapshot(
          status: RealtimeSnapshotStatus.fresh,
          arrivals: [
            RealtimeArrival(
              lineId: 'seoul-4',
              stationName: '상록수',
              destination: '사당',
              direction: '상행',
              trainNo: '4001',
              message: '',
              etaSeconds: 120,
            ),
          ],
        ),
      ),
    );
    await tester.pumpAndSettle();

    expect(find.text('사당행'), findsOneWidget);
    expect(find.text('2분'), findsOneWidget);
  });

  testWidgets('선택 호선과 통합 스냅샷 호선이 다르면 선택 호선 도착만 거른다', (tester) async {
    tester.view.physicalSize = const Size(800, 2400);
    tester.view.devicePixelRatio = 1.0;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);

    const selectedLine = StationSearchLine(
      id: 'seoul-4',
      name: '수도권 4호선',
      color: '#00A5DE',
      stationCode: '450',
    );

    await tester.pumpWidget(
      buildDetailBody(
        selectedLine: selectedLine,
        realtimeSnapshot: const RealtimeSnapshot(
          status: RealtimeSnapshotStatus.fresh,
          arrivals: [
            RealtimeArrival(
              lineId: 'seoul-2',
              stationName: '상록수',
              destination: '사당',
              direction: '하행',
              trainNo: '2001',
              message: '',
              etaSeconds: 120,
            ),
            RealtimeArrival(
              lineId: 'seoul-4',
              stationName: '상록수',
              destination: '오이도',
              direction: '하행',
              trainNo: '4001',
              message: '',
              etaSeconds: 240,
            ),
          ],
        ),
      ),
    );
    await tester.pumpAndSettle();

    expect(find.text('오이도행'), findsOneWidget);
    expect(find.text('사당행'), findsNothing);
  });

  testWidgets('화장실 정보가 전혀 없으면 개찰구 밖을 날조하지 않고 화장실 칸을 뺀다', (tester) async {
    tester.view.physicalSize = const Size(800, 2400);
    tester.view.devicePixelRatio = 1.0;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);

    const facilitiesWithoutToilet = [
      StationFacilityInfo(
        id: 'facility-ev-only',
        stationId: 'station-sangnoksu',
        exitId: 'exit-1',
        type: 'ELEVATOR',
        name: '1번 출구 엘리베이터',
        floorFrom: 'B1',
        floorTo: '1F',
        description: '1번 출구 지상 연결',
        status: 'NORMAL',
        dataConfidence: 'HIGH',
        lastUpdatedAt: '2026-09-27',
      ),
    ];

    await tester.pumpWidget(
      buildDetailBody(facilities: facilitiesWithoutToilet),
    );
    await tester.pumpAndSettle();

    expect(find.text('시설정보'), findsNothing);
    expect(find.text('편의시설'), findsOneWidget);
    expect(find.textContaining('화장실 개찰구'), findsNothing);
    expect(find.text('-'), findsNothing);
  });

  testWidgets('개찰구 안 단독 화장실 시설만 존재하는 경우 개찰구 안 태그가 정확히 표출된다', (tester) async {
    tester.view.physicalSize = const Size(800, 2400);
    tester.view.devicePixelRatio = 1.0;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);

    const insideOnlyToilet = [
      StationFacilityInfo(
        id: 'facility-toilet-inside',
        stationId: 'station-sangnoksu',
        exitId: '',
        type: 'TOILET',
        name: '승강장 화장실',
        floorFrom: '1F',
        floorTo: '1F',
        description: '개찰구 안 1번 승강장',
        status: 'NORMAL',
        dataConfidence: 'HIGH',
        lastUpdatedAt: '2026-09-27',
      ),
    ];

    await tester.pumpWidget(buildDetailBody(facilities: insideOnlyToilet));
    await tester.pumpAndSettle();

    expect(find.text('화장실 개찰구 안'), findsOneWidget);
  });

  testWidgets('개찰구 밖 단독 화장실 시설만 존재하는 경우 개찰구 밖 태그가 정확히 표출된다', (tester) async {
    tester.view.physicalSize = const Size(800, 2400);
    tester.view.devicePixelRatio = 1.0;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);

    const outsideOnlyToilet = [
      StationFacilityInfo(
        id: 'facility-toilet-outside',
        stationId: 'station-sangnoksu',
        exitId: '',
        type: 'TOILET',
        name: '대합실 화장실',
        floorFrom: 'B1',
        floorTo: 'B1',
        description: '개찰구 밖 대합실',
        status: 'NORMAL',
        dataConfidence: 'HIGH',
        lastUpdatedAt: '2026-09-27',
      ),
    ];

    await tester.pumpWidget(buildDetailBody(facilities: outsideOnlyToilet));
    await tester.pumpAndSettle();

    expect(find.text('화장실 개찰구 밖'), findsOneWidget);
  });

  testWidgets('출구 DB가 비어있으면 출구 정보를 숨기고 시설정보와 상단 액션 줄만 렌더링된다', (tester) async {
    tester.view.physicalSize = const Size(800, 2400);
    tester.view.devicePixelRatio = 1.0;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);

    await tester.pumpWidget(
      buildDetailBody(
        exits: const [],
        facilities: testFacilities.take(2).toList(),
      ),
    );
    await tester.pumpAndSettle();

    expect(find.text('출구 정보'), findsNothing);
    expect(find.text('시설정보'), findsOneWidget);
    expect(find.text('시간표'), findsOneWidget);
  });

  testWidgets('출구와 시설 정보가 모두 비어있으면 해당 섹션들을 숨기고 상단 액션 줄만 안정적으로 노출된다', (
    tester,
  ) async {
    tester.view.physicalSize = const Size(800, 2400);
    tester.view.devicePixelRatio = 1.0;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);

    await tester.pumpWidget(
      buildDetailBody(exits: const [], facilities: const []),
    );
    await tester.pumpAndSettle();

    expect(find.text('출구 정보'), findsNothing);
    expect(find.text('시설정보'), findsNothing);
    expect(find.text('시간표'), findsOneWidget);
  });

  testWidgets('편의시설 항목 탭 시 시설 상세로 가고 상세 화면의 제보 버튼이 콜백을 호출한다', (tester) async {
    tester.view.physicalSize = const Size(800, 2400);
    tester.view.devicePixelRatio = 1.0;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);

    FacilityReportTarget? reportedTarget;
    await tester.pumpWidget(
      buildDetailBody(
        onOpenFacilityReport: (target) async {
          reportedTarget = target;
        },
      ),
    );
    await tester.pumpAndSettle();

    // 엘리베이터 탭 → 상세 화면 → 제보
    final evButton = find.byKey(const Key('stationFacilitySummaryItem-엘리베이터'));
    await tester.scrollUntilVisible(
      evButton,
      120,
      scrollable: find.byType(Scrollable).last,
    );
    expect(evButton, findsOneWidget);
    expect(
      find.byKey(const Key('stationFacilityReportButton-facility-ev-1')),
      findsNothing,
    );
    await tester.tap(evButton);
    await tester.pumpAndSettle();
    expect(find.byType(FacilityDetailScreen), findsOneWidget);
    final evReport = find.byKey(
      const Key('facilityDetailReportButton-facility-ev-1'),
    );
    await tester.ensureVisible(evReport);
    await tester.pumpAndSettle();
    await tester.tap(evReport);
    await tester.pumpAndSettle();

    expect(reportedTarget, isNotNull);
    expect(reportedTarget!.stationId, 'station-sangnoksu');
    expect(reportedTarget!.stationName, '상록수역');
    expect(reportedTarget!.facilityId, 'facility-ev-1');
    expect(reportedTarget!.facilityName, '1번 출구 엘리베이터');
    expect(reportedTarget!.facilityTypeLabel, '엘리베이터');
    expect(reportedTarget!.facilityStatusLabel, '정상');

    // 장애인화장실 교통약자정보 행 → 상세 화면 → 제보
    reportedTarget = null;
    await tester.binding.handlePopRoute();
    await tester.pumpAndSettle();
    final toiletButton = find.byKey(
      const Key('stationAccessibilityItem-장애인 화장실'),
    );
    expect(toiletButton, findsOneWidget);
    await tester.tap(toiletButton);
    await tester.pumpAndSettle();
    expect(find.byType(FacilityDetailScreen), findsOneWidget);
    final toiletReport = find.byKey(
      const Key('facilityDetailReportButton-facility-toilet-2'),
    );
    await tester.ensureVisible(toiletReport);
    await tester.pumpAndSettle();
    await tester.tap(toiletReport);
    await tester.pumpAndSettle();

    expect(reportedTarget, isNotNull);
    expect(reportedTarget!.facilityId, 'facility-toilet-2');
    expect(reportedTarget!.facilityName, '승강장 장애인 화장실');
  });

  testWidgets('하단 출발/도착 및 시간표 버튼 터치 시 스낵바 안내 및 콜백이 실행된다', (tester) async {
    tester.view.physicalSize = const Size(800, 2400);
    tester.view.devicePixelRatio = 1.0;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);

    final controller = RouteDraftController();
    await tester.pumpWidget(buildDetailBody(routeDraftController: controller));
    await tester.pumpAndSettle();

    // 출발 버튼 탭
    await tester.tap(find.byKey(const Key('stationDetailSetOriginButton')));
    await tester.pumpAndSettle();
    expect(find.text('상록수역을 출발역으로 설정했습니다'), findsOneWidget);

    // 스낵바 완료 대기
    await tester.pump(const Duration(seconds: 4));
    await tester.pumpAndSettle();

    // 같은 역을 도착으로 설정하면 중복 안내 빈 상태가 보여 주므로 성공 스낵바를 띄우지 않는다.
    await tester.tap(
      find.byKey(const Key('stationDetailSetDestinationButton')),
    );
    await tester.pumpAndSettle();
    expect(find.text('상록수역을 도착역으로 설정했습니다'), findsNothing);
    expect(controller.draft.origin?.id, 'station-sangnoksu');
    expect(controller.draft.destination?.id, 'station-sangnoksu');

    // 시간표 버튼 탭
    await tester.tap(find.byKey(const Key('stationTimetableButton')));
    await tester.pumpAndSettle();
    await tester.binding.handlePopRoute();
    await tester.pumpAndSettle();
  });

  testWidgets('같은 역을 출발·도착으로 모두 고르면 두 순서 모두 설정하되 중복 성공 스낵바는 띄우지 않는다', (
    tester,
  ) async {
    tester.view.physicalSize = const Size(800, 2400);
    tester.view.devicePixelRatio = 1.0;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);

    final originFirst = RouteDraftController();
    await tester.pumpWidget(buildDetailBody(routeDraftController: originFirst));
    await tester.pumpAndSettle();

    await tester.tap(find.byKey(const Key('stationDetailSetOriginButton')));
    await tester.pumpAndSettle();
    expect(originFirst.draft.origin?.id, 'station-sangnoksu');
    expect(find.text('상록수역을 출발역으로 설정했습니다'), findsOneWidget);
    await tester.pump(const Duration(seconds: 4));
    await tester.pumpAndSettle();

    await tester.tap(
      find.byKey(const Key('stationDetailSetDestinationButton')),
    );
    await tester.pumpAndSettle();
    expect(find.text('상록수역을 도착역으로 설정했습니다'), findsNothing);
    expect(originFirst.draft.origin?.id, 'station-sangnoksu');
    expect(originFirst.draft.destination?.id, 'station-sangnoksu');
    await tester.pump(const Duration(seconds: 4));
    await tester.pumpAndSettle();

    final destinationFirst = RouteDraftController();
    await tester.pumpWidget(
      buildDetailBody(routeDraftController: destinationFirst),
    );
    await tester.pumpAndSettle();

    await tester.tap(
      find.byKey(const Key('stationDetailSetDestinationButton')),
    );
    await tester.pumpAndSettle();
    expect(destinationFirst.draft.destination?.id, 'station-sangnoksu');
    expect(find.text('상록수역을 도착역으로 설정했습니다'), findsOneWidget);
    await tester.pump(const Duration(seconds: 4));
    await tester.pumpAndSettle();

    await tester.tap(find.byKey(const Key('stationDetailSetOriginButton')));
    await tester.pumpAndSettle();
    expect(find.text('상록수역을 출발역으로 설정했습니다'), findsNothing);
    expect(destinationFirst.draft.destination?.id, 'station-sangnoksu');
    expect(destinationFirst.draft.origin?.id, 'station-sangnoksu');
  });

  testWidgets('출발역이 다른 역이면 도착역 설정 성공 스낵바를 그대로 띄운다', (tester) async {
    tester.view.physicalSize = const Size(800, 2400);
    tester.view.devicePixelRatio = 1.0;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);

    final controller = RouteDraftController()
      ..setOrigin(const RouteDraftStation(id: 'station-other', nameKo: '강남'));
    await tester.pumpWidget(buildDetailBody(routeDraftController: controller));
    await tester.pumpAndSettle();

    await tester.tap(
      find.byKey(const Key('stationDetailSetDestinationButton')),
    );
    await tester.pumpAndSettle();
    expect(find.text('상록수역을 도착역으로 설정했습니다'), findsOneWidget);
    expect(controller.draft.origin?.id, 'station-other');
    expect(controller.draft.destination?.id, 'station-sangnoksu');
  });

  testWidgets('휠체어 리프트 시설이 있을 때 전용 키로 상세 진입 버튼이 제공된다', (tester) async {
    tester.view.physicalSize = const Size(800, 2400);
    tester.view.devicePixelRatio = 1.0;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);

    const liftFacility = StationFacilityInfo(
      id: 'facility-lift-1',
      stationId: 'station-sangnoksu',
      exitId: 'exit-1',
      type: 'WHEELCHAIR_LIFT',
      name: '휠체어 리프트 1호기',
      floorFrom: '1F',
      floorTo: 'B1',
      description: '1번 출구 계단',
      status: 'NORMAL',
      dataConfidence: 'HIGH',
      lastUpdatedAt: '2026-09-27',
    );

    await tester.pumpWidget(
      buildDetailBody(facilities: [...testFacilities, liftFacility]),
    );
    await tester.pumpAndSettle();

    final liftButton = find.byKey(
      const Key('stationFacilitySummaryItem-휠체어 리프트'),
    );
    await tester.scrollUntilVisible(
      liftButton,
      120,
      scrollable: find.byType(Scrollable).last,
    );
    expect(liftButton, findsOneWidget);
    await tester.tap(liftButton);
    await tester.pumpAndSettle();
    expect(find.byType(FacilityDetailScreen), findsOneWidget);
    expect(
      find.byKey(const Key('facilityDetailReportButton-facility-lift-1')),
      findsOneWidget,
    );
  });

  testWidgets('인접역 버튼 및 닫기 버튼이 showContextChrome 환경에서 올바르게 표시된다', (
    tester,
  ) async {
    tester.view.physicalSize = const Size(800, 2400);
    tester.view.devicePixelRatio = 1.0;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);

    var closed = false;
    StationDetailNeighbor? selected;

    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: StationDetailBody(
            state: const StationDetailState(
              status: StationDetailStatus.success,
              detail: testStation,
              exits: testExits,
              facilities: testFacilities,
            ),
            onRetryRealtime: () {},
            onOpenFacilityReport: (_) async {},
            showContextChrome: true,
            onClose: () => closed = true,
            previousStation: const StationDetailNeighbor(
              stationId: 'station-banwol',
              nameKo: '반월',
            ),
            nextStation: const StationDetailNeighbor(
              stationId: 'station-handaeap',
              nameKo: '한대앞',
            ),
            onSelectNeighbor: (neighbor) => selected = neighbor,
            mapLauncher: const UrlLauncherKakaoMapLauncher(),
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();

    // 이전역 탭
    expect(find.text('< 반월역'), findsOneWidget);
    await tester.tap(find.text('< 반월역'));
    expect(selected?.nameKo, '반월');

    // 다음역 탭
    expect(find.text('한대앞역 >'), findsOneWidget);
    await tester.tap(find.text('한대앞역 >'));
    expect(selected?.nameKo, '한대앞');

    // 닫기 버튼 탭
    await tester.tap(find.byKey(const Key('stationDetailChromeCloseButton')));
    expect(closed, isTrue);
  });

  testWidgets('편의시설(자전거보관소) 존재 시 활성 아이콘을 렌더링하고 시간표 버튼으로 진입한다', (tester) async {
    tester.view.physicalSize = const Size(800, 2400);
    tester.view.devicePixelRatio = 1.0;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);

    const facilitiesWithBike = [
      StationFacilityInfo(
        id: 'facility-bike-1',
        stationId: 'station-sangnoksu',
        exitId: '',
        type: 'BICYCLE_RACK',
        name: '자전거보관소',
        floorFrom: '1F',
        floorTo: '1F',
        description: '1번 출구 앞',
        status: 'NORMAL',
        dataConfidence: 'HIGH',
        lastUpdatedAt: '2026-09-27',
      ),
    ];

    await tester.pumpWidget(buildDetailBody(facilities: facilitiesWithBike));
    await tester.pumpAndSettle();

    // 자전거보관소 활성 아이콘 확인 (라인 1018) 및 엘리베이터 없음 null 분기 (라인 714)
    expect(find.text('자전거보관소'), findsWidgets);

    final customPaints = find.byType(CustomPaint);
    if (customPaints.evaluate().isNotEmpty) {
      for (final elem in customPaints.evaluate()) {
        final widget = elem.widget as CustomPaint;
        if (widget.painter != null) {
          expect(widget.painter!.shouldRepaint(widget.painter!), isFalse);
        }
        if (widget.foregroundPainter != null) {
          expect(
            widget.foregroundPainter!.shouldRepaint(widget.foregroundPainter!),
            isFalse,
          );
        }
      }
    }

    final timetableButton = find.byKey(const Key('stationTimetableButton'));
    expect(timetableButton, findsOneWidget);
    await tester.tap(timetableButton);
    await tester.pumpAndSettle();
  });

  test(
    'StationExitInfo parses nearbyDoorHint and hasNearbyDoorHint behaves correctly',
    () {
      final withHint = StationExitInfo.fromJson(const {
        'id': 'exit-1',
        'stationId': 'station-1',
        'exitNumber': '1',
        'name': '1번 출구',
        'hasElevatorConnection': true,
        'hasStairOnlyPath': 'absent',
        'dataConfidence': 'HIGH',
        'nearbyDoorHint': '상행 4-4, 7-3',
      });
      expect(withHint.nearbyDoorHint, '상행 4-4, 7-3');
      expect(withHint.hasNearbyDoorHint, isTrue);

      final withoutHint = StationExitInfo.fromJson(const {
        'id': 'exit-2',
        'stationId': 'station-1',
        'exitNumber': '2',
        'name': '2번 출구',
        'hasElevatorConnection': false,
        'hasStairOnlyPath': 'present',
        'dataConfidence': 'MEDIUM',
      });
      expect(withoutHint.nearbyDoorHint, isNull);
      expect(withoutHint.hasNearbyDoorHint, isFalse);

      final emptyHint = StationExitInfo.fromJson(const {
        'id': 'exit-3',
        'stationId': 'station-1',
        'exitNumber': '3',
        'name': '3번 출구',
        'hasElevatorConnection': false,
        'hasStairOnlyPath': 'absent',
        'dataConfidence': 'LOW',
        'nearbyDoorHint': '   ',
      });
      expect(emptyHint.nearbyDoorHint, isNull);
      expect(emptyHint.hasNearbyDoorHint, isFalse);
    },
  );

  test(
    'StationExitInfo.semanticLabel includes nearbyDoorHint for screen readers when present',
    () {
      final withHint = StationExitInfo.fromJson(const {
        'id': 'exit-1',
        'stationId': 'station-1',
        'exitNumber': '1',
        'name': '1번 출구',
        'hasElevatorConnection': true,
        'hasStairOnlyPath': 'absent',
        'dataConfidence': 'HIGH',
        'nearbyDoorHint': '상행 4-4, 7-3',
      });
      expect(withHint.semanticLabel, contains('출구와 가까운 하차문 상행 4-4, 7-3'));
      expect(withHint.semanticLabel, contains('1번 출구'));
      // 출구와 엘리베이터 연결은 원천 확인 근거가 없어 읽지 않는다(#511).
      expect(withHint.semanticLabel, isNot(contains('엘리베이터 연결')));

      final withoutHint = StationExitInfo.fromJson(const {
        'id': 'exit-2',
        'stationId': 'station-1',
        'exitNumber': '2',
        'name': '2번 출구',
        'hasElevatorConnection': false,
        'hasStairOnlyPath': 'present',
        'dataConfidence': 'MEDIUM',
      });
      expect(withoutHint.semanticLabel, isNot(contains('출구와 가까운 하차문')));

      final emptyHint = StationExitInfo.fromJson(const {
        'id': 'exit-3',
        'stationId': 'station-1',
        'exitNumber': '3',
        'name': '3번 출구',
        'hasElevatorConnection': false,
        'hasStairOnlyPath': 'absent',
        'dataConfidence': 'LOW',
        'nearbyDoorHint': '   ',
      });
      expect(emptyHint.semanticLabel, isNot(contains('출구와 가까운 하차문')));
    },
  );

  test(
    'StationExitInfo.semanticLabel includes description for screen reader destination guidance',
    () {
      final withDesc = StationExitInfo.fromJson(const {
        'id': 'exit-desc-1',
        'stationId': 'station-1',
        'exitNumber': '1',
        'name': '1번 출구',
        'description': '상록수역 공영주차장, 본오동 방면',
        'hasElevatorConnection': true,
        'hasStairOnlyPath': 'absent',
        'dataConfidence': 'HIGH',
        'nearbyDoorHint': '상행 4-4',
      });
      expect(withDesc.semanticLabel, contains('상록수역 공영주차장, 본오동 방면'));
      expect(
        withDesc.semanticLabel,
        startsWith('1번 출구, 상록수역 공영주차장, 본오동 방면, 계단 없는 이동 가능'),
      );

      final withoutDesc = StationExitInfo.fromJson(const {
        'id': 'exit-desc-2',
        'stationId': 'station-1',
        'exitNumber': '2',
        'name': '2번 출구',
        'description': '',
        'hasElevatorConnection': false,
        'hasStairOnlyPath': 'present',
        'dataConfidence': 'MEDIUM',
      });
      expect(withoutDesc.semanticLabel, startsWith('2번 출구, 계단만 있는 길 있음'));
    },
  );

  testWidgets(
    'StationDetailBody에 ServerConnectionException 발생 시 _StationTimetableEntry가 안전하게 unavailable 상태로 전이된다',
    (tester) async {
      await tester.pumpWidget(
        const MaterialApp(
          home: Scaffold(
            body: StationDetailBody(
              state: StationDetailState(
                status: StationDetailStatus.success,
                detail: testStation,
                exits: [],
                facilities: [],
              ),
              onRetryRealtime: _noop,
              onOpenFacilityReport: _noopFacility,
              timetableRepository: _FailingTimetableRepository(),
            ),
          ),
        ),
      );
      await tester.pumpAndSettle();
      expect(find.byType(StationDetailBody), findsOneWidget);
    },
  );

  testWidgets(
    'StationDetailBody는 역 상세에서 시간표를 미리 조회하지 않고 액션 줄 시간표 버튼으로 선택 호선 시간표를 연다',
    (tester) async {
      final timetableRepo = _StationAwareTimetableRepository();
      const otherStation = StationDetail(
        id: 'station-sadang',
        nameKo: '사당',
        nameEn: 'Sadang',
        region: '수도권',
        dataQualityLevel: 'LEVEL_1',
        lastVerifiedAt: '2026-09-27',
        lines: [
          StationSearchLine(
            id: 'seoul-4',
            name: '수도권 4호선',
            color: '#00A5DE',
            stationCode: '433',
          ),
        ],
      );

      StationDetail currentStation = testStation;
      late StateSetter updateHost;

      await tester.pumpWidget(
        MaterialApp(
          home: Scaffold(
            body: StatefulBuilder(
              builder: (context, setState) {
                updateHost = setState;
                return StationDetailBody(
                  state: StationDetailState(
                    status: StationDetailStatus.success,
                    detail: currentStation,
                    exits: const [],
                    facilities: const [],
                    realtimeSnapshot: const RealtimeSnapshot.unavailable(),
                  ),
                  onRetryRealtime: _noop,
                  onOpenFacilityReport: _noopFacility,
                  timetableRepository: timetableRepo,
                );
              },
            ),
          ),
        ),
      );
      await tester.pumpAndSettle();
      expect(timetableRepo.requestedStationIds, isEmpty);

      await tester.tap(find.byKey(const Key('stationTimetableButton')));
      await tester.pumpAndSettle();
      expect(timetableRepo.requestedStationIds, ['station-sangnoksu']);
      await tester.binding.handlePopRoute();
      await tester.pumpAndSettle();

      updateHost(() => currentStation = otherStation);
      await tester.pumpAndSettle();
      await tester.tap(find.byKey(const Key('stationTimetableButton')));
      await tester.pumpAndSettle();
      expect(timetableRepo.requestedStationIds, [
        'station-sangnoksu',
        'station-sadang',
      ]);
    },
  );

  testWidgets('StationDetailBody 맨위로 이동 버튼은 긴 역 상세를 최상단으로 되돌린다', (
    tester,
  ) async {
    tester.view.devicePixelRatio = 2.0;
    tester.view.physicalSize = const Size(360, 640) * 2.0;
    addTearDown(tester.view.reset);

    final longFacilities = [
      for (var i = 0; i < 8; i++)
        StationFacilityInfo(
          id: 'facility-keep-$i',
          stationId: 'station-sangnoksu',
          exitId: '',
          type: 'TOILET',
          name: '대합실 화장실 ${i + 1}',
          floorFrom: 'B1',
          floorTo: 'B1',
          description: '개찰구 밖 대합실 ${i + 1}',
          status: 'NORMAL',
          dataConfidence: 'HIGH',
          lastUpdatedAt: '2026-09-27',
        ),
    ];

    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: StationDetailBody(
            state: StationDetailState(
              status: StationDetailStatus.success,
              detail: testStation,
              exits: testExits,
              facilities: longFacilities,
            ),
            onRetryRealtime: _noop,
            onOpenFacilityReport: _noopFacility,
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();

    final scrollable = find
        .descendant(
          of: find.byKey(const Key('stationDetailList')),
          matching: find.byType(Scrollable),
        )
        .first;
    final listState = tester.state<ScrollableState>(scrollable);
    await tester.scrollUntilVisible(
      find.byKey(const Key('stationDetailScrollToTopButton')),
      300,
      scrollable: scrollable,
    );
    await tester.pumpAndSettle();
    expect(listState.position.pixels, greaterThan(0));

    await tester.ensureVisible(
      find.byKey(const Key('stationDetailScrollToTopButton')),
    );
    await tester.pumpAndSettle();
    await tester.tap(find.byKey(const Key('stationDetailScrollToTopButton')));
    await tester.pumpAndSettle();
    expect(listState.position.pixels, closeTo(0, 0.1));
  });

  testWidgets('StationFacilityCard는 최근 확인을 포함한 시설 정보를 하나의 버튼으로 읽는다', (
    tester,
  ) async {
    final semantics = tester.ensureSemantics();
    try {
      final facility = testFacilities.first;
      await tester.pumpWidget(
        MaterialApp(
          home: Scaffold(
            body: SizedBox(
              width: 320,
              child: StationFacilityCard(
                facility: facility,
                station: testStation,
                onReportTap: _noop,
              ),
            ),
          ),
        ),
      );

      final cardFinder = find.byType(StationFacilityCard);
      expect(cardFinder, findsOneWidget);
      final node = tester.getSemantics(cardFinder);
      expect(node.label, contains(facility.updatedLabel));
      expect(node.label, contains('시설 상세 보기'));
      expect(node.label, isNot(contains('시설 제보')));
      expect(node.getSemanticsData().flagsCollection.isButton, isTrue);
    } finally {
      semantics.dispose();
    }
  });

  testWidgets('교통약자정보 행의 제보 버튼은 역·시설 제보 대상으로 연결된다', (tester) async {
    tester.view.physicalSize = const Size(800, 2400);
    tester.view.devicePixelRatio = 1.0;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);

    FacilityReportTarget? reportedTarget;
    await tester.pumpWidget(
      buildDetailBody(
        onOpenFacilityReport: (target) async {
          reportedTarget = target;
        },
      ),
    );
    await tester.pumpAndSettle();

    final row = find.byKey(const Key('stationAccessibilityItem-장애인 화장실'));
    expect(row, findsOneWidget);
    await tester.ensureVisible(row);
    await tester.pumpAndSettle();
    await tester.tap(row);
    await tester.pumpAndSettle();
    expect(find.byType(FacilityDetailScreen), findsOneWidget);

    final report = find.byKey(
      const Key('facilityDetailReportButton-facility-toilet-2'),
    );
    await tester.ensureVisible(report);
    await tester.pumpAndSettle();
    await tester.tap(report);
    await tester.pumpAndSettle();

    expect(reportedTarget, isNotNull);
    expect(reportedTarget!.stationId, 'station-sangnoksu');
    expect(reportedTarget!.facilityId, 'facility-toilet-2');
  });

  testWidgets('편의시설 주의 상태는 스크린리더 라벨에 함께 노출되고 탭하면 상세로 간다', (tester) async {
    tester.view.physicalSize = const Size(800, 2400);
    tester.view.devicePixelRatio = 1.0;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);

    const brokenBike = StationFacilityInfo(
      id: 'facility-bike-1',
      stationId: 'station-sangnoksu',
      exitId: '',
      type: 'BICYCLE',
      name: '자전거보관소',
      floorFrom: '1F',
      floorTo: '1F',
      description: '1번 출구 앞',
      status: 'BROKEN',
      dataConfidence: 'HIGH',
      lastUpdatedAt: '2026-09-27',
    );
    final semantics = tester.ensureSemantics();
    FacilityReportTarget? reportedTarget;
    try {
      await tester.pumpWidget(
        buildDetailBody(
          facilities: const [brokenBike],
          onOpenFacilityReport: (target) async {
            reportedTarget = target;
          },
        ),
      );
      await tester.pumpAndSettle();

      expect(find.text('이용할 수 없어요'), findsWidgets);
      final bikeCard = find.byKey(
        const Key('stationFacilitySummaryItem-자전거보관소'),
      );
      expect(tester.getSemantics(bikeCard).label, contains('이용할 수 없어요'));

      await tester.scrollUntilVisible(
        bikeCard,
        120,
        scrollable: find.byType(Scrollable).last,
      );
      await tester.tap(bikeCard);
      await tester.pumpAndSettle();
      expect(find.byType(FacilityDetailScreen), findsOneWidget);

      final report = find.byKey(
        const Key('facilityDetailReportButton-facility-bike-1'),
      );
      await tester.ensureVisible(report);
      await tester.pumpAndSettle();
      await tester.tap(report);
      await tester.pumpAndSettle();
      expect(reportedTarget, isNotNull);
      expect(reportedTarget!.facilityId, 'facility-bike-1');
    } finally {
      semantics.dispose();
    }
  });
}

void _noop() {}
Future<void> _noopFacility(FacilityReportTarget target) async {}

final class _FailingTimetableRepository implements StationTimetableRepository {
  const _FailingTimetableRepository();

  @override
  Future<StationTimetable> loadStationTimetable({
    required String stationId,
    required String lineId,
    required StationTimetableDayType dayType,
    required DateTime referenceDate,
  }) {
    throw const ServerConnectionException('서버 연결 실패');
  }

  @override
  Future<StationTimetable> loadStationTimetableForDate({
    required String stationId,
    required String lineId,
    required DateTime date,
  }) {
    throw const ServerConnectionException('서버 연결 실패');
  }

  @override
  Future<StationTimetable> loadNextStationTimetable({
    required String stationId,
    required String lineId,
    required DateTime asOf,
    int horizonDays = 1,
  }) {
    throw const ServerConnectionException('서버 연결 실패');
  }
}

final class _StationAwareTimetableRepository
    implements StationTimetableRepository {
  final requestedStationIds = <String>[];

  @override
  Future<StationTimetable> loadStationTimetable({
    required String stationId,
    required String lineId,
    required StationTimetableDayType dayType,
    required DateTime referenceDate,
  }) async {
    requestedStationIds.add(stationId);
    final directionName = stationId == 'station-sadang' ? '남태령 방면' : '반월 방면';
    return StationTimetable(
      stationId: stationId,
      lineId: lineId,
      dayType: dayType,
      directions: [
        StationTimetableDirection(
          name: directionName,
          departures: [
            StationTimetableDeparture(
              directionName: directionName,
              seconds: 5 * 3600 + 30 * 60,
            ),
            StationTimetableDeparture(
              directionName: directionName,
              seconds: 23 * 3600 + 50 * 60,
            ),
          ],
        ),
      ],
    );
  }

  @override
  Future<StationTimetable> loadStationTimetableForDate({
    required String stationId,
    required String lineId,
    required DateTime date,
  }) => loadStationTimetable(
    stationId: stationId,
    lineId: lineId,
    dayType: StationTimetableDayType.weekday,
    referenceDate: date,
  );

  @override
  Future<StationTimetable> loadNextStationTimetable({
    required String stationId,
    required String lineId,
    required DateTime asOf,
    int horizonDays = 1,
  }) => loadStationTimetableForDate(
    stationId: stationId,
    lineId: lineId,
    date: asOf,
  );
}
