import 'package:flutter/material.dart';

import '../../../accessible_design.dart';
import '../domain/facility_status.dart';
import '../domain/station_models.dart';

/// 시설 유형을 카드·상세 화면이 함께 쓰는 SVG 자산으로 바꾼다.
String facilitySvgAssetFor(String type) {
  return switch (type.trim().toUpperCase()) {
    'ELEVATOR' => 'assets/icons/elevator.svg',
    'ESCALATOR' => 'assets/icons/escalator.svg',
    'ACCESSIBLE_TOILET' => 'assets/icons/diabled_toilet.svg',
    'TOILET' => 'assets/icons/toilet.svg',
    'NURSING_ROOM' => 'assets/icons/nursing.svg',
    'LOST_ITEM' || 'LOST_AND_FOUND' => 'assets/icons/lost_item.svg',
    'WHEELCHAIR_CHARGER' || 'CHARGER' || 'CHARGE' => 'assets/icons/charge.svg',
    'WHEELCHAIR_LIFT' || 'RAMP' => 'assets/icons/wheelchair_lift.svg',
    'CUSTOMER_CENTER' || 'STATION_OFFICE' => 'assets/icons/tabler/headset.svg',
    _ => 'assets/icons/tabler/info-circle.svg',
  };
}

class FacilityCardStyle {
  const FacilityCardStyle({
    required this.svgAsset,
    required this.iconColor,
    required this.iconBgColor,
    required this.iconBorderColor,
  });

  final String svgAsset;
  final Color iconColor;
  final Color iconBgColor;
  final Color iconBorderColor;
}

FacilityCardStyle resolveFacilityCardStyle(
  StationFacilityInfo facility,
  EasySubwayPalette colors,
) {
  final svgAsset = facilitySvgAssetFor(facility.type);
  final severity = facility.statusPresentation.severity;
  final needsInfo = severity == FacilityStatusSeverity.needsInfo;
  return switch (severity) {
    FacilityStatusSeverity.blocked => FacilityCardStyle(
      svgAsset: svgAsset,
      iconColor: colors.red,
      iconBgColor: colors.surfaceSubtle,
      iconBorderColor: colors.line,
    ),
    FacilityStatusSeverity.caution => FacilityCardStyle(
      svgAsset: svgAsset,
      iconColor: colors.amber,
      iconBgColor: colors.surfaceSubtle,
      iconBorderColor: colors.line,
    ),
    FacilityStatusSeverity.needsInfo ||
    FacilityStatusSeverity.normal => FacilityCardStyle(
      svgAsset: svgAsset,
      iconColor: needsInfo ? colors.needsInfo : colors.primary,
      iconBgColor: needsInfo ? colors.surfaceSubtle : colors.surfaceBrandChrome,
      iconBorderColor: colors.line,
    ),
  };
}
