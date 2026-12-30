import 'package:clock/clock.dart';
import '../../../core/l10n/l10n.dart';
import '../../../core/l10n/station_name_l10n.dart';
import 'station_direction_context.dart';
import 'station_line.dart';
import 'station_models.dart';

abstract class StationSearchRepository {
  /// [region]이 있으면 해당 지역 역만 상한(_maxSearchResults 등) 적용 대상에 넣는다.
  /// 짧은 초성 질의에서 타 지역이 상한을 채우며 현재 지역이 비는 것을 막는다.
  Future<List<StationSearchResult>> searchStations(
    String query, {
    String? region,
  });

  Future<List<StationSearchResult>> searchNearbyStations(
    CurrentLocation location, {
    int radiusMeters = 2000,
    int limit = 10,
  });

  Future<StationDetail> getStationDetail(String stationId);

  Future<List<StationExitInfo>> listStationExits(String stationId);

  Future<List<StationFacilityInfo>> listStationFacilities(String stationId);
}

/// 역 시설의 실시간 상태 관측을 읽는 선택 계약.
abstract interface class StationFacilityStatusRepository {
  Future<List<StationFacilityStatusInfo>> listStationFacilityStatuses(
    String stationId,
  );
}

class StationFacilityStatusException implements Exception {
  const StationFacilityStatusException(this.message);

  final String message;

  @override
  String toString() => message;
}

/// 여러 역 ID의 표시 이름을 한 번의 조회로 해소하는 선택 계약.
abstract interface class StationNameBatchRepository {
  Future<Map<String, String>> findStationNamesByIds(
    Iterable<String> stationIds,
  );
}

/// 데이터팩 역명의 언어별 원천 값을 담는 묶음. 화면은 앱 로케일에 맞춰
/// [localizedDisplayNameOf]로 고른다.
class StationNameRecord {
  const StationNameRecord({
    required this.nameKo,
    this.nameEn = '',
    this.nameJa = '',
    this.nameZhHans = '',
    this.nameZhHant = '',
  });

  final String nameKo;
  final String nameEn;
  final String nameJa;
  final String nameZhHans;
  final String nameZhHant;

  String localizedNameOf(AppLocalizations l10n) => localizedStationName(
    l10n,
    nameKo,
    nameEn: nameEn,
    nameJa: nameJa,
    nameZhHans: nameZhHans,
    nameZhHant: nameZhHant,
  );

  String localizedDisplayNameOf(AppLocalizations l10n) =>
      localizedStationNameWithSuffix(
        l10n,
        nameKo,
        nameEn: nameEn,
        nameJa: nameJa,
        nameZhHans: nameZhHans,
        nameZhHant: nameZhHant,
      );
}

/// 여러 역 ID의 언어별 역명 레코드를 한 번에 읽는 선택 계약.
abstract interface class StationLocalizedNameBatchRepository {
  Future<Map<String, StationNameRecord>> findStationNameRecordsByIds(
    Iterable<String> stationIds,
  );
}

/// 한국어 역명(행선지·방면 등 `station_id`가 없는 원천 문자열)으로 언어별 역명
/// 레코드를 한 번에 해소하는 선택 계약.
abstract interface class StationLocalizedNameByKoreanRepository {
  Future<Map<String, StationNameRecord>> findStationNameRecordsByKoreanNames(
    Iterable<String> koreanNames, {
    String? preferredRegion,
  });
}

/// 실시간 도착·시간표 행선지 등 한국어 역명 문자열을 카탈로그 조회 키로 정규화한다.
///
/// 끝의 `방면`·`행`·`역`, 괄호 부역명, 공백을 정리해 정확 일치 키를 만든다.
String normalizeKoreanStationLookupKey(String raw) {
  var value = raw.trim();
  if (value.isEmpty) {
    return '';
  }
  if (value.endsWith('방면')) {
    value = value.substring(0, value.length - 2).trim();
  }
  if (value.endsWith('행') && value.length > 1) {
    value = value.substring(0, value.length - 1).trim();
  }
  final parenIdx = value.indexOf('(');
  if (parenIdx > 0) {
    value = value.substring(0, parenIdx).trim();
  }
  value = value.replaceAll(RegExp(r'\s+'), '');
  if (value.endsWith('역') && value.length > 1) {
    value = value.substring(0, value.length - 1);
  }
  return value;
}

/// 한국어 원문 역명에 대응하는 [StationNameRecord]를 정확 일치 키로 찾는다.
StationNameRecord? resolveStationNameRecordByKoreanName(
  String raw,
  Map<String, StationNameRecord> byKoreanName,
) {
  if (byKoreanName.isEmpty) {
    return null;
  }
  final trimmed = raw.trim();
  if (trimmed.isEmpty) {
    return null;
  }
  final direct = byKoreanName[trimmed];
  if (direct != null) {
    return direct;
  }
  final key = normalizeKoreanStationLookupKey(trimmed);
  if (key.isEmpty) {
    return null;
  }
  return byKoreanName[key];
}

/// 정규화 키별 후보 목록에서 동명역 모호성을 배제해 단일 레코드를 고른다.
///
/// [preferredRegion]이 있고 해당 권역 후보가 유일하면 우선 선택한다.
/// 서로 다른 번역을 가진 후보가 둘 이상 남으면 오매핑 방지를 위해 생략한다.
Map<String, StationNameRecord> selectUnambiguousStationRecordsByKoreanName(
  Iterable<({String region, StationNameRecord record})> candidates, {
  String? preferredRegion,
}) {
  final normalizedPreferred = preferredRegion == null
      ? ''
      : normalizeStationRegion(preferredRegion);
  final grouped = <String, List<({String region, StationNameRecord record})>>{};
  for (final item in candidates) {
    final key = normalizeKoreanStationLookupKey(item.record.nameKo);
    if (key.isEmpty) {
      continue;
    }
    (grouped[key] ??= []).add(item);
  }
  final resolved = <String, StationNameRecord>{};
  for (final entry in grouped.entries) {
    final list = entry.value;
    if (list.length == 1) {
      resolved[entry.key] = list.first.record;
      continue;
    }
    final pool = normalizedPreferred.isEmpty
        ? list
        : list
              .where(
                (item) =>
                    normalizeStationRegion(item.region) == normalizedPreferred,
              )
              .toList(growable: false);
    final effective = pool.isNotEmpty ? pool : list;
    final first = effective.first.record;
    final consistent = effective.every(
      (item) =>
          item.record.nameEn == first.nameEn &&
          item.record.nameJa == first.nameJa &&
          item.record.nameZhHans == first.nameZhHans &&
          item.record.nameZhHant == first.nameZhHant,
    );
    if (consistent) {
      resolved[entry.key] = first;
    }
  }
  return resolved;
}

/// 특정 역의 노선별 이전·다음 역 방향 문맥을 노선도 전체 로드 없이 직접 조회하는 선택 계약.
abstract interface class StationDirectionContextRepository {
  Future<Map<String, StationDirectionContext>> loadStationDirectionContexts({
    required String stationId,
    required Iterable<String> lineIds,
  });
}

/// 로컬 카탈로그 검색 인덱스를 미리 올리는 선택 계약.
/// 첫 글자 입력 전에 SQLite·정규화 비용을 걷긴다.
abstract interface class StationSearchCache {
  Future<void> warmSearchCache();
}

Future<void> warmStationSearchCacheIfSupported(
  StationSearchRepository repository,
) {
  final cache = repository is StationSearchCache
      ? repository as StationSearchCache
      : null;
  if (cache == null) {
    return Future<void>.value();
  }
  return cache.warmSearchCache();
}

/// 최근 검색 목록의 한 항목. 역 검색과 경로 검색을 같은 시간순 목록에 섞기
/// 위한 공통 타입이다.
sealed class RecentSearchEntry {
  const RecentSearchEntry();

  DateTime get searchedAt;
}

/// 역 검색 한 건. [region]은 검색 당시 선택 지역이며, 지역 정보 없이 저장된
/// 레거시 항목은 null이다(지역 필터 목록에서 제외).
///
/// [lines]는 표시용 호선 마크. 저장소에는 없고 조회 직후 카탈로그로 채운다.
class RecentStationSearchEntry extends RecentSearchEntry {
  const RecentStationSearchEntry({
    required this.query,
    required this.region,
    required this.searchedAt,
    this.lines = const [],
    this.stationId,
    this.nameKo = '',
    this.nameEn = '',
    this.nameJa = '',
    this.nameZhHans = '',
    this.nameZhHant = '',
  });

  final String query;
  final String? region;
  final List<StationSearchLine> lines;
  final String? stationId;
  final String nameKo;
  final String nameEn;
  final String nameJa;
  final String nameZhHans;
  final String nameZhHant;

  @override
  final DateTime searchedAt;

  String localizedDisplayNameOf(AppLocalizations l10n) {
    if (l10n.localeName == 'ko' || nameKo.trim().isEmpty) {
      return query;
    }
    return localizedStationName(
      l10n,
      query,
      nameEn: nameEn,
      nameJa: nameJa,
      nameZhHans: nameZhHans,
      nameZhHant: nameZhHant,
    );
  }

  RecentStationSearchEntry withLocalizedStationName(StationNameRecord? record) {
    if (record == null) {
      return this;
    }
    return RecentStationSearchEntry(
      query: query,
      region: region,
      searchedAt: searchedAt,
      lines: lines,
      stationId: stationId,
      nameKo: record.nameKo,
      nameEn: record.nameEn,
      nameJa: record.nameJa,
      nameZhHans: record.nameZhHans,
      nameZhHant: record.nameZhHant,
    );
  }

  RecentStationSearchEntry withLines(List<StationSearchLine> lines) {
    return RecentStationSearchEntry(
      query: query,
      region: region,
      searchedAt: searchedAt,
      lines: lines,
      stationId: stationId,
      nameKo: nameKo,
      nameEn: nameEn,
      nameJa: nameJa,
      nameZhHans: nameZhHans,
      nameZhHant: nameZhHant,
    );
  }
}

/// 경로 검색 한 건. [displayLabel]은 `출발역 → 도착역` 또는
/// `출발역 → 경유역 → 도착역` 형태이며, 역 접미사 보정은 검색 결과 화면과
/// 같은 규칙(끝이 `역`이 아니면 붙임)을 쓴다.
///
/// `*Lines`는 표시용 호선 마크. 저장소에는 없고 조회 직후 카탈로그로 채운다.
class RecentRouteSearchEntry extends RecentSearchEntry {
  const RecentRouteSearchEntry({
    required this.originStationId,
    required this.originStationName,
    this.originStationNameEn = '',
    this.originStationNameJa = '',
    this.originStationNameZhHans = '',
    this.originStationNameZhHant = '',
    this.waypointStationId,
    this.waypointStationName,
    this.waypointStationNameEn = '',
    this.waypointStationNameJa = '',
    this.waypointStationNameZhHans = '',
    this.waypointStationNameZhHant = '',
    required this.destinationStationId,
    required this.destinationStationName,
    this.destinationStationNameEn = '',
    this.destinationStationNameJa = '',
    this.destinationStationNameZhHans = '',
    this.destinationStationNameZhHant = '',
    required this.region,
    required this.searchedAt,
    this.originLines = const [],
    this.waypointLines = const [],
    this.destinationLines = const [],
  });

  final String originStationId;
  final String originStationName;
  final String originStationNameEn;
  final String originStationNameJa;
  final String originStationNameZhHans;
  final String originStationNameZhHant;
  final String? waypointStationId;
  final String? waypointStationName;
  final String waypointStationNameEn;
  final String waypointStationNameJa;
  final String waypointStationNameZhHans;
  final String waypointStationNameZhHant;
  final String destinationStationId;
  final String destinationStationName;
  final String destinationStationNameEn;
  final String destinationStationNameJa;
  final String destinationStationNameZhHans;
  final String destinationStationNameZhHant;
  final String region;
  final List<StationSearchLine> originLines;
  final List<StationSearchLine> waypointLines;
  final List<StationSearchLine> destinationLines;

  @override
  final DateTime searchedAt;

  RecentRouteSearchEntry withLocalizedNames({
    required StationNameRecord? origin,
    required StationNameRecord? waypoint,
    required StationNameRecord? destination,
  }) {
    return RecentRouteSearchEntry(
      originStationId: originStationId,
      originStationName: origin?.nameKo ?? originStationName,
      originStationNameEn: origin?.nameEn ?? originStationNameEn,
      originStationNameJa: origin?.nameJa ?? originStationNameJa,
      originStationNameZhHans: origin?.nameZhHans ?? originStationNameZhHans,
      originStationNameZhHant: origin?.nameZhHant ?? originStationNameZhHant,
      waypointStationId: waypointStationId,
      waypointStationName: waypointStationName,
      waypointStationNameEn: waypoint?.nameEn ?? waypointStationNameEn,
      waypointStationNameJa: waypoint?.nameJa ?? waypointStationNameJa,
      waypointStationNameZhHans:
          waypoint?.nameZhHans ?? waypointStationNameZhHans,
      waypointStationNameZhHant:
          waypoint?.nameZhHant ?? waypointStationNameZhHant,
      destinationStationId: destinationStationId,
      destinationStationName: destination?.nameKo ?? destinationStationName,
      destinationStationNameEn: destination?.nameEn ?? destinationStationNameEn,
      destinationStationNameJa: destination?.nameJa ?? destinationStationNameJa,
      destinationStationNameZhHans:
          destination?.nameZhHans ?? destinationStationNameZhHans,
      destinationStationNameZhHant:
          destination?.nameZhHant ?? destinationStationNameZhHant,
      region: region,
      searchedAt: searchedAt,
      originLines: originLines,
      waypointLines: waypointLines,
      destinationLines: destinationLines,
    );
  }

  String originDisplayNameOf(AppLocalizations l10n) =>
      localizedStationNameWithSuffix(
        l10n,
        originStationName,
        nameEn: originStationNameEn,
        nameJa: originStationNameJa,
        nameZhHans: originStationNameZhHans,
        nameZhHant: originStationNameZhHant,
      );

  String? waypointDisplayNameOf(AppLocalizations l10n) {
    final name = waypointStationName?.trim();
    if (name == null || name.isEmpty) {
      return null;
    }
    return localizedStationNameWithSuffix(
      l10n,
      name,
      nameEn: waypointStationNameEn,
      nameJa: waypointStationNameJa,
      nameZhHans: waypointStationNameZhHans,
      nameZhHant: waypointStationNameZhHant,
    );
  }

  String destinationDisplayNameOf(AppLocalizations l10n) =>
      localizedStationNameWithSuffix(
        l10n,
        destinationStationName,
        nameEn: destinationStationNameEn,
        nameJa: destinationStationNameJa,
        nameZhHans: destinationStationNameZhHans,
        nameZhHant: destinationStationNameZhHant,
      );

  RecentRouteSearchEntry withLines({
    List<StationSearchLine> originLines = const [],
    List<StationSearchLine> waypointLines = const [],
    List<StationSearchLine> destinationLines = const [],
  }) {
    return RecentRouteSearchEntry(
      originStationId: originStationId,
      originStationName: originStationName,
      originStationNameEn: originStationNameEn,
      originStationNameJa: originStationNameJa,
      originStationNameZhHans: originStationNameZhHans,
      originStationNameZhHant: originStationNameZhHant,
      waypointStationId: waypointStationId,
      waypointStationName: waypointStationName,
      waypointStationNameEn: waypointStationNameEn,
      waypointStationNameJa: waypointStationNameJa,
      waypointStationNameZhHans: waypointStationNameZhHans,
      waypointStationNameZhHant: waypointStationNameZhHant,
      destinationStationId: destinationStationId,
      destinationStationName: destinationStationName,
      destinationStationNameEn: destinationStationNameEn,
      destinationStationNameJa: destinationStationNameJa,
      destinationStationNameZhHans: destinationStationNameZhHans,
      destinationStationNameZhHant: destinationStationNameZhHant,
      region: region,
      searchedAt: searchedAt,
      originLines: originLines,
      waypointLines: waypointLines,
      destinationLines: destinationLines,
    );
  }

  String get displayLabel => localizedDisplayLabelOf(_koStationRepositoryL10n);

  String localizedDisplayLabelOf(AppLocalizations l10n) {
    final origin = originDisplayNameOf(l10n);
    final destination = destinationDisplayNameOf(l10n);
    final waypoint = waypointDisplayNameOf(l10n);
    if (waypoint != null && waypoint.isNotEmpty) {
      return '$origin → $waypoint → $destination';
    }
    return '$origin → $destination';
  }

  /// 같은 경로(출발·경유·도착·지역)인지 식별하는 키. 중복 제거·개별 삭제에 쓴다.
  String get identityKey =>
      '$originStationId|${waypointStationId ?? ''}|$destinationStationId|$region';
}

abstract class SearchHistoryRepository {
  /// 역 검색을 기록한다. [region]은 검색 당시 선택 지역(예: `수도권`, `부산`)이며,
  /// 지역별 최근 목록 필터에 쓴다.
  ///
  /// 결과에서 고른 호선이 있으면 [stationId]/[line]을 함께 넘겨 최근 목록에
  /// 그 호선 마크만 보이게 한다. 검색어만 기록할 때는 호선 필드를 비운다.
  Future<void> recordSearch(
    String query, {
    String? region,
    String? stationId,
    StationSearchLine? line,
  });

  /// 경로 검색을 기록한다.
  Future<void> recordRouteSearch(RecentRouteSearchEntry entry) async {}

  Future<List<String>> listRecentQueries();

  /// 역·경로 최근 검색을 시간순으로 통합한 목록. [region]이 주어지면 해당 지역
  /// 항목만 남긴다(레거시 지역 null 역 항목은 제외).
  ///
  /// 기본 구현은 [listRecentQueries]를 역 항목으로 감싼다(지역 필터 없음). 실제
  /// 지역 필터와 경로 통합은 Drift·Demo 구현이 오버라이드한다.
  Future<List<RecentSearchEntry>> listRecentEntries({
    String? region,
    int limit = 10,
  }) async {
    final queries = await listRecentQueries();
    final now = clock.now();
    var offset = queries.length;
    return [
      for (final query in queries)
        RecentStationSearchEntry(
          query: query,
          region: null,
          searchedAt: now.subtract(Duration(microseconds: offset--)),
        ),
    ].take(limit).toList(growable: false);
  }

  /// 역 최근 검색 한 건을 지운다. [region]이 있으면 그 지역 행만, 없으면
  /// 같은 검색어의 모든 지역 행을 지운다.
  Future<void> removeSearch(String query, {String? region});

  /// 경로 최근 검색 한 건을 삭제한다(출발·경유·도착·지역 일치).
  Future<void> removeRouteSearch(RecentRouteSearchEntry entry) async {}

  Future<void> clearSearches();
}

abstract class StationLineFilterRepository {
  Future<List<SubwayLineOption>> listLines();

  Future<List<StationSearchResult>> searchStationsOnLine(
    String query,
    String lineId, {
    String? region,
  });
}

abstract class StationTimetableRepository {
  Future<StationTimetable> loadStationTimetable({
    required String stationId,
    required String lineId,
    required StationTimetableDayType dayType,
    required DateTime referenceDate,
  });

  Future<StationTimetable> loadStationTimetableForDate({
    required String stationId,
    required String lineId,
    required DateTime date,
  });

  Future<StationTimetable> loadNextStationTimetable({
    required String stationId,
    required String lineId,
    required DateTime asOf,
    int horizonDays = 1,
  });
}

abstract interface class CloseableStationTimetableRepository
    implements StationTimetableRepository {
  void close({bool force = false});
}

abstract class CurrentLocationProvider {
  Future<bool> needsLocationPermissionRequest();

  Future<CurrentLocation> currentLocation();

  Future<bool> openLocationSettings();
}

final _koStationRepositoryL10n = lookupAppLocalizations(const Locale('ko'));

enum CurrentLocationErrorCode {
  permissionDenied,
  locationDisabled,
  locationUnavailable,
  unknown,
}

class CurrentLocationException implements Exception {
  const CurrentLocationException(this.message, {this.code});

  final String message;
  final CurrentLocationErrorCode? code;

  String messageOf(AppLocalizations l10n) {
    switch (code) {
      case CurrentLocationErrorCode.permissionDenied:
        return l10n.searchLocationUnavailable;
      case CurrentLocationErrorCode.locationDisabled:
        return l10n.searchLocationDisabled;
      case CurrentLocationErrorCode.locationUnavailable:
      case CurrentLocationErrorCode.unknown:
        return l10n.searchLocationCheckFailed;
      case null:
        break;
    }
    if (message == _koStationRepositoryL10n.searchLocationDisabled) {
      return l10n.searchLocationDisabled;
    }
    if (message == _koStationRepositoryL10n.searchLocationUnavailable) {
      return l10n.searchLocationUnavailable;
    }
    if (message == _koStationRepositoryL10n.searchLocationCheckFailed) {
      return l10n.searchLocationCheckFailed;
    }
    return message;
  }

  @override
  String toString() => message;
}

class UnavailableStationRepository
    implements StationSearchRepository, StationLineFilterRepository {
  const UnavailableStationRepository();

  Never _unavailable() => throw StationSearchException(
    _koStationRepositoryL10n.searchStationLoadFailed,
  );

  @override
  Future<List<StationSearchResult>> searchStations(
    String query, {
    String? region,
  }) async => _unavailable();

  @override
  Future<List<StationSearchResult>> searchStationsOnLine(
    String query,
    String lineId, {
    String? region,
  }) async => _unavailable();

  @override
  Future<List<SubwayLineOption>> listLines() async => _unavailable();

  @override
  Future<List<StationSearchResult>> searchNearbyStations(
    CurrentLocation location, {
    int radiusMeters = 2000,
    int limit = 10,
  }) async => _unavailable();

  @override
  Future<StationDetail> getStationDetail(String stationId) async =>
      _unavailable();

  @override
  Future<List<StationExitInfo>> listStationExits(String stationId) async =>
      _unavailable();

  @override
  Future<List<StationFacilityInfo>> listStationFacilities(
    String stationId,
  ) async => _unavailable();
}

class StationSearchException implements Exception {
  const StationSearchException(this.message);

  final String message;

  String messageOf(AppLocalizations l10n) {
    if (message == _koStationRepositoryL10n.searchStationLoadFailed) {
      return l10n.searchStationLoadFailed;
    }
    return message;
  }

  @override
  String toString() => message;
}

abstract class FavoriteStationRepository {
  Future<List<FavoriteStation>> listFavoriteStations();

  /// [lineId]가 있으면 호선+역 단위로 저장. 없거나 빈 값이면 역 전체(레거시).
  Future<FavoriteStation> saveFavoriteStation(
    String stationId, {
    String? lineId,
  });

  /// [lineId]가 있으면 해당 호선만 해제. 없거나 빈 값이면 그 역 전체 해제.
  Future<void> removeFavoriteStation(String stationId, {String? lineId});
}

class FavoriteStationException implements Exception {
  const FavoriteStationException(this.message);

  final String message;

  String messageOf(AppLocalizations l10n) {
    if (message == _koStationRepositoryL10n.favoriteStationSaveFailed) {
      return l10n.favoriteStationSaveFailed;
    }
    if (message == _koStationRepositoryL10n.stationFavoriteCheckFailed) {
      return l10n.stationFavoriteCheckFailed;
    }
    if (message == _koStationRepositoryL10n.stationFavoriteChangeFailed) {
      return l10n.stationFavoriteChangeFailed;
    }
    return message;
  }

  @override
  String toString() => message;
}

/// 원격 서버 연결 장애, 타임아웃, 네트워크 단절 또는 HTTP 5xx 등 서버 측 장애를 나타내는 명시적 예외 타입.
/// 단순 미지원 역(StationTimetableUnavailable)과 엄격히 구분하여 에러 리포팅 및 오프라인 에러 뷰 렌더링에 사용된다.
class ServerConnectionException implements Exception {
  const ServerConnectionException(this.message, {this.statusCode, this.cause});

  final String message;
  final int? statusCode;
  final Object? cause;

  @override
  String toString() {
    final buffer = StringBuffer('ServerConnectionException: $message');
    if (statusCode != null) {
      buffer.write(' (HTTP $statusCode)');
    }
    if (cause != null) {
      buffer.write(' [cause: $cause]');
    }
    return buffer.toString();
  }
}

/// 서버에 닿지 못한 실패(전송 계층 실패). 기기에 저장된 로컬 시간표로 전환해도
/// 되는 유일한 서버 실패다. 서버가 응답한 실패(없음·만료·무결성 오류)는
/// [ServerConnectionException]이나 시간표 사용 불가로 남는다(#437).
class ServerUnreachableException extends ServerConnectionException {
  const ServerUnreachableException(super.message, {super.cause});
}
