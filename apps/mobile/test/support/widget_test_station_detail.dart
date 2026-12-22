part of '../widget_test.dart';

void _registerStationDetailWidgetTests() {
  testWidgets('역 상세는 출구와 시설 상태를 쉬운 문구로 보여준다', (tester) async {
    await withClock(Clock.fixed(DateTime(2026, 6, 15)), () async {
      final semanticsHandle = tester.ensureSemantics();
      final repository = FakeStationSearchRepository(
        nextResults: [_stationResult(id: 'station-sangnoksu', name: '상록수')],
        stationDetail: _stationDetail(
          id: 'station-sangnoksu',
          name: '상록수',
          latitude: 37.302795,
          longitude: 126.866489,
        ),
        stationExits: const [
          StationExitInfo(
            id: 'exit-sangnoksu-1',
            stationId: 'station-sangnoksu',
            exitNumber: '1',
            name: '1번 출구',
            latitude: 37.3021,
            longitude: 126.8661,
            hasElevatorConnection: true,
            hasStairOnlyPath: StairOnlyPathStatus.absent,
            dataConfidence: 'HIGH',
            dataSourceType: 'OFFICIAL_FILE',
            fieldValidationStatus: 'VERIFIED',
          ),
        ],
        stationFacilities: const [
          StationFacilityInfo(
            id: 'facility-sangnoksu-elevator-1',
            stationId: 'station-sangnoksu',
            exitId: 'exit-sangnoksu-1',
            type: 'ELEVATOR',
            name: '1번 출구 엘리베이터',
            floorFrom: 'B1',
            floorTo: '1F',
            latitude: 37.3022,
            longitude: 126.8662,
            description: '1번 출구 앞',
            status: 'NORMAL',
            dataConfidence: 'HIGH',
            dataSourceType: 'OFFICIAL_FILE',
            lastUpdatedAt: '2026-06-12',
            fieldValidationStatus: 'VERIFIED',
          ),
          StationFacilityInfo(
            id: 'facility-sangnoksu-elevator-2',
            stationId: 'station-sangnoksu',
            exitId: 'exit-sangnoksu-2',
            type: 'ELEVATOR',
            name: '2번 출구 엘리베이터',
            floorFrom: 'B1',
            floorTo: '1F',
            description: '2번 출구 앞',
            status: 'BROKEN',
            dataConfidence: 'HIGH',
            dataSourceType: 'OFFICIAL_FILE',
            lastUpdatedAt: '2026-06-14',
            fieldValidationStatus: 'VERIFIED',
          ),
          StationFacilityInfo(
            id: 'facility-sangnoksu-operation-unknown',
            stationId: 'station-sangnoksu',
            exitId: 'exit-sangnoksu-3',
            type: 'ESCALATOR',
            name: '3번 출구 에스컬레이터',
            floorFrom: 'B1',
            floorTo: '1F',
            description: '3번 출구 앞',
            status: 'UNKNOWN',
            dataConfidence: 'LOW',
            dataSourceType: 'OFFICIAL_FILE',
            lastUpdatedAt: '2026-06-10',
          ),
        ],
      );

      try {
        await _pumpStationDetailForTest(
          tester,
          repository: repository,
          reportRepository: FakeFacilityReportRepository(),
        );

        expect(repository.requestedDetailStationIds, ['station-sangnoksu']);
        expect(repository.requestedExitStationIds, ['station-sangnoksu']);
        expect(repository.requestedFacilityStationIds, ['station-sangnoksu']);
        // 상단 호선 칩 줄과 방향 바: 노선 칩·실시간 배지·새로고침·닫기. 지역명은 두지 않는다.
        expect(
          find.descendant(
            of: find.byKey(const Key('stationDetailAppBar')),
            matching: find.byKey(const Key('stationLineBadge-seoul-2')),
          ),
          findsOneWidget,
        );
        expect(
          find.descendant(
            of: find.byKey(const Key('stationDetailAppBar')),
            matching: find.text('수도권'),
          ),
          findsNothing,
        );
        expect(
          find.byKey(const Key('stationDetailRefreshButton')),
          findsOneWidget,
        );
        expect(
          find.byKey(const Key('stationDetailCloseButton')),
          findsOneWidget,
        );
        expect(find.text('출발'), findsOneWidget);
        expect(find.text('도착'), findsOneWidget);
        expect(find.text('시간표'), findsOneWidget);
        expect(find.text('전체 시간표'), findsNothing);
        expect(find.text('첫차·막차'), findsNothing);
        // 상세 헤더는 데이터 품질 문구를 노출하지 않는다(간결화, 시맨틱 라벨에는 유지).
        expect(find.text('일부 정보는 확인 중이에요'), findsNothing);
        expect(find.text('출처 공식 파일'), findsNothing);
        // 상시 안전 안내는 제거됐다(#1497).
        expect(find.text('이동 전 현장 안내와 역무원 안내를 확인해 주세요.'), findsNothing);
        expect(find.bySemanticsLabel('상록수역 자세한 안내, 수도권 2호선'), findsOneWidget);
        // 참조 앱 IA: 방향 바 → 실시간 → 액션 → 출구 정보 → 시설정보 → 하위 안내
        await tester.scrollUntilVisible(
          find.text('출구 정보'),
          120,
          scrollable: find.byType(Scrollable).first,
        );
        await tester.pumpAndSettle();
        expect(find.text('출구 정보'), findsOneWidget);
        expect(find.bySemanticsLabel('1번 출구, 출구 목록 열기'), findsOneWidget);
        // 출구와 엘리베이터 연결은 원천 확인 근거가 없어 쓰지 않는다(#511).
        expect(find.text('엘리베이터 연결'), findsNothing);
        expect(find.text('계단 없는 이동 가능'), findsOneWidget);
        expect(find.bySemanticsLabel('1번 출구, 계단 없는 이동 가능'), findsOneWidget);

        await tester.scrollUntilVisible(
          find.text('시설정보'),
          120,
          scrollable: find.byType(Scrollable).first,
        );
        await tester.pumpAndSettle();
        expect(find.text('시설정보'), findsOneWidget);
        expect(find.text('교통약자 시설'), findsNothing);
        expect(
          tester
              .widget<Text>(find.byKey(const Key('stationFacilitySummary')))
              .data,
          '엘리베이터',
        );

        // 개별 시설은 아래 압축 목록의 카드로 둔다.
        expect(find.text('시설 제보'), findsNothing);
        await tester.scrollUntilVisible(
          find.text('1번 출구 엘리베이터'),
          120,
          scrollable: find.byType(Scrollable).first,
        );
        await tester.pumpAndSettle();
        expect(
          find.byKey(
            const Key(
              'stationFacilityCard-facility-sangnoksu-elevator-2',
            ),
          ),
          findsOneWidget,
        );
        expect(find.text('1번 출구 엘리베이터'), findsOneWidget);
        expect(find.text('1번 출구 앞'), findsOneWidget);
        expect(
          find.bySemanticsLabel(
            '1번 출구 엘리베이터, 엘리베이터, 정상 운행, 1번 출구 앞, 최근 확인 3일 전, 시설 상세 보기',
          ),
          findsOneWidget,
        );
        expect(find.text('시설 제보'), findsNothing);

        await tester.scrollUntilVisible(
          find.byKey(
            const Key(
              'stationFacilityCard-facility-sangnoksu-operation-unknown',
            ),
          ),
          120,
          scrollable: find.byType(Scrollable).first,
        );
        await tester.pumpAndSettle();
        expect(find.text('3번 출구 에스컬레이터'), findsOneWidget);
        // 정상 운행 시설은 상용 앱 기준 시각 상태 필을 띄우지 않고 조용히 노출(needsAttention == false)
        expect(
          find.descendant(
            of: find.byKey(
              const Key(
                'stationFacilityCard-facility-sangnoksu-operation-unknown',
              ),
            ),
            matching: find.text('정상 운행'),
          ),
          findsNothing,
        );
        expect(
          find.bySemanticsLabel(
            '3번 출구 에스컬레이터, 에스컬레이터, 정상 운행, 3번 출구 앞, 최근 확인 5일 전, 시설 상세 보기',
          ),
          findsOneWidget,
        );
        // 카드 전체 탭이 상세를 열고, 시설 제보 버튼은 상세 화면에만 둔다.
        expect(find.text('상세 보기'), findsNothing);
        expect(find.widgetWithText(TextButton, '시설 제보'), findsNothing);

        // 빈 안내 섹션과 상시 마지막 확인은 그리지 않는다(B-02).
        await tester.scrollUntilVisible(
          find.text('역 안 이동'),
          120,
          scrollable: find.byType(Scrollable).first,
        );
        await tester.pumpAndSettle();
        expect(find.text('안내'), findsNothing);
        expect(find.text('마지막 확인'), findsNothing);
        expect(find.text('2일 전'), findsNothing);
        expect(find.text('역 안 이동'), findsOneWidget);
        await tester.scrollUntilVisible(
          find.text('승강장'),
          120,
          scrollable: find.byType(Scrollable).first,
        );
        await tester.pumpAndSettle();
        expect(find.text('승강장'), findsOneWidget);
        final platformText = tester.widget<Text>(find.text('승강장'));
        expect(platformText.maxLines, isNot(2));
        expect(platformText.overflow, isNot(TextOverflow.ellipsis));
        expect(
          find.bySemanticsLabel('역 안 이동 안내, 1번 출구, 엘리베이터, 승강장'),
          findsOneWidget,
        );
        // 중복 "지도 위치 목록" 섹션은 제거됐다(#1497).
        expect(find.text('지도 위치 목록'), findsNothing);
        expect(
          find.byKey(const Key('stationMapTextListItem-station-sangnoksu')),
          findsNothing,
        );

        await expectLater(tester, meetsGuideline(androidTapTargetGuideline));
        await expectLater(tester, meetsGuideline(iOSTapTargetGuideline));
        await expectLater(tester, meetsGuideline(labeledTapTargetGuideline));
      } finally {
        semanticsHandle.dispose();
      }
    });
  });

  testWidgets('역 상세 두 host는 시설 제보 callback 누락을 명시적 실패로 닫는다', (tester) async {
    final repository = FakeStationSearchRepository(
      stationDetail: _stationDetail(id: 'station-sangnoksu', name: '상록수'),
      stationFacilities: const [
        StationFacilityInfo(
          id: 'facility-sangnoksu-elevator-1',
          stationId: 'station-sangnoksu',
          exitId: 'exit-sangnoksu-1',
          type: 'ELEVATOR',
          name: '1번 출구 엘리베이터',
          floorFrom: 'B1',
          floorTo: '1F',
          description: '1번 출구 앞',
          status: 'NORMAL',
          dataConfidence: 'HIGH',
          lastUpdatedAt: '2026-06-12',
        ),
      ],
    );

    Future<void> expectUnavailable(Widget host) async {
      await tester.pumpWidget(MaterialApp(home: Scaffold(body: host)));
      await tester.pumpAndSettle();
      await _openFacilityDetailFromStation(
        tester,
        'facility-sangnoksu-elevator-1',
      );
      final reportButton = find.byKey(
        const Key('facilityDetailReportButton-facility-sangnoksu-elevator-1'),
      );
      if (reportButton.evaluate().isEmpty) {
        await tester.scrollUntilVisible(
          reportButton,
          120,
          scrollable: find.byType(Scrollable).last,
        );
      }
      await tester.ensureVisible(reportButton);
      await tester.pumpAndSettle();
      await tester.tap(reportButton);
      await tester.pumpAndSettle();
      expect(find.text('시설 제보 화면을 열 수 없어요. 잠시 후 다시 시도해 주세요.'), findsOneWidget);
    }

    await expectUnavailable(
      StationDetailScreen(
        repository: repository,
        reportRepository: FakeFacilityReportRepository(),
        stationId: 'station-sangnoksu',
      ),
    );
    await expectUnavailable(
      StationDetailExpandHost(
        repository: repository,
        reportRepository: FakeFacilityReportRepository(),
        stationId: 'station-sangnoksu',
      ),
    );
  });

  testWidgets('역 상세는 태블릿 landscape에서 요약과 시설 정보를 나란히 보여준다', (tester) async {
    tester.view.physicalSize = const Size(1280, 800);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);

    final repository = FakeStationSearchRepository(
      nextResults: [_stationResult(id: 'station-sangnoksu', name: '상록수')],
      stationDetail: _stationDetail(id: 'station-sangnoksu', name: '상록수'),
      stationExits: const [
        StationExitInfo(
          id: 'exit-sangnoksu-1',
          stationId: 'station-sangnoksu',
          exitNumber: '1',
          name: '1번 출구',
          hasElevatorConnection: true,
          hasStairOnlyPath: StairOnlyPathStatus.unknown,
          dataConfidence: 'HIGH',
          dataSourceType: 'OFFICIAL_FILE',
          fieldValidationStatus: 'VERIFIED',
        ),
      ],
      stationFacilities: const [
        StationFacilityInfo(
          id: 'facility-sangnoksu-elevator-1',
          stationId: 'station-sangnoksu',
          exitId: 'exit-sangnoksu-1',
          type: 'ELEVATOR',
          name: '1번 출구 엘리베이터',
          floorFrom: 'B1',
          floorTo: '1F',
          description: '1번 출구 앞',
          status: 'NORMAL',
          dataConfidence: 'HIGH',
          dataSourceType: 'OFFICIAL_FILE',
          lastUpdatedAt: '2026-06-12',
          fieldValidationStatus: 'VERIFIED',
        ),
      ],
    );

    await _pumpStationDetailForTest(
      tester,
      repository: repository,
      reportRepository: FakeFacilityReportRepository(),
    );

    expect(
      find.byKey(const Key('stationDetailLargeScreenLayout')),
      findsOneWidget,
    );
    expect(find.byKey(const Key('stationDetailPrimaryColumn')), findsOneWidget);
    expect(find.byKey(const Key('stationDetailDetailColumn')), findsOneWidget);
    expect(find.text('상록수'), findsWidgets);
    expect(
      find.descendant(
        of: find.byType(AppBar),
        matching: find.text('지금은 상록수역·사당역 구간을 안내해요'),
      ),
      findsNothing,
    );
    expect(
      find.byKey(
        const Key('stationFacilityCard-facility-sangnoksu-elevator-1'),
      ),
      findsOneWidget,
    );

    final primaryRect = tester.getRect(
      find.byKey(const Key('stationDetailPrimaryColumn')),
    );
    final detailRect = tester.getRect(
      find.byKey(const Key('stationDetailDetailColumn')),
    );
    final facilityRect = tester.getRect(
      find.byKey(
        const Key('stationFacilityCard-facility-sangnoksu-elevator-1'),
      ),
    );

    expect(primaryRect.right, lessThan(detailRect.left));
    expect(facilityRect.left, greaterThan(primaryRect.right));
    expect(detailRect.top, lessThan(primaryRect.bottom));
  });

  testWidgets('역 상세 대화면은 정상은 조용히·문제 시설만 상태 필로 렌더링한다', (tester) async {
    final semanticsHandle = tester.ensureSemantics();
    tester.view.physicalSize = const Size(900, 800);
    tester.view.devicePixelRatio = 1;
    tester.platformDispatcher.textScaleFactorTestValue = 2;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);
    addTearDown(tester.platformDispatcher.clearTextScaleFactorTestValue);

    final repository = FakeStationSearchRepository(
      nextResults: [_stationResult(id: 'station-sangnoksu', name: '상록수')],
      stationDetail: _stationDetail(id: 'station-sangnoksu', name: '상록수'),
      stationFacilities: const [
        StationFacilityInfo(
          id: 'facility-normal',
          stationId: 'station-sangnoksu',
          exitId: 'exit-sangnoksu-1',
          type: 'ELEVATOR',
          name: '1번 출구 엘리베이터',
          floorFrom: 'B1',
          floorTo: '1F',
          description: '1번 출구 앞',
          status: 'NORMAL',
          dataConfidence: 'HIGH',
          lastUpdatedAt: '2026-06-12',
        ),
        StationFacilityInfo(
          id: 'facility-broken',
          stationId: 'station-sangnoksu',
          exitId: 'exit-sangnoksu-2',
          type: 'ELEVATOR',
          name: '2번 출구 엘리베이터',
          floorFrom: 'B1',
          floorTo: '1F',
          description: '2번 출구 앞',
          status: 'BROKEN',
          dataConfidence: 'HIGH',
          lastUpdatedAt: '2026-06-12',
        ),
        StationFacilityInfo(
          id: 'facility-needs-check',
          stationId: 'station-sangnoksu',
          exitId: 'exit-sangnoksu-3',
          type: 'ESCALATOR',
          name: '3번 출구 에스컬레이터',
          floorFrom: 'B1',
          floorTo: '1F',
          description: '3번 출구 앞',
          status: 'UNDER_CONSTRUCTION',
          dataConfidence: 'LOW',
          lastUpdatedAt: '2026-06-12',
        ),
      ],
    );

    try {
      await _pumpStationDetailForTest(
        tester,
        repository: repository,
        reportRepository: FakeFacilityReportRepository(),
      );

      expect(tester.takeException(), isNull);
      expect(find.byKey(const Key('stationDetailList')), findsOneWidget);
      expect(
        find.byKey(const Key('stationDetailLargeScreenLayout')),
        findsNothing,
      );
      // 정상 시설은 조용히, 문제(고장·주의)만 상태 필로 렌더링.
      final gridItem = find.byKey(
        const Key('stationFacilityCard-facility-broken'),
      );
      await tester.scrollUntilVisible(
        gridItem,
        120,
        scrollable: find.byType(Scrollable).last,
      );
      await tester.pumpAndSettle();
      expect(gridItem, findsOneWidget);
      expect(find.text('이용할 수 없어요'), findsOneWidget);
      expect(find.text('이용 가능'), findsNothing);
      final quietCard = find.byKey(
        const Key('stationFacilityCard-facility-normal'),
      );
      await tester.scrollUntilVisible(
        quietCard,
        120,
        scrollable: find.byType(Scrollable).last,
      );
      await tester.pumpAndSettle();
      expect(find.text('1번 출구 엘리베이터'), findsOneWidget);
      expect(find.text('정상 운행'), findsNothing);
      final cautionCard = find.byKey(
        const Key('stationFacilityCard-facility-needs-check'),
      );
      await tester.scrollUntilVisible(
        cautionCard,
        120,
        scrollable: find.byType(Scrollable).last,
      );
      await tester.pumpAndSettle();
      expect(find.text('가기 전에 확인해 주세요'), findsOneWidget);
      await expectLater(tester, meetsGuideline(androidTapTargetGuideline));
      await expectLater(tester, meetsGuideline(labeledTapTargetGuideline));
    } finally {
      semanticsHandle.dispose();
    }
  });

  testWidgets('시설 상세는 실제 시설 데이터로 시설 제보 진입을 보여준다', (tester) async {
    await withClock(Clock.fixed(DateTime(2026, 6, 15)), () async {
      final reportRepository = FakeFacilityReportRepository();
      final repository = FakeStationSearchRepository(
        nextResults: [_stationResult(id: 'station-sangnoksu', name: '상록수')],
        stationDetail: _stationDetail(id: 'station-sangnoksu', name: '상록수'),
        stationFacilities: const [
          StationFacilityInfo(
            id: 'facility-sangnoksu-elevator-2',
            stationId: 'station-sangnoksu',
            exitId: 'exit-sangnoksu-2',
            type: 'ELEVATOR',
            name: '2번 출구 엘리베이터',
            floorFrom: 'B1',
            floorTo: '1F',
            description: '2번 출구 앞',
            status: 'BROKEN',
            dataConfidence: 'HIGH',
            dataSourceType: 'OFFICIAL_FILE',
            lastUpdatedAt: '2026-06-14',
            fieldValidationStatus: 'VERIFIED',
          ),
        ],
      );

      await _pumpStationDetailForTest(
        tester,
        repository: repository,
        reportRepository: reportRepository,
      );
      await tester.scrollUntilVisible(
        find.byKey(
          const Key(
            'stationFacilityCard-facility-sangnoksu-elevator-2',
          ),
        ),
        120,
        scrollable: find.byType(Scrollable).last,
      );
      await tester.pumpAndSettle();
      await tester.tap(
        find.byKey(
          const Key(
            'stationFacilityCard-facility-sangnoksu-elevator-2',
          ),
        ),
      );
      await tester.pumpAndSettle();

      expect(
        find.descendant(
          of: find.byKey(const Key('facilityDetailAppBar')),
          matching: find.text('2번 출구 엘리베이터'),
        ),
        findsOneWidget,
      );
      expect(find.text('상록수역'), findsOneWidget);
      expect(find.text('이용할 수 없어요'), findsOneWidget);
      expect(find.text('고장·폐쇄, 고장'), findsOneWidget);
      expect(find.text('현장 안내와 다르면 시설 제보로 알려 주세요.'), findsOneWidget);
      expect(find.text('이동 전 다른 출구와 역무원 안내를 확인하세요.'), findsOneWidget);
      expect(find.text('연결 위치 B1 ↔ 1F'), findsOneWidget);
      expect(find.text('2번 출구 앞'), findsOneWidget);
      expect(find.text('최근 확인 어제'), findsOneWidget);
      expect(find.text('정보 신뢰도 높음'), findsNothing);
      expect(find.text('출처 공식 파일'), findsNothing);
      expect(
        find.widgetWithText(OutlinedButton, '안내 확인 방법 보기'),
        findsOneWidget,
      );
      await tester.tap(find.widgetWithText(OutlinedButton, '안내 확인 방법 보기'));
      await tester.pumpAndSettle();
      expect(find.text('안내 확인 방법'), findsOneWidget);
      expect(find.text('최근 확인했어요'), findsNothing);
      expect(find.text('최근 확인된 정보예요'), findsNothing);
      expect(find.text('공식 안내'), findsOneWidget);
      expectNoForbiddenUserCopy(tester);

      await tester.scrollUntilVisible(
        find.byKey(
          const Key('facilityDetailReportButton-facility-sangnoksu-elevator-2'),
        ),
        120,
        scrollable: find.byType(Scrollable).last,
      );
      await tester.pumpAndSettle();
      expect(find.widgetWithText(FilledButton, '시설 제보'), findsOneWidget);
      await tester.tap(
        find.byKey(
          const Key('facilityDetailReportButton-facility-sangnoksu-elevator-2'),
        ),
      );
      await tester.pumpAndSettle();

      expect(find.byKey(const Key('facilityReportAppBar')), findsOneWidget);
      expect(
        find.descendant(
          of: find.byKey(const Key('facilityReportAppBar')),
          matching: find.text('시설 제보'),
        ),
        findsOneWidget,
      );
      expect(find.text('2번 출구 엘리베이터'), findsOneWidget);
      expect(find.text('어떤 일인가요?'), findsOneWidget);
      await _showFacilityReportSubmitButton(tester);
      expect(
        find.descendant(
          of: find.byKey(const Key('facilityReportSubmitButton')),
          matching: find.text('보내기'),
        ),
        findsOneWidget,
      );
    });
  });

  testWidgets('역 상세에서 연 시설 신고는 앱에 주입한 사진 복구 대상을 저장한다', (tester) async {
    final repository = FakeStationSearchRepository(
      nextResults: [_stationResult(id: 'station-sangnoksu', name: '상록수')],
      stationDetail: _stationDetail(id: 'station-sangnoksu', name: '상록수'),
      stationFacilities: const [
        StationFacilityInfo(
          id: 'facility-sangnoksu-elevator-1',
          stationId: 'station-sangnoksu',
          exitId: 'exit-sangnoksu-1',
          type: 'ELEVATOR',
          name: '1번 출구 엘리베이터',
          floorFrom: 'B1',
          floorTo: '1F',
          description: '1번 출구 앞',
          status: 'BROKEN',
          dataConfidence: 'HIGH',
          dataSourceType: 'OFFICIAL_FILE',
          lastUpdatedAt: '2026-06-14',
        ),
      ],
    );
    final draftTargetStore = MemoryFacilityReportDraftTargetStore();

    await _pumpStationDetailForTest(
      tester,
      repository: repository,
      reportRepository: FakeFacilityReportRepository(),
      facilityReportDraftTargetStore: draftTargetStore,
    );
    await _openFacilityReportFromStation(
      tester,
      'facility-sangnoksu-elevator-1',
    );
    await tester.dragUntilVisible(
      find.byKey(const Key('facilityReportAddPhotoButton')),
      find.byType(Scrollable).first,
      const Offset(0, -300),
    );
    await tester.pumpAndSettle();
    await tester.tap(find.byKey(const Key('facilityReportAddPhotoButton')));
    await tester.pump();
    await _continuePhotoUse(tester, settle: false);

    expect(draftTargetStore.saveCount, 1);
    expect(
      draftTargetStore.savedTargets.single.facilityId,
      'facility-sangnoksu-elevator-1',
    );
  });

  testWidgets('역 상세는 시설 목록이 없으면 시설 섹션을 통째로 숨긴다', (tester) async {
    final semanticsHandle = tester.ensureSemantics();
    final repository = FakeStationSearchRepository(
      nextResults: [_stationResult(id: 'station-sangnoksu', name: '상록수')],
      stationDetail: _stationDetail(id: 'station-sangnoksu', name: '상록수'),
      stationExits: const [
        StationExitInfo(
          id: 'exit-sangnoksu-1',
          stationId: 'station-sangnoksu',
          exitNumber: '1',
          name: '1번 출구',
          hasElevatorConnection: true,
          hasStairOnlyPath: StairOnlyPathStatus.unknown,
          dataConfidence: 'HIGH',
          dataSourceType: 'OFFICIAL_FILE',
        ),
      ],
      stationFacilities: const [],
    );

    try {
      await _pumpStationDetailForTest(
        tester,
        repository: repository,
        reportRepository: FakeFacilityReportRepository(),
      );

      await tester.drag(find.byType(ListView), const Offset(0, -520));
      await tester.pumpAndSettle();

      // #2078/#2436: 시설 데이터가 없으면 시설 섹션을 숨기고 출구 정보만 유지.
      expect(find.text('시설 안내를 준비 중이에요.'), findsNothing);
      expect(find.text('확인 필요 없음'), findsNothing);
      expect(find.bySemanticsLabel('다시 볼 시설 없음'), findsNothing);
      expect(find.text('1번 출구'), findsWidgets);
      expect(find.text('출구 정보'), findsOneWidget);
      expect(find.text('시설정보'), findsNothing);
      expect(
        find.byKey(
          const Key(
            'stationFacilityCard-facility-sangnoksu-elevator-1',
          ),
        ),
        findsNothing,
      );
    } finally {
      semanticsHandle.dispose();
    }
  });

  testWidgets('역 상세는 출구 목록이 없으면 시설이 있어도 출구 섹션만 숨긴다', (tester) async {
    final semanticsHandle = tester.ensureSemantics();
    final repository = FakeStationSearchRepository(
      nextResults: [_stationResult(id: 'station-sangnoksu', name: '상록수')],
      stationDetail: _stationDetail(id: 'station-sangnoksu', name: '상록수'),
      stationExits: const [],
      stationFacilities: const [
        StationFacilityInfo(
          id: 'facility-sangnoksu-elevator-1',
          stationId: 'station-sangnoksu',
          exitId: 'exit-sangnoksu-1',
          type: 'ELEVATOR',
          name: '1번 출구 엘리베이터',
          floorFrom: 'B1',
          floorTo: '1F',
          description: '1번 출구 앞',
          status: 'NORMAL',
          dataConfidence: 'HIGH',
          dataSourceType: 'OFFICIAL_FILE',
          lastUpdatedAt: '2026-06-12',
          fieldValidationStatus: 'VERIFIED',
        ),
      ],
    );

    try {
      await _pumpStationDetailForTest(
        tester,
        repository: repository,
        reportRepository: FakeFacilityReportRepository(),
      );

      // 출구가 없으면 출구 정보 섹션을 숨기고 시설정보 섹션만 그린다.
      expect(find.text('출구 안내를 준비 중이에요.'), findsNothing);
      expect(find.text('출구 정보'), findsNothing);
      await tester.scrollUntilVisible(
        find.text('시설정보'),
        120,
        scrollable: find.byType(Scrollable).last,
      );
      await tester.pumpAndSettle();
      expect(find.text('시설정보'), findsOneWidget);
      expect(find.text('교통약자 시설'), findsNothing);
      expect(
        tester
            .widget<Text>(find.byKey(const Key('stationFacilitySummary')))
            .data,
        '엘리베이터',
      );
      await tester.scrollUntilVisible(
        find.byKey(
          const Key(
            'stationFacilityCard-facility-sangnoksu-elevator-1',
          ),
        ),
        120,
        scrollable: find.byType(Scrollable).last,
      );
      await tester.pumpAndSettle();
      expect(
        find.byKey(
          const Key(
            'stationFacilityCard-facility-sangnoksu-elevator-1',
          ),
        ),
        findsOneWidget,
      );
    } finally {
      semanticsHandle.dispose();
    }
  });

  testWidgets('역 상세 광고는 성공 content 최하단에 station placement로 배선된다', (
    tester,
  ) async {
    final adRepository = AdRepository(_NoInventoryAdApiClient());
    await tester.pumpWidget(
      MaterialApp(
        home: StationDetailScreen(
          repository: FakeStationSearchRepository(
            stationDetail: _stationDetail(id: 'station-sangnoksu', name: '상록수'),
          ),
          reportRepository: FakeFacilityReportRepository(),
          bottomAdBuilder: _stationDetailBottomAdBuilder(adRepository),
          stationId: 'station-sangnoksu',
        ),
      ),
    );
    await tester.pumpAndSettle();

    final list = tester.widget<ListView>(
      find.byKey(const Key('stationDetailList')),
    );
    final children =
        (list.childrenDelegate as SliverChildListDelegate).children;
    final banner = children.last as ActiveAdBanner;

    expect(banner.repository, same(adRepository));
    expect(banner.placement, AdPlacement.stationDetailBottom);
  });

  testWidgets('역 상세 시간표는 요일과 방향을 바꾸며 첫차·막차와 출발 시각을 읽는다', (tester) async {
    await withClock(Clock.fixed(DateTime.utc(2026, 7, 6)), () async {
      final semanticsHandle = tester.ensureSemantics();
      final repository = FakeTimetableStationRepository(
        stationDetail: _stationDetail(id: 'station-sangnoksu', name: '상록수'),
        timetables: {
          StationTimetableDayType.weekday: _stationTimetable(
            StationTimetableDayType.weekday,
            directions: const [
              StationTimetableDirection(
                name: '사당 방면',
                departures: [
                  StationTimetableDeparture(
                    directionName: '사당 방면',
                    seconds: 19200,
                  ),
                  StationTimetableDeparture(
                    directionName: '사당 방면',
                    seconds: 87900,
                  ),
                ],
              ),
              StationTimetableDirection(
                name: '오이도 방면',
                departures: [
                  StationTimetableDeparture(
                    directionName: '오이도 방면',
                    seconds: 21000,
                  ),
                ],
              ),
            ],
          ),
          StationTimetableDayType.saturday: _stationTimetable(
            StationTimetableDayType.saturday,
            directions: const [
              StationTimetableDirection(
                name: '사당 방면',
                departures: [
                  StationTimetableDeparture(
                    directionName: '사당 방면',
                    seconds: 33120,
                  ),
                ],
              ),
            ],
          ),
        },
      );

      try {
        await tester.pumpWidget(
          MaterialApp(
            home: StationDetailScreen(
              repository: repository,
              timetableRepository: repository,
              reportRepository: FakeFacilityReportRepository(),
              stationId: 'station-sangnoksu',
            ),
          ),
        );
        await tester.pumpAndSettle();

        await tester.tap(find.byKey(const Key('stationTimetableButton')));
        await tester.pumpAndSettle();

        expect(find.bySemanticsLabel('상록수 시간표'), findsOneWidget);
        expect(
          find.byKey(const Key('stationTimetableDirection-사당 방면')),
          findsOneWidget,
        );
        expect(find.text('05:20'), findsOneWidget);
        expect(find.text('00:25'), findsOneWidget);
        expect(find.text('첫차'), findsNWidgets(2));
        expect(find.text('막차'), findsNWidgets(2));
        expect(find.bySemanticsLabel('사당 방면, 00시 25분 출발'), findsOneWidget);

        await tester.tap(
          find.byKey(const Key('stationTimetableDirection-오이도 방면')),
        );
        await tester.pump();
        expect(find.text('05:50'), findsOneWidget);
        expect(find.text('00:25'), findsNothing);

        await tester.tap(find.byKey(const Key('stationTimetableDay-saturday')));
        await tester.pumpAndSettle();
        expect(find.text('09:12'), findsOneWidget);
        expect(find.text('첫차'), findsOneWidget);
        expect(
          repository.requestedDayTypes,
          contains(StationTimetableDayType.saturday),
        );
      } finally {
        semanticsHandle.dispose();
      }
    });
  });

  testWidgets('역 시간표 화면은 일반·급행을 한 목록에 시각순으로 표시하고 급행 행에만 배지를 단다', (
    tester,
  ) async {
    // #2099 WP1: LOCAL 08:00과 EXPRESS 08:03이 한 방향 목록에 시각순으로 함께
    // 놓이고, 08:03에만 급행 배지가 붙으며 방향·첫차·막차 동작은 유지된다.
    await withClock(Clock.fixed(DateTime.utc(2026, 7, 6)), () async {
      const line = StationSearchLine(
        id: 'seoul-4',
        name: '수도권 4호선',
        color: '#00A5DE',
        stationCode: '433',
      );
      final repository = FakeTimetableStationRepository(
        stationDetail: _stationDetail(id: 'station-sadang', name: '사당'),
        timetableLineId: 'seoul-4',
        timetables: {
          for (final dayType in StationTimetableDayType.values)
            dayType: _stationTimetable(
              dayType,
              stationId: 'station-sadang',
              lineId: 'seoul-4',
              directions: const [
                StationTimetableDirection(
                  name: '사당 방면',
                  departures: [
                    StationTimetableDeparture(
                      directionName: '사당 방면',
                      seconds: 28800, // 08:00 일반
                    ),
                    StationTimetableDeparture(
                      directionName: '사당 방면',
                      seconds: 28980, // 08:03 급행
                      servicePattern: 'EXPRESS',
                      serviceClass: 'SUBWAY',
                    ),
                  ],
                ),
              ],
            ),
        },
      );

      await tester.pumpWidget(
        MaterialApp(
          home: StationTimetableScreen(
            stationId: 'station-sadang',
            stationName: '사당',
            lines: const [line],
            repository: repository,
          ),
        ),
      );
      await tester.pumpAndSettle();

      // 두 시각이 한 목록에 시각순으로 함께 노출된다.
      expect(find.text('08:00'), findsOneWidget);
      expect(find.text('08:03'), findsOneWidget);
      expect(
        tester.getTopLeft(find.text('08:00')).dy,
        lessThan(tester.getTopLeft(find.text('08:03')).dy),
      );

      // 첫차·막차 동작 유지.
      expect(find.text('첫차'), findsOneWidget);
      expect(find.text('막차'), findsOneWidget);

      // 급행 행에만 배지 1회, 일반 행에는 배지 없음.
      expect(
        find.descendant(
          of: find.byKey(const Key('servicePatternExpressBadge')),
          matching: find.text('급행'),
        ),
        findsOneWidget,
      );
      expect(
        find.byKey(const Key('servicePatternExpressBadge')),
        findsOneWidget,
      );
      expect(find.text('일반'), findsNothing);

      // 급행/일반은 실제 운행 정보다 — 선택 컨트롤(칩·필터)로 노출하지 않는다.
      expect(find.widgetWithText(ChoiceChip, '급행'), findsNothing);
      expect(find.widgetWithText(ChoiceChip, '일반'), findsNothing);
      expect(find.widgetWithText(FilterChip, '급행'), findsNothing);
    });
  });

  testWidgets('역 상세 시간표는 로컬 coverage가 없으면 사실형 빈 안내를 보여준다', (tester) async {
    await tester.pumpWidget(
      MaterialApp(
        home: StationDetailScreen(
          repository: FakeStationSearchRepository(
            stationDetail: _stationDetail(id: 'station-sangnoksu', name: '상록수'),
          ),
          reportRepository: FakeFacilityReportRepository(),
          stationId: 'station-sangnoksu',
        ),
      ),
    );
    await tester.pumpAndSettle();

    await tester.tap(find.byKey(const Key('stationTimetableButton')));
    await tester.pumpAndSettle();

    expect(find.text('시간표 정보가 없어요'), findsOneWidget);
    expect(find.textContaining('임시'), findsNothing);
  });

  testWidgets('환승역 시간표는 coverage가 있는 첫 노선을 기본 선택한다', (tester) async {
    await withClock(Clock.fixed(DateTime.utc(2026, 7, 6)), () async {
      const lines = [
        StationSearchLine(
          id: 'seoul-2',
          name: '수도권 2호선',
          color: '#00A84D',
          stationCode: '226',
        ),
        StationSearchLine(
          id: 'seoul-4',
          name: '수도권 4호선',
          color: '#00A5DE',
          stationCode: '433',
        ),
      ];
      final repository = FakeTimetableStationRepository(
        stationDetail: _stationDetail(
          id: 'station-sadang',
          name: '사당',
          lines: lines,
        ),
        timetableLineId: 'seoul-4',
        timetables: {
          StationTimetableDayType.weekday: _stationTimetable(
            StationTimetableDayType.weekday,
            stationId: 'station-sadang',
            lineId: 'seoul-4',
            directions: const [
              StationTimetableDirection(
                name: '상록수 방면',
                departures: [
                  StationTimetableDeparture(
                    directionName: '상록수 방면',
                    seconds: 19500,
                  ),
                ],
              ),
            ],
          ),
        },
      );

      await tester.pumpWidget(
        MaterialApp(
          home: StationDetailScreen(
            repository: repository,
            timetableRepository: repository,
            reportRepository: FakeFacilityReportRepository(),
            stationId: 'station-sadang',
          ),
        ),
      );
      await tester.pumpAndSettle();

      await tester.tap(find.byKey(const Key('stationTimetableButton')));
      await tester.pumpAndSettle();

      final selectedLine = tester.widget<ChoiceChip>(
        find.byKey(const Key('stationTimetableLine-seoul-4')),
      );
      expect(selectedLine.selected, isTrue);
    });
  });

  testWidgets('역 시간표는 empty·typed·generic server failure를 이전 결과 없이 비운다', (
    tester,
  ) async {
    const line = StationSearchLine(
      id: 'seoul-4',
      name: '수도권 4호선',
      color: '#00A5DE',
      stationCode: '433',
    );
    final empty = FakeTimetableStationRepository(
      stationDetail: _stationDetail(id: 'station-sadang', name: '사당'),
      timetableLineId: 'seoul-4',
      timetables: const {},
    );
    final typed = FakeTimetableStationRepository(
      stationDetail: _stationDetail(id: 'station-sadang', name: '사당'),
      timetableLineId: 'seoul-4',
      unavailableLineId: 'seoul-4',
      timetables: const {},
    );
    final generic = FakeTimetableStationRepository(
      stationDetail: _stationDetail(id: 'station-sadang', name: '사당'),
      timetableLineId: 'seoul-4',
      timetableError: StateError('server failed'),
      timetables: const {},
    );
    final reportedErrors = <FlutterErrorDetails>[];

    await tester.pumpWidget(
      MaterialApp(
        home: StationTimetableScreen(
          stationId: 'station-sadang',
          stationName: '사당',
          lines: const [line],
          repository: empty,
        ),
      ),
    );
    await tester.pumpAndSettle();
    expect(find.text('시간표 정보가 없어요'), findsOneWidget);

    await tester.pumpWidget(const SizedBox.shrink());
    await tester.pumpAndSettle();
    await tester.pumpWidget(
      MaterialApp(
        home: StationTimetableScreen(
          stationId: 'station-sadang',
          stationName: '사당',
          lines: const [line],
          repository: typed,
        ),
      ),
    );
    await tester.pumpAndSettle();
    expect(find.text('시간표 정보가 없어요'), findsOneWidget);
    await tester.tap(find.byKey(const Key('stationTimetableDay-saturday')));
    await tester.pumpAndSettle();
    expect(find.text('시간표 정보가 없어요'), findsOneWidget);

    await tester.pumpWidget(const SizedBox.shrink());
    await tester.pumpAndSettle();
    await runWithMobileErrorReporter(reportedErrors.add, () async {
      await tester.pumpWidget(
        MaterialApp(
          home: StationTimetableScreen(
            stationId: 'station-sadang',
            stationName: '사당',
            lines: const [line],
            repository: generic,
          ),
        ),
      );
      await tester.pumpAndSettle();
    });
    expect(find.text('시간표 정보가 없어요'), findsOneWidget);
    expect(reportedErrors, hasLength(1));
  });

  testWidgets('시간표 운행일 변경은 사라진 방향 선택을 새 첫 방향으로 초기화한다', (tester) async {
    await withClock(Clock.fixed(DateTime.utc(2026, 7, 6)), () async {
      const line = StationSearchLine(
        id: 'seoul-4',
        name: '수도권 4호선',
        color: '#00A5DE',
        stationCode: '433',
      );
      final repository = FakeTimetableStationRepository(
        stationDetail: _stationDetail(id: 'station-sadang', name: '사당'),
        timetableLineId: 'seoul-4',
        timetables: {
          StationTimetableDayType.weekday: _stationTimetable(
            StationTimetableDayType.weekday,
            stationId: 'station-sadang',
            lineId: 'seoul-4',
            directions: const [
              StationTimetableDirection(
                name: '상행',
                departures: [
                  StationTimetableDeparture(
                    directionName: '상행',
                    seconds: 36000,
                  ),
                ],
              ),
              StationTimetableDirection(
                name: '하행',
                departures: [
                  StationTimetableDeparture(
                    directionName: '하행',
                    seconds: 36100,
                  ),
                ],
              ),
            ],
          ),
          StationTimetableDayType.saturday: _stationTimetable(
            StationTimetableDayType.saturday,
            stationId: 'station-sadang',
            lineId: 'seoul-4',
            directions: const [
              StationTimetableDirection(
                name: '주말 상행',
                departures: [
                  StationTimetableDeparture(
                    directionName: '주말 상행',
                    seconds: 36000,
                  ),
                ],
              ),
            ],
          ),
          StationTimetableDayType.sundayHoliday: _stationTimetable(
            StationTimetableDayType.sundayHoliday,
            stationId: 'station-sadang',
            lineId: 'seoul-4',
            directions: const [
              StationTimetableDirection(
                name: '하행',
                departures: [
                  StationTimetableDeparture(
                    directionName: '하행',
                    seconds: 36200,
                  ),
                ],
              ),
            ],
          ),
        },
      );
      await tester.pumpWidget(
        MaterialApp(
          home: StationTimetableScreen(
            stationId: 'station-sadang',
            stationName: '사당',
            lines: const [line],
            repository: repository,
          ),
        ),
      );
      await tester.pumpAndSettle();
      await tester.tap(find.byKey(const Key('stationTimetableDirection-하행')));
      await tester.tap(
        find.byKey(const Key('stationTimetableDay-sundayHoliday')),
      );
      await tester.pumpAndSettle();
      expect(
        tester
            .widget<ChoiceChip>(
              find.byKey(const Key('stationTimetableDirection-하행')),
            )
            .selected,
        isTrue,
      );
      await tester.tap(find.byKey(const Key('stationTimetableDay-saturday')));
      await tester.pumpAndSettle();

      expect(
        tester
            .widget<ChoiceChip>(
              find.byKey(const Key('stationTimetableDirection-주말 상행')),
            )
            .selected,
        isTrue,
      );
    });
  });

  testWidgets('역 상세는 시간표를 미리 조회하지 않고 시간표 버튼을 누를 때 시간표 화면에서 조회한다', (
    tester,
  ) async {
    const line = StationSearchLine(
      id: 'seoul-4',
      name: '수도권 4호선',
      color: '#00A5DE',
      stationCode: '433',
    );
    final repository = FakeTimetableStationRepository(
      stationDetail: _stationDetail(
        id: 'station-sadang',
        name: '사당',
        lines: const [line],
      ),
      timetableLineId: 'seoul-4',
      timetables: const {},
    );

    await tester.pumpWidget(
      MaterialApp(
        home: StationDetailScreen(
          repository: repository,
          timetableRepository: repository,
          reportRepository: FakeFacilityReportRepository(),
          stationId: 'station-sadang',
        ),
      ),
    );
    await tester.pumpAndSettle();
    expect(repository.requestedLineIds, isEmpty);
    expect(find.text('시간표 정보를 불러오지 못했습니다.'), findsNothing);

    await tester.tap(find.byKey(const Key('stationTimetableButton')));
    await tester.pumpAndSettle();
    expect(find.byType(StationTimetableScreen), findsOneWidget);
    expect(repository.requestedLineIds, isNotEmpty);
  });

  testWidgets('역 상세는 좌표 있는 출구에만 카카오맵 버튼을 보여준다', (tester) async {
    await withClock(Clock.fixed(DateTime(2026, 7, 9)), () async {
      final semanticsHandle = tester.ensureSemantics();
      final mapLauncher = _FakeKakaoMapLauncher();
      final stationRepository = FakeStationSearchRepository(
        stationDetail: _stationDetail(id: 'station-sangnoksu', name: '상록수'),
        stationExits: const [
          StationExitInfo(
            id: 'exit-sangnoksu-1',
            stationId: 'station-sangnoksu',
            exitNumber: '1',
            name: '1번 출구',
            latitude: 37.3021,
            longitude: 126.8661,
            hasElevatorConnection: true,
            hasStairOnlyPath: StairOnlyPathStatus.unknown,
            dataConfidence: 'HIGH',
            dataSourceType: 'OFFICIAL_FILE',
            lastVerifiedAt: '2026-06-19',
            nearbyDoorHint: '상행 4-4, 7-3, 하행 4-2, 7-1',
          ),
          StationExitInfo(
            id: 'exit-sangnoksu-2',
            stationId: 'station-sangnoksu',
            exitNumber: '2',
            name: '2번 출구',
            hasElevatorConnection: false,
            hasStairOnlyPath: StairOnlyPathStatus.present,
            dataConfidence: 'LOW',
            dataSourceType: 'OFFICIAL_FILE',
          ),
        ],
      );

      try {
        await tester.pumpWidget(
          MaterialApp(
            home: StationDetailScreen(
              repository: stationRepository,
              reportRepository: FakeFacilityReportRepository(),
              stationId: 'station-sangnoksu',
              mapLauncher: mapLauncher,
            ),
          ),
        );
        await tester.pumpAndSettle();

        await tester.scrollUntilVisible(
          find.byKey(const Key('stationExitMapExpandButton')),
          500,
          scrollable: find.byType(Scrollable).first,
        );
        await tester.pumpAndSettle();
        expect(
          find.byKey(const Key('stationExitMapExpandButton')),
          findsOneWidget,
        );
        expect(find.byKey(const Key('stationExitSelector')), findsOneWidget);
        expect(find.text('출구 정보'), findsOneWidget);
        expect(find.text('장소 정보'), findsNothing);
        expect(find.text('출구와 가까운 하차문'), findsOneWidget);

        // 슬롭 버튼 완전 삭제 검증
        expect(find.text('카카오맵에서 보기'), findsNothing);
        expect(find.text('출구까지 거리'), findsNothing);
        expect(find.text('도보 길안내'), findsNothing);

        await tester.tap(find.byKey(const Key('stationExitMapExpandButton')));
        await tester.pumpAndSettle();

        expect(mapLauncher.lookTargets, hasLength(1));
        expect(mapLauncher.lookTargets.single.label, '상록수역 1번 출구');
        expect(mapLauncher.lookTargets.single.latitude, 37.3021);
        expect(mapLauncher.lookTargets.single.longitude, 126.8661);
        expect(find.text('지도 앱을 열었어요.'), findsOneWidget);
      } finally {
        semanticsHandle.dispose();
      }
    });
  });

  testWidgets('역 상세는 출구 선택기 다음 버튼으로 해당 출구 상세 및 하차문 정보를 갱신한다', (tester) async {
    final mapLauncher = _FakeKakaoMapLauncher();
    final stationRepository = FakeStationSearchRepository(
      stationDetail: _stationDetail(id: 'station-sangnoksu', name: '상록수'),
      stationExits: const [
        StationExitInfo(
          id: 'exit-sangnoksu-1',
          stationId: 'station-sangnoksu',
          exitNumber: '1',
          name: '1번 출구',
          latitude: 37.3021,
          longitude: 126.8661,
          description: '1번 출구 공영주차장 방면',
          hasElevatorConnection: true,
          hasStairOnlyPath: StairOnlyPathStatus.unknown,
          dataConfidence: 'HIGH',
          dataSourceType: 'OFFICIAL_FILE',
          nearbyDoorHint: '상행 4-4, 7-3, 하행 4-2, 7-1',
        ),
        StationExitInfo(
          id: 'exit-sangnoksu-2',
          stationId: 'station-sangnoksu',
          exitNumber: '2',
          name: '2번 출구',
          latitude: 37.3025,
          longitude: 126.8665,
          description: '2번 출구 버스환승센터 방면',
          hasElevatorConnection: false,
          hasStairOnlyPath: StairOnlyPathStatus.present,
          dataConfidence: 'HIGH',
          dataSourceType: 'OFFICIAL_FILE',
          nearbyDoorHint: '상행 4-1, 7-2, 하행 4-3, 7-4',
        ),
      ],
    );

    await tester.pumpWidget(
      MaterialApp(
        home: StationDetailScreen(
          repository: stationRepository,
          reportRepository: FakeFacilityReportRepository(),
          stationId: 'station-sangnoksu',
          mapLauncher: mapLauncher,
        ),
      ),
    );
    await tester.pumpAndSettle();

    await tester.scrollUntilVisible(
      find.byKey(const Key('stationExitSelector')),
      500,
      scrollable: find.byType(Scrollable).first,
    );
    await tester.pumpAndSettle();

    expect(find.text('1번 출구 공영주차장 방면'), findsOneWidget);

    await tester.tap(find.byTooltip('다음 출구'));
    await tester.pumpAndSettle();

    expect(find.text('2번 출구 버스환승센터 방면'), findsOneWidget);
    expect(find.text('출구와 가까운 하차문'), findsOneWidget);

    await tester.ensureVisible(
      find.byKey(const Key('stationExitMapExpandButton')),
    );
    await tester.pumpAndSettle();

    await tester.tap(find.byKey(const Key('stationExitMapExpandButton')));
    await tester.pumpAndSettle();

    expect(mapLauncher.lookTargets, hasLength(1));
    expect(mapLauncher.lookTargets.single.label, '상록수역 2번 출구');
    expect(mapLauncher.lookTargets.single.latitude, 37.3025);
    expect(mapLauncher.lookTargets.single.longitude, 126.8665);
  });

  testWidgets('역 상세는 출구 좌표가 없으면 역 좌표 기준으로 지도 확대를 강등한다', (tester) async {
    final mapLauncher = _FakeKakaoMapLauncher();
    final stationRepository = FakeStationSearchRepository(
      stationDetail: _stationDetail(
        id: 'station-sangnoksu',
        name: '상록수',
        latitude: 37.3024,
        longitude: 126.8662,
      ),
      stationExits: const [
        StationExitInfo(
          id: 'exit-sangnoksu-2',
          stationId: 'station-sangnoksu',
          exitNumber: '2',
          name: '2번 출구',
          hasElevatorConnection: false,
          hasStairOnlyPath: StairOnlyPathStatus.present,
          dataConfidence: 'LOW',
          dataSourceType: 'OFFICIAL_FILE',
        ),
      ],
    );

    await tester.pumpWidget(
      MaterialApp(
        home: StationDetailScreen(
          repository: stationRepository,
          reportRepository: FakeFacilityReportRepository(),
          stationId: 'station-sangnoksu',
          mapLauncher: mapLauncher,
        ),
      ),
    );
    await tester.pumpAndSettle();

    await tester.scrollUntilVisible(
      find.byKey(const Key('stationExitMapExpandButton')),
      500,
      scrollable: find.byType(Scrollable).first,
    );
    await tester.pumpAndSettle();

    await tester.tap(find.byKey(const Key('stationExitMapExpandButton')));
    await tester.pumpAndSettle();

    expect(mapLauncher.lookTargets, hasLength(1));
    expect(mapLauncher.lookTargets.single.label, '상록수역');
    expect(mapLauncher.lookTargets.single.latitude, 37.3024);
    expect(mapLauncher.lookTargets.single.longitude, 126.8662);
    expect(find.text('지도 앱을 열었어요.'), findsOneWidget);
  });

  testWidgets('역 상세는 역정보(시설정보 2열 태그와 설치 시설 요약)를 노출한다', (tester) async {
    final stationRepository = FakeStationSearchRepository(
      stationDetail: _stationDetail(id: 'station-sangnoksu', name: '상록수'),
      stationFacilities: const [
        StationFacilityInfo(
          id: 'fac-1',
          stationId: 'station-sangnoksu',
          exitId: '',
          type: 'ELEVATOR',
          name: '엘리베이터',
          floorFrom: 'B1',
          floorTo: '1F',
          description: '1번 출구 방면',
          status: 'NORMAL',
          dataConfidence: 'HIGH',
          lastUpdatedAt: '2026-06-12',
        ),
        StationFacilityInfo(
          id: 'fac-2',
          stationId: 'station-sangnoksu',
          exitId: '',
          type: 'TOILET',
          name: '화장실',
          floorFrom: 'B1',
          floorTo: 'B1',
          description: '개찰구 밖 1층',
          status: 'NORMAL',
          dataConfidence: 'HIGH',
          lastUpdatedAt: '2026-06-12',
        ),
      ],
    );

    await tester.pumpWidget(
      MaterialApp(
        home: StationDetailScreen(
          repository: stationRepository,
          reportRepository: FakeFacilityReportRepository(),
          stationId: 'station-sangnoksu',
        ),
      ),
    );
    await tester.pumpAndSettle();

    expect(find.text('시설정보'), findsOneWidget);
    expect(find.text('-'), findsNothing);
    expect(find.text('화장실 개찰구 밖'), findsOneWidget);
    expect(find.textContaining('내리는 문'), findsNothing);
    expect(find.textContaining('반대편'), findsNothing);

    // 원천에 행이 없는 편의시설은 없음으로 단정하지 않고 묶음째 뺀다.
    expect(find.text('편의시설'), findsNothing);
    expect(find.text('자전거보관소'), findsNothing);
    expect(find.text('교통약자 시설'), findsNothing);
    expect(
      tester.widget<Text>(find.byKey(const Key('stationFacilitySummary'))).data,
      '엘리베이터',
    );
    expect(find.text('엘리베이터'), findsWidgets);
  });

  testWidgets('역 상세는 1행 4칸 액션 줄(출발, 도착, 시간표, 즐겨찾기)을 노출하고 시간표를 연다', (
    tester,
  ) async {
    final stationRepository = FakeStationSearchRepository(
      stationDetail: _stationDetail(id: 'station-sangnoksu', name: '상록수'),
    );

    await tester.pumpWidget(
      MaterialApp(
        home: StationDetailScreen(
          repository: stationRepository,
          reportRepository: FakeFacilityReportRepository(),
          stationId: 'station-sangnoksu',
        ),
      ),
    );
    await tester.pumpAndSettle();

    expect(find.text('출발'), findsOneWidget);
    expect(find.text('도착'), findsOneWidget);
    expect(find.text('시간표'), findsOneWidget);
    expect(find.text('전체 시간표'), findsNothing);
    expect(find.text('첫차·막차'), findsNothing);

    await tester.tap(find.byKey(const Key('stationTimetableButton')));
    await tester.pumpAndSettle();

    expect(find.byType(StationTimetableScreen), findsOneWidget);
  });

  testWidgets('역 상세는 내부 이동 안내 없이 역 정보와 즐겨찾기 조작을 유지한다', (tester) async {
    final stationRepository = FakeStationSearchRepository(
      stationDetail: _stationDetail(id: 'station-sangnoksu', name: '상록수'),
    );
    await tester.pumpWidget(
      MaterialApp(
        home: StationDetailScreen(
          repository: stationRepository,
          reportRepository: FakeFacilityReportRepository(),
          stationId: 'station-sangnoksu',
          favoriteRepository: FakeFavoriteStationRepository(),
        ),
      ),
    );
    await tester.pumpAndSettle();

    expect(find.textContaining('상록수'), findsWidgets);
    expect(
      find.byKey(const Key('stationFavoriteToggleButton')),
      findsOneWidget,
    );
    expect(find.text('역 안 이동'), findsNothing);
    expect(find.text('역 안 이동 경로를 찾았어요'), findsNothing);
  });

  testWidgets('역 상세는 현재 역을 즐겨찾기에 저장하고 해제한다', (tester) async {
    final semanticsHandle = tester.ensureSemantics();
    final favoriteRepository = FakeFavoriteStationRepository();
    final stationRepository = FakeStationSearchRepository(
      nextResults: [_stationResult(id: 'station-sangnoksu', name: '상록수')],
      stationDetail: _stationDetail(id: 'station-sangnoksu', name: '상록수'),
    );

    try {
      await _pumpStationDetailForTest(
        tester,
        repository: stationRepository,
        reportRepository: FakeFacilityReportRepository(),
        favoriteRepository: favoriteRepository,
      );

      expect(
        find.byKey(const Key('stationFavoriteToggleButton')),
        findsOneWidget,
      );
      expect(find.bySemanticsLabel('상록수역 즐겨찾기 저장'), findsOneWidget);

      await tester.tap(find.byKey(const Key('stationFavoriteToggleButton')));
      await tester.pumpAndSettle();

      expect(favoriteRepository.savedStationIds, ['station-sangnoksu']);
      expect(find.text('즐겨찾기에 저장했습니다.'), findsOneWidget);
      expect(find.bySemanticsLabel('상록수역 즐겨찾기 해제'), findsOneWidget);

      await tester.tap(find.byKey(const Key('stationFavoriteToggleButton')));
      await tester.pumpAndSettle();

      expect(favoriteRepository.removedStationIds, ['station-sangnoksu']);
      expect(find.text('즐겨찾기에서 해제했습니다.'), findsOneWidget);
      expect(find.bySemanticsLabel('상록수역 즐겨찾기 저장'), findsOneWidget);

      await expectLater(tester, meetsGuideline(androidTapTargetGuideline));
      await expectLater(tester, meetsGuideline(iOSTapTargetGuideline));
      await expectLater(tester, meetsGuideline(labeledTapTargetGuideline));
    } finally {
      semanticsHandle.dispose();
    }
  });

  testWidgets('저장된 역은 상세에서 해제 버튼으로 시작한다', (tester) async {
    final favoriteRepository = FakeFavoriteStationRepository(
      favorites: [_favoriteStation(id: 'station-sangnoksu', name: '상록수')],
    );
    final stationRepository = FakeStationSearchRepository(
      nextResults: [_stationResult(id: 'station-sangnoksu', name: '상록수')],
      stationDetail: _stationDetail(id: 'station-sangnoksu', name: '상록수'),
    );

    await _pumpStationDetailForTest(
      tester,
      repository: stationRepository,
      reportRepository: FakeFacilityReportRepository(),
      favoriteRepository: favoriteRepository,
    );

    expect(
      find.byKey(const Key('stationFavoriteToggleButton')),
      findsOneWidget,
    );
    expect(find.bySemanticsLabel('상록수역 즐겨찾기 해제'), findsOneWidget);
  });

  testWidgets('역 상세는 즐겨찾기 확인을 기다리지 않고 열린다', (tester) async {
    await withClock(Clock.fixed(DateTime(2026, 6, 15)), () async {
      final favoriteRepository = ControlledFavoriteStationRepository();
      final stationRepository = FakeStationSearchRepository(
        nextResults: [_stationResult(id: 'station-sangnoksu', name: '상록수')],
        stationDetail: _stationDetail(id: 'station-sangnoksu', name: '상록수'),
      );

      await _pumpStationDetailForTest(
        tester,
        repository: stationRepository,
        reportRepository: FakeFacilityReportRepository(),
        favoriteRepository: favoriteRepository,
        settle: false,
      );

      expect(find.bySemanticsLabel('상록수역 자세한 안내, 수도권 2호선'), findsOneWidget);
      expect(find.bySemanticsLabel('상록수역 즐겨찾기 확인 중'), findsOneWidget);

      favoriteRepository.complete([
        _favoriteStation(id: 'station-sangnoksu', name: '상록수'),
      ]);
      await tester.pumpAndSettle();

      expect(find.bySemanticsLabel('상록수역 즐겨찾기 해제'), findsOneWidget);
    });
  });

  testWidgets('역 상세 실시간 확인 불가는 토스트로 안내하고 상단 새로고침으로 다시 불러온다', (tester) async {
    final realtimeRepository = _RetryRealtimeRepository();
    final stationRepository = FakeStationSearchRepository(
      stationDetail: _stationDetail(id: 'station-sangnoksu', name: '상록수'),
    );

    await tester.pumpWidget(
      MaterialApp(
        home: StationDetailScreen(
          repository: stationRepository,
          reportRepository: FakeFacilityReportRepository(),
          stationId: 'station-sangnoksu',
          realtimeRepository: realtimeRepository,
        ),
      ),
    );
    await tester.pumpAndSettle();

    // 첫 조회는 실패해 고정 오류 블록 없이 토스트만 보여준다.
    expect(find.text('네트워크 연결 상태를 확인 후 다시 시도해주세요.'), findsOneWidget);
    expect(find.text('실시간 정보 확인 불가'), findsNothing);
    final retryButton = find.byKey(const Key('stationRealtimeRetryButton'));
    expect(retryButton, findsNothing);
    expect(realtimeRepository.callCount, 1);

    await tester.tap(find.byKey(const Key('stationDetailRefreshButton')));
    await tester.pumpAndSettle();

    // 상단 새로고침이 성공하면 도착 정보로 바뀐다.
    expect(realtimeRepository.callCount, 2);
    expect(find.text('사당행'), findsOneWidget);
    expect(find.text('2분'), findsOneWidget);
    expect(find.text('실시간 정보 확인 불가'), findsNothing);
    expect(retryButton, findsNothing);
  });

  testWidgets('즐겨찾기 목록은 상세에서 해제하고 돌아오면 다시 불러온다', (tester) async {
    final favoriteRepository = FakeFavoriteStationRepository(
      favorites: [_favoriteStation(id: 'station-sangnoksu', name: '상록수')],
    );
    final stationRepository = FakeStationSearchRepository(
      stationDetail: _stationDetail(id: 'station-sangnoksu', name: '상록수'),
    );

    await tester.pumpWidget(
      buildEasySubwayTestApp(
        repository: stationRepository,
        reportRepository: FakeFacilityReportRepository(),
        favoriteRepository: favoriteRepository,
        favoriteRouteRepository: FakeFavoriteRouteRepository(),
        initialOnboardingState: _completedOnboardingState(),
      ),
    );

    await _openFavoriteList(
      tester,
      tabKey: const Key('favoriteStationsTabButton'),
    );
    // 역 행 → 상세 → 즐겨찾기 해제 → 복귀 시 리스트가 갱신돼 빈 상태가 된다(#1569).
    await tester.tap(
      find.byKey(const Key('favoriteHomeStationRow-station-sangnoksu')),
    );
    await tester.pumpAndSettle();
    await tester.tap(find.byKey(const Key('stationFavoriteToggleButton')));
    await tester.pumpAndSettle();

    expect(favoriteRepository.removedStationIds, ['station-sangnoksu']);

    await tester.tap(find.byKey(const Key('stationDetailCloseButton')));
    await tester.pumpAndSettle();

    expect(find.text('즐겨찾기한 항목이 없습니다.'), findsOneWidget);
    expect(
      find.byKey(const Key('favoriteHomeStationRow-station-sangnoksu')),
      findsNothing,
    );
  });

  testWidgets('이동 조건 프리셋 시트는 4개 프리셋을 표시명·부가설명과 함께 고를 수 있다', (tester) async {
    final semanticsHandle = tester.ensureSemantics();

    try {
      await tester.pumpWidget(
        buildEasySubwayTestApp(
          repository: FakeStationSearchRepository(),
          reportRepository: FakeFacilityReportRepository(),
          favoriteRepository: FakeFavoriteStationRepository(),
          initialOnboardingState: _completedOnboardingState(),
        ),
      );

      await _openMobilityProfileFromSettings(tester);

      expect(find.text('보통 걸음'), findsWidgets);
      expect(find.text('천천히'), findsWidgets);
      expect(find.text('계단 없이'), findsWidgets);
      expect(find.text('휠체어 이용'), findsWidgets);
      // 시트에만 나타나는 프리셋 부가설명(설정 행 뒤 기본값은 천천히라 별개).
      expect(find.text('에스컬레이터·엘리베이터 우선'), findsOneWidget);
      expect(find.text('일반적인 걸음 속도'), findsOneWidget);

      expect(
        tester.getSemantics(
          find.bySemanticsLabel('휠체어 이용, 엘리베이터 전용 경로\n유모차 동반 가능'),
        ),
        isSemantics(
          label: '휠체어 이용, 엘리베이터 전용 경로\n유모차 동반 가능',
          isButton: true,
          hasTapAction: true,
        ),
      );

      await expectLater(tester, meetsGuideline(androidTapTargetGuideline));
      await expectLater(tester, meetsGuideline(iOSTapTargetGuideline));
      await expectLater(tester, meetsGuideline(labeledTapTargetGuideline));

      final wheelchairRow = find.byKey(const Key('mobilityPresetRow-stepFree'));
      expect(wheelchairRow, findsOneWidget);
      expect(tester.getSize(wheelchairRow).height, greaterThanOrEqualTo(48));

      await tester.tap(wheelchairRow);
      await tester.pumpAndSettle();

      // 프리셋 시트는 선택 즉시 닫히고, 설정 행 제목이 새 표시명으로 갱신된다.
      expect(find.text('휠체어 이용'), findsWidgets);
    } finally {
      semanticsHandle.dispose();
    }
  });

  testWidgets('이동 조건 프리셋 시트는 저장된 프리셋을 선택 상태로 연다', (tester) async {
    final semanticsHandle = tester.ensureSemantics();

    try {
      await tester.pumpWidget(
        buildEasySubwayTestApp(
          repository: FakeStationSearchRepository(),
          reportRepository: FakeFacilityReportRepository(),
          favoriteRepository: FakeFavoriteStationRepository(),
          initialOnboardingState: _completedOnboardingState(
            preset: MobilityPreset.stepFree,
          ),
        ),
      );

      await _openMobilityProfileFromSettings(tester);

      expect(
        tester.getSemantics(
          find.bySemanticsLabel('휠체어 이용, 엘리베이터 전용 경로\n유모차 동반 가능'),
        ),
        isSemantics(isSelected: true),
      );
    } finally {
      semanticsHandle.dispose();
    }
  });

  testWidgets('홈에서 바꾼 이동 조건은 재시작 뒤 다음 경로 요청에 반영된다', (tester) async {
    final stationRepository = FakeStationSearchRepository(
      queryResults: {
        '상록수': [_stationResult(id: 'station-sangnoksu', name: '상록수')],
        '사당': [_stationResult(id: 'station-sadang', name: '사당')],
      },
    );
    final onboardingStore = MemoryOnboardingResultStore(
      initialResult: _completedOnboardingState().result,
    );

    await tester.pumpWidget(
      buildEasySubwayTestApp(
        repository: stationRepository,
        reportRepository: FakeFacilityReportRepository(),
        favoriteRepository: FakeFavoriteStationRepository(),
        onboardingStore: onboardingStore,
        initialOnboardingState: _completedOnboardingState(),
      ),
    );

    await _openMobilityProfileFromSettings(tester);
    await tester.tap(find.byKey(const Key('mobilityPresetRow-stepFree')));
    await tester.pumpAndSettle();

    expect(onboardingStore.savedResult?.mobilityType, 'WHEELCHAIR');

    await tester.pumpWidget(const SizedBox.shrink());
    await tester.pump();
    await tester.pumpWidget(
      buildEasySubwayTestApp(
        repository: stationRepository,
        reportRepository: FakeFacilityReportRepository(),
        favoriteRepository: FakeFavoriteStationRepository(),
        onboardingStore: onboardingStore,
      ),
    );
    await tester.pumpAndSettle();

    // 앱 셸은 재시작 뒤에도 저장된 이동 조건을 Journey V3에 전달한다.
    await _openJourneySearchScreen(tester);

    expect(
      tester
          .widget<JourneySearchScreen>(find.byType(JourneySearchScreen))
          .mobilityType,
      'WHEELCHAIR',
    );
  });
}
