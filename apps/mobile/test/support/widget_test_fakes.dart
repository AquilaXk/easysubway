part of '../widget_test.dart';

Future<void> _showFacilityReportTypeOption(
  WidgetTester tester,
  String reportType,
) async {
  final finder = find.byKey(Key('facilityReportType-$reportType'));
  if (finder.evaluate().isNotEmpty) {
    await tester.ensureVisible(finder);
  } else {
    await tester.dragUntilVisible(
      finder,
      find.byType(Scrollable).first,
      const Offset(0, -300),
    );
  }
  await tester.pumpAndSettle();
}

Future<void> _showFacilityReportDescriptionInput(WidgetTester tester) async {
  final finder = find.byKey(const Key('facilityReportDescriptionInput'));
  if (finder.evaluate().isNotEmpty) {
    await tester.ensureVisible(finder);
  } else {
    await tester.dragUntilVisible(
      finder,
      find.byType(Scrollable).first,
      const Offset(0, -300),
    );
  }
  await tester.pumpAndSettle();
}

Future<void> _showFacilityReportSubmitButton(WidgetTester tester) async {
  final finder = find.byKey(const Key('facilityReportSubmitButton'));
  if (finder.evaluate().isNotEmpty) {
    await tester.ensureVisible(finder);
  } else {
    await tester.dragUntilVisible(
      finder,
      find.byType(Scrollable).first,
      const Offset(0, -300),
    );
  }
  await tester.pumpAndSettle();
}

Future<void> _continuePhotoUse(
  WidgetTester tester, {
  bool settle = true,
}) async {
  expect(find.text('사진 확인'), findsOneWidget);
  await tester.tap(find.text('계속'));
  if (settle) {
    await tester.pumpAndSettle();
  } else {
    await tester.pump();
  }
}

FavoriteStation _favoriteStation({
  required String id,
  required String name,
  String lineId = '',
}) {
  return FavoriteStation(
    userId: 'anonymous-user-1',
    stationId: id,
    lineId: lineId,
    nameKo: name,
    nameEn: id,
    region: '수도권',
    dataQualityLevel: 'LEVEL_1',
    dataSourceType: 'OFFICIAL_FILE',
    lastVerifiedAt: '2026-06-13',
    lines: const [
      StationSearchLine(
        id: 'seoul-4',
        name: '수도권 4호선',
        color: '#00A5DE',
        stationCode: '448',
      ),
    ],
    addedAt: '2026-06-13T10:00:00',
  );
}

FavoriteFacility _favoriteFacility({
  String status = 'NORMAL',
  String name = '1번 출구 엘리베이터',
  String exitId = 'exit-sangnoksu-1',
  String description = '1번 출구 앞',
}) {
  return FavoriteFacility(
    userId: 'anonymous-user-1',
    facilityId: 'facility-sangnoksu-elevator-1',
    stationId: 'station-sangnoksu',
    stationNameKo: '상록수',
    stationNameEn: 'Sangnoksu',
    exitId: exitId,
    type: 'ELEVATOR',
    name: name,
    floorFrom: '1F',
    floorTo: 'B1',
    description: description,
    status: status,
    dataConfidence: 'HIGH',
    dataSourceType: 'OFFICIAL_FILE',
    lastUpdatedAt: '2026-06-12',
    addedAt: '2026-06-14T10:00:00',
  );
}

FavoriteRoute _favoriteRoute({
  String mobilityType = 'SENIOR',
  RouteTransportScope transportScope = RouteTransportScope.subway,
  bool needsResearch = false,
  String lineName = '수도권 4호선',
}) {
  return FavoriteRoute(
    userId: 'anonymous-user-1',
    favoriteRouteId: 'route-1',
    routeSearchId: 'route-1',
    originStationId: 'station-sangnoksu',
    originStationName: '상록수',
    destinationStationId: 'station-sadang',
    destinationStationName: '사당',
    mobilityType: mobilityType,
    status: 'FOUND',
    lineId: 'seoul-4',
    lineName: lineName,
    score: 92,
    routeCreatedAt: '2026-06-13T04:20:00',
    addedAt: '2026-06-14T10:00:00',
    transportScope: transportScope,
    needsResearch: needsResearch,
  );
}

NetworkMapData _unifiedRouteMapData() {
  return const NetworkMapData(
    regions: [NetworkMapRegion(name: '수도권')],
    selectedRegion: '수도권',
    lines: [
      NetworkMapLine(
        id: 'line-local',
        name: '일반 노선',
        color: '#444444',
        region: '수도권',
      ),
      NetworkMapLine(
        id: 'line-express',
        name: '급행 노선',
        color: '#D71920',
        region: '수도권',
      ),
    ],
    stations: [
      NetworkMapStation(
        id: 'station-local-a',
        nameKo: '일반A',
        nameEn: 'Local A',
        region: '수도권',
        lineId: 'line-local',
        stationCode: 'L01',
        sequence: 1,
        position: NetworkMapPosition(
          x: 100,
          y: 100,
          labelDx: 0,
          labelDy: 0,
          upPath: '',
          downPath: '',
          sourceId: 'fixture-unified-route-map',
        ),
      ),
      NetworkMapStation(
        id: 'station-local-b',
        nameKo: '일반B',
        nameEn: 'Local B',
        region: '수도권',
        lineId: 'line-local',
        stationCode: 'L02',
        sequence: 2,
        position: NetworkMapPosition(
          x: 180,
          y: 100,
          labelDx: 0,
          labelDy: 0,
          upPath: '',
          downPath: '',
          sourceId: 'fixture-unified-route-map',
        ),
      ),
      NetworkMapStation(
        id: 'station-express-a',
        nameKo: '급행A',
        nameEn: 'Express A',
        region: '수도권',
        lineId: 'line-express',
        stationCode: 'E01',
        sequence: 1,
        position: NetworkMapPosition(
          x: 100,
          y: 180,
          labelDx: 0,
          labelDy: 0,
          upPath: '',
          downPath: '',
          sourceId: 'fixture-unified-route-map',
        ),
      ),
      NetworkMapStation(
        id: 'station-express-b',
        nameKo: '급행B',
        nameEn: 'Express B',
        region: '수도권',
        lineId: 'line-express',
        stationCode: 'E02',
        sequence: 2,
        position: NetworkMapPosition(
          x: 180,
          y: 180,
          labelDx: 0,
          labelDy: 0,
          upPath: '',
          downPath: '',
          sourceId: 'fixture-unified-route-map',
        ),
      ),
    ],
    edges: [
      NetworkMapEdge(
        id: 'edge-local',
        lineId: 'line-local',
        fromStationId: 'station-local-a:line-local',
        toStationId: 'station-local-b:line-local',
        accessibilityStatus: 'AVAILABLE',
        reliabilityScore: 100,
      ),
      NetworkMapEdge(
        id: 'edge-express',
        lineId: 'line-express',
        fromStationId: 'station-express-a:line-express',
        toStationId: 'station-express-b:line-express',
        accessibilityStatus: 'AVAILABLE',
        reliabilityScore: 100,
      ),
    ],
    positionSources: [
      NetworkMapPositionSource(
        id: 'fixture-unified-route-map',
        name: '통합 노선도 fixture',
        licenseStatus: 'fixture-only',
      ),
    ],
    stationLineMemberships: [],
  );
}

class FakeStationSearchRepository
    implements
        StationSearchRepository,
        StationLineFilterRepository,
        NetworkMapRepository {
  FakeStationSearchRepository({
    this.nextResults = const [],
    this.nearbyResults = const [],
    this.nearbyCompleter,
    this.networkMapDataByRegion = const {},
    this.networkMapCompletersByRegion = const {},
    this.queryResults = const {},
    this.lineOptions = const [],
    this.networkMapRegionNames = const ['수도권'],
    this.networkMapData,
    this.networkMapError,
    this.searchCompleter,
    StationDetail? stationDetail,
    this.stationDetails = const {},
    this.stationDetailCompleters = const {},
    this.stationExits = const [],
    this.stationFacilities = const [],
  }) : stationDetail =
           stationDetail ??
           _stationDetail(id: 'station-sangnoksu', name: '상록수');

  final List<StationSearchResult> nextResults;
  final List<StationSearchResult> nearbyResults;
  final Completer<List<StationSearchResult>>? nearbyCompleter;
  final Map<String, NetworkMapData> networkMapDataByRegion;
  final Map<String, Completer<NetworkMapData>> networkMapCompletersByRegion;
  final Map<String, List<StationSearchResult>> queryResults;
  final List<SubwayLineOption> lineOptions;
  final List<String> networkMapRegionNames;
  final NetworkMapData? networkMapData;
  final Object? networkMapError;
  final Completer<List<StationSearchResult>>? searchCompleter;
  final StationDetail stationDetail;
  final Map<String, StationDetail> stationDetails;
  final Map<String, Completer<StationDetail>> stationDetailCompleters;
  final List<StationExitInfo> stationExits;
  final List<StationFacilityInfo> stationFacilities;
  final requestedQueries = <String>[];
  final requestedLineIds = <String?>[];
  final requestedNearbyLocations = <CurrentLocation>[];
  final requestedNearbyLimits = <int>[];
  final requestedDetailStationIds = <String>[];
  final requestedExitStationIds = <String>[];
  final requestedFacilityStationIds = <String>[];
  final requestedNetworkMapRegions = <String?>[];
  final requestedNetworkMapLineIds = <String?>[];

  @override
  Future<List<StationSearchResult>> searchStations(
    String query, {
    String? region,
  }) async {
    requestedQueries.add(query);
    requestedLineIds.add(null);
    final delayedResults = searchCompleter;
    if (delayedResults != null) {
      return delayedResults.future;
    }
    return queryResults[query] ?? nextResults;
  }

  @override
  Future<List<StationSearchResult>> searchStationsOnLine(
    String query,
    String lineId, {
    String? region,
  }) async {
    requestedQueries.add(query);
    requestedLineIds.add(lineId);
    final delayedResults = searchCompleter;
    if (delayedResults != null) {
      return delayedResults.future;
    }
    return queryResults[query] ?? nextResults;
  }

  @override
  Future<List<SubwayLineOption>> listLines() async {
    return lineOptions;
  }

  @override
  Future<List<StationSearchResult>> searchNearbyStations(
    CurrentLocation location, {
    int radiusMeters = 2000,
    int limit = 10,
  }) async {
    requestedNearbyLocations.add(location);
    requestedNearbyLimits.add(limit);
    final results = nearbyCompleter == null
        ? nearbyResults
        : await nearbyCompleter!.future;
    return results.take(limit).toList(growable: false);
  }

  @override
  Future<StationDetail> getStationDetail(String stationId) async {
    requestedDetailStationIds.add(stationId);
    final completer = stationDetailCompleters[stationId];
    if (completer != null) {
      return completer.future;
    }
    return stationDetails[stationId] ??
        (stationDetail.id == stationId
            ? stationDetail
            : stationId == 'station-sadang'
            ? _stationDetail(id: stationId, name: '사당')
            : stationDetail);
  }

  @override
  Future<List<StationExitInfo>> listStationExits(String stationId) async {
    requestedExitStationIds.add(stationId);
    return stationExits;
  }

  @override
  Future<List<StationFacilityInfo>> listStationFacilities(
    String stationId,
  ) async {
    requestedFacilityStationIds.add(stationId);
    return stationFacilities;
  }

  @override
  Future<NetworkMapData> getNetworkMap({String? region, String? lineId}) async {
    requestedNetworkMapRegions.add(region);
    requestedNetworkMapLineIds.add(lineId);
    final completer = networkMapCompletersByRegion[region];
    if (completer != null) {
      return completer.future;
    }
    final regional = networkMapDataByRegion[region];
    if (regional != null) {
      return regional;
    }
    final mapError = networkMapError;
    if (mapError != null) {
      throw mapError;
    }
    final customMapData = networkMapData;
    if (customMapData != null) {
      return customMapData;
    }
    final selectedRegion = region ?? networkMapRegionNames.first;
    const lines = [
      NetworkMapLine(
        id: 'seoul-2',
        name: '수도권 2호선',
        color: '#00A84D',
        region: '수도권',
      ),
      NetworkMapLine(
        id: 'seoul-4',
        name: '수도권 4호선',
        color: '#00A5DE',
        region: '수도권',
      ),
    ];
    const stations = [
      NetworkMapStation(
        id: 'station-sadang',
        nameKo: '사당',
        nameEn: 'Sadang',
        region: '수도권',
        lineId: 'seoul-2',
        stationCode: '226',
        sequence: 33,
        position: NetworkMapPosition(
          x: 390,
          y: 320,
          labelDx: 0,
          labelDy: 0,
          upPath: '',
          downPath: '',
          sourceId: 'fixture-route-map-source-capital-review',
        ),
      ),
      NetworkMapStation(
        id: 'station-banwol',
        nameKo: '반월',
        nameEn: 'Banwol',
        region: '수도권',
        lineId: 'seoul-4',
        stationCode: '447',
        sequence: 47,
        position: NetworkMapPosition(
          x: 120,
          y: 250,
          labelDx: 0,
          labelDy: 0,
          upPath: 'M 120 250 L 156 250',
          downPath: '',
          sourceId: 'fixture-route-map-source-capital-review',
        ),
      ),
      NetworkMapStation(
        id: 'station-sangnoksu',
        nameKo: '상록수',
        nameEn: 'Sangnoksu',
        region: '수도권',
        lineId: 'seoul-4',
        stationCode: '448',
        sequence: 48,
        position: NetworkMapPosition(
          x: 156,
          y: 250,
          labelDx: 0,
          labelDy: 0,
          upPath: '',
          downPath: 'M 156 250 L 390 320',
          sourceId: 'fixture-route-map-source-capital-review',
        ),
      ),
      NetworkMapStation(
        id: 'station-handaeap',
        nameKo: '한대앞',
        nameEn: 'Hanyang Univ. at Ansan',
        region: '수도권',
        lineId: 'seoul-4',
        stationCode: '449',
        sequence: 49,
        position: NetworkMapPosition(
          x: 200,
          y: 250,
          labelDx: 0,
          labelDy: 0,
          upPath: '',
          downPath: 'M 156 250 L 200 250',
          sourceId: 'fixture-route-map-source-capital-review',
        ),
      ),
    ];
    final filteredStations = [
      for (final station in stations)
        if (lineId == null || station.lineId == lineId) station,
    ];
    final filteredStationKeys = {
      for (final station in filteredStations) '${station.id}:${station.lineId}',
    };
    const edges = [
      NetworkMapEdge(
        id: 'map-edge-seoul-4-station-banwol-station-sangnoksu',
        lineId: 'seoul-4',
        fromStationId: 'station-banwol:seoul-4',
        toStationId: 'station-sangnoksu:seoul-4',
        accessibilityStatus: 'AVAILABLE',
        reliabilityScore: 100,
      ),
      NetworkMapEdge(
        id: 'map-edge-seoul-4-station-sangnoksu-station-handaeap',
        lineId: 'seoul-4',
        fromStationId: 'station-sangnoksu:seoul-4',
        toStationId: 'station-handaeap:seoul-4',
        accessibilityStatus: 'AVAILABLE',
        reliabilityScore: 100,
      ),
    ];
    return NetworkMapData(
      regions: [
        for (final regionName in networkMapRegionNames)
          NetworkMapRegion(name: regionName),
      ],
      selectedRegion: selectedRegion,
      lines: lines,
      stations: filteredStations,
      edges: [
        for (final edge in edges)
          if (filteredStationKeys.contains(edge.fromStationId) &&
              filteredStationKeys.contains(edge.toStationId))
            edge,
      ],
      positionSources: const [
        NetworkMapPositionSource(
          id: 'fixture-route-map-source-capital-review',
          name: '수도권 노선도 fixture 좌표 확인',
          licenseStatus: 'fixture-only',
        ),
      ],
      stationLineMemberships: const [
        NetworkMapStationLineMembership(
          stationId: 'station-sadang',
          lineId: 'seoul-2',
        ),
        NetworkMapStationLineMembership(
          stationId: 'station-sadang',
          lineId: 'seoul-4',
        ),
        NetworkMapStationLineMembership(
          stationId: 'station-sangnoksu',
          lineId: 'seoul-4',
        ),
      ],
    );
  }
}

class FakeTimetableStationRepository extends FakeStationSearchRepository
    implements StationTimetableRepository {
  FakeTimetableStationRepository({
    required super.stationDetail,
    super.nearbyResults,
    super.networkMapRegionNames,
    super.queryResults,
    required this.timetables,
    this.timetableLineId = 'seoul-2',
    this.unavailableLineId,
    this.timetableError,
  });

  final Map<StationTimetableDayType, StationTimetable> timetables;
  final String timetableLineId;
  final String? unavailableLineId;
  final Object? timetableError;
  final requestedDayTypes = <StationTimetableDayType>[];

  @override
  Future<StationTimetable> loadStationTimetable({
    required String stationId,
    required String lineId,
    required StationTimetableDayType dayType,
    required DateTime referenceDate,
  }) async {
    requestedDayTypes.add(dayType);
    requestedLineIds.add(lineId);
    if (timetableError != null) {
      throw timetableError!;
    }
    if (lineId == unavailableLineId) {
      throw const StationTimetableUnavailable('TIMETABLE_NOT_COVERED');
    }
    if (lineId != timetableLineId) {
      return StationTimetable(
        stationId: stationId,
        lineId: lineId,
        dayType: dayType,
        directions: const [],
      );
    }
    return timetables[dayType] ??
        StationTimetable(
          stationId: stationId,
          lineId: lineId,
          dayType: dayType,
          directions: const [],
        );
  }

  @override
  Future<StationTimetable> loadStationTimetableForDate({
    required String stationId,
    required String lineId,
    required DateTime date,
  }) {
    final dayType = switch (date.weekday) {
      DateTime.saturday => StationTimetableDayType.saturday,
      DateTime.sunday => StationTimetableDayType.sundayHoliday,
      _ => StationTimetableDayType.weekday,
    };
    return loadStationTimetable(
      stationId: stationId,
      lineId: lineId,
      dayType: dayType,
      referenceDate: date,
    );
  }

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

class _GatedSearchRepository extends FakeTimetableStationRepository {
  _GatedSearchRepository({
    required super.stationDetail,
    super.networkMapRegionNames,
    super.queryResults,
    required this.gates,
  }) : super(timetables: const {});

  final Map<String, Completer<List<StationSearchResult>>> gates;

  @override
  Future<List<StationSearchResult>> searchStations(
    String query, {
    String? region,
  }) {
    final gate = gates[query];
    if (gate != null) {
      return gate.future;
    }
    return super.searchStations(query, region: region);
  }
}

/// #2453: 로컬 시간표 Future를 완료하지 않아 패널 첫 프레임 골격을 검증한다.
class _FailingStationDetailRepository extends FakeStationSearchRepository {
  _FailingStationDetailRepository([
    this.error = const StationSearchException('역 정보를 불러오지 못했어요.'),
  ]);

  final Object error;

  @override
  Future<StationDetail> getStationDetail(String stationId) async {
    throw error;
  }
}

_HangingTimetableStationRepository _sangnoksuHangingTimetableRepository(
  Completer<StationTimetable> completer,
) {
  const line = StationSearchLine(
    id: 'seoul-4',
    name: '수도권 4호선',
    color: '#00A5DE',
    stationCode: '448',
  );
  return _HangingTimetableStationRepository(
    completer: completer,
    stationDetail: _stationDetail(
      id: 'station-sangnoksu',
      name: '상록수',
      lines: const [line],
    ),
    networkMapRegionNames: const ['수도권'],
    nearbyResults: [
      _stationResult(id: 'station-sangnoksu', name: '상록수', lines: const [line]),
    ],
  );
}

class _HangingTimetableStationRepository extends FakeStationSearchRepository
    implements StationTimetableRepository {
  _HangingTimetableStationRepository({
    required this.completer,
    required super.stationDetail,
    super.nearbyResults,
    super.networkMapRegionNames,
    super.queryResults,
  });

  final Completer<StationTimetable> completer;
  final requestedDayTypes = <StationTimetableDayType>[];

  @override
  Future<StationTimetable> loadStationTimetable({
    required String stationId,
    required String lineId,
    required StationTimetableDayType dayType,
    required DateTime referenceDate,
  }) {
    requestedDayTypes.add(dayType);
    return completer.future;
  }

  @override
  Future<StationTimetable> loadStationTimetableForDate({
    required String stationId,
    required String lineId,
    required DateTime date,
  }) {
    final dayType = switch (date.weekday) {
      DateTime.saturday => StationTimetableDayType.saturday,
      DateTime.sunday => StationTimetableDayType.sundayHoliday,
      _ => StationTimetableDayType.weekday,
    };
    return loadStationTimetable(
      stationId: stationId,
      lineId: lineId,
      dayType: dayType,
      referenceDate: date,
    );
  }

  @override
  Future<StationTimetable> loadNextStationTimetable({
    required String stationId,
    required String lineId,
    required DateTime asOf,
    int horizonDays = 1,
  }) => completer.future;
}

class FakeSearchHistoryRepository implements SearchHistoryRepository {
  FakeSearchHistoryRepository(List<String> queries) : queries = [...queries];

  final List<String> queries;
  final recordedQueries = <String>[];
  final recordedRegions = <String?>[];
  final removedQueries = <String>[];
  int clearCount = 0;
  int listRequestCount = 0;

  @override
  Future<void> recordSearch(
    String query, {
    String? region,
    String? stationId,
    StationSearchLine? line,
  }) async {
    final trimmed = query.trim();
    if (trimmed.isEmpty) {
      return;
    }
    recordedQueries.add(trimmed);
    recordedRegions.add(region);
    queries
      ..remove(trimmed)
      ..insert(0, trimmed);
  }

  @override
  Future<List<String>> listRecentQueries() async {
    listRequestCount++;
    return [...queries];
  }

  @override
  Future<List<RecentSearchEntry>> listRecentEntries({
    String? region,
    int limit = 10,
  }) async {
    listRequestCount++;
    final now = DateTime.now();
    var offset = queries.length;
    return [
      for (final query in queries)
        RecentStationSearchEntry(
          query: query,
          region: region,
          searchedAt: now.subtract(Duration(microseconds: offset--)),
        ),
    ].take(limit).toList(growable: false);
  }

  final recordedRouteSearches = <RecentRouteSearchEntry>[];

  @override
  Future<void> recordRouteSearch(RecentRouteSearchEntry entry) async {
    recordedRouteSearches.add(entry);
  }

  @override
  Future<void> removeSearch(String query, {String? region}) async {
    final trimmed = query.trim();
    removedQueries.add(trimmed);
    queries.remove(trimmed);
  }

  @override
  Future<void> removeRouteSearch(RecentRouteSearchEntry entry) async {}

  @override
  Future<void> clearSearches() async {
    clearCount++;
    queries.clear();
  }
}

class ControlledStationSearchRepository implements StationSearchRepository {
  final requestedQueries = <String>[];
  final _completer = Completer<List<StationSearchResult>>();

  @override
  Future<List<StationSearchResult>> searchStations(
    String query, {
    String? region,
  }) {
    requestedQueries.add(query);
    return _completer.future;
  }

  @override
  Future<List<StationSearchResult>> searchNearbyStations(
    CurrentLocation location, {
    int radiusMeters = 2000,
    int limit = 10,
  }) {
    throw UnimplementedError();
  }

  @override
  Future<StationDetail> getStationDetail(String stationId) {
    throw UnimplementedError();
  }

  @override
  Future<List<StationExitInfo>> listStationExits(String stationId) {
    throw UnimplementedError();
  }

  @override
  Future<List<StationFacilityInfo>> listStationFacilities(String stationId) {
    throw UnimplementedError();
  }

  void complete(List<StationSearchResult> results) {
    _completer.complete(results);
  }
}

class _FakeKakaoMapLauncher implements KakaoMapLauncher {
  _FakeKakaoMapLauncher();

  final lookTargets = <KakaoMapTarget>[];
  final routeTargets = <KakaoWalkingRouteTarget>[];
  final KakaoMapLaunchResult routeResult = KakaoMapLaunchResult.app;

  @override
  Future<KakaoMapLaunchResult> openLook(KakaoMapTarget target) async {
    lookTargets.add(target);
    return KakaoMapLaunchResult.app;
  }

  @override
  Future<KakaoMapLaunchResult> openWalkingRoute(
    KakaoWalkingRouteTarget target,
  ) async {
    routeTargets.add(target);
    return routeResult;
  }
}

class _RecordingGetOffAlarmNotifier implements GetOffAlarmNotifier {
  int scheduleCalls = 0;
  int cancelCalls = 0;
  List<ScheduledGetOffAlarm> scheduledAlarms = const [];
  GetOffAlarmScheduleMode? scheduledMode;
  Object? cancelError;
  Object? scheduleError;

  void reset() {
    scheduleCalls = 0;
    cancelCalls = 0;
    scheduledAlarms = const [];
    scheduledMode = null;
  }

  @override
  Future<void> cancelAll() async {
    cancelCalls += 1;
    final error = cancelError;
    if (error != null) {
      throw error;
    }
  }

  @override
  Future<int> pendingAlarmCount() async => scheduledAlarms.length;

  @override
  Future<ScheduleDeliveryResult> scheduleAlarms(
    List<ScheduledGetOffAlarm> alarms, {
    required GetOffAlarmScheduleMode mode,
  }) async {
    scheduleCalls += 1;
    final error = scheduleError;
    if (error != null) {
      throw error;
    }
    scheduledAlarms = alarms;
    scheduledMode = mode;
    return ScheduleDeliveryResult(
      scheduledCount: alarms.length,
      failedCount: 0,
    );
  }
}

class _StubExactAlarmPermissionGate implements ExactAlarmPermissionGate {
  @override
  Future<bool> isExactAlarmPermitted() async => true;

  @override
  Future<bool> requestExactAlarmPermission() async => true;
}

class _MemoryGetOffAlarmStateRepository implements GetOffAlarmStateRepository {
  GetOffAlarmSubscription? _active;

  @override
  Future<void> clearActive() async => _active = null;

  @override
  Future<GetOffAlarmSubscription?> loadActive() async => _active;

  @override
  Future<void> saveActive(GetOffAlarmSubscription subscription) async {
    _active = subscription;
  }
}

class FakeFacilityReportImagePicker extends ImagePicker {
  FakeFacilityReportImagePicker({required this.galleryFile});

  final XFile galleryFile;
  final List<ImageSource> pickedSources = [];

  @override
  Future<XFile?> pickImage({
    required ImageSource source,
    double? maxWidth,
    double? maxHeight,
    int? imageQuality,
    CameraDevice preferredCameraDevice = CameraDevice.rear,
    bool requestFullMetadata = true,
  }) async {
    pickedSources.add(source);
    expect(maxWidth, 1600);
    expect(maxHeight, 1600);
    expect(imageQuality, 72);
    return source == ImageSource.gallery ? galleryFile : null;
  }
}

class FakeFacilityReportRepository implements FacilityReportRepository {
  FakeFacilityReportRepository({this.reports = const []});

  final requests = <FacilityReportRequest>[];
  final loadedReportIds = <String>[];
  final List<FacilityReportResult> reports;
  String nextReportStatus = 'SUBMITTED';
  int listMyReportsCount = 0;
  Object? error;

  @override
  Future<FacilityReportResult> createReport(
    FacilityReportRequest request,
  ) async {
    requests.add(request);
    final currentError = error;
    if (currentError != null) {
      throw currentError;
    }
    return FacilityReportResult(
      id: 'report-${requests.length}',
      publicReceiptCode: 'ES-100${requests.length}',
      stationId: request.stationId,
      facilityId: request.facilityId,
      reportType: request.reportType,
      description: request.description,
      status: 'SUBMITTED',
      createdAt: '2026-06-13T10:00:00',
    );
  }

  @override
  Future<FacilityReportResult> getReport(String reportId) async {
    loadedReportIds.add(reportId);
    final currentError = error;
    if (currentError != null) {
      throw currentError;
    }
    return FacilityReportResult(
      id: reportId,
      publicReceiptCode: 'ES-1001',
      stationId: 'station-sangnoksu',
      facilityId: 'facility-sangnoksu-elevator-1',
      reportType: 'CLOSED',
      description: '출입문이 막혀 있습니다.',
      status: nextReportStatus,
      createdAt: '2026-06-13T10:00:00',
    );
  }

  @override
  Future<List<FacilityReportResult>> listMyReports() async {
    listMyReportsCount++;
    final currentError = error;
    if (currentError != null) {
      throw currentError;
    }
    return reports;
  }
}

class FakeFavoriteStationRepository implements FavoriteStationRepository {
  FakeFavoriteStationRepository({this.favorites = const []});

  List<FavoriteStation> favorites;
  int listCount = 0;
  final savedStationIds = <String>[];
  final savedLineIds = <String?>[];
  final removedStationIds = <String>[];
  final removedLineIds = <String?>[];
  Object? error;

  @override
  Future<List<FavoriteStation>> listFavoriteStations() async {
    listCount++;
    final currentError = error;
    if (currentError != null) {
      throw currentError;
    }
    return favorites;
  }

  @override
  Future<FavoriteStation> saveFavoriteStation(
    String stationId, {
    String? lineId,
  }) async {
    savedStationIds.add(stationId);
    savedLineIds.add(lineId);
    final currentError = error;
    if (currentError != null) {
      throw currentError;
    }
    final normalizedLineId = (lineId ?? '').trim();
    final favorite = _favoriteStation(
      id: stationId,
      name: '상록수',
      lineId: normalizedLineId,
    );
    favorites = [
      ...favorites.where(
        (item) =>
            !(item.stationId == stationId && item.lineId == normalizedLineId),
      ),
      favorite,
    ];
    return favorite;
  }

  @override
  Future<void> removeFavoriteStation(String stationId, {String? lineId}) async {
    removedStationIds.add(stationId);
    removedLineIds.add(lineId);
    final currentError = error;
    if (currentError != null) {
      throw currentError;
    }
    final normalizedLineId = (lineId ?? '').trim();
    if (normalizedLineId.isEmpty) {
      favorites = favorites
          .where((favorite) => favorite.stationId != stationId)
          .toList(growable: false);
      return;
    }
    favorites = favorites
        .where(
          (favorite) =>
              !(favorite.stationId == stationId &&
                  favorite.lineId == normalizedLineId),
        )
        .toList(growable: false);
  }
}

class FakeNotificationSettingsRepository
    implements NotificationSettingsRepository {
  NotificationSettings settings = const NotificationSettings(
    userId: 'anonymous-user-1',
    favoriteStationFacilityAlerts: true,
    favoriteRouteFacilityAlerts: false,
    reportStatusAlerts: true,
    dataQualityAlerts: false,
    updatedAt: '2026-06-14T09:00:00',
  );
  final savedSettings = <NotificationSettings>[];
  Object? error;

  @override
  Future<NotificationSettings> getNotificationSettings() async {
    final currentError = error;
    if (currentError != null) {
      throw currentError;
    }
    return settings;
  }

  @override
  Future<NotificationSettings> saveNotificationSettings(
    NotificationSettings settings,
  ) async {
    savedSettings.add(settings);
    final currentError = error;
    if (currentError != null) {
      throw currentError;
    }
    this.settings = settings.copyWith(updatedAt: '2026-06-14T09:05:00');
    return this.settings;
  }
}

class FakeNotificationPermissionProvider
    implements NotificationPermissionProvider {
  FakeNotificationPermissionProvider({required this.nextStatus, this.error});

  final NotificationPermissionStatus nextStatus;
  final Object? error;
  int requestCount = 0;

  @override
  Future<NotificationPermissionStatus> notificationPermissionStatus() async {
    final currentError = error;
    if (currentError != null) {
      throw currentError;
    }
    return nextStatus;
  }

  @override
  Future<NotificationPermissionStatus> requestNotificationPermission() async {
    requestCount++;
    final currentError = error;
    if (currentError != null) {
      throw currentError;
    }
    return nextStatus;
  }
}

class FakeFavoriteFacilityRepository implements FavoriteFacilityRepository {
  FakeFavoriteFacilityRepository({this.favorites = const []});

  List<FavoriteFacility> favorites;
  int listCount = 0;
  Object? error;

  @override
  Future<List<FavoriteFacility>> listFavoriteFacilities() async {
    listCount++;
    final currentError = error;
    if (currentError != null) {
      throw currentError;
    }
    return favorites;
  }

  @override
  Future<FavoriteFacility> saveFavoriteFacility(String facilityId) async {
    final currentError = error;
    if (currentError != null) {
      throw currentError;
    }
    final favorite = _favoriteFacility();
    favorites = [favorite];
    return favorite;
  }

  @override
  Future<void> removeFavoriteFacility(String facilityId) async {
    final currentError = error;
    if (currentError != null) {
      throw currentError;
    }
    favorites = favorites
        .where((favorite) => favorite.facilityId != facilityId)
        .toList(growable: false);
  }
}

class FakeFavoriteRouteRepository implements FavoriteRouteRepository {
  FakeFavoriteRouteRepository({
    this.favorites = const [],
    this.removeCompleter,
  });

  List<FavoriteRoute> favorites;
  final Completer<void>? removeCompleter;
  int listCount = 0;
  final removedFavoriteRouteIds = <String>[];
  Object? error;

  @override
  Future<List<FavoriteRoute>> listFavoriteRoutes() async {
    listCount++;
    final currentError = error;
    if (currentError != null) {
      throw currentError;
    }
    return favorites;
  }

  @override
  Future<String> saveFavoriteRoute({
    required String originStationId,
    required String destinationStationId,
    required String mobilityType,
  }) async {
    return 'saved:$originStationId:$destinationStationId:$mobilityType';
  }

  @override
  Future<void> removeFavoriteRoute(String favoriteRouteId) async {
    removedFavoriteRouteIds.add(favoriteRouteId);
    final currentError = error;
    if (currentError != null) {
      throw currentError;
    }
    final currentRemoveCompleter = removeCompleter;
    if (currentRemoveCompleter != null) {
      await currentRemoveCompleter.future;
    }
    favorites = favorites
        .where((favorite) => favorite.favoriteRouteId != favoriteRouteId)
        .toList(growable: false);
  }
}

class ControlledFavoriteStationRepository implements FavoriteStationRepository {
  final _favoritesCompleter = Completer<List<FavoriteStation>>();

  @override
  Future<List<FavoriteStation>> listFavoriteStations() {
    return _favoritesCompleter.future;
  }

  @override
  Future<FavoriteStation> saveFavoriteStation(
    String stationId, {
    String? lineId,
  }) {
    throw UnimplementedError();
  }

  @override
  Future<void> removeFavoriteStation(String stationId, {String? lineId}) {
    throw UnimplementedError();
  }

  void complete(List<FavoriteStation> favorites) {
    _favoritesCompleter.complete(favorites);
  }
}

class FakeUserDataDeletionRepository implements UserDataDeletionRepository {
  FakeUserDataDeletionRepository({this.error});

  final UserDataDeletionException? error;
  int deleteCount = 0;

  @override
  Future<UserDataDeletionResult> deleteCurrentUserData() async {
    deleteCount++;
    final currentError = error;
    if (currentError != null) {
      throw currentError;
    }
    return const UserDataDeletionResult(
      userId: 'anonymous-user-1',
      deletedFavoriteStationCount: 1,
      deletedFavoriteFacilityCount: 1,
      deletedFavoriteRouteCount: 1,
      anonymizedRouteFeedbackCount: 1,
      notificationSettingsDeleted: true,
      deletedRegisteredDeviceCount: 1,
      deletedPushNotificationCount: 1,
      mobilityProfileDeleted: true,
      anonymizedReportCount: 1,
    );
  }
}

class MemoryOnboardingResultStore implements OnboardingResultStore {
  MemoryOnboardingResultStore({
    OnboardingResult? initialResult,
    this.throwOnRead = false,
    this.saveError,
    this.clearError,
    this.saveCompleters = const [],
  }) : savedResult = initialResult;

  OnboardingResult? savedResult;
  final bool throwOnRead;
  final Object? saveError;
  final Object? clearError;
  final List<Completer<void>> saveCompleters;
  int readCount = 0;
  int saveCount = 0;

  @override
  Future<OnboardingResult?> readResult() async {
    readCount++;
    if (throwOnRead) {
      throw const FormatException('broken onboarding result');
    }
    return savedResult;
  }

  @override
  Future<void> saveResult(OnboardingResult result) async {
    final saveCompleter = saveCount < saveCompleters.length
        ? saveCompleters[saveCount]
        : null;
    saveCount++;
    final error = saveError;
    if (error != null) {
      throw error;
    }
    await saveCompleter?.future;
    savedResult = result;
  }

  @override
  Future<void> clearResult() async {
    final error = clearError;
    if (error != null) {
      throw error;
    }
    savedResult = null;
  }
}

class MemoryFacilityReportDraftTargetStore
    implements FacilityReportDraftTargetStore {
  MemoryFacilityReportDraftTargetStore([this.target]);

  FacilityReportTarget? target;
  final savedTargets = <FacilityReportTarget>[];
  int readCount = 0;
  int saveCount = 0;
  int clearCount = 0;
  bool throwOnClear = false;

  @override
  Future<FacilityReportTarget?> readTarget() async {
    readCount++;
    return target;
  }

  @override
  Future<void> saveTarget(FacilityReportTarget target) async {
    saveCount++;
    savedTargets.add(target);
    this.target = target;
  }

  @override
  Future<void> clearTarget() async {
    clearCount++;
    if (throwOnClear) {
      throw StateError('draft target clear failed');
    }
    target = null;
  }
}

class RecordingSupportAccessLauncher implements SupportAccessLauncher {
  RecordingSupportAccessLauncher({this.openResult = true});

  final bool openResult;
  final openedUris = <Uri>[];

  @override
  Future<bool> open(Uri uri) async {
    openedUris.add(uri);
    return openResult;
  }
}

NetworkMapData _gpsNetworkMapData({
  required String selectedRegion,
  required List<String> regions,
  bool includeNearestStation = true,
  bool centerNearestStation = false,
}) {
  const sourceId = 'fixture-gps-nearest-station';
  const lineId = 'gps-test-line';
  return NetworkMapData(
    regions: [for (final region in regions) NetworkMapRegion(name: region)],
    selectedRegion: selectedRegion,
    lines: [
      NetworkMapLine(
        id: lineId,
        name: '$selectedRegion 테스트선',
        color: '#00A5DE',
        region: selectedRegion,
      ),
    ],
    stations: includeNearestStation
        ? [
            NetworkMapStation(
              id: 'station-sangnoksu',
              nameKo: '상록수',
              nameEn: 'Sangnoksu',
              region: selectedRegion,
              lineId: lineId,
              stationCode: '448',
              sequence: 1,
              position: NetworkMapPosition(
                x: centerNearestStation ? 430 : 200,
                y: centerNearestStation ? 280 : 200,
                labelDx: 0,
                labelDy: 0,
                upPath: '',
                downPath: '',
                sourceId: sourceId,
              ),
            ),
            if (centerNearestStation)
              NetworkMapStation(
                id: 'station-bounds-anchor',
                nameKo: '경계 기준점',
                nameEn: 'Bounds Anchor',
                region: selectedRegion,
                lineId: lineId,
                stationCode: '000',
                sequence: 0,
                position: const NetworkMapPosition(
                  x: 72,
                  y: 72,
                  labelDx: 0,
                  labelDy: 0,
                  upPath: '',
                  downPath: '',
                  sourceId: sourceId,
                ),
              ),
          ]
        : const [],
    edges: const [],
    positionSources: const [
      NetworkMapPositionSource(
        id: sourceId,
        name: 'GPS 최근접 역 테스트',
        licenseStatus: 'fixture-only',
      ),
    ],
    stationLineMemberships: includeNearestStation
        ? [
            const NetworkMapStationLineMembership(
              stationId: 'station-sangnoksu',
              lineId: lineId,
            ),
            if (centerNearestStation)
              const NetworkMapStationLineMembership(
                stationId: 'station-bounds-anchor',
                lineId: lineId,
              ),
          ]
        : const [],
  );
}

StationSearchResult _stationResult({
  required String id,
  required String name,
  String region = '수도권',
  int? distanceMeters,
  List<StationSearchLine>? lines,
}) {
  return StationSearchResult(
    id: id,
    nameKo: name,
    nameEn: id,
    region: region,
    dataQualityLevel: 'LEVEL_1',
    dataSourceType: 'OFFICIAL_FILE',
    lastVerifiedAt: '2026-06-13',
    distanceMeters: distanceMeters,
    lines:
        lines ??
        const [
          StationSearchLine(
            id: 'seoul-2',
            name: '수도권 2호선',
            color: '#00A84D',
            stationCode: '222',
          ),
        ],
  );
}

CurrentLocation _freshCurrentLocation({
  double latitude = 37.3028,
  double longitude = 126.8665,
}) {
  return CurrentLocation(
    latitude: latitude,
    longitude: longitude,
    accuracyMeters: 25,
    measuredAt: DateTime.now(),
    provider: 'test',
    permissionPrecision: LocationPermissionPrecision.precise,
  );
}

FakeCurrentLocationProvider _freshGpsLocationProvider() =>
    FakeCurrentLocationProvider(
      location: _freshCurrentLocation(),
      needsPermissionRequest: false,
    );

class _RetryRealtimeRepository implements RealtimeRepository {
  int callCount = 0;

  @override
  Future<RealtimeSnapshot> arrivals(RealtimeStationQuery query) async {
    callCount++;
    if (callCount == 1) {
      throw const RealtimeException(
        '실시간 정보를 불러오지 못했어요.',
        isNetworkFailure: true,
      );
    }
    return const RealtimeSnapshot(
      status: RealtimeSnapshotStatus.fresh,
      receivedAt: '방금',
      arrivals: [
        RealtimeArrival(
          lineId: 'seoul-2',
          stationName: '상록수',
          destination: '사당',
          direction: '하행',
          trainNo: '2002',
          message: '곧 도착',
          etaSeconds: 120,
        ),
      ],
    );
  }
}

class _RecordingRealtimeRepository implements RealtimeRepository {
  final queries = <RealtimeStationQuery>[];

  @override
  Future<RealtimeSnapshot> arrivals(RealtimeStationQuery query) async {
    queries.add(query);
    return const RealtimeSnapshot(
      status: RealtimeSnapshotStatus.fresh,
      arrivals: [],
    );
  }
}

class _UnavailableRealtimeRepository implements RealtimeRepository {
  @override
  Future<RealtimeSnapshot> arrivals(RealtimeStationQuery query) async {
    return const RealtimeSnapshot.unavailable();
  }
}

class _EmptyRealtimeRepository implements RealtimeRepository {
  @override
  Future<RealtimeSnapshot> arrivals(RealtimeStationQuery query) async {
    return const RealtimeSnapshot(
      status: RealtimeSnapshotStatus.fresh,
      arrivals: [],
    );
  }
}

class _FreshRealtimeRepository implements RealtimeRepository {
  @override
  Future<RealtimeSnapshot> arrivals(RealtimeStationQuery query) async {
    return const RealtimeSnapshot(
      status: RealtimeSnapshotStatus.fresh,
      receivedAt: '방금',
      arrivals: [
        RealtimeArrival(
          lineId: 'seoul-4',
          stationName: '상록수',
          destination: '오이도',
          direction: '오이도',
          trainNo: '4001',
          message: '곧 도착',
          etaSeconds: 90,
        ),
      ],
    );
  }
}

class _CountingRealtimeRepository implements RealtimeRepository {
  _CountingRealtimeRepository({required this.hang});

  final bool hang;
  var calls = 0;
  String? lastStationId;

  @override
  Future<RealtimeSnapshot> arrivals(RealtimeStationQuery query) {
    calls += 1;
    lastStationId = query.stationId;
    if (hang) {
      return Completer<RealtimeSnapshot>().future;
    }
    return Future.value(
      const RealtimeSnapshot(
        status: RealtimeSnapshotStatus.fresh,
        receivedAt: '2026-10-24T03:37:00Z',
        arrivals: [],
      ),
    );
  }
}

class _HangingRealtimeRepository implements RealtimeRepository {
  @override
  Future<RealtimeSnapshot> arrivals(RealtimeStationQuery query) {
    return Completer<RealtimeSnapshot>().future;
  }
}

class _CompleterRealtimeRepository implements RealtimeRepository {
  _CompleterRealtimeRepository(this.completer);

  final Completer<RealtimeSnapshot> completer;

  @override
  Future<RealtimeSnapshot> arrivals(RealtimeStationQuery query) {
    return completer.future;
  }
}

/// 첫 호출은 즉시 응답, 두 번째부터는 Completer로 지연(#2453 in-flight 고아 회귀).
class _SequenceRealtimeRepository implements RealtimeRepository {
  _SequenceRealtimeRepository({required this.first, required this.second});

  final RealtimeSnapshot first;
  final Completer<RealtimeSnapshot> second;
  var _calls = 0;

  @override
  Future<RealtimeSnapshot> arrivals(RealtimeStationQuery query) async {
    _calls += 1;
    if (_calls == 1) {
      return first;
    }
    return second.future;
  }
}

/// 호선별 Completer로 늦은 응답·경합을 재현한다(#2453 Task 3).
class _PerLineCompleterRealtimeRepository implements RealtimeRepository {
  _PerLineCompleterRealtimeRepository(this.completersByLineId);

  final Map<String, Completer<RealtimeSnapshot>> completersByLineId;
  final queries = <RealtimeStationQuery>[];

  @override
  Future<RealtimeSnapshot> arrivals(RealtimeStationQuery query) {
    queries.add(query);
    final completer = completersByLineId[query.lineId];
    if (completer == null) {
      return Future<RealtimeSnapshot>.value(
        const RealtimeSnapshot.unavailable(),
      );
    }
    return completer.future;
  }
}

class FakeCurrentLocationProvider implements CurrentLocationProvider {
  FakeCurrentLocationProvider({
    this.location,
    this.error,
    this.locationLoader,
    this.needsPermissionRequest = true,
    this.needsPermissionRequestLoader,
  });

  final CurrentLocation? location;
  final Object? error;
  final Future<CurrentLocation> Function()? locationLoader;
  final bool needsPermissionRequest;
  final Future<bool> Function()? needsPermissionRequestLoader;
  int permissionCheckCount = 0;
  int requestCount = 0;
  int openSettingsCount = 0;

  @override
  Future<bool> needsLocationPermissionRequest() async {
    permissionCheckCount++;
    final loader = needsPermissionRequestLoader;
    if (loader != null) {
      return loader();
    }
    return needsPermissionRequest;
  }

  @override
  Future<CurrentLocation> currentLocation() async {
    requestCount++;
    final loader = locationLoader;
    if (loader != null) {
      return loader();
    }
    final currentError = error;
    if (currentError != null) {
      throw currentError;
    }
    return location ?? _freshCurrentLocation();
  }

  @override
  Future<bool> openLocationSettings() async {
    openSettingsCount++;
    return true;
  }
}

class FakeNetworkMapViewportRepository implements NetworkMapViewportRepository {
  FakeNetworkMapViewportRepository({
    Map<String, Rect>? viewports,
    this.selectedRegion,
    this.loadSelectedRegionError,
    this.saveSelectedRegionError,
    this.loadViewportError,
  }) : savedViewports = {...?viewports};

  final Map<String, Rect> savedViewports;
  final loadedRegions = <String>[];
  String? selectedRegion;
  final Object? loadSelectedRegionError;
  final Object? saveSelectedRegionError;
  final Object? loadViewportError;

  @override
  Future<String?> loadSelectedRegion() async {
    if (loadSelectedRegionError case final error?) {
      throw error;
    }
    return selectedRegion;
  }

  @override
  Future<void> saveSelectedRegion(String region) async {
    if (saveSelectedRegionError case final error?) {
      throw error;
    }
    selectedRegion = region;
  }

  @override
  Future<Rect?> loadViewport(String region) async {
    loadedRegions.add(region);
    if (loadViewportError case final error?) {
      throw error;
    }
    return savedViewports[region];
  }

  @override
  Future<void> saveViewport({
    required String region,
    required Rect viewport,
  }) async {
    savedViewports[region] = viewport;
  }
}

StationDetail _stationDetail({
  required String id,
  required String name,
  double? latitude,
  double? longitude,
  List<StationSearchLine>? lines,
  String region = '수도권',
}) {
  return StationDetail(
    id: id,
    nameKo: name,
    nameEn: id,
    region: region,
    latitude: latitude,
    longitude: longitude,
    dataQualityLevel: 'LEVEL_1',
    dataSourceType: 'OFFICIAL_FILE',
    lastVerifiedAt: '2026-06-13',
    lines:
        lines ??
        const [
          StationSearchLine(
            id: 'seoul-2',
            name: '수도권 2호선',
            color: '#00A84D',
            stationCode: '222',
          ),
        ],
  );
}

StationTimetable _stationTimetable(
  StationTimetableDayType dayType, {
  required List<StationTimetableDirection> directions,
  String stationId = 'station-sangnoksu',
  String lineId = 'seoul-2',
}) {
  return StationTimetable(
    stationId: stationId,
    lineId: lineId,
    dayType: dayType,
    directions: directions,
  );
}

const _inboxAcceptedReport = FacilityReportResult(
  id: 'report-9',
  publicReceiptCode: 'ES-1009',
  stationId: 'station-sangnoksu',
  facilityId: 'facility-sangnoksu-elevator-1',
  reportType: 'CLOSED',
  description: '출입문이 막혀 있습니다.',
  status: 'ACCEPTED',
  createdAt: '2026-06-15T09:00:00',
);

/// 알림함 조회 구역(시설·제보) 하나를 가리키는 테스트 표.
enum _InboxSectionCase {
  facility('시설', Key('notificationInboxFacilityErrorRow'), '시설을 불러오지 못했어요'),
  report('제보', Key('notificationInboxReportErrorRow'), '제보를 불러오지 못했어요');

  const _InboxSectionCase(this.label, this.errorRowKey, this.errorTitle);

  final String label;
  final Key errorRowKey;
  final String errorTitle;

  _InboxSectionCase get other => this == facility ? report : facility;

  List<Object> get items => this == facility
      ? [_favoriteFacility(status: 'USER_REPORTED')]
      : const [_inboxAcceptedReport];

  String get itemText => this == facility ? '1번 출구 엘리베이터' : '제보 번호 ES-1009';

  void failOn(
    FakeFavoriteFacilityRepository facilityRepository,
    FakeFacilityReportRepository reportRepository,
  ) {
    if (this == facility) {
      facilityRepository.error = Exception('network');
    } else {
      reportRepository.error = Exception('network');
    }
  }

  /// 이 구역의 조회만 completer로 직접 끝내도록 하고 알림함을 연다.
  /// 다른 구역은 즉시 항목을 돌려준다.
  Future<_ScriptedLoads> openWithScriptedLoads(WidgetTester tester) async {
    final scripted = _ScriptedLoads();
    await tester.pumpWidget(
      buildEasySubwayTestApp(
        repository: FakeStationSearchRepository(),
        reportRepository: this == report
            ? _ScriptedReportRepository(scripted)
            : FakeFacilityReportRepository(
                reports: const [_inboxAcceptedReport],
              ),
        favoriteRepository: FakeFavoriteStationRepository(),
        favoriteFacilityRepository: this == facility
            ? _ScriptedFacilityRepository(scripted)
            : FakeFavoriteFacilityRepository(
                favorites: [_favoriteFacility(status: 'USER_REPORTED')],
              ),
        notificationRepository: FakeNotificationSettingsRepository(),
        initialOnboardingState: _completedOnboardingState(),
      ),
    );
    await tester.pumpAndSettle();
    // 홈 알림 바 판정의 조회는 먼저 끝내 두고, 알림함의 조회만 남긴다.
    scripted.completeAll(const <Object>[]);
    await tester.pumpAndSettle();
    await tester.tap(find.byKey(const Key('networkMapMenuButton')));
    await tester.pumpAndSettle();
    await tester.tap(
      find.byKey(const Key('networkMapMenuNotificationsButton')),
    );
    // 이 구역이 로딩 중이라 진행 표시줄이 계속 움직이므로 settle하지 않는다.
    await tester.pump(const Duration(milliseconds: 500));
    await tester.pump(const Duration(milliseconds: 500));
    return scripted;
  }
}

class _ScriptedLoads {
  final calls = <Completer<List<Object>>>[];

  Future<List<Object>> next() {
    final call = Completer<List<Object>>();
    calls.add(call);
    return call.future;
  }

  void completeAll(List<Object> items) {
    for (final call in calls.where((call) => !call.isCompleted)) {
      call.complete(items);
    }
  }

  Future<void> pullToRefresh(WidgetTester tester) async {
    unawaited(
      tester.state<RefreshIndicatorState>(find.byType(RefreshIndicator)).show(),
    );
    // 새로고침 표시 애니메이션이 끝나야 onRefresh가 호출된다.
    for (var frame = 0; frame < 4; frame++) {
      await tester.pump(const Duration(milliseconds: 500));
    }
  }
}

class _ScriptedFacilityRepository implements FavoriteFacilityRepository {
  _ScriptedFacilityRepository(this._loads);

  final _ScriptedLoads _loads;

  @override
  Future<List<FavoriteFacility>> listFavoriteFacilities() async =>
      List<FavoriteFacility>.from(await _loads.next());

  @override
  Future<FavoriteFacility> saveFavoriteFacility(String facilityId) =>
      throw UnimplementedError();

  @override
  Future<void> removeFavoriteFacility(String facilityId) =>
      throw UnimplementedError();
}

class _ScriptedReportRepository implements FacilityReportRepository {
  _ScriptedReportRepository(this._loads);

  final _ScriptedLoads _loads;

  @override
  Future<List<FacilityReportResult>> listMyReports() async =>
      List<FacilityReportResult>.from(await _loads.next());

  @override
  Future<FacilityReportResult> createReport(FacilityReportRequest request) =>
      throw UnimplementedError();

  @override
  Future<FacilityReportResult> getReport(String reportId) =>
      throw UnimplementedError();
}
