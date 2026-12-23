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
import 'station_facility_visuals.dart';

/// 시설 상세 목록의 압축 행. 상세 데이터가 있는 시설만 탭하면
/// [FacilityDetailScreen]을 열고, 제보 버튼은 상세 화면 안에만 둔다.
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
    final colors = EasySubwayPalette.of(context);
    final style = resolveFacilityCardStyle(facility, colors);
    final hasDetail = facility.hasDetail;
    final locationText = facility.cardLocationLabel;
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

    final cardKey = Key('stationFacilityCard-${facility.id}');
    final content = Padding(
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
              border: Border.all(color: style.iconBorderColor, width: 1),
            ),
            child: Center(
              child: SvgPicture.asset(
                style.svgAsset,
                key: const Key('facilityCardIcon'),
                width: 22,
                height: 22,
                colorFilter: ColorFilter.mode(style.iconColor, BlendMode.srcIn),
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
                    color: EasySubwayPalette.of(context).text,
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
                if (locationText.isNotEmpty) ...[
                  const SizedBox(height: 4),
                  Text(
                    locationText,
                    style: textTheme.bodySmall?.copyWith(
                      color: EasySubwayPalette.of(context).secondaryText,
                      height: 1.3,
                    ),
                  ),
                ],
              ],
            ),
          ),
          if (hasDetail) ...[
            const SizedBox(width: 6),
            AppSvgIcon.tabler(
              'chevron-right',
              color: EasySubwayPalette.of(context).mutedText,
              size: 18,
            ),
          ],
        ],
      ),
    );

    return Semantics(
      key: hasDetail ? null : cardKey,
      container: true,
      label: facility.cardSemanticLabel,
      button: hasDetail,
      child: Material(
        color: EasySubwayPalette.of(context).surface,
        shape: RoundedRectangleBorder(
          borderRadius: BorderRadius.circular(EasySubwayRadius.control),
          side: BorderSide(color: EasySubwayPalette.of(context).line),
        ),
        clipBehavior: Clip.antiAlias,
        child: hasDetail
            ? InkWell(
                key: cardKey,
                onTap: openDetail,
                child: ExcludeSemantics(child: content),
              )
            : ExcludeSemantics(child: content),
      ),
    );
  }

  Widget _facilityStatusBadge(StationFacilityInfo facility) {
    final severity = facility.statusPresentation.severity;
    if (severity == FacilityStatusSeverity.blocked) {
      return SubwayBadge.danger(
        label: facility.statusTitle,
        iconName: 'alert-triangle',
        fontSize: 11,
        iconSize: 12,
        padding: const EdgeInsets.symmetric(horizontal: 7, vertical: 3),
      );
    }
    if (severity == FacilityStatusSeverity.caution) {
      return SubwayBadge.warn(
        label: facility.statusTitle,
        iconName: 'alert-circle',
        fontSize: 11,
        iconSize: 12,
        padding: const EdgeInsets.symmetric(horizontal: 7, vertical: 3),
      );
    }
    return severity == FacilityStatusSeverity.needsInfo
        ? SubwayBadge.primary(
            label: facility.statusTitle,
            iconName: 'info-circle',
            fontSize: 11,
            iconSize: 12,
            padding: const EdgeInsets.symmetric(horizontal: 7, vertical: 3),
          )
        : SubwayBadge.good(
            label: facility.statusTitle,
            fontSize: 11,
            padding: const EdgeInsets.symmetric(horizontal: 7, vertical: 3),
          );
  }
}
