import '../../../core/l10n/l10n.dart';

final _koFacilityExceptionL10n = lookupAppLocalizations(const Locale('ko'));

String get facilityReportDescriptionRequiredMessage =>
    _koFacilityExceptionL10n.facilityReportDescriptionRequired;
String get facilityReportSubmitFailureMessage =>
    _koFacilityExceptionL10n.facilityReportSubmitFailure;
String get facilityReportStatusFailureMessage =>
    _koFacilityExceptionL10n.facilityReportStatusFailure;
String get facilityReportListFailureMessage =>
    _koFacilityExceptionL10n.facilityReportListFailure;

class FacilityReportException implements Exception {
  const FacilityReportException(this.message);

  final String message;

  @override
  String toString() => message;
}
