import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_svg/flutter_svg.dart';

import '../../../accessible_design.dart';
import '../../../core/ui/app_svg_icon.dart';
import '../../../core/ui/subway_badge.dart';
import '../../../core/ui/word_joiner_text.dart';
import '../domain/facility_status.dart';
import '../domain/station_models.dart';
import 'station_facility_detail_screen.dart';
import 'station_facility_visuals.dart';

/// 시설 유형 목록·상세의 압축 행. 참조 앱 시설정보 표처럼 아이콘·제목·위치를
/// 한 행에 두고, 상세 데이터가 있는 시설만 탭해 [FacilityDetailScreen]을 연다.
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
      padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 14),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.center,
        children: [
          SizedBox(
            width: 24,
            height: 24,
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
                  keepWordsWholeIfSpaced(facility.displayName),
                  style: textTheme.titleMedium?.copyWith(
                    fontSize: 15,
                    fontWeight: EasySubwayFontWeight.emphasis,
                    color: colors.text,
                    height: 1.3,
                  ),
                ),
                if (facility.needsAttention) ...[
                  const SizedBox(height: 4),
                  _facilityStatusBadge(facility),
                ],
                if (locationText.isNotEmpty) ...[
                  const SizedBox(height: 3),
                  Text(
                    keepWordsWholeIfSpaced(locationText),
                    style: textTheme.bodySmall?.copyWith(
                      color: colors.secondaryText,
                      height: 1.35,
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
              color: colors.mutedText,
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
        color: colors.surface,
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
    final badges = <FacilityStatusSeverity, Widget>{
      FacilityStatusSeverity.blocked: SubwayBadge.danger(
        label: facility.statusTitle,
        iconName: 'alert-triangle',
        fontSize: 11,
        iconSize: 12,
        padding: const EdgeInsets.symmetric(horizontal: 7, vertical: 3),
      ),
      FacilityStatusSeverity.caution: SubwayBadge.warn(
        label: facility.statusTitle,
        iconName: 'alert-circle',
        fontSize: 11,
        iconSize: 12,
        padding: const EdgeInsets.symmetric(horizontal: 7, vertical: 3),
      ),
      FacilityStatusSeverity.needsInfo: SubwayBadge.primary(
        label: facility.statusTitle,
        iconName: 'info-circle',
        fontSize: 11,
        iconSize: 12,
        padding: const EdgeInsets.symmetric(horizontal: 7, vertical: 3),
      ),
      FacilityStatusSeverity.normal: SubwayBadge.good(
        label: facility.statusTitle,
        fontSize: 11,
        padding: const EdgeInsets.symmetric(horizontal: 7, vertical: 3),
      ),
    };
    return badges[facility.statusPresentation.severity]!;
  }
}
