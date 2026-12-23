import 'dart:async';

import 'package:flutter/material.dart';

import '../../../accessible_design.dart';
import '../../../app/easy_subway_family_app_bar.dart';
import '../../../core/ui/word_joiner_text.dart';
import '../../../design_tokens.dart';
import '../../facility_report/domain/facility_report_target.dart';
import '../domain/station_models.dart';
import 'station_facility_card.dart';

/// 같은 종류의 시설 상세를 한 화면에 모은다. 참조 앱의 시설정보 표처럼 흰 바탕에
/// 얇은 구분선으로 행을 나누고, 각 행에서 시설 상세 화면을 연다.
class StationFacilityListScreen extends StatelessWidget {
  const StationFacilityListScreen({
    required this.station,
    required this.title,
    required this.facilities,
    required this.onOpenFacilityReport,
    super.key,
  });

  final StationDetail station;
  final String title;
  final List<StationFacilityInfo> facilities;
  final Future<void> Function(FacilityReportTarget) onOpenFacilityReport;

  @override
  Widget build(BuildContext context) {
    final colors = EasySubwayPalette.of(context);
    final sorted = [...facilities]..sort(compareFacilityNaturalOrder);
    return Scaffold(
      key: const Key('stationFacilityListScreen'),
      backgroundColor: colors.surface,
      appBar: EasySubwayFamilyAppBar(
        title: Text(
          keepWordsWhole(title),
          softWrap: true,
          overflow: TextOverflow.visible,
        ),
        backButtonKey: const Key('facilityListBackButton'),
        dividerKey: const Key('facilityListHeaderDivider'),
      ),
      body: SafeArea(
        child: ListView(
          padding: const EdgeInsets.only(top: 8, bottom: 32),
          children: [
            for (var index = 0; index < sorted.length; index++) ...[
              StationFacilityCard(
                facility: sorted[index],
                station: station,
                onReportTap: () {
                  final navigator = Navigator.of(context);
                  if (navigator.canPop()) {
                    navigator.pop();
                  }
                  unawaited(
                    onOpenFacilityReport(
                      FacilityReportTarget.fromStationFacility(
                        station: station,
                        facility: sorted[index],
                      ),
                    ),
                  );
                },
              ),
              if (index < sorted.length - 1)
                Padding(
                  padding: const EdgeInsets.symmetric(
                    horizontal: EasySubwaySpacing.md,
                  ),
                  child: Divider(height: 1, thickness: 1, color: colors.line),
                ),
            ],
          ],
        ),
      ),
    );
  }
}
