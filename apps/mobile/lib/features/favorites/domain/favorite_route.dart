import '../../../core/l10n/l10n.dart';
import '../../../core/l10n/station_name_l10n.dart';
import '../../mobility_profile/mobility_preset_labels.dart';

abstract class FavoriteRouteRepository {
  Future<List<FavoriteRoute>> listFavoriteRoutes();

  Future<String> saveFavoriteRoute({
    required String originStationId,
    required String destinationStationId,
    required String mobilityType,
  });

  Future<void> removeFavoriteRoute(String favoriteRouteId);
}

enum RouteTransportScope {
  subway('SUBWAY'),
  subwayAndItxCheongchun('SUBWAY_AND_ITX_CHEONGCHUN');

  const RouteTransportScope(this.serverValue);

  final String serverValue;
}

final _koFavoriteRouteL10n = lookupAppLocalizations(const Locale('ko'));

String routeEtaSourceLabel(String value, [AppLocalizations? l10n]) {
  final labels = l10n ?? _koFavoriteRouteL10n;
  final trimmed = value.trim();
  if (trimmed.isEmpty) {
    return labels.routeEtaChecking;
  }
  return switch (trimmed) {
    'REALTIME' => labels.routeEtaRealtime,
    'MIXED' => labels.routeEtaMixed,
    'PLANNED' ||
    'STATIC_BACKEND_ESTIMATE' ||
    'STATIC_ESTIMATE' => labels.realtimeTitleTimetableBased,
    'STALE' => labels.routeEtaSaved,
    'UNSUPPORTED' => '',
    _ => labels.routeEtaChecking,
  };
}

class FavoriteRouteException implements Exception {
  const FavoriteRouteException(this.message);

  final String message;

  String messageOf(AppLocalizations l10n) {
    if (message == _koFavoriteRouteL10n.journeySaveFailed) {
      return l10n.journeySaveFailed;
    }
    return message;
  }

  @override
  String toString() => message;
}

class FavoriteRoute {
  const FavoriteRoute({
    required this.userId,
    required this.favoriteRouteId,
    required this.routeSearchId,
    required this.originStationId,
    required this.originStationName,
    this.originStationNameEn = '',
    this.originStationNameJa = '',
    this.originStationNameZhHans = '',
    this.originStationNameZhHant = '',
    required this.destinationStationId,
    required this.destinationStationName,
    this.destinationStationNameEn = '',
    this.destinationStationNameJa = '',
    this.destinationStationNameZhHans = '',
    this.destinationStationNameZhHant = '',
    required this.mobilityType,
    required this.status,
    required this.lineId,
    required this.lineName,
    required this.score,
    required this.routeCreatedAt,
    required this.addedAt,
    this.etaSource = '',
    this.transportScope = RouteTransportScope.subway,
    this.needsResearch = false,
  });

  factory FavoriteRoute.fromJson(Map<String, Object?> json) {
    return FavoriteRoute(
      userId: _requiredFavoriteRouteString(json, 'userId'),
      favoriteRouteId: _requiredFavoriteRouteString(json, 'favoriteRouteId'),
      routeSearchId: _requiredFavoriteRouteString(json, 'routeSearchId'),
      originStationId: _requiredFavoriteRouteString(json, 'originStationId'),
      originStationName: _requiredFavoriteRouteString(
        json,
        'originStationName',
      ),
      originStationNameEn: _optionalFavoriteRouteString(
        json,
        'originStationNameEn',
      ),
      originStationNameJa: _optionalFavoriteRouteString(
        json,
        'originStationNameJa',
      ),
      originStationNameZhHans: _optionalFavoriteRouteString(
        json,
        'originStationNameZhHans',
      ),
      originStationNameZhHant: _optionalFavoriteRouteString(
        json,
        'originStationNameZhHant',
      ),
      destinationStationId: _requiredFavoriteRouteString(
        json,
        'destinationStationId',
      ),
      destinationStationName: _requiredFavoriteRouteString(
        json,
        'destinationStationName',
      ),
      destinationStationNameEn: _optionalFavoriteRouteString(
        json,
        'destinationStationNameEn',
      ),
      destinationStationNameJa: _optionalFavoriteRouteString(
        json,
        'destinationStationNameJa',
      ),
      destinationStationNameZhHans: _optionalFavoriteRouteString(
        json,
        'destinationStationNameZhHans',
      ),
      destinationStationNameZhHant: _optionalFavoriteRouteString(
        json,
        'destinationStationNameZhHant',
      ),
      mobilityType: _requiredFavoriteRouteString(json, 'mobilityType'),
      status: _requiredFavoriteRouteString(json, 'status'),
      lineId: _optionalFavoriteRouteString(json, 'lineId'),
      lineName: _optionalFavoriteRouteString(json, 'lineName'),
      score: _requiredFavoriteRouteInt(json, 'score'),
      routeCreatedAt: _requiredFavoriteRouteString(json, 'routeCreatedAt'),
      addedAt: _requiredFavoriteRouteString(json, 'addedAt'),
      etaSource: _optionalFavoriteRouteString(json, 'etaSource'),
      transportScope: _favoriteRouteTransportScopeFromValue(
        json['transportScope'],
      ),
      needsResearch: json['needsResearch'] == true,
    );
  }

  final String userId;
  final String favoriteRouteId;
  final String routeSearchId;
  final String originStationId;
  final String originStationName;
  final String originStationNameEn;
  final String originStationNameJa;
  final String originStationNameZhHans;
  final String originStationNameZhHant;
  final String destinationStationId;
  final String destinationStationName;
  final String destinationStationNameEn;
  final String destinationStationNameJa;
  final String destinationStationNameZhHans;
  final String destinationStationNameZhHant;
  final String mobilityType;
  final String status;
  final String lineId;
  final String lineName;
  final int score;
  final String routeCreatedAt;
  final String addedAt;
  final String etaSource;
  final RouteTransportScope transportScope;
  final bool needsResearch;

  String get statusLabel => statusLabelOf(_koFavoriteRouteL10n);

  String statusLabelOf(AppLocalizations l10n) =>
      needsResearch ? l10n.favoriteNeedsResearch : status;

  String originLocalizedNameOf(AppLocalizations l10n) => localizedStationName(
    l10n,
    originStationName,
    nameEn: originStationNameEn,
    nameJa: originStationNameJa,
    nameZhHans: originStationNameZhHans,
    nameZhHant: originStationNameZhHant,
  );

  String destinationLocalizedNameOf(AppLocalizations l10n) =>
      localizedStationName(
        l10n,
        destinationStationName,
        nameEn: destinationStationNameEn,
        nameJa: destinationStationNameJa,
        nameZhHans: destinationStationNameZhHans,
        nameZhHant: destinationStationNameZhHant,
      );

  String originDisplayNameOf(AppLocalizations l10n) =>
      localizedStationNameWithSuffix(
        l10n,
        originStationName,
        nameEn: originStationNameEn,
        nameJa: originStationNameJa,
        nameZhHans: originStationNameZhHans,
        nameZhHant: originStationNameZhHant,
      );

  String destinationDisplayNameOf(AppLocalizations l10n) =>
      localizedStationNameWithSuffix(
        l10n,
        destinationStationName,
        nameEn: destinationStationNameEn,
        nameJa: destinationStationNameJa,
        nameZhHans: destinationStationNameZhHans,
        nameZhHant: destinationStationNameZhHant,
      );

  String get summaryTitle => summaryTitleOf(_koFavoriteRouteL10n);

  String summaryTitleOf(AppLocalizations l10n) => l10n.favoriteRouteFromTo(
    originLocalizedNameOf(l10n),
    destinationLocalizedNameOf(l10n),
  );

  String get lineLabel => lineName;

  bool get hasLine => lineName.isNotEmpty;

  String get mobilityLabel => mobilityLabelOf(_koFavoriteRouteL10n);

  String mobilityLabelOf(AppLocalizations l10n) =>
      _mobilityLabelForFavoriteRoute(mobilityType, l10n);

  bool get canReSearch =>
      mobilityPresetFromRepresentativeMobilityType(mobilityType) != null;

  String get etaSourceLabel => etaSourceLabelOf(_koFavoriteRouteL10n);

  String etaSourceLabelOf(AppLocalizations l10n) =>
      routeEtaSourceLabel(etaSource, l10n);

  String get scoreBasisText => scoreBasisTextOf(_koFavoriteRouteL10n);

  String scoreBasisTextOf(AppLocalizations l10n) {
    return [
      l10n.favoriteCondition(mobilityLabelOf(l10n)),
      if (hasLine) lineLabel,
      _favoriteRouteDateLabel(routeCreatedAt, l10n),
      if (etaSourceLabelOf(l10n).isNotEmpty) etaSourceLabelOf(l10n),
    ].join(' · ');
  }

  String get scoreBasisSemanticLabel =>
      scoreBasisSemanticLabelOf(_koFavoriteRouteL10n);

  String scoreBasisSemanticLabelOf(AppLocalizations l10n) {
    return [
      l10n.favoriteCondition(mobilityLabelOf(l10n)),
      if (hasLine) lineLabel,
      _favoriteRouteDateLabel(routeCreatedAt, l10n),
      if (etaSourceLabelOf(l10n).isNotEmpty) etaSourceLabelOf(l10n),
    ].join(', ');
  }

  String get semanticLabel => semanticLabelOf(_koFavoriteRouteL10n);

  String semanticLabelOf(AppLocalizations l10n) {
    return [
      l10n.favoriteRouteSemanticPrefix,
      summaryTitleOf(l10n),
      if (hasLine) lineLabel,
      mobilityLabelOf(l10n),
      if (needsResearch) statusLabelOf(l10n),
      scoreBasisSemanticLabelOf(l10n),
    ].join(', ');
  }
}

RouteTransportScope _favoriteRouteTransportScopeFromValue(Object? value) {
  return switch (value) {
    'SUBWAY_AND_ITX_CHEONGCHUN' => RouteTransportScope.subwayAndItxCheongchun,
    _ => RouteTransportScope.subway,
  };
}

String _mobilityLabelForFavoriteRoute(
  String mobilityType,
  AppLocalizations l10n,
) {
  final preset = mobilityPresetFromRepresentativeMobilityType(mobilityType);
  if (preset != null) {
    return mobilityPresetDisplayName(preset, l10n);
  }
  return l10n.favoriteMobilityReselect;
}

String _favoriteRouteDateLabel(String value, AppLocalizations l10n) {
  final trimmed = value.trim();
  if (trimmed.length >= 10) {
    return l10n.stationExitVerifiedRecently(trimmed.substring(0, 10));
  }
  return l10n.favoriteRecentCheckMissing;
}

String _requiredFavoriteRouteString(Map<String, Object?> json, String key) {
  final value = json[key];
  if (value is String && value.trim().isNotEmpty) {
    return value;
  }
  throw FormatException('Missing required route field: $key');
}

String _optionalFavoriteRouteString(
  Map<String, Object?> json,
  String key, {
  String fallback = '',
}) {
  final value = json[key];
  if (value is String) {
    final trimmed = value.trim();
    return trimmed.isEmpty ? fallback : trimmed;
  }
  return fallback;
}

int _requiredFavoriteRouteInt(Map<String, Object?> json, String key) {
  final value = json[key];
  if (value is int) {
    return value;
  }
  throw FormatException('Missing required route field: $key');
}
