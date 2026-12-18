import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_svg/flutter_svg.dart';

import '../../../accessible_design.dart';
import '../../../core/ui/app_svg_icon.dart';
import '../../../core/ui/subway_badge.dart';
import '../../../design_tokens.dart';
import '../domain/facility_status.dart';
import '../domain/station_models.dart';
import 'station_facility_detail_screen.dart';

/// 시설 상세 목록의 압축 행. 탭하면 [FacilityDetailScreen]을 열고,
/// 제보 버튼은 상세 화면 안에만 둔다.
class StationFacilityCard extends StatelessWidget {
  const StationFacilityCard({
    required this.facility,
    required this.station,
    required this.onReportTap,
    super.key,
  });

  final StationFacilityInfo facility;
  final StationDetail station;
  final VoidCallback onReportTap;

  @override
  Widget build(BuildContext context) {
    final textTheme = Theme.of(context).textTheme;
    final style = _resolveFacilityStyle(facility);
    final isToilet =
        facility.type == 'TOILET' ||
        facility.type == 'ACCESSIBLE_TOILET' ||
        facility.name.contains('화장실');
    final toiletText =
        '${facility.name} ${facility.description} ${facility.floorFrom}'
            .toLowerCase();
    final isInsideGate =
        toiletText.contains('안쪽') ||
        toiletText.contains('내부') ||
        toiletText.contains('운임구역 내') ||
        toiletText.contains('승강장') ||
        toiletText.contains('게이트 안') ||
        toiletText.contains('개찰구 안') ||
        (toiletText.contains(' 안') && !toiletText.contains('안내'));

    void openDetail() {
      unawaited(
        Navigator.of(context).push(
          MaterialPageRoute<void>(
            builder: (_) => FacilityDetailScreen(
              station: station,
              facility: facility,
              onReportTap: onReportTap,
            ),
          ),
        ),
      );
    }

    return Semantics(
      container: true,
      label: facility.cardSemanticLabel,
      button: true,
      child: Material(
        color: EasySubwayAccessibleColors.surface,
        shape: RoundedRectangleBorder(
          borderRadius: BorderRadius.circular(EasySubwayRadius.control),
          side: const BorderSide(color: EasySubwayAccessibleColors.line),
        ),
        clipBehavior: Clip.antiAlias,
        child: InkWell(
          key: Key('stationFacilityCard-${facility.id}'),
          onTap: openDetail,
          child: ExcludeSemantics(
            child: Padding(
              padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 10),
              child: Row(
                crossAxisAlignment: CrossAxisAlignment.center,
                children: [
                  Container(
                    width: 40,
                    height: 40,
                    decoration: BoxDecoration(
                      color: style.iconBgColor,
                      borderRadius: BorderRadius.circular(8),
                      border: Border.all(
                        color: style.iconBorderColor,
                        width: 1,
                      ),
                    ),
                    child: Center(
                      child: style.pngAsset != null
                          ? Image.asset(
                              style.pngAsset!,
                              key: const Key('facilityCardIcon'),
                              width: 22,
                              height: 22,
                              color: style.iconColor,
                              colorBlendMode: BlendMode.srcIn,
                            )
                          : SvgPicture.asset(
                              style.svgAsset,
                              key: const Key('facilityCardIcon'),
                              width: 22,
                              height: 22,
                              colorFilter: ColorFilter.mode(
                                style.iconColor,
                                BlendMode.srcIn,
                              ),
                            ),
                    ),
                  ),
                  const SizedBox(width: 12),
                  Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(
                          facility.displayName,
                          style: textTheme.titleMedium?.copyWith(
                            fontSize: 15,
                            fontWeight: EasySubwayFontWeight.emphasis,
                            color: EasySubwayAccessibleColors.text,
                            height: 1.25,
                          ),
                        ),
                        if (isToilet || facility.needsAttention) ...[
                          const SizedBox(height: 5),
                          Wrap(
                            spacing: 6,
                            runSpacing: 4,
                            children: [
                              if (isToilet)
                                isInsideGate
                                    ? const SubwayBadge.primary(
                                        label: '개찰구 안쪽 (운임구역 내)',
                                        fontSize: 11,
                                        padding: EdgeInsets.symmetric(
                                          horizontal: 7,
                                          vertical: 3,
                                        ),
                                      )
                                    : const SubwayBadge(
                                        label: '개찰구 바깥쪽 (대합실)',
                                        fontSize: 11,
                                        padding: EdgeInsets.symmetric(
                                          horizontal: 7,
                                          vertical: 3,
                                        ),
                                      ),
                              if (facility.needsAttention)
                                _facilityStatusBadge(facility),
                            ],
                          ),
                        ],
                        const SizedBox(height: 4),
                        Text(
                          facility.locationLabel,
                          style: textTheme.bodySmall?.copyWith(
                            color: EasySubwayAccessibleColors.secondaryText,
                            height: 1.3,
                          ),
                        ),
                      ],
                    ),
                  ),
                  const SizedBox(width: 6),
                  const AppSvgIcon.tabler(
                    'chevron-right',
                    color: EasySubwayAccessibleColors.mutedText,
                    size: 18,
                  ),
                ],
              ),
            ),
          ),
        ),
      ),
    );
  }

  Widget _facilityStatusBadge(StationFacilityInfo facility) {
    return switch (facility.statusPresentation.severity) {
      FacilityStatusSeverity.blocked => SubwayBadge.danger(
        label: facility.statusTitle,
        iconName: 'alert-triangle',
        fontSize: 11,
        iconSize: 12,
        padding: const EdgeInsets.symmetric(horizontal: 7, vertical: 3),
      ),
      FacilityStatusSeverity.caution => SubwayBadge.warn(
        label: facility.statusTitle,
        iconName: 'alert-circle',
        fontSize: 11,
        iconSize: 12,
        padding: const EdgeInsets.symmetric(horizontal: 7, vertical: 3),
      ),
      FacilityStatusSeverity.needsInfo => SubwayBadge.primary(
        label: facility.statusTitle,
        iconName: 'info-circle',
        fontSize: 11,
        iconSize: 12,
        padding: const EdgeInsets.symmetric(horizontal: 7, vertical: 3),
      ),
      FacilityStatusSeverity.normal => SubwayBadge.good(
        label: facility.statusTitle,
        fontSize: 11,
        padding: const EdgeInsets.symmetric(horizontal: 7, vertical: 3),
      ),
    };
  }
}

class _FacilityStyle {
  const _FacilityStyle({
    required this.iconColor,
    required this.iconBgColor,
    required this.iconBorderColor,
    required this.svgAsset,
    this.pngAsset,
  });

  final String svgAsset;
  final String? pngAsset;
  final Color iconColor;
  final Color iconBgColor;
  final Color iconBorderColor;
}

String _resolveFacilitySvg(String type) {
  return switch (type.trim().toUpperCase()) {
    'ELEVATOR' => 'assets/icons/elevator.svg',
    'ESCALATOR' => 'assets/icons/escalator.svg',
    'ACCESSIBLE_TOILET' => 'assets/icons/diabled_toilet.svg',
    'TOILET' => 'assets/icons/toilet.svg',
    'NURSING_ROOM' => 'assets/icons/nursing.svg',
    'LOST_ITEM' || 'LOST_AND_FOUND' => 'assets/icons/lost_item.svg',
    'WHEELCHAIR_CHARGER' || 'CHARGER' || 'CHARGE' => 'assets/icons/charge.svg',
    'CUSTOMER_CENTER' || 'STATION_OFFICE' => 'assets/icons/tabler/headset.svg',
    _ => 'assets/icons/tabler/info-circle.svg',
  };
}

String? _resolveFacilityPng(String type) {
  return switch (type.trim().toUpperCase()) {
    'WHEELCHAIR_LIFT' || 'RAMP' => 'assets/icons/wheelchair.png',
    _ => null,
  };
}

_FacilityStyle _resolveFacilityStyle(StationFacilityInfo facility) {
  final svgAsset = _resolveFacilitySvg(facility.type);
  final pngAsset = _resolveFacilityPng(facility.type);

  return switch (facility.statusPresentation.severity) {
    FacilityStatusSeverity.blocked => _FacilityStyle(
      svgAsset: svgAsset,
      pngAsset: pngAsset,
      iconColor: EasySubwayAccessibleColors.red,
      iconBgColor: EasySubwayAccessibleColors.surfaceSubtle,
      iconBorderColor: EasySubwayAccessibleColors.line,
    ),
    FacilityStatusSeverity.caution => _FacilityStyle(
      svgAsset: svgAsset,
      pngAsset: pngAsset,
      iconColor: EasySubwayAccessibleColors.amber,
      iconBgColor: EasySubwayAccessibleColors.surfaceSubtle,
      iconBorderColor: EasySubwayAccessibleColors.line,
    ),
    FacilityStatusSeverity.needsInfo => _FacilityStyle(
      svgAsset: svgAsset,
      pngAsset: pngAsset,
      iconColor: EasySubwayAccessibleColors.needsInfo,
      iconBgColor: EasySubwayAccessibleColors.surfaceSubtle,
      iconBorderColor: EasySubwayAccessibleColors.line,
    ),
    FacilityStatusSeverity.normal => _FacilityStyle(
      svgAsset: svgAsset,
      pngAsset: pngAsset,
      iconColor: EasySubwayAccessibleColors.primary,
      iconBgColor: EasySubwayAccessibleColors.surfaceBrandChrome,
      iconBorderColor: EasySubwayAccessibleColors.line,
    ),
  };
}
