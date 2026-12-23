import '../../../core/l10n/l10n.dart';

enum FacilityReportStatusTone { info, caution, positive, negative, muted }

FacilityReportStatusTone facilityReportStatusTone(String status) {
  return switch (status) {
    'SUBMITTED' => FacilityReportStatusTone.info,
    'UNDER_REVIEW' => FacilityReportStatusTone.caution,
    'ACCEPTED' || 'RESOLVED' => FacilityReportStatusTone.positive,
    'REJECTED' => FacilityReportStatusTone.negative,
    'DUPLICATE' => FacilityReportStatusTone.muted,
    _ => FacilityReportStatusTone.muted,
  };
}

class FacilityReportResult {
  const FacilityReportResult({
    required this.id,
    required this.stationId,
    required this.facilityId,
    required this.reportType,
    required this.description,
    required this.status,
    required this.createdAt,
    this.receiptToken,
    this.publicReceiptCode,
  });

  factory FacilityReportResult.fromJson(Map<String, Object?> json) {
    return FacilityReportResult(
      id: _requiredReportString(json, 'id'),
      stationId: _requiredReportString(json, 'stationId'),
      facilityId: _requiredReportString(json, 'facilityId'),
      reportType: _requiredReportString(json, 'reportType'),
      description: _optionalReportString(json, 'description'),
      status: _requiredReportString(json, 'status'),
      createdAt: _requiredReportString(json, 'createdAt'),
      receiptToken: _optionalReportString(json, 'receiptToken'),
      publicReceiptCode: _optionalReportString(json, 'publicReceiptCode'),
    );
  }

  final String id;
  final String stationId;
  final String facilityId;
  final String reportType;
  final String description;
  final String status;
  final String createdAt;
  final String? receiptToken;
  final String? publicReceiptCode;

  FacilityReportStatusTone get statusTone => facilityReportStatusTone(status);

  String get displayReceiptCode => displayReceiptCodeOf(_koReportL10n);

  String displayReceiptCodeOf(AppLocalizations l10n) {
    final code = publicReceiptCode?.trim();
    if (code == null || code.isEmpty) {
      return l10n.reportReceiptPending;
    }
    return code;
  }

  String get statusLabel => statusLabelOf(_koReportL10n);

  String statusLabelOf(AppLocalizations l10n) {
    return switch (status) {
      'SUBMITTED' => l10n.reportStatusSubmitted,
      'UNDER_REVIEW' => l10n.reportStatusUnderReview,
      'ACCEPTED' => l10n.reportStatusAccepted,
      'REJECTED' => l10n.reportStatusRejected,
      'DUPLICATE' => l10n.reportStatusDuplicate,
      'RESOLVED' => l10n.facilityStatusAdminVerified,
      _ => l10n.reportStatusUnknown,
    };
  }

  String get reportTypeLabel => reportTypeLabelOf(_koReportL10n);

  String reportTypeLabelOf(AppLocalizations l10n) {
    return switch (reportType) {
      'BROKEN' => l10n.facilityStatusBrokenShort,
      'UNDER_CONSTRUCTION' => l10n.facilityStatusUnderConstruction,
      'CLOSED' => l10n.facilityStatusClosed,
      'ROUTE_BLOCKED' => l10n.reportTypeRouteBlocked,
      'ELEVATOR_UNAVAILABLE' => l10n.reportTypeElevatorUnavailable,
      'STAIRS_PRESENT' => l10n.reportTypeStairsPresent,
      'ETA_INACCURATE' => l10n.reportTypeEtaInaccurate,
      'TRANSFER_IMPOSSIBLE' => l10n.reportTypeTransferImpossible,
      'LOCATION_WRONG' => l10n.reportTypeLocationWrong,
      'INFORMATION_WRONG' => l10n.reportTypeInformationWrong,
      'RECOVERED' => l10n.reportTypeRecovered,
      _ => l10n.facilityStatusReportAction,
    };
  }
}

final _koReportL10n = lookupAppLocalizations(const Locale('ko'));

String _requiredReportString(Map<String, Object?> json, String key) {
  final value = json[key];
  if (value is String && value.trim().isNotEmpty) {
    return value;
  }
  throw FormatException('Missing required report field: $key');
}

String _optionalReportString(Map<String, Object?> json, String key) {
  final value = json[key];
  if (value is String) {
    return value;
  }
  return '';
}
