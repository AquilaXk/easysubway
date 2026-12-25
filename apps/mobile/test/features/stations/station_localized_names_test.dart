import 'dart:io';

import 'package:easysubway_mobile/core/database/catalog/catalog_database.dart';
import 'package:easysubway_mobile/core/l10n/l10n.dart';
import 'package:easysubway_mobile/features/network_map/domain/network_map_models.dart';
import 'package:easysubway_mobile/features/route_draft/domain/route_draft.dart';
import 'package:easysubway_mobile/features/stations/data/drift_station_repository.dart';
import 'package:easysubway_mobile/features/stations/domain/station_line.dart';
import 'package:easysubway_mobile/features/stations/domain/station_repositories.dart';
import 'package:easysubway_mobile/features/stations/domain/station_models.dart';
import 'package:easysubway_mobile/features/stations/presentation/station_detail_screen.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  final ko = lookupAppLocalizations(const Locale('ko'));
  final en = lookupAppLocalizations(const Locale('en'));
  final ja = lookupAppLocalizations(const Locale('ja'));
  final zh = lookupAppLocalizations(const Locale('zh'));

  test('번들 데이터팩 역 상세는 4개 언어 역명 필드를 유지하고 언어별로 표시한다', () async {
    final directory = await Directory.systemTemp.createTemp(
      'easysubway-localized-detail-',
    );
    addTearDown(() => directory.delete(recursive: true));
    final bytes = await File(
      'assets/datapacks/nationwide.sqlite.gz',
    ).readAsBytes();
    final sqliteFile = File('${directory.path}/nationwide.sqlite');
    await sqliteFile.writeAsBytes(gzip.decode(bytes));
    final database = CatalogDatabase.file(sqliteFile);
    addTearDown(database.close);
    final repository = DriftStationRepository(database: database);

    final seoul = await repository.getStationDetail('station-2af75c3d707b');
    expect(seoul.nameKo, '서울역');
    expect(seoul.nameEn, 'Seoul Station');
    expect(seoul.nameJa, 'ソウル駅');
    expect(seoul.nameZhHans, '首尔站');
    expect(seoul.nameZhHant, '首爾驛');
    expect(seoul.displayNameOf(ko), '서울역');
    expect(seoul.displayNameOf(en), 'Seoul Station');
    expect(seoul.displayNameOf(ja), 'ソウル駅');
    expect(seoul.displayNameOf(zh), '首尔站');

    final songhyeon = await repository.getStationDetail('station-00ad3c74b588');
    expect(songhyeon.nameJa, '');
    expect(songhyeon.nameZhHans, '');
    expect(songhyeon.displayNameOf(en), 'Songhyeon Station');
    expect(songhyeon.displayNameOf(ja), '송현역');
    expect(songhyeon.displayNameOf(zh), '송현역');
  });

  test('검색 결과와 역 상세 모델은 언어별 역명·노선명 표시를 제공한다', () async {
    const detail = StationDetail(
      id: 'station-test',
      nameKo: '강남',
      nameEn: 'Gangnam',
      nameJa: 'カンナム',
      nameZhHans: '江南',
      nameZhHant: '江南',
      region: '수도권',
      dataQualityLevel: 'LEVEL_1',
      lastVerifiedAt: '2026-12-22',
      lines: [
        StationSearchLine(
          id: 'seoul-2',
          name: '수도권 2호선',
          nameEn: 'Seoul Subway Line 2',
          color: '#00A84D',
          stationCode: '222',
        ),
      ],
    );
    expect(detail.displayNameOf(en), 'Gangnam Station');
    expect(
      detail.lineDisplayNameOf(en, detail.lines.first),
      'Seoul Subway Line 2',
    );
    const lineWithoutEnglishName = StationSearchLine(
      id: 'seoul-2-fallback',
      name: '수도권 2호선',
      color: '#00A84D',
      stationCode: '222',
    );
    expect(detail.lineDisplayNameOf(en, lineWithoutEnglishName), '수도권 2호선');

    final result = await _bundledSearch('서울역');
    expect(result.nameEn, 'Seoul Station');
    expect(result.nameJa, 'ソウル駅');
    expect(result.nameZhHans, '首尔站');
    expect(result.nameZhHant, '首爾驛');
    expect(result.localizedDisplayNameOf(ja), 'ソウル駅');
    // 번들 팩의 lines.name_en 값이 있으면 영어 노선명을 표시한다.
    expect(result.lines.first.nameEn, 'Airport Railroad');
    expect(
      result.lineDisplayNameOf(en, result.lines.first),
      'Airport Railroad',
    );
  });

  testWidgets('역 상세 화면은 앱 언어에 따라 역명을 바꾸고 없는 언어는 한국어로 폴백한다', (tester) async {
    Future<void> pumpWithLocale(Locale locale) async {
      await tester.pumpWidget(
        MaterialApp(
          key: ValueKey(locale.languageCode),
          locale: locale,
          localizationsDelegates: AppLocalizations.localizationsDelegates,
          supportedLocales: AppLocalizations.supportedLocales,
          home: Scaffold(
            body: StationDetailScreen(
              repository: _LocalizedDetailRepository(),
              stationId: 'station-seoul',
              enableRealtimePolling: false,
            ),
          ),
        ),
      );
      await tester.pumpAndSettle();
    }

    await pumpWithLocale(const Locale('ko'));
    expect(find.text('서울역'), findsWidgets);

    await pumpWithLocale(const Locale('en'));
    expect(find.text('Seoul Station'), findsWidgets);

    await pumpWithLocale(const Locale('ja'));
    expect(find.text('ソウル駅'), findsWidgets);

    await pumpWithLocale(const Locale('zh'));
    expect(find.text('首尔站'), findsWidgets);

    await tester.pumpWidget(
      MaterialApp(
        key: const ValueKey('fallback'),
        locale: const Locale('ja'),
        localizationsDelegates: AppLocalizations.localizationsDelegates,
        supportedLocales: AppLocalizations.supportedLocales,
        home: Scaffold(
          body: StationDetailScreen(
            repository: _LocalizedDetailRepository(station: _fallbackDetail),
            stationId: 'station-fallback',
            enableRealtimePolling: false,
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();
    expect(find.text('송현'), findsWidgets);
    expect(find.text('Songhyeon Station'), findsNothing);
  });

  test('출구 기본 이름과 중복 역 접미사 모델은 단일 헬퍼와 displayNameOf로 일관되게 동작한다', () async {
    final database = CatalogDatabase.memory();
    addTearDown(database.close);
    await database.seedBaselineIfEmpty();
    final repository = DriftStationRepository(database: database);

    final exits = await repository.listStationExits('station-sangnoksu');
    expect(exits.single.name, '1번 출구');
    expect(exits.single.displayNameOf(ko), '1번 출구');
    expect(exits.single.displayNameOf(en), '1 Exit');
    expect(exits.single.displayNameOf(ja), '1番出口');
    expect(exits.single.displayNameOf(zh), '1号出口');

    const emptyNameExit = StationExitInfo(
      id: 'exit-2',
      stationId: 'station-sangnoksu',
      exitNumber: '2',
      name: '',
      hasElevatorConnection: false,
      dataConfidence: 'HIGH',
    );
    expect(emptyNameExit.displayNameOf(ko), '2번 출구');
    expect(emptyNameExit.displayNameOf(en), '2 Exit');
    expect(emptyNameExit.displayNameOf(ja), '2番出口');
    expect(emptyNameExit.displayNameOf(zh), '2号出口');

    const paddedNumberExit = StationExitInfo(
      id: 'exit-3',
      stationId: 'station-sangnoksu',
      exitNumber: ' 3 ',
      name: '3번 출구',
      hasElevatorConnection: false,
      dataConfidence: 'HIGH',
    );
    expect(paddedNumberExit.displayNameOf(ko), '3번 출구');
    expect(paddedNumberExit.displayNameOf(en), '3 Exit');
    expect(paddedNumberExit.displayNameOf(ja), '3番出口');
    expect(paddedNumberExit.displayNameOf(zh), '3号出口');

    const mapStation = NetworkMapStation(
      id: 'st-1',
      nameKo: '강남',
      nameEn: 'Gangnam',
      nameJa: 'カンナム',
      nameZhHans: '江南',
      region: '수도권',
      lineId: 'seoul-2',
      stationCode: '222',
      sequence: 1,
      position: NetworkMapPosition(
        x: 0,
        y: 0,
        labelDx: 0,
        labelDy: 0,
        upPath: '',
        downPath: '',
        sourceId: 'src-1',
      ),
    );
    expect(mapStation.displayName, '강남역');
    expect(mapStation.displayNameOf(en), 'Gangnam Station');
    expect(mapStation.displayNameOf(ja), 'カンナム駅');
    expect(mapStation.displayNameOf(zh), '江南站');

    const emptyDraftStation = RouteDraftStation(id: 'st-empty', nameKo: '  ');
    expect(emptyDraftStation.displayName, '');
    const draftStation = RouteDraftStation(
      id: 'st-2',
      nameKo: '창동',
      nameEn: 'Chang-dong',
    );
    expect(draftStation.displayName, '창동역');
    expect(draftStation.displayNameOf(en), 'Chang-dong Station');

    final recentRoute = RecentRouteSearchEntry(
      originStationId: 'st-1',
      originStationName: '강남',
      originStationNameEn: 'Gangnam',
      waypointStationId: 'st-2',
      waypointStationName: '사당',
      waypointStationNameEn: 'Sadang',
      destinationStationId: 'st-3',
      destinationStationName: '서울역',
      destinationStationNameEn: 'Seoul Station',
      region: '수도권',
      searchedAt: DateTime.utc(2026, 12, 26),
    );
    expect(recentRoute.displayLabel, '강남역 → 사당역 → 서울역');
    expect(
      recentRoute.localizedDisplayLabelOf(en),
      'Gangnam Station → Sadang Station → Seoul Station',
    );
  });
}

const _fallbackDetail = StationDetail(
  id: 'station-fallback',
  nameKo: '송현',
  nameEn: 'Songhyeon',
  nameJa: '',
  nameZhHans: '',
  nameZhHant: '松峴',
  region: '수도권',
  dataQualityLevel: 'LEVEL_1',
  lastVerifiedAt: '2026-12-22',
  lines: [
    StationSearchLine(
      id: 'busan-1',
      name: '부산 1호선',
      color: '#F06A00',
      stationCode: '102',
    ),
  ],
);

class _LocalizedDetailRepository implements StationSearchRepository {
  _LocalizedDetailRepository({StationDetail? station})
    : station = station ?? _seoulDetail;

  final StationDetail station;

  @override
  Future<List<StationSearchResult>> searchStations(
    String query, {
    String? region,
  }) async => const [];

  @override
  Future<List<StationSearchResult>> searchNearbyStations(
    CurrentLocation location, {
    int radiusMeters = 2000,
    int limit = 10,
  }) async => const [];

  @override
  Future<StationDetail> getStationDetail(String stationId) async => station;

  @override
  Future<List<StationExitInfo>> listStationExits(String stationId) async =>
      const [];

  @override
  Future<List<StationFacilityInfo>> listStationFacilities(
    String stationId,
  ) async => const [];
}

const _seoulDetail = StationDetail(
  id: 'station-seoul',
  nameKo: '서울역',
  nameEn: 'Seoul Station',
  nameJa: 'ソウル駅',
  nameZhHans: '首尔站',
  nameZhHant: '首爾驛',
  region: '수도권',
  dataQualityLevel: 'LEVEL_1',
  lastVerifiedAt: '2026-12-22',
  lines: [
    StationSearchLine(
      id: 'seoul-1',
      name: '수도권 1호선',
      color: '#0052A4',
      stationCode: '133',
    ),
  ],
);

Future<StationSearchResult> _bundledSearch(String query) async {
  final directory = await Directory.systemTemp.createTemp(
    'easysubway-localized-search-',
  );
  addTearDown(() => directory.delete(recursive: true));
  final bytes = await File(
    'assets/datapacks/nationwide.sqlite.gz',
  ).readAsBytes();
  final sqliteFile = File('${directory.path}/nationwide.sqlite');
  await sqliteFile.writeAsBytes(gzip.decode(bytes));
  final database = CatalogDatabase.file(sqliteFile);
  addTearDown(database.close);
  final repository = DriftStationRepository(database: database);
  final results = await repository.searchStations(query);
  return results.singleWhere((item) => item.id == 'station-2af75c3d707b');
}
