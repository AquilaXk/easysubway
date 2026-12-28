import '../../core/l10n/l10n.dart';
import '../../core/l10n/station_name_l10n.dart';
import '../stations/domain/facility_status.dart';
import '../stations/domain/station_models.dart';

abstract class FavoriteFacilityRepository {
  Future<List<FavoriteFacility>> listFavoriteFacilities();

  Future<FavoriteFacility> saveFavoriteFacility(String facilityId);

  Future<void> removeFavoriteFacility(String facilityId);
}

final _koFavoriteFacilityL10n = lookupAppLocalizations(const Locale('ko'));

class FavoriteFacilityException implements Exception {
  const FavoriteFacilityException(this.message);

  final String message;

  String messageOf(AppLocalizations l10n) {
    if (message == _koFavoriteFacilityL10n.favoriteFacilityChangeFailed) {
      return l10n.favoriteFacilityChangeFailed;
    }
    return message;
  }

  @override
  String toString() => message;
}

class FavoriteFacility {
  const FavoriteFacility({
    required this.userId,
    required this.facilityId,
    required this.stationId,
    required this.stationNameKo,
    required this.stationNameEn,
    this.stationNameJa = '',
    this.stationNameZhHans = '',
    this.stationNameZhHant = '',
    required this.exitId,
    required this.type,
    required this.name,
    required this.floorFrom,
    required this.floorTo,
    required this.description,
    required this.status,
    required this.dataConfidence,
    this.dataSourceType = '',
    this.fieldValidationStatus = 'UNKNOWN',
    required this.lastUpdatedAt,
    required this.addedAt,
  });

  final String userId;
  final String facilityId;
  final String stationId;
  final String stationNameKo;
  final String stationNameEn;
  final String stationNameJa;
  final String stationNameZhHans;
  final String stationNameZhHant;
  final String exitId;
  final String type;
  final String name;
  final String floorFrom;
  final String floorTo;
  final String description;
  final String status;
  final String dataConfidence;
  final String dataSourceType;
  final String fieldValidationStatus;
  final String lastUpdatedAt;
  final String addedAt;

  String get stationLabel => stationLabelOf(_koFavoriteL10n);

  String stationLabelOf(AppLocalizations l10n) =>
      localizedStationNameWithSuffix(
        l10n,
        stationNameKo,
        nameEn: stationNameEn,
        nameJa: stationNameJa,
        nameZhHans: stationNameZhHans,
        nameZhHant: stationNameZhHant,
      );

  String get displayName => displayNameOf(_koFavoriteL10n);

  String displayNameOf(AppLocalizations l10n) => formatFacilityDisplayName(
    name: name,
    type: type,
    description: description,
    floorFrom: floorFrom,
    floorTo: floorTo,
    l10n: l10n,
  );

  String get typeLabel => typeLabelOf(_koFavoriteL10n);

  String typeLabelOf(AppLocalizations l10n) {
    return switch (type) {
      'ELEVATOR' => l10n.facilityNameElevator,
      'ESCALATOR' => l10n.facilityNameEscalator,
      'WHEELCHAIR_LIFT' => l10n.facilityNameWheelchairLift,
      'RAMP' => l10n.facilityTypeRamp,
      'ACCESSIBLE_TOILET' => l10n.facilityTypeAccessibleToilet,
      'TOILET' => l10n.facilityTypeToilet,
      'NURSING_ROOM' => l10n.facilityTypeNursingRoom,
      'CUSTOMER_CENTER' => l10n.facilityTypeCustomerCenter,
      'STATION_OFFICE' => l10n.facilityTypeStationOffice,
      _ => l10n.facilityNameFacility,
    };
  }

  String get statusLabel => statusLabelOf(_koFavoriteL10n);

  String statusLabelOf(AppLocalizations l10n) {
    return switch (status.trim().toUpperCase()) {
      'NORMAL' => l10n.facilityStatusNormalLabel,
      'BROKEN' ||
      'OUT_OF_SERVICE' ||
      'UNAVAILABLE' => l10n.facilityStatusBrokenShort,
      'UNDER_CONSTRUCTION' ||
      'CONSTRUCTION' => l10n.facilityStatusUnderConstruction,
      'CLOSED' => l10n.facilityStatusClosed,
      'USER_REPORTED' => l10n.facilityStatusUserReported,
      'ADMIN_VERIFIED' => l10n.facilityStatusAdminVerified,
      _ => '',
    };
  }

  FacilityStatusPresentation get statusPresentation =>
      statusPresentationOf(_koFavoriteL10n);

  FacilityStatusPresentation statusPresentationOf(AppLocalizations l10n) =>
      facilityStatusPresentation(status, l10n);

  String get severityLabel => statusPresentation.severityLabel;

  String severityLabelOf(AppLocalizations l10n) =>
      statusPresentationOf(l10n).severityLabel;

  String get statusTitle => statusPresentation.statusTitle;

  String statusTitleOf(AppLocalizations l10n) =>
      statusPresentationOf(l10n).statusTitle;

  String get nextActionLabel => statusPresentation.nextActionLabel;

  String nextActionLabelOf(AppLocalizations l10n) =>
      statusPresentationOf(l10n).nextActionLabel;

  String get nextActionDescription => statusPresentation.nextActionDescription;

  String nextActionDescriptionOf(AppLocalizations l10n) =>
      statusPresentationOf(l10n).nextActionDescription;

  bool get needsAttention => statusPresentation.needsAttention;

  int get statusPriority => statusPresentation.priority;

  String get verificationStatusLabel =>
      _facilityVerificationStatusLabel(fieldValidationStatus);

  String get confidenceLabel => _dataConfidenceLabel(dataConfidence);

  String get dataSourceLabel => dataSourceLabelOf(_koFavoriteL10n);

  String dataSourceLabelOf(AppLocalizations l10n) =>
      _dataSourceLabel(dataSourceType, l10n);

  String get locationLabel => locationLabelOf(_koFavoriteL10n);

  String locationLabelOf(AppLocalizations l10n) => formatFacilityLocationLabel(
    description: description,
    floorFrom: floorFrom,
    floorTo: floorTo,
    l10n: l10n,
  );

  String get updatedLabel => updatedLabelOf(_koFavoriteL10n);

  String updatedLabelOf(AppLocalizations l10n) =>
      l10n.stationExitVerifiedRecently(lastUpdatedAt);

  String get semanticLabel => semanticLabelOf(_koFavoriteL10n);

  String semanticLabelOf(AppLocalizations l10n) {
    final statusTitle = statusPresentationOf(l10n).statusTitle;
    if (statusTitle.isEmpty) {
      return l10n.favoriteFacilitySemanticNoStatus(
        name,
        stationLabelOf(l10n),
        typeLabelOf(l10n),
        locationLabelOf(l10n),
        updatedLabelOf(l10n),
        statusPresentationOf(l10n).nextActionLabel,
      );
    }
    return l10n.favoriteFacilitySemantic(
      name,
      stationLabelOf(l10n),
      typeLabelOf(l10n),
      statusTitle,
      locationLabelOf(l10n),
      updatedLabelOf(l10n),
      statusPresentationOf(l10n).nextActionLabel,
    );
  }
}

final _koFavoriteL10n = lookupAppLocalizations(const Locale('ko'));

// #1578: 내부 데이터 품질·검증 상태 라벨은 사용자에게 노출하지 않는다(소스 중립화).
String _dataConfidenceLabel(String dataConfidence) => '';

String _facilityVerificationStatusLabel(String fieldValidationStatus) => '';

String _dataSourceLabel(String dataSourceType, AppLocalizations l10n) {
  return switch (dataSourceType) {
    'OFFICIAL_API' || 'OFFICIAL_FILE' => l10n.stationDataSourceOfficial,
    'OPERATOR_PAGE' => l10n.stationDataSourceOperator,
    'USER_REPORT' => l10n.stationDataSourceUserReport,
    'ADMIN_VERIFIED' => l10n.stationDataSourceAdminVerified,
    'PARTNER_FEED' => l10n.stationDataSourcePartnerFeed,
    _ => '',
  };
}
