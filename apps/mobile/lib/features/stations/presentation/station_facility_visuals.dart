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
    'CUSTOMER_CENTER' ||
    'STATION_OFFICE' => 'assets/icons/tabler/info-circle.svg',
    'MEETING_POINT' || 'MEETING_AREA' => 'assets/icons/meeting_point.svg',
    'CULTURE_SPACE' || 'CULTURE_SPOT' => 'assets/icons/culture_space.svg',
    'DOCUMENT_MACHINE' || 'MINWON_KIOSK' => 'assets/icons/kiosk.svg',
    _ => 'assets/icons/tabler/info-circle.svg',
  };
}

class FacilityCardStyle {
  const FacilityCardStyle({required this.svgAsset, required this.iconColor});

  final String svgAsset;
  final Color iconColor;
}

FacilityCardStyle resolveFacilityCardStyle(
  StationFacilityInfo facility,
  EasySubwayPalette colors,
) {
  final svgAsset = facilitySvgAssetFor(facility.type);
  final severity = facility.statusPresentation.severity;
  var iconColor = colors.secondaryText;
  if (severity == FacilityStatusSeverity.blocked) {
    iconColor = colors.red;
  } else if (severity == FacilityStatusSeverity.caution) {
    iconColor = colors.amber;
  }
  return FacilityCardStyle(svgAsset: svgAsset, iconColor: iconColor);
}
