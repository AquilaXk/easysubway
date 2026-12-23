import '../../../core/l10n/l10n.dart';
import '../../../core/l10n/station_name_l10n.dart';

typedef NearbyAdjacentStationIdentity = ({String stationId, String nameKo});

class NearbyAdjacentStations {
  const NearbyAdjacentStations({
    this.leftName,
    this.leftNameEn = '',
    this.leftNameJa = '',
    this.leftNameZhHans = '',
    this.leftNameZhHant = '',
    this.rightName,
    this.rightNameEn = '',
    this.rightNameJa = '',
    this.rightNameZhHans = '',
    this.rightNameZhHant = '',
    this.leftStationId,
    this.rightStationId,
  });

  final String? leftName;
  final String leftNameEn;
  final String leftNameJa;
  final String leftNameZhHans;
  final String leftNameZhHant;
  final String? rightName;
  final String rightNameEn;
  final String rightNameJa;
  final String rightNameZhHans;
  final String rightNameZhHant;
  final String? leftStationId;
  final String? rightStationId;

  String? leftDisplayNameOf(AppLocalizations l10n) => _displayNameOf(
    l10n,
    leftName,
    nameEn: leftNameEn,
    nameJa: leftNameJa,
    nameZhHans: leftNameZhHans,
    nameZhHant: leftNameZhHant,
  );

  String? rightDisplayNameOf(AppLocalizations l10n) => _displayNameOf(
    l10n,
    rightName,
    nameEn: rightNameEn,
    nameJa: rightNameJa,
    nameZhHans: rightNameZhHans,
    nameZhHant: rightNameZhHant,
  );

  NearbyAdjacentStationIdentity? get previousNeighbor =>
      _neighbor(stationId: leftStationId, nameKo: leftName);

  NearbyAdjacentStationIdentity? get nextNeighbor =>
      _neighbor(stationId: rightStationId, nameKo: rightName);
}

String? _displayNameOf(
  AppLocalizations l10n,
  String? nameKo, {
  required String nameEn,
  required String nameJa,
  required String nameZhHans,
  required String nameZhHant,
}) {
  if (nameKo == null || nameKo.trim().isEmpty) {
    return null;
  }
  return localizedStationName(
    l10n,
    nameKo,
    nameEn: nameEn,
    nameJa: nameJa,
    nameZhHans: nameZhHans,
    nameZhHant: nameZhHant,
  );
}

NearbyAdjacentStationIdentity? _neighbor({
  required String? stationId,
  required String? nameKo,
}) {
  if (stationId == null || nameKo == null || nameKo.isEmpty) {
    return null;
  }
  return (stationId: stationId, nameKo: nameKo);
}
