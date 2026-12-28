import '../favorites/domain/favorite_route.dart';
import '../service_notice/domain/service_notice.dart';
import '../stations/domain/station_line.dart';
import '../stations/domain/station_models.dart';

/// 즐겨찾기 역·노선·지역 기준 운행 중단·지연·시위 공지 일치 판정 인덱스.
///
/// 즐겨찾기 목록을 한 번 순회해 집합으로 색인하고, 각 [ServiceNotice]를
/// O(1) 집합 조회(LINE·REGION) 또는 경계 검사 기반 텍스트 대조(ALL)로 판정한다.
class ServiceDisruptionAlertTargetIndex {
  ServiceDisruptionAlertTargetIndex._(
    this._lineIds,
    this._lineNames,
    this._stationNames,
    this._regions,
  );

  factory ServiceDisruptionAlertTargetIndex.fromFavorites({
    required Iterable<FavoriteStation> favoriteStations,
    required Iterable<FavoriteRoute> favoriteRoutes,
    Map<String, List<StationSearchLine>> extraStationLinesByStationId =
        const {},
  }) {
    final lineIds = <String>{};
    final lineNames = <String>{};
    final stationNames = <String>{};
    final regions = <String>{};

    void addLineId(String? raw) {
      final normalized = _normalizeToken(raw);
      if (normalized != null) {
        lineIds.add(normalized);
      }
    }

    void addLineName(String? raw) {
      final normalized = _normalizeToken(raw);
      if (normalized != null) {
        lineNames.add(normalized);
      }
    }

    void addStationName(String? raw) {
      final normalized = _normalizeStationName(raw);
      if (normalized != null) {
        stationNames.add(normalized);
      }
    }

    void addRegion(String? raw) {
      final normalized = _normalizeToken(raw);
      if (normalized != null) {
        regions.add(normalized);
      }
    }

    void addStationLines(Iterable<StationSearchLine> lines) {
      for (final line in lines) {
        addLineId(line.id);
        addLineName(line.name);
      }
    }

    for (final station in favoriteStations) {
      addStationName(station.nameKo);
      addRegion(station.region);
      addLineId(station.lineId);
      addStationLines(station.lines);
    }

    for (final route in favoriteRoutes) {
      addStationName(route.originStationName);
      addStationName(route.destinationStationName);
      addLineId(route.lineId);
      addLineName(route.lineName);
      final originLines = extraStationLinesByStationId[route.originStationId];
      if (originLines != null) {
        addStationLines(originLines);
      }
      final destinationLines =
          extraStationLinesByStationId[route.destinationStationId];
      if (destinationLines != null) {
        addStationLines(destinationLines);
      }
    }

    return ServiceDisruptionAlertTargetIndex._(
      Set.unmodifiable(lineIds),
      Set.unmodifiable(lineNames),
      Set.unmodifiable(stationNames),
      Set.unmodifiable(regions),
    );
  }

  final Set<String> _lineIds;
  final Set<String> _lineNames;
  final Set<String> _stationNames;
  final Set<String> _regions;

  bool get isEmpty =>
      _lineIds.isEmpty &&
      _lineNames.isEmpty &&
      _stationNames.isEmpty &&
      _regions.isEmpty;

  /// [notice]가 운행 장애(`disruption`)이고 즐겨찾기 역·노선과 일치할 때만 true.
  bool matches(ServiceNotice notice) {
    if (!notice.isDisruption || isEmpty) {
      return false;
    }

    switch (notice.scope) {
      case NoticeScope.line:
        final scopeValue = _normalizeToken(notice.scopeValue);
        if (scopeValue == null) {
          return false;
        }
        return _lineIds.contains(scopeValue) || _lineNames.contains(scopeValue);
      case NoticeScope.region:
        final scopeValue = _normalizeToken(notice.scopeValue);
        if (scopeValue == null) {
          return false;
        }
        return _regions.contains(scopeValue);
      case NoticeScope.all:
        return _matchesText(notice.title) || _matchesText(notice.body);
    }
  }

  bool _matchesText(String rawText) {
    final text = rawText.trim().toLowerCase();
    if (text.isEmpty) {
      return false;
    }
    for (final lineName in _lineNames) {
      if (_containsLineMention(text, lineName)) {
        return true;
      }
    }
    for (final stationName in _stationNames) {
      if (_containsStationMention(text, stationName)) {
        return true;
      }
    }
    return false;
  }

  static String? _normalizeToken(String? raw) {
    if (raw == null) {
      return null;
    }
    final normalized = raw.trim().toLowerCase();
    return normalized.isEmpty ? null : normalized;
  }

  static String? _normalizeStationName(String? raw) {
    final normalized = _normalizeToken(raw);
    if (normalized == null) {
      return null;
    }
    if (normalized.length > 1 && normalized.endsWith('역')) {
      return normalized.substring(0, normalized.length - 1);
    }
    return normalized;
  }

  /// 노선명 언급 확인: 앞 글자가 숫자·문자·한글이 아니어야('12호선'≠'2호선',
  /// '신분당선'≠'분당선') 일치로 본다. '선'으로 끝나는 노선명은 뒤에 한국어 조사가
  /// 붙어도('4호선에서', '2호선이') 허용한다.
  static bool _containsLineMention(String text, String lineName) {
    var startIndex = 0;
    while (true) {
      final index = text.indexOf(lineName, startIndex);
      if (index < 0) {
        return false;
      }
      final validStart = index == 0 || !_isWordChar(text.codeUnitAt(index - 1));
      final end = index + lineName.length;
      final validEnd =
          lineName.endsWith('선') ||
          end == text.length ||
          !_isWordChar(text.codeUnitAt(end));
      if (validStart && validEnd) {
        return true;
      }
      startIndex = index + 1;
    }
  }

  /// 역명 언급 확인: 앞 글자 경계를 요구하고, 뒤 글자는 '역'이거나 비단어 문자/끝일 때만
  /// 일치로 본다('사당역에서'·'사당~이수' 일치, '신사당역'·'사당동' 제외).
  static bool _containsStationMention(String text, String stationName) {
    var startIndex = 0;
    while (true) {
      final index = text.indexOf(stationName, startIndex);
      if (index < 0) {
        return false;
      }
      final validStart = index == 0 || !_isWordChar(text.codeUnitAt(index - 1));
      final end = index + stationName.length;
      final validEnd =
          end == text.length ||
          text.codeUnitAt(end) == _hangulYeokCodeUnit ||
          !_isWordChar(text.codeUnitAt(end));
      if (validStart && validEnd) {
        return true;
      }
      startIndex = index + 1;
    }
  }

  static const int _hangulYeokCodeUnit = 0xC5ED; // '역'

  static bool _isWordChar(int codeUnit) {
    return (codeUnit >= 0x30 && codeUnit <= 0x39) || // 0-9
        (codeUnit >= 0x41 && codeUnit <= 0x5A) || // A-Z
        (codeUnit >= 0x61 && codeUnit <= 0x7A) || // a-z
        (codeUnit >= 0xAC00 && codeUnit <= 0xD7A3) || // Hangul syllables
        (codeUnit >= 0x3131 && codeUnit <= 0x318E); // Hangul jamo
  }
}
