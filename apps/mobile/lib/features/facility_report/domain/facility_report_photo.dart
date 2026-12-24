import '../../../core/l10n/l10n.dart';

final _koFacilityReportPhotoL10n = lookupAppLocalizations(const Locale('ko'));

class FacilityReportPhotoAttachment {
  const FacilityReportPhotoAttachment({
    required this.fileName,
    required this.contentType,
    required this.dataBase64,
  });

  final String fileName;
  final String contentType;
  final String dataBase64;
}

class FacilityReportPhotoException implements Exception {
  const FacilityReportPhotoException(this.message);

  final String message;

  String messageOf(AppLocalizations l10n) {
    final ko = _koFacilityReportPhotoL10n;
    if (message == ko.facilityReportPhotoTooLarge) {
      return l10n.facilityReportPhotoTooLarge;
    }
    if (message == ko.facilityReportPhotoReselect) {
      return l10n.facilityReportPhotoReselect;
    }
    return message;
  }

  @override
  String toString() => message;
}

typedef FacilityReportPhotoPicker =
    Future<FacilityReportPhotoAttachment?> Function();

typedef FacilityReportLostPhotoRestorer =
    Future<FacilityReportPhotoAttachment?> Function();
