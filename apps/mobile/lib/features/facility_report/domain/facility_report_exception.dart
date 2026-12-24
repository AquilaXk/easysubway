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

  String messageOf(AppLocalizations l10n) {
    final ko = _koFacilityExceptionL10n;
    if (message == ko.facilityReportDescriptionRequired) {
      return l10n.facilityReportDescriptionRequired;
    }
    if (message == ko.facilityReportSubmitFailure) {
      return l10n.facilityReportSubmitFailure;
    }
    if (message == ko.facilityReportStatusFailure) {
      return l10n.facilityReportStatusFailure;
    }
    if (message == ko.facilityReportListFailure) {
      return l10n.facilityReportListFailure;
    }
    return message;
  }

  @override
  String toString() => message;
}
