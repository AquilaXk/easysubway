part of '../widget_test.dart';

void _registerFacilityReportWidgetTests() {
  testWidgets('설정에서 저장한 제외 노선과 환승 도보 속도가 길찾기 화면과 요청에 전달된다', (tester) async {
    final stationRepository = FakeStationSearchRepository(
      queryResults: {
        '상록수': [_stationResult(id: 'station-sangnoksu', name: '상록수')],
        '사당': [_stationResult(id: 'station-sadang', name: '사당')],
      },
    );
    final journeyRepository = FixtureJourneyRepository(
      now: DateTime.now().toUtc(),
    );
    final onboardingStore = MemoryOnboardingResultStore(
      initialResult: _completedOnboardingState().result,
    );
    final dependencies = AppDependencies.resolve(
      repository: stationRepository,
      reportRepository: FakeFacilityReportRepository(),
      favoriteRepository: FakeFavoriteStationRepository(),
      networkMapRepository: stationRepository,
      journeyRepository: journeyRepository,
      journeyAttestor: const FixtureIntegrityAttestor(),
      enablePushNotifications: false,
    );

    await tester.pumpWidget(
      buildEasySubwayTestApp(
        dependencies: dependencies,
        onboardingStore: onboardingStore,
        initialOnboardingState: _completedOnboardingState(),
      ),
    );
    await tester.pumpAndSettle();

    await _openSettingsScreen(tester);
    await tester.scrollUntilVisible(
      find.byKey(const Key('journeyExcludedLinesButton')),
      160,
    );
    await tester.pumpAndSettle();
    await tester.tap(find.byKey(const Key('journeyExcludedLinesButton')));
    await tester.pumpAndSettle();
    await tester.tap(find.byKey(const Key('excludedLineToggle-airport')));
    await tester.pumpAndSettle();
    expect(onboardingStore.savedResult?.preferences.excludedLineIds, [
      'airport',
    ]);
    await tester.tap(find.byKey(const Key('journeyExcludedLinesBackButton')));
    await tester.pumpAndSettle();

    await tester.scrollUntilVisible(
      find.byKey(const Key('transferWalkTimeButton')),
      160,
    );
    await tester.pumpAndSettle();
    await tester.tap(find.byKey(const Key('transferWalkTimeButton')));
    await tester.pumpAndSettle();
    await tester.tap(find.byKey(const Key('transferWalkSpeed-6.0')));
    await tester.pumpAndSettle();
    expect(onboardingStore.savedResult?.preferences.transferWalkSpeedKmh, 6.0);
    await tester.tap(find.byKey(const Key('transferWalkTimeBackButton')));
    await tester.pumpAndSettle();

    await tester.tap(find.byKey(const Key('settingsBackButton')));
    await tester.pumpAndSettle();
    await _openJourneySearchScreen(tester);

    final journeyScreen = tester.widget<JourneySearchScreen>(
      find.byType(JourneySearchScreen),
    );
    expect(journeyScreen.excludedLineIds, {'airport'});
    expect(journeyScreen.initialWalkingPace, WalkingPace.fast);
    expect(journeyScreen.autoSearchOnReady, isTrue);

    expect(find.byKey(const Key('journey-summary')), findsOneWidget);
    expect(journeyRepository.requests.single.walkingPace, WalkingPace.fast);
  });

  testWidgets('시설 상세 needsInfo 상태 아이콘은 정보 역할색을 사용한다', (tester) async {
    const facility = StationFacilityInfo(
      id: 'facility-needs-info',
      stationId: 'station-sangnoksu',
      exitId: 'exit-sangnoksu-1',
      type: 'ELEVATOR',
      name: '1번 출구 엘리베이터',
      floorFrom: 'B1',
      floorTo: '1F',
      description: '1번 출구 앞',
      status: 'NEEDS_CHECK',
      dataConfidence: 'LOW',
      lastUpdatedAt: '2026-06-12',
    );
    await tester.pumpWidget(
      MaterialApp(
        home: FacilityDetailScreen(
          station: _stationDetail(id: 'station-sangnoksu', name: '상록수'),
          facility: facility,
          onReportTap: () {},
        ),
      ),
    );

    expect(find.text('정상 운행'), findsOneWidget);
    final statusIcon = tester.widget<Container>(
      find.descendant(
        of: find.byKey(
          const Key('facilityDetailStatusNotice-facility-needs-info'),
        ),
        matching: find.byType(Container),
      ),
    );
    expect(
      (statusIcon.decoration! as BoxDecoration).color,
      EasySubwayAccessibleColors.mint,
    );
  });

  testWidgets('시설 신고 화면은 신고 유형과 내용을 보내고 접수 결과를 보여준다', (tester) async {
    final semanticsHandle = tester.ensureSemantics();
    final reportRepository = FakeFacilityReportRepository();
    final stationRepository = FakeStationSearchRepository(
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
          status: 'NORMAL',
          dataConfidence: 'HIGH',
          lastUpdatedAt: '2026-06-12',
        ),
      ],
    );

    try {
      await _pumpStationDetailForTest(
        tester,
        repository: stationRepository,
        reportRepository: reportRepository,
      );
      await _openFacilityReportFromStation(
        tester,
        'facility-sangnoksu-elevator-1',
      );

      expect(find.byKey(const Key('facilityReportAppBar')), findsOneWidget);
      expect(
        find.descendant(
          of: find.byKey(const Key('facilityReportAppBar')),
          matching: find.text('시설 제보'),
        ),
        findsOneWidget,
      );
      expect(find.text('상록수역'), findsOneWidget);
      expect(find.text('1번 출구 엘리베이터'), findsOneWidget);
      expect(find.text('대상'), findsOneWidget);
      expect(find.text('어떤 일인가요?'), findsOneWidget);
      expect(find.bySemanticsLabel('고장 선택됨'), findsOneWidget);
      expect(find.byType(ListTile), findsWidgets);

      await _showFacilityReportTypeOption(tester, 'CLOSED');
      await tester.tap(find.byKey(const Key('facilityReportType-CLOSED')));
      await tester.pumpAndSettle();
      await _showFacilityReportDescriptionInput(tester);
      await tester.enterText(
        find.byKey(const Key('facilityReportDescriptionInput')),
        '출입문이 막혀 있습니다.',
      );
      expect(
        find.byKey(const Key('facilityReportPhotoUrlInput')),
        findsNothing,
      );
      await _showFacilityReportSubmitButton(tester);
      expect(
        find.descendant(
          of: find.byKey(const Key('facilityReportSubmitButton')),
          matching: find.text('보내기'),
        ),
        findsOneWidget,
      );
      expect(find.text('제보 보내기'), findsNothing);
      await tester.tap(find.byKey(const Key('facilityReportSubmitButton')));
      await tester.pumpAndSettle();

      // 사진을 첨부하지 않았으므로 별도 공개 범위 확인 없이 바로 접수된다.
      expect(reportRepository.requests, hasLength(1));
      expect(reportRepository.requests.single.stationId, 'station-sangnoksu');
      expect(
        reportRepository.requests.single.facilityId,
        'facility-sangnoksu-elevator-1',
      );
      expect(reportRepository.requests.single.reportType, 'CLOSED');
      expect(reportRepository.requests.single.description, '출입문이 막혀 있습니다.');
      expect(reportRepository.requests.single.photoFileName, isNull);
      expect(reportRepository.requests.single.photoContentType, isNull);
      expect(reportRepository.requests.single.photoDataBase64, isNull);
      expect(find.text('제보를 보냈어요.'), findsOneWidget);
      expect(find.bySemanticsLabel('제보를 보냈어요.'), findsOneWidget);
      expect(find.text('제보 번호'), findsOneWidget);
      expect(find.text('ES-1001'), findsOneWidget);
      expect(find.text('report-1'), findsNothing);
      expect(find.text('진행 상황'), findsOneWidget);
      expect(find.text('접수됨'), findsOneWidget);
      final submittedStatus = tester.widget<Text>(find.text('접수됨'));
      expect(
        submittedStatus.style?.color,
        EasySubwayAccessibleColors.statusInfoContent,
      );
      expect(find.bySemanticsLabel('제보 번호 ES-1001, 현재 상태 접수됨'), findsOneWidget);
      expect(
        find.byKey(const Key('facilityReportPhotoUrlInput')),
        findsNothing,
      );

      reportRepository.nextReportStatus = 'ACCEPTED';
      await tester.ensureVisible(
        find.byKey(const Key('facilityReportRefreshButton')),
      );
      await tester.pumpAndSettle();
      await tester.tap(find.byKey(const Key('facilityReportRefreshButton')));
      await tester.pumpAndSettle();

      expect(reportRepository.loadedReportIds, ['report-1']);
      expect(find.text('제보 진행 상황을 확인했어요.'), findsOneWidget);
      expect(find.text('반영됨'), findsOneWidget);
      expect(find.bySemanticsLabel('제보 번호 ES-1001, 현재 상태 반영됨'), findsOneWidget);
      expectNoForbiddenUserCopy(tester);

      await expectLater(tester, meetsGuideline(androidTapTargetGuideline));
      await expectLater(tester, meetsGuideline(iOSTapTargetGuideline));
      await expectLater(tester, meetsGuideline(labeledTapTargetGuideline));
    } finally {
      semanticsHandle.dispose();
    }
  });

  testWidgets('시설 신고 실패는 도움말을 쉬운 문구로 안내한다', (tester) async {
    final semanticsHandle = tester.ensureSemantics();
    final reportRepository = FakeFacilityReportRepository()
      ..error = const FacilityReportException('신고를 보내지 못했어요.');

    try {
      await tester.pumpWidget(
        MaterialApp(
          home: FacilityReportScreen(
            repository: reportRepository,
            target: const FacilityReportTarget(
              stationId: 'station-sangnoksu',
              stationName: '상록수',
              facilityId: 'facility-sangnoksu-elevator-1',
              facilityName: '1번 출구 엘리베이터',
              facilityTypeLabel: '엘리베이터',
              facilityStatusLabel: '정상',
            ),
          ),
        ),
      );

      await _showFacilityReportDescriptionInput(tester);
      await tester.enterText(
        find.byKey(const Key('facilityReportDescriptionInput')),
        '출입문이 막혀 있습니다.',
      );
      await _showFacilityReportSubmitButton(tester);
      await tester.tap(find.byKey(const Key('facilityReportSubmitButton')));
      await tester.pumpAndSettle();

      expect(reportRepository.requests, hasLength(1));
      expect(find.text('신고를 보내지 못했어요.'), findsOneWidget);
      expect(find.text('내용을 확인한 뒤 네트워크 상태를 보고 다시 보내 주세요.'), findsOneWidget);
      expect(
        find.bySemanticsLabel('도움말, 내용을 확인한 뒤 네트워크 상태를 보고 다시 보내 주세요.'),
        findsOneWidget,
      );
      expect(
        tester.getSemantics(
          find.byKey(const Key('facilityReportFailureNextAction')),
        ),
        isSemantics(
          label: '도움말, 내용을 확인한 뒤 네트워크 상태를 보고 다시 보내 주세요.',
          isLiveRegion: true,
        ),
      );
      expect(
        find.byKey(const Key('facilityReportRefreshButton')),
        findsNothing,
      );
    } finally {
      semanticsHandle.dispose();
    }
  });

  testWidgets('시설 제보 폼은 패밀리룩 AppBar·플랫 유형·보내기 CTA를 쓴다', (tester) async {
    await tester.pumpWidget(
      MaterialApp(
        home: FacilityReportScreen(
          repository: FakeFacilityReportRepository(),
          target: const FacilityReportTarget(
            stationId: 'station-sangnoksu',
            stationName: '상록수',
            facilityId: 'facility-sangnoksu-elevator-1',
            facilityName: '1번 출구 엘리베이터',
            facilityTypeLabel: '엘리베이터',
            facilityStatusLabel: '정상',
          ),
        ),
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
    expect(find.text('시설 알려주기'), findsNothing);
    expect(find.text('대상'), findsOneWidget);
    expect(find.text('상록수역'), findsOneWidget);
    expect(find.text('1번 출구 엘리베이터'), findsOneWidget);
    expect(find.text('어떤 일인가요?'), findsOneWidget);
    expect(find.byKey(const Key('facilityReportType-BROKEN')), findsOneWidget);
    expect(find.byType(ListTile), findsWidgets);
    await _showFacilityReportSubmitButton(tester);
    expect(
      find.descendant(
        of: find.byKey(const Key('facilityReportSubmitButton')),
        matching: find.text('보내기'),
      ),
      findsOneWidget,
    );
    expect(find.text('제보 보내기'), findsNothing);
    expect(
      find.byKey(const Key('facilityReportAddPhotoButton')),
      findsOneWidget,
    );
  });

  testWidgets('시설 제보 화면은 에스컬레이터 정상 상태에 유효한 유형만 노출한다', (tester) async {
    await tester.pumpWidget(
      MaterialApp(
        home: FacilityReportScreen(
          repository: FakeFacilityReportRepository(),
          target: const FacilityReportTarget(
            stationId: 'station-sangnoksu',
            stationName: '상록수',
            facilityId: 'facility-sangnoksu-escalator-1',
            facilityName: '1번 출구 에스컬레이터',
            facilityTypeLabel: '에스컬레이터',
            facilityStatusLabel: '정상',
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();

    // 유효 유형만 노출한다.
    expect(find.text('고장'), findsOneWidget);
    expect(find.text('공사 중'), findsOneWidget);
    expect(find.text('폐쇄'), findsOneWidget);
    expect(find.text('위치가 달라요'), findsOneWidget);
    expect(find.text('정보가 달라요'), findsOneWidget);
    // 경로/역 수준·엘리베이터 전용 유형과, 정상 시설의 '다시 정상'은 숨긴다.
    expect(find.text('계단이 있어요'), findsNothing);
    expect(find.text('환승이 어려워요'), findsNothing);
    expect(find.text('도착 시간이 달라요'), findsNothing);
    expect(find.text('경로가 막혔어요'), findsNothing);
    expect(find.text('엘리베이터 이용 불가'), findsNothing);
    expect(find.text('다시 정상'), findsNothing);
  });

  group('facilityReportTypeOptionsFor', () {
    test('모든 유형의 server token·label·icon mapping을 보존한다', () {
      const expectations = [
        (
          option: FacilityReportTypeOption.broken,
          reportType: 'BROKEN',
          label: '고장',
          svgIconName: 'alert-triangle',
        ),
        (
          option: FacilityReportTypeOption.underConstruction,
          reportType: 'UNDER_CONSTRUCTION',
          label: '공사 중',
          svgIconName: 'tool',
        ),
        (
          option: FacilityReportTypeOption.closed,
          reportType: 'CLOSED',
          label: '폐쇄',
          svgIconName: 'ban',
        ),
        (
          option: FacilityReportTypeOption.routeBlocked,
          reportType: 'ROUTE_BLOCKED',
          label: '경로가 막혔어요',
          svgIconName: 'route',
        ),
        (
          option: FacilityReportTypeOption.elevatorUnavailable,
          reportType: 'ELEVATOR_UNAVAILABLE',
          label: '엘리베이터 이용 불가',
          svgIconName: 'elevator',
        ),
        (
          option: FacilityReportTypeOption.stairsPresent,
          reportType: 'STAIRS_PRESENT',
          label: '계단이 있어요',
          svgIconName: 'stairs',
        ),
        (
          option: FacilityReportTypeOption.etaInaccurate,
          reportType: 'ETA_INACCURATE',
          label: '도착 시간이 달라요',
          svgIconName: 'clock',
        ),
        (
          option: FacilityReportTypeOption.transferImpossible,
          reportType: 'TRANSFER_IMPOSSIBLE',
          label: '환승이 어려워요',
          svgIconName: 'arrows-exchange',
        ),
        (
          option: FacilityReportTypeOption.locationWrong,
          reportType: 'LOCATION_WRONG',
          label: '위치가 달라요',
          svgIconName: 'map-pin-off',
        ),
        (
          option: FacilityReportTypeOption.informationWrong,
          reportType: 'INFORMATION_WRONG',
          label: '정보가 달라요',
          svgIconName: 'edit',
        ),
        (
          option: FacilityReportTypeOption.recovered,
          reportType: 'RECOVERED',
          label: '다시 정상',
          svgIconName: 'circle-check',
        ),
      ];

      expect(
        expectations.map((expectation) => expectation.option),
        FacilityReportTypeOption.values,
      );
      for (final expectation in expectations) {
        expect(expectation.option.reportType, expectation.reportType);
        expect(expectation.option.label, expectation.label);
        expect(expectation.option.svgIconName, expectation.svgIconName);
      }
    });

    test('에스컬레이터 정상은 경로/역 수준·다시 정상을 제외한다', () {
      expect(
        facilityReportTypeOptionsFor(
          facilityTypeLabel: '에스컬레이터',
          facilityStatusLabel: '정상',
        ),
        const [
          FacilityReportTypeOption.broken,
          FacilityReportTypeOption.underConstruction,
          FacilityReportTypeOption.closed,
          FacilityReportTypeOption.locationWrong,
          FacilityReportTypeOption.informationWrong,
        ],
      );
    });

    test('엘리베이터에는 엘리베이터 이용 불가를 노출한다', () {
      final options = facilityReportTypeOptionsFor(
        facilityTypeLabel: '엘리베이터',
        facilityStatusLabel: '정상',
      );
      expect(options, contains(FacilityReportTypeOption.elevatorUnavailable));
      expect(options, isNot(contains(FacilityReportTypeOption.recovered)));
    });

    test('고장 상태는 고장을 숨기고 다시 정상을 노출한다', () {
      final options = facilityReportTypeOptionsFor(
        facilityTypeLabel: '에스컬레이터',
        facilityStatusLabel: '고장',
      );
      expect(options, isNot(contains(FacilityReportTypeOption.broken)));
      expect(options, contains(FacilityReportTypeOption.recovered));
    });

    test('알 수 없는 타입도 경로/역 수준 유형은 제외한다', () {
      final options = facilityReportTypeOptionsFor(
        facilityTypeLabel: '고객센터',
        facilityStatusLabel: '상태를 확인하고 있어요',
      );
      expect(options, isNot(contains(FacilityReportTypeOption.routeBlocked)));
      expect(options, isNot(contains(FacilityReportTypeOption.stairsPresent)));
      expect(
        options,
        isNot(contains(FacilityReportTypeOption.transferImpossible)),
      );
      expect(options, isNot(contains(FacilityReportTypeOption.etaInaccurate)));
      // 정상이 아니므로 '다시 정상'은 노출한다.
      expect(options, contains(FacilityReportTypeOption.recovered));
    });
  });

  testWidgets('시설 신고 화면은 사진 선택 전에 짧은 개인정보 안내를 보여준다', (tester) async {
    final reportRepository = FakeFacilityReportRepository();
    var pickerCallCount = 0;

    await tester.pumpWidget(
      MaterialApp(
        home: FacilityReportScreen(
          repository: reportRepository,
          target: const FacilityReportTarget(
            stationId: 'station-sangnoksu',
            stationName: '상록수',
            facilityId: 'facility-sangnoksu-elevator-1',
            facilityName: '1번 출구 엘리베이터',
            facilityTypeLabel: '엘리베이터',
            facilityStatusLabel: '정상',
          ),
          photoPicker: () async {
            pickerCallCount++;
            return const FacilityReportPhotoAttachment(
              fileName: 'elevator-door.jpg',
              contentType: 'image/jpeg',
              dataBase64: 'aW1hZ2UtYnl0ZXM=',
            );
          },
        ),
      ),
    );
    await tester.pumpAndSettle();

    await tester.dragUntilVisible(
      find.byKey(const Key('facilityReportAddPhotoButton')),
      find.byType(Scrollable).first,
      const Offset(0, -300),
    );
    await tester.pumpAndSettle();
    await tester.tap(find.byKey(const Key('facilityReportAddPhotoButton')));
    await tester.pumpAndSettle();

    expect(find.text('사진 확인'), findsOneWidget);
    expect(find.text('사진은 제보 내용 확인에만 사용합니다.'), findsOneWidget);
    expect(find.text('얼굴이나 전화번호가 보이면 가려 주세요.'), findsOneWidget);
    expect(pickerCallCount, 0);

    await tester.tap(find.text('취소'));
    await tester.pumpAndSettle();

    expect(find.text('사진 1장 추가됨'), findsNothing);
    expect(pickerCallCount, 0);

    await tester.tap(find.byKey(const Key('facilityReportAddPhotoButton')));
    await tester.pumpAndSettle();
    await tester.tap(find.text('계속'));
    await tester.pumpAndSettle();

    expect(pickerCallCount, 1);
    expect(find.text('사진 1장 추가됨'), findsOneWidget);
  });

  testWidgets('시설 신고 화면 기본 선택기는 카메라와 앨범 경로를 구분한다', (tester) async {
    final imagePicker = FakeFacilityReportImagePicker(
      galleryFile: XFile.fromData(
        Uint8List.fromList([1, 2, 3, 4]),
        name: 'picker-photo.webp',
      ),
    );
    final devicePhotoPicker = ImagePickerFacilityReportPhotoPicker(
      imagePicker: imagePicker,
    );

    await tester.pumpWidget(
      MaterialApp(
        home: FacilityReportScreen(
          repository: FakeFacilityReportRepository(),
          target: const FacilityReportTarget(
            stationId: 'station-sangnoksu',
            stationName: '상록수',
            facilityId: 'facility-sangnoksu-elevator-1',
            facilityName: '1번 출구 엘리베이터',
            facilityTypeLabel: '엘리베이터',
            facilityStatusLabel: '정상',
          ),
          deviceCameraPhotoPicker: devicePhotoPicker.takePhoto,
          deviceGalleryPhotoPicker: devicePhotoPicker.pickFromGallery,
        ),
      ),
    );
    await tester.pump();
    final addPhotoButton = find.byKey(
      const Key('facilityReportAddPhotoButton'),
    );
    await tester.dragUntilVisible(
      addPhotoButton,
      find.byType(Scrollable).first,
      const Offset(0, -300),
    );

    await tester.tap(addPhotoButton);
    await tester.pump(const Duration(milliseconds: 300));
    await _continuePhotoUse(tester, settle: false);
    await tester.pump(const Duration(milliseconds: 300));
    await tester.tap(find.text('사진 찍기'));
    await tester.pump(const Duration(milliseconds: 300));
    await tester.pump();
    expect(find.text('사진 1장 추가됨'), findsNothing);

    await tester.tap(addPhotoButton);
    await tester.pump(const Duration(milliseconds: 300));
    await _continuePhotoUse(tester, settle: false);
    await tester.pump(const Duration(milliseconds: 300));
    await tester.tap(find.text('앨범에서 선택'));
    await tester.pump(const Duration(milliseconds: 300));
    await tester.pump();

    expect(imagePicker.pickedSources, [
      ImageSource.camera,
      ImageSource.gallery,
    ]);
    expect(find.text('사진 1장 추가됨'), findsOneWidget);
  });

  testWidgets('시설 신고 화면은 사진 확인 중 빠른 중복 탭을 무시한다', (tester) async {
    final reportRepository = FakeFacilityReportRepository();
    var pickerCallCount = 0;

    await tester.pumpWidget(
      MaterialApp(
        home: FacilityReportScreen(
          repository: reportRepository,
          target: const FacilityReportTarget(
            stationId: 'station-sangnoksu',
            stationName: '상록수',
            facilityId: 'facility-sangnoksu-elevator-1',
            facilityName: '1번 출구 엘리베이터',
            facilityTypeLabel: '엘리베이터',
            facilityStatusLabel: '정상',
          ),
          photoPicker: () async {
            pickerCallCount++;
            return const FacilityReportPhotoAttachment(
              fileName: 'elevator-door.jpg',
              contentType: 'image/jpeg',
              dataBase64: 'aW1hZ2UtYnl0ZXM=',
            );
          },
        ),
      ),
    );
    await tester.pumpAndSettle();

    await tester.dragUntilVisible(
      find.byKey(const Key('facilityReportAddPhotoButton')),
      find.byType(Scrollable).first,
      const Offset(0, -300),
    );
    await tester.pumpAndSettle();
    final addPhotoButton = tester.widget<OutlinedButton>(
      find.byKey(const Key('facilityReportAddPhotoButton')),
    );
    addPhotoButton.onPressed!();
    addPhotoButton.onPressed!();
    await tester.pumpAndSettle();

    expect(find.text('사진 확인'), findsOneWidget);

    await tester.tap(find.text('계속'));
    await tester.pumpAndSettle();

    expect(pickerCallCount, 1);
    expect(find.text('사진 확인'), findsNothing);
    expect(find.text('사진 1장 추가됨'), findsOneWidget);
  });

  testWidgets('시설 신고 화면은 사진을 직접 추가해서 보낸다', (tester) async {
    final semanticsHandle = tester.ensureSemantics();
    final reportRepository = FakeFacilityReportRepository();

    try {
      await tester.pumpWidget(
        MaterialApp(
          home: FacilityReportScreen(
            repository: reportRepository,
            target: const FacilityReportTarget(
              stationId: 'station-sangnoksu',
              stationName: '상록수',
              facilityId: 'facility-sangnoksu-elevator-1',
              facilityName: '1번 출구 엘리베이터',
              facilityTypeLabel: '엘리베이터',
              facilityStatusLabel: '정상',
            ),
            photoPicker: () async => const FacilityReportPhotoAttachment(
              fileName: 'elevator-door.jpg',
              contentType: 'image/jpeg',
              dataBase64: 'aW1hZ2UtYnl0ZXM=',
            ),
          ),
        ),
      );
      await tester.pumpAndSettle();

      expect(
        find.byKey(const Key('facilityReportPhotoUrlInput')),
        findsNothing,
      );
      await tester.dragUntilVisible(
        find.byKey(const Key('facilityReportAddPhotoButton')),
        find.byType(Scrollable).first,
        const Offset(0, -300),
      );
      await tester.pumpAndSettle();

      expect(find.bySemanticsLabel('사진 추가'), findsOneWidget);

      await tester.tap(find.byKey(const Key('facilityReportAddPhotoButton')));
      await tester.pumpAndSettle();
      await _continuePhotoUse(tester);

      expect(find.text('사진 1장 추가됨'), findsOneWidget);

      await _showFacilityReportDescriptionInput(tester);
      await tester.enterText(
        find.byKey(const Key('facilityReportDescriptionInput')),
        '문이 열리지 않습니다.',
      );
      await _showFacilityReportSubmitButton(tester);
      await tester.tap(find.byKey(const Key('facilityReportSubmitButton')));
      await tester.pumpAndSettle();
      await tester.tap(
        find.byKey(const Key('facilityReportUploadConfirmButton')),
      );
      await tester.pumpAndSettle();

      expect(reportRepository.requests, hasLength(1));
      expect(
        reportRepository.requests.single.photoFileName,
        'elevator-door.jpg',
      );
      expect(reportRepository.requests.single.photoContentType, 'image/jpeg');
      expect(
        reportRepository.requests.single.photoDataBase64,
        'aW1hZ2UtYnl0ZXM=',
      );
    } finally {
      semanticsHandle.dispose();
    }
  });

  testWidgets('시설 신고 화면은 복구된 사진을 첨부 상태로 보여준다', (tester) async {
    final reportRepository = FakeFacilityReportRepository();
    var restoreCount = 0;

    await tester.pumpWidget(
      MaterialApp(
        home: FacilityReportScreen(
          repository: reportRepository,
          target: const FacilityReportTarget(
            stationId: 'station-sangnoksu',
            stationName: '상록수',
            facilityId: 'facility-sangnoksu-elevator-1',
            facilityName: '1번 출구 엘리베이터',
            facilityTypeLabel: '엘리베이터',
            facilityStatusLabel: '정상',
          ),
          lostPhotoRestorer: () async {
            restoreCount++;
            return const FacilityReportPhotoAttachment(
              fileName: 'restored-photo.webp',
              contentType: 'image/webp',
              dataBase64: 'cmVzdG9yZWQ=',
            );
          },
        ),
      ),
    );
    await tester.pumpAndSettle();

    expect(restoreCount, 1);
    await tester.dragUntilVisible(
      find.bySemanticsLabel('사진 1장 추가됨'),
      find.byType(Scrollable).first,
      const Offset(0, -300),
    );
    await tester.pumpAndSettle();
    expect(find.text('사진 1장 추가됨'), findsOneWidget);

    await _showFacilityReportDescriptionInput(tester);
    await tester.enterText(
      find.byKey(const Key('facilityReportDescriptionInput')),
      '선택했던 사진입니다.',
    );
    await _showFacilityReportSubmitButton(tester);
    await tester.tap(find.byKey(const Key('facilityReportSubmitButton')));
    await tester.pumpAndSettle();

    expect(find.text('사진 전송 확인'), findsOneWidget);
    await tester.tap(
      find.byKey(const Key('facilityReportUploadConfirmButton')),
    );
    await tester.pumpAndSettle();

    expect(reportRepository.requests, hasLength(1));
    expect(
      reportRepository.requests.single.photoFileName,
      'restored-photo.webp',
    );
    expect(reportRepository.requests.single.photoContentType, 'image/webp');
    expect(reportRepository.requests.single.photoDataBase64, 'cmVzdG9yZWQ=');
  });

  testWidgets('시설 신고 화면은 사진 선택 전 대상 정보를 저장하고 정상 복귀하면 지운다', (tester) async {
    final reportRepository = FakeFacilityReportRepository();
    final draftTargetStore = MemoryFacilityReportDraftTargetStore();

    await tester.pumpWidget(
      MaterialApp(
        home: FacilityReportScreen(
          repository: reportRepository,
          target: const FacilityReportTarget(
            stationId: 'station-sangnoksu',
            stationName: '상록수',
            facilityId: 'facility-sangnoksu-toilet-1',
            facilityName: '장애인 화장실',
            facilityTypeLabel: '장애인 화장실',
            facilityStatusLabel: '상태를 확인하고 있어요',
          ),
          draftTargetStore: draftTargetStore,
          photoPicker: () async => const FacilityReportPhotoAttachment(
            fileName: 'toilet-door.jpg',
            contentType: 'image/jpeg',
            dataBase64: 'cGhvdG8=',
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();

    await tester.dragUntilVisible(
      find.byKey(const Key('facilityReportAddPhotoButton')),
      find.byType(Scrollable).first,
      const Offset(0, -300),
    );
    await tester.pumpAndSettle();
    await tester.tap(find.byKey(const Key('facilityReportAddPhotoButton')));
    await tester.pumpAndSettle();
    await _continuePhotoUse(tester);

    expect(draftTargetStore.saveCount, 1);
    expect(draftTargetStore.clearCount, 1);
    expect(
      draftTargetStore.savedTargets.single.facilityId,
      'facility-sangnoksu-toilet-1',
    );
    expect(draftTargetStore.target, isNull);
    expect(find.text('사진 1장 추가됨'), findsOneWidget);
  });

  testWidgets('앱은 재시작 후 복구된 사진을 저장된 시설 신고 화면에 연결한다', (tester) async {
    final reportRepository = FakeFacilityReportRepository();
    final draftTargetStore = MemoryFacilityReportDraftTargetStore(
      const FacilityReportTarget(
        stationId: 'station-sangnoksu',
        stationName: '상록수',
        facilityId: 'facility-sangnoksu-toilet-1',
        facilityName: '장애인 화장실',
        facilityTypeLabel: '장애인 화장실',
        facilityStatusLabel: '상태를 확인하고 있어요',
      ),
    );
    var restoreCount = 0;

    await tester.pumpWidget(
      buildEasySubwayTestApp(
        repository: FakeStationSearchRepository(),
        reportRepository: reportRepository,
        favoriteRepository: FakeFavoriteStationRepository(),
        notificationRepository: FakeNotificationSettingsRepository(),
        locationProvider: FakeCurrentLocationProvider(
          location: const CurrentLocation(
            latitude: 37.302421,
            longitude: 126.866221,
          ),
          needsPermissionRequest: false,
        ),
        facilityReportDraftTargetStore: draftTargetStore,
        facilityReportLostPhotoRestorer: () async {
          restoreCount++;
          return const FacilityReportPhotoAttachment(
            fileName: 'restored-toilet.webp',
            contentType: 'image/webp',
            dataBase64: 'cmVzdG9yZWQ=',
          );
        },
        initialOnboardingState: _completedOnboardingState(),
      ),
    );
    await tester.pumpAndSettle();

    expect(restoreCount, 1);
    expect(draftTargetStore.clearCount, 1);
    expect(find.byKey(const Key('facilityReportAppBar')), findsOneWidget);
    expect(
      find.descendant(
        of: find.byKey(const Key('facilityReportAppBar')),
        matching: find.text('시설 제보'),
      ),
      findsOneWidget,
    );
    expect(
      find.bySemanticsLabel('상록수역, 장애인 화장실, 장애인 화장실, 현재 상태를 확인하고 있어요'),
      findsOneWidget,
    );

    await tester.dragUntilVisible(
      find.bySemanticsLabel('사진 1장 추가됨'),
      find.byType(Scrollable).first,
      const Offset(0, -300),
    );
    await tester.pumpAndSettle();
    expect(find.text('사진 1장 추가됨'), findsOneWidget);

    await _showFacilityReportDescriptionInput(tester);
    await tester.enterText(
      find.byKey(const Key('facilityReportDescriptionInput')),
      '앱 재시작 후 복구된 사진입니다.',
    );
    await _showFacilityReportSubmitButton(tester);
    await tester.tap(find.byKey(const Key('facilityReportSubmitButton')));
    await tester.pumpAndSettle();
    await tester.tap(
      find.byKey(const Key('facilityReportUploadConfirmButton')),
    );
    await tester.pumpAndSettle();

    expect(reportRepository.requests, hasLength(1));
    expect(reportRepository.requests.single.stationId, 'station-sangnoksu');
    expect(
      reportRepository.requests.single.facilityId,
      'facility-sangnoksu-toilet-1',
    );
    expect(
      reportRepository.requests.single.photoFileName,
      'restored-toilet.webp',
    );
  });

  testWidgets('앱은 서비스 소개에서 바로 시작해도 저장된 시설 신고 사진을 복구한다', (tester) async {
    final draftTargetStore = MemoryFacilityReportDraftTargetStore(
      const FacilityReportTarget(
        stationId: 'station-sangnoksu',
        stationName: '상록수',
        facilityId: 'facility-sangnoksu-toilet-1',
        facilityName: '장애인 화장실',
        facilityTypeLabel: '장애인 화장실',
        facilityStatusLabel: '상태를 확인하고 있어요',
      ),
    );
    var restoreCount = 0;

    await tester.pumpWidget(
      buildEasySubwayTestApp(
        repository: FakeStationSearchRepository(),
        reportRepository: FakeFacilityReportRepository(),
        favoriteRepository: FakeFavoriteStationRepository(),
        notificationRepository: FakeNotificationSettingsRepository(),
        locationProvider: FakeCurrentLocationProvider(
          location: const CurrentLocation(
            latitude: 37.302421,
            longitude: 126.866221,
          ),
          needsPermissionRequest: false,
        ),
        onboardingStore: MemoryOnboardingResultStore(),
        facilityReportDraftTargetStore: draftTargetStore,
        facilityReportLostPhotoRestorer: () async {
          restoreCount++;
          return const FacilityReportPhotoAttachment(
            fileName: 'restored-toilet.webp',
            contentType: 'image/webp',
            dataBase64: 'cmVzdG9yZWQ=',
          );
        },
      ),
    );
    await tester.pumpAndSettle();

    // #1936: 시작 → 프리셋 '이대로 시작' → 권한 '나중에 설정'으로 온보딩을 통과한다.
    await tester.tap(find.byKey(const Key('startScreenStartButton')));
    await tester.pumpAndSettle();
    await tester.tap(find.byKey(const Key('onboardingDoneButton')));
    await tester.pumpAndSettle();
    await tester.tap(find.byKey(const Key('onboardingPermissionSkipButton')));
    await tester.pumpAndSettle();

    expect(restoreCount, 1);
    expect(draftTargetStore.clearCount, 1);
    expect(find.byKey(const Key('facilityReportAppBar')), findsOneWidget);
    expect(
      find.descendant(
        of: find.byKey(const Key('facilityReportAppBar')),
        matching: find.text('시설 제보'),
      ),
      findsOneWidget,
    );
    expect(
      find.bySemanticsLabel('상록수역, 장애인 화장실, 장애인 화장실, 현재 상태를 확인하고 있어요'),
      findsOneWidget,
    );
  });

  testWidgets('앱은 사진 복구 대상 정리에 실패해도 복구 화면을 연다', (tester) async {
    final reportedErrors = <FlutterErrorDetails>[];
    final draftTargetStore = MemoryFacilityReportDraftTargetStore(
      const FacilityReportTarget(
        stationId: 'station-sangnoksu',
        stationName: '상록수',
        facilityId: 'facility-sangnoksu-toilet-1',
        facilityName: '장애인 화장실',
        facilityTypeLabel: '장애인 화장실',
        facilityStatusLabel: '상태를 확인하고 있어요',
      ),
    )..throwOnClear = true;

    await runWithMobileErrorReporter(reportedErrors.add, () async {
      await tester.pumpWidget(
        buildEasySubwayTestApp(
          repository: FakeStationSearchRepository(),
          reportRepository: FakeFacilityReportRepository(),
          favoriteRepository: FakeFavoriteStationRepository(),
          notificationRepository: FakeNotificationSettingsRepository(),
          locationProvider: FakeCurrentLocationProvider(
            location: const CurrentLocation(
              latitude: 37.302421,
              longitude: 126.866221,
            ),
            needsPermissionRequest: false,
          ),
          facilityReportDraftTargetStore: draftTargetStore,
          facilityReportLostPhotoRestorer: () async {
            return const FacilityReportPhotoAttachment(
              fileName: 'restored-toilet.webp',
              contentType: 'image/webp',
              dataBase64: 'cmVzdG9yZWQ=',
            );
          },
          initialOnboardingState: _completedOnboardingState(),
        ),
      );
      await tester.pumpAndSettle();
    });

    expect(reportedErrors, hasLength(1));
    expect(reportedErrors.single.exception, isA<StateError>());
    expect(draftTargetStore.clearCount, 1);
    expect(find.byKey(const Key('facilityReportAppBar')), findsOneWidget);
    expect(
      find.descendant(
        of: find.byKey(const Key('facilityReportAppBar')),
        matching: find.text('시설 제보'),
      ),
      findsOneWidget,
    );
    await tester.dragUntilVisible(
      find.bySemanticsLabel('사진 1장 추가됨'),
      find.byType(Scrollable).first,
      const Offset(0, -300),
    );
    await tester.pumpAndSettle();
    expect(find.text('사진 1장 추가됨'), findsOneWidget);
  });

  testWidgets('시설 신고 화면은 사진을 보내기 전에 공개 범위를 안내한다', (tester) async {
    final reportRepository = FakeFacilityReportRepository();

    await tester.pumpWidget(
      MaterialApp(
        home: FacilityReportScreen(
          repository: reportRepository,
          target: const FacilityReportTarget(
            stationId: 'station-sangnoksu',
            stationName: '상록수',
            facilityId: 'facility-sangnoksu-elevator-1',
            facilityName: '1번 출구 엘리베이터',
            facilityTypeLabel: '엘리베이터',
            facilityStatusLabel: '정상',
          ),
          photoPicker: () async => const FacilityReportPhotoAttachment(
            fileName: 'elevator-door.jpg',
            contentType: 'image/jpeg',
            dataBase64: 'aW1hZ2UtYnl0ZXM=',
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();

    await tester.dragUntilVisible(
      find.byKey(const Key('facilityReportAddPhotoButton')),
      find.byType(Scrollable).first,
      const Offset(0, -300),
    );
    await tester.pumpAndSettle();
    await tester.tap(find.byKey(const Key('facilityReportAddPhotoButton')));
    await tester.pumpAndSettle();
    await _continuePhotoUse(tester);

    expect(
      find.byKey(const Key('facilityReportAttachLocationButton')),
      findsNothing,
    );

    await _showFacilityReportDescriptionInput(tester);
    await tester.enterText(
      find.byKey(const Key('facilityReportDescriptionInput')),
      '문 앞에 안내문이 붙어 있습니다.',
    );
    await _showFacilityReportSubmitButton(tester);

    await tester.tap(find.byKey(const Key('facilityReportSubmitButton')));
    await tester.pumpAndSettle();

    expect(find.text('사진 전송 확인'), findsOneWidget);
    expect(find.text('사진은 시설 제보 확인에만 사용됩니다.'), findsOneWidget);
    expect(
      find.text('제보 내용은 접수 담당자에게 전달되며 앱 사용자에게 공개되지 않습니다.'),
      findsOneWidget,
    );
    expect(find.text('사진 확인'), findsNothing);
    expect(reportRepository.requests, isEmpty);

    await tester.tap(find.text('취소'));
    await tester.pumpAndSettle();

    expect(reportRepository.requests, isEmpty);

    await tester.tap(find.byKey(const Key('facilityReportSubmitButton')));
    await tester.pumpAndSettle();
    await tester.tap(
      find.byKey(const Key('facilityReportUploadConfirmButton')),
    );
    await tester.pumpAndSettle();

    expect(reportRepository.requests, hasLength(1));
    expect(reportRepository.requests.single.photoFileName, 'elevator-door.jpg');
    expect(
      reportRepository.requests.single.toJson(),
      isNot(contains('latitude')),
    );
    expect(
      reportRepository.requests.single.toJson(),
      isNot(contains('longitude')),
    );
  });

  testWidgets('시설 신고 화면은 위치 첨부 버튼을 노출하지 않는다', (tester) async {
    await tester.pumpWidget(
      MaterialApp(
        home: FacilityReportScreen(
          repository: FakeFacilityReportRepository(),
          target: const FacilityReportTarget(
            stationId: 'station-sangnoksu',
            stationName: '상록수',
            facilityId: 'facility-sangnoksu-elevator-1',
            facilityName: '1번 출구 엘리베이터',
            facilityTypeLabel: '엘리베이터',
            facilityStatusLabel: '정상',
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();

    expect(
      find.byKey(const Key('facilityReportAttachLocationButton')),
      findsNothing,
    );
    expect(find.text('현재 위치 첨부 (선택)'), findsNothing);
    expect(find.text('현재 위치 사용'), findsNothing);
  });

  testWidgets('시설 신고 화면은 위치 권한 안내 다이얼로그를 열지 않는다', (tester) async {
    await tester.pumpWidget(
      MaterialApp(
        home: FacilityReportScreen(
          repository: FakeFacilityReportRepository(),
          target: const FacilityReportTarget(
            stationId: 'station-sangnoksu',
            stationName: '상록수',
            facilityId: 'facility-sangnoksu-elevator-1',
            facilityName: '1번 출구 엘리베이터',
            facilityTypeLabel: '엘리베이터',
            facilityStatusLabel: '정상',
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();

    expect(find.text('현재 위치 사용'), findsNothing);
    expect(find.text('가까운 역 찾기와 시설 제보 위치 확인에만 현재 위치를 사용합니다.'), findsNothing);
  });

  testWidgets('시설 신고 화면은 위치 권한 확인 중 제출을 막지 않는다', (tester) async {
    await tester.pumpWidget(
      MaterialApp(
        home: FacilityReportScreen(
          repository: FakeFacilityReportRepository(),
          target: const FacilityReportTarget(
            stationId: 'station-sangnoksu',
            stationName: '상록수',
            facilityId: 'facility-sangnoksu-elevator-1',
            facilityName: '1번 출구 엘리베이터',
            facilityTypeLabel: '엘리베이터',
            facilityStatusLabel: '정상',
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();

    final submitButton = tester.widget<FilledButton>(
      find.byKey(const Key('facilityReportSubmitButton')),
    );
    expect(submitButton.onPressed, isNotNull);
  });

  testWidgets('시설 신고 화면은 위치 다시 찾기 버튼을 노출하지 않는다', (tester) async {
    await tester.pumpWidget(
      MaterialApp(
        home: FacilityReportScreen(
          repository: FakeFacilityReportRepository(),
          target: const FacilityReportTarget(
            stationId: 'station-sangnoksu',
            stationName: '상록수',
            facilityId: 'facility-sangnoksu-elevator-1',
            facilityName: '1번 출구 엘리베이터',
            facilityTypeLabel: '엘리베이터',
            facilityStatusLabel: '정상',
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();

    expect(find.text('위치 다시 찾기'), findsNothing);
    expect(find.text('현재 위치를 첨부했어요'), findsNothing);
  });

  testWidgets('시설 신고 화면은 위치 실패 안내를 노출하지 않는다', (tester) async {
    await tester.pumpWidget(
      MaterialApp(
        home: FacilityReportScreen(
          repository: FakeFacilityReportRepository(),
          target: const FacilityReportTarget(
            stationId: 'station-sangnoksu',
            stationName: '상록수',
            facilityId: 'facility-sangnoksu-elevator-1',
            facilityName: '1번 출구 엘리베이터',
            facilityTypeLabel: '엘리베이터',
            facilityStatusLabel: '정상',
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();

    expect(find.text('현재 위치를 사용할 수 없어요.'), findsNothing);
    expect(find.text('현재 위치를 확인하지 못했어요.'), findsNothing);
  });

  testWidgets('시설 신고 화면은 위치 없이 제보를 바로 제출한다', (tester) async {
    final reportRepository = FakeFacilityReportRepository();
    await tester.pumpWidget(
      MaterialApp(
        home: FacilityReportScreen(
          repository: reportRepository,
          target: const FacilityReportTarget(
            stationId: 'station-sangnoksu',
            stationName: '상록수',
            facilityId: 'facility-sangnoksu-elevator-1',
            facilityName: '1번 출구 엘리베이터',
            facilityTypeLabel: '엘리베이터',
            facilityStatusLabel: '정상',
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();

    await _showFacilityReportDescriptionInput(tester);
    await tester.enterText(
      find.byKey(const Key('facilityReportDescriptionInput')),
      '위치 없이 바로 제보합니다.',
    );
    await _showFacilityReportSubmitButton(tester);
    await tester.tap(find.byKey(const Key('facilityReportSubmitButton')));
    await tester.pumpAndSettle();

    expect(reportRepository.requests, hasLength(1));
    expect(
      reportRepository.requests.single.toJson(),
      isNot(contains('latitude')),
    );
    expect(
      reportRepository.requests.single.toJson(),
      isNot(contains('longitude')),
    );
  });

  testWidgets('시설 신고 화면은 시설 상세에서도 위치 권한을 요청하지 않는다', (tester) async {
    final locationProvider = FakeCurrentLocationProvider(
      error: const CurrentLocationException(
        '휴대전화의 위치 기능을 켜 주세요. 가까운 역을 찾는 데 필요합니다.',
      ),
      needsPermissionRequest: false,
    );
    final stationRepository = FakeStationSearchRepository(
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
          status: 'NORMAL',
          dataConfidence: 'HIGH',
          lastUpdatedAt: '2026-06-12',
        ),
      ],
    );

    await _pumpStationDetailForTest(
      tester,
      repository: stationRepository,
      reportRepository: FakeFacilityReportRepository(),
    );
    await _openFacilityReportFromStation(
      tester,
      'facility-sangnoksu-elevator-1',
    );

    expect(locationProvider.requestCount, 0);
    expect(
      find.byKey(const Key('facilityReportAttachLocationButton')),
      findsNothing,
    );
  });

  testWidgets('시설 신고 화면은 위치 설정 열기 버튼을 노출하지 않는다', (tester) async {
    await tester.pumpWidget(
      MaterialApp(
        home: FacilityReportScreen(
          repository: FakeFacilityReportRepository(),
          target: const FacilityReportTarget(
            stationId: 'station-sangnoksu',
            stationName: '상록수',
            facilityId: 'facility-sangnoksu-elevator-1',
            facilityName: '1번 출구 엘리베이터',
            facilityTypeLabel: '엘리베이터',
            facilityStatusLabel: '정상',
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();

    expect(
      find.byKey(const Key('facilityReportOpenLocationSettingsButton')),
      findsNothing,
    );
    expect(find.text('위치 설정 열기'), findsNothing);
  });

  testWidgets('시설 신고 화면은 위치 설정 관련 상태를 가지지 않는다', (tester) async {
    await tester.pumpWidget(
      MaterialApp(
        home: FacilityReportScreen(
          repository: FakeFacilityReportRepository(),
          target: const FacilityReportTarget(
            stationId: 'station-sangnoksu',
            stationName: '상록수',
            facilityId: 'facility-sangnoksu-elevator-1',
            facilityName: '1번 출구 엘리베이터',
            facilityTypeLabel: '엘리베이터',
            facilityStatusLabel: '정상',
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();

    expect(find.text('위치 다시 찾기'), findsNothing);
    expect(find.text('현재 위치 첨부 (선택)'), findsNothing);
  });

  testWidgets('시설 신고 화면은 현재 위치 공개 범위 안내 없이 사진만 안내한다', (tester) async {
    await tester.pumpWidget(
      MaterialApp(
        home: FacilityReportScreen(
          repository: FakeFacilityReportRepository(),
          target: const FacilityReportTarget(
            stationId: 'station-sangnoksu',
            stationName: '상록수',
            facilityId: 'facility-sangnoksu-elevator-1',
            facilityName: '1번 출구 엘리베이터',
            facilityTypeLabel: '엘리베이터',
            facilityStatusLabel: '정상',
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();

    expect(find.text('사진과 제보 위치는 시설 제보 확인에만 사용됩니다.'), findsNothing);
    expect(find.text('현재 위치를 첨부했어요'), findsNothing);
  });

  testWidgets('시설 신고 화면은 현재 위치 확인 상태를 두지 않는다', (tester) async {
    await tester.pumpWidget(
      MaterialApp(
        home: FacilityReportScreen(
          repository: FakeFacilityReportRepository(),
          target: const FacilityReportTarget(
            stationId: 'station-sangnoksu',
            stationName: '상록수',
            facilityId: 'facility-sangnoksu-elevator-1',
            facilityName: '1번 출구 엘리베이터',
            facilityTypeLabel: '엘리베이터',
            facilityStatusLabel: '정상',
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();

    expect(find.text('현재 위치 사용'), findsNothing);
    expect(find.text('현재 위치 첨부 (선택)'), findsNothing);
  });

  testWidgets('시설 신고 화면은 위치 권한 오류를 안내하지 않는다', (tester) async {
    final reportRepository = FakeFacilityReportRepository();
    final stationRepository = FakeStationSearchRepository(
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
          status: 'NORMAL',
          dataConfidence: 'HIGH',
          lastUpdatedAt: '2026-06-12',
        ),
      ],
    );

    await _pumpStationDetailForTest(
      tester,
      repository: stationRepository,
      reportRepository: reportRepository,
    );
    await _openFacilityReportFromStation(
      tester,
      'facility-sangnoksu-elevator-1',
    );

    expect(find.text('현재 위치를 사용할 수 없어요.'), findsNothing);
    expect(
      find.byKey(const Key('facilityReportOpenLocationSettingsButton')),
      findsNothing,
    );
    await _showFacilityReportSubmitButton(tester);
    final submitButton = tester.widget<FilledButton>(
      find.byKey(const Key('facilityReportSubmitButton')),
    );
    expect(submitButton.onPressed, isNotNull);
  });
}

