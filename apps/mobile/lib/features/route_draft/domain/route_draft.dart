import 'package:flutter/foundation.dart';

import '../../../core/l10n/l10n.dart';
import '../../../core/l10n/station_name_l10n.dart';

/// 길찾기 draft에서 채우려는 칸(출발/도착). 지도 탭·텍스트 검색 어느 경로든
/// 같은 칸을 지정해 동일한 [RouteDraft] 상태로 수렴시키기 위해 쓴다.
enum RouteDraftSlot { origin, destination, waypoint }

/// 다른 feature가 route draft를 읽고 갱신할 때 사용하는 typed domain 경계.
abstract interface class RouteDraftPort implements Listenable {
  RouteDraft get draft;

  void clear();

  void setOrigin(RouteDraftStation station);

  void setDestination(RouteDraftStation station);

  void setWaypoint(RouteDraftStation station);
}

class RouteDraftStation {
  const RouteDraftStation({
    required this.id,
    required this.nameKo,
    this.nameEn = '',
    this.nameJa = '',
    this.nameZhHans = '',
    this.nameZhHant = '',
    this.lineId = '',
    this.lineName = '',
    this.lineNameEn = '',
    this.lineNameJa = '',
    this.lineNameZhHans = '',
    this.lineColor = '',
    this.stationCode = '',
  });

  final String id;
  final String nameKo;
  final String nameEn;
  final String nameJa;
  final String nameZhHans;
  final String nameZhHant;
  final String lineId;
  final String lineName;
  final String lineNameEn;
  final String lineNameJa;
  final String lineNameZhHans;
  final String lineColor;
  final String stationCode;

  String get displayName => stationNameWithSuffix(nameKo);

  String displayNameOf(AppLocalizations l10n) => localizedStationNameWithSuffix(
    l10n,
    nameKo,
    nameEn: nameEn,
    nameJa: nameJa,
    nameZhHans: nameZhHans,
    nameZhHant: nameZhHant,
  );

  String lineDisplayNameOf(AppLocalizations l10n) => localizedLineName(
    l10n,
    lineName,
    lineId: lineId,
    nameEn: lineNameEn,
    nameJa: lineNameJa,
    nameZhHans: lineNameZhHans,
  );

  bool get hasLine => lineId.trim().isNotEmpty;
}

class RouteDraft {
  const RouteDraft({
    required this.origin,
    required this.destination,
    required this.lastModifiedAt,
    this.waypoint,
    this.invalidatedReason,
  });

  const RouteDraft.empty()
    : origin = null,
      destination = null,
      waypoint = null,
      lastModifiedAt = null,
      invalidatedReason = null;

  final RouteDraftStation? origin;
  final RouteDraftStation? destination;
  final RouteDraftStation? waypoint;
  final DateTime? lastModifiedAt;
  final String? invalidatedReason;

  bool get isEmpty => origin == null && destination == null && waypoint == null;

  /// 출발·도착이 모두 정해졌고 같은 역이면 결과 영역에 중복 빈 상태를 띄운다.
  bool get hasSameOriginDestination {
    final origin = this.origin;
    final destination = this.destination;
    return origin != null && destination != null && origin.id == destination.id;
  }

  String get originLabel => originLabelOf(_koRouteDraftL10n);

  String originLabelOf(AppLocalizations l10n) {
    final station = origin;
    return station == null
        ? l10n.routeDraftOriginUndecided
        : l10n.routeDraftOriginStation(station.displayNameOf(l10n));
  }

  String get destinationLabel => destinationLabelOf(_koRouteDraftL10n);

  String destinationLabelOf(AppLocalizations l10n) {
    final station = destination;
    return station == null
        ? l10n.routeDraftDestinationUndecided
        : l10n.routeDraftDestinationStation(station.displayNameOf(l10n));
  }

  String get waypointLabel => waypointLabelOf(_koRouteDraftL10n);

  String waypointLabelOf(AppLocalizations l10n) {
    final station = waypoint;
    return station == null
        ? l10n.routeDraftWaypointUndecided
        : l10n.routeDraftWaypointStation(station.displayNameOf(l10n));
  }
}

final _koRouteDraftL10n = lookupAppLocalizations(const Locale('ko'));

/// #1991: 슬롯 표시 라벨('출발역'/'경유역'/'도착역') 단일 출처.
/// exhaustive switch라 슬롯 추가 시 컴파일 에러로 누락을 잡는다.
extension RouteDraftSlotLabel on RouteDraftSlot {
  String get displayLabel => displayLabelOf(_koRouteDraftL10n);

  String displayLabelOf(AppLocalizations l10n) => switch (this) {
    RouteDraftSlot.origin => l10n.searchSlotOrigin,
    RouteDraftSlot.waypoint => l10n.searchSlotWaypoint,
    RouteDraftSlot.destination => l10n.searchSlotDestination,
  };
}

/// 화면에 쓰는 역 이름. 이름 끝에 `역`이 없으면 붙인다(`창동` → `창동역`).
String stationNameWithSuffix(String name) {
  final trimmed = name.trim();
  return trimmed.endsWith('역') ? trimmed : '$trimmed역';
}
