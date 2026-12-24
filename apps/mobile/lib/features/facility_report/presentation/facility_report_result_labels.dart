import 'package:flutter/material.dart';

import '../../../accessible_design.dart';
import '../../../core/format/date_time_labels.dart';
import '../../../core/l10n/l10n.dart';
import '../domain/facility_report_result.dart';

Color facilityReportStatusColor(String status, EasySubwayPalette colors) {
  return switch (facilityReportStatusTone(status)) {
    FacilityReportStatusTone.info => colors.info,
    FacilityReportStatusTone.caution => colors.warn,
    FacilityReportStatusTone.positive => colors.good,
    FacilityReportStatusTone.negative => colors.danger,
    FacilityReportStatusTone.muted => colors.inkMuted,
  };
}

extension FacilityReportResultLabels on FacilityReportResult {
  /// 접수 시각 표현. 시각을 해석할 수 없으면 null이라 호출자가 그 부분만 생략한다.
  String? createdAtLabel({required DateTime now}) =>
      tryFormatServerDateTime(createdAt, now: now);

  String? createdAtLabelOf(AppLocalizations l10n, {required DateTime now}) =>
      tryFormatServerDateTimeOf(l10n, createdAt, now: now);
}
