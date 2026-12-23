import 'dart:math' as math;

import 'package:flutter/material.dart';

import '../../../accessible_design.dart';
import '../../../app/easy_subway_family_app_bar.dart';
import '../../../core/ui/app_svg_icon.dart';
import '../../../core/ui/word_joiner_text.dart';
import '../../../design_tokens.dart';
import '../domain/facility_status.dart';
import '../domain/station_models.dart';
import 'station_facility_visuals.dart';
import 'station_info_basis_disclosure.dart';

const _stationFacilityDetailPagePadding = EdgeInsets.only(bottom: 32);
const _facilityDetailHorizontalPadding = 16.0;
const _facilityDetailToolbarMinHeight = 60.0;
const _facilityDetailTitleVerticalPadding = 24.0;

/// AppBar 제목 줄바꿈 측정에 쓰는 실제 레이아웃 치수. `AppBar`는 leading 56dp와
/// 제목 앞뒤 16dp를 빼고 텍스트를 배치하며 제목 글자 배율을 1.34배로 제한한다.
const _appBarLeadingWidth = 56.0;
const _appBarTitleSpacing = 16.0;
const _appBarMaxTitleTextScaleFactor = 1.34;

class FacilityDetailScreen extends StatelessWidget {
  const FacilityDetailScreen({
    required this.station,
    required this.facility,
    required this.onReportTap,
    super.key,
  });

  final StationDetail station;
  final StationFacilityInfo facility;
  final VoidCallback onReportTap;

  @override
  Widget build(BuildContext context) {
    final colors = EasySubwayPalette.of(context);
    final showStatus = facility.hasExplicitStatus;
    final statusTitle = facility.statusTitle;
    final displayLabel = facilityStatusDisplayLabel(
      statusLabel: facility.statusLabel,
      severityLabel: facility.severityLabel,
    );
    final showDisplayLabel =
        displayLabel != statusTitle &&
        !statusTitle.contains(displayLabel) &&
        !displayLabel.contains(statusTitle);
    final guidance = facility.needsAttention
        ? facility.nextActionDescription.trim()
        : '';
    final semanticsLabel = [
      statusTitle,
      if (showDisplayLabel) displayLabel,
      if (guidance.isNotEmpty) guidance,
    ].join(', ');
    final titleText = keepWordsWholeIfSpaced(facility.displayName);
    final titleHeight = _measureFacilityTitleHeight(
      context,
      titleText,
      availableWidth: math.max(
        1,
        MediaQuery.sizeOf(context).width -
            MediaQuery.paddingOf(context).horizontal -
            _appBarLeadingWidth -
            _appBarTitleSpacing * 2,
      ),
    );
    final toolbarHeight = math.max(
      _facilityDetailToolbarMinHeight,
      titleHeight + _facilityDetailTitleVerticalPadding,
    );
    final rows = <_FacilityDetailRowData>[
      _FacilityDetailRowData(
        assetPath: facilitySvgAssetFor(facility.type),
        label: '종류',
        value: facility.typeLabel,
      ),
      _FacilityDetailRowData(
        svgIconName: 'train',
        label: '역',
        value: station.displayName,
      ),
      if (facility.detailLocationLabel.isNotEmpty)
        _FacilityDetailRowData(
          svgIconName: 'map-pin',
          label: '위치',
          value: facility.detailLocationLabel,
        ),
      if (facility.detailFloorLabel.isNotEmpty)
        _FacilityDetailRowData(
          svgIconName: 'stairs',
          label: '연결 층',
          value: facility.detailFloorLabel,
        ),
      if (facility.checkedRelativeLabel.isNotEmpty)
        _FacilityDetailRowData(
          svgIconName: 'clock',
          label: '최근 확인',
          value: facility.checkedRelativeLabel,
        ),
    ];

    return Scaffold(
      backgroundColor: colors.surface,
      appBar: EasySubwayFamilyAppBar(
        key: const Key('facilityDetailAppBar'),
        toolbarHeight: toolbarHeight,
        title: Text(titleText, softWrap: true, overflow: TextOverflow.visible),
        backButtonKey: const Key('facilityDetailBackButton'),
        dividerKey: const Key('facilityDetailHeaderDivider'),
      ),
      body: SafeArea(
        child: ListView(
          padding: _stationFacilityDetailPagePadding,
          children: [
            if (showStatus)
              Semantics(
                label: semanticsLabel,
                child: ExcludeSemantics(
                  child: Padding(
                    key: Key('facilityDetailStatusNotice-${facility.id}'),
                    padding: const EdgeInsets.fromLTRB(
                      _facilityDetailHorizontalPadding,
                      18,
                      _facilityDetailHorizontalPadding,
                      14,
                    ),
                    child: Row(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Padding(
                          padding: const EdgeInsets.only(top: 6),
                          child: Container(
                            width: 10,
                            height: 10,
                            decoration: BoxDecoration(
                              color: _facilityStatusNoticeIconColor(
                                facility.statusPresentation.severity,
                                colors,
                              ),
                              shape: BoxShape.circle,
                            ),
                          ),
                        ),
                        const SizedBox(width: 10),
                        Expanded(
                          child: Column(
                            crossAxisAlignment: CrossAxisAlignment.start,
                            children: [
                              Text(
                                statusTitle,
                                style: Theme.of(context).textTheme.titleMedium
                                    ?.copyWith(
                                      fontWeight: EasySubwayFontWeight.emphasis,
                                      color: _facilityStatusNoticeIconColor(
                                        facility.statusPresentation.severity,
                                        colors,
                                      ),
                                      height: 1.25,
                                    ),
                              ),
                              if (showDisplayLabel) ...[
                                const SizedBox(height: 3),
                                Text(
                                  displayLabel,
                                  style: Theme.of(context).textTheme.bodyMedium
                                      ?.copyWith(
                                        color: colors.mutedText,
                                        height: 1.3,
                                      ),
                                ),
                              ],
                              if (guidance.isNotEmpty) ...[
                                const SizedBox(height: 3),
                                Text(
                                  guidance,
                                  style: Theme.of(context).textTheme.bodyMedium
                                      ?.copyWith(
                                        color: colors.secondaryText,
                                        height: 1.3,
                                      ),
                                ),
                              ],
                            ],
                          ),
                        ),
                      ],
                    ),
                  ),
                ),
              ),
            const _FacilityDetailSectionTitle(title: '시설정보'),
            _FacilityDetailInfoTable(rows: rows),
            Divider(height: 1, thickness: 1, color: colors.line),
            const SizedBox(height: 20),
            Padding(
              padding: const EdgeInsets.symmetric(
                horizontal: _facilityDetailHorizontalPadding,
              ),
              child: SizedBox(
                height: EasySubwayTouchTarget.primary,
                width: double.infinity,
                child: FilledButton.icon(
                  key: Key('facilityDetailReportButton-${facility.id}'),
                  onPressed: () {
                    Navigator.of(context).pop();
                    onReportTap();
                  },
                  style: FilledButton.styleFrom(
                    minimumSize: const Size.fromHeight(
                      EasySubwayTouchTarget.primary,
                    ),
                    shape: RoundedRectangleBorder(
                      borderRadius: BorderRadius.circular(
                        EasySubwayRadius.control,
                      ),
                    ),
                    textStyle: Theme.of(context).textTheme.labelLarge?.copyWith(
                      fontSize: 17,
                      fontWeight: EasySubwayFontWeight.emphasis,
                    ),
                  ),
                  icon: AppSvgIcon.tabler(
                    'alert-circle',
                    size: 18,
                    color: colors.onPrimary,
                  ),
                  label: const Text('시설 제보'),
                ),
              ),
            ),
            const SizedBox(height: 16),
            Padding(
              padding: const EdgeInsets.symmetric(
                horizontal: _facilityDetailHorizontalPadding,
              ),
              child: StationInfoBasisDisclosure(
                labels: [
                  facility.fieldValidationLabel,
                  facility.confidenceLabel,
                  facility.dataSourceLabel,
                ],
              ),
            ),
          ],
        ),
      ),
    );
  }
}

double _measureFacilityTitleHeight(
  BuildContext context,
  String title, {
  required double availableWidth,
}) {
  final theme = Theme.of(context);
  final baseStyle =
      theme.appBarTheme.titleTextStyle ??
      theme.textTheme.titleLarge ??
      const TextStyle(fontSize: 21, fontWeight: EasySubwayFontWeight.emphasis);
  final style = baseStyle.copyWith(
    fontSize: 21,
    fontWeight: EasySubwayFontWeight.emphasis,
    letterSpacing: -0.3,
  );
  final painter = TextPainter(
    text: TextSpan(text: title, style: style),
    textDirection: Directionality.of(context),
    textScaler: MediaQuery.textScalerOf(
      context,
    ).clamp(maxScaleFactor: _appBarMaxTitleTextScaleFactor),
    maxLines: null,
  )..layout(maxWidth: availableWidth);
  final height = painter.height;
  painter.dispose();
  return height;
}

Color _facilityStatusNoticeIconColor(
  FacilityStatusSeverity severity,
  EasySubwayPalette colors,
) {
  final colorsBySeverity = <FacilityStatusSeverity, Color>{
    FacilityStatusSeverity.blocked: colors.danger,
    FacilityStatusSeverity.caution: colors.warn,
    FacilityStatusSeverity.needsInfo: colors.info,
    FacilityStatusSeverity.normal: colors.good,
  };
  return colorsBySeverity[severity] ?? colors.good;
}

class _FacilityDetailSectionTitle extends StatelessWidget {
  const _FacilityDetailSectionTitle({required this.title});

  final String title;

  @override
  Widget build(BuildContext context) {
    return Padding(
      padding: const EdgeInsets.fromLTRB(
        _facilityDetailHorizontalPadding,
        20,
        _facilityDetailHorizontalPadding,
        8,
      ),
      child: Semantics(
        header: true,
        child: Text(
          title,
          style: Theme.of(context).textTheme.titleLarge?.copyWith(
            fontSize: 20,
            color: EasySubwayPalette.of(context).text,
            fontWeight: EasySubwayFontWeight.emphasis,
            height: 1.25,
          ),
        ),
      ),
    );
  }
}

class _FacilityDetailRowData {
  const _FacilityDetailRowData({
    this.assetPath,
    this.svgIconName,
    required this.label,
    required this.value,
  });

  final String? assetPath;
  final String? svgIconName;
  final String label;
  final String value;
}

class _FacilityDetailInfoTable extends StatelessWidget {
  const _FacilityDetailInfoTable({required this.rows});

  final List<_FacilityDetailRowData> rows;

  @override
  Widget build(BuildContext context) {
    final line = EasySubwayPalette.of(context).line;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        for (var index = 0; index < rows.length; index++) ...[
          _FacilityDetailInfoRow(data: rows[index]),
          if (index < rows.length - 1)
            Padding(
              padding: const EdgeInsets.symmetric(
                horizontal: _facilityDetailHorizontalPadding,
              ),
              child: Divider(height: 1, thickness: 1, color: line),
            ),
        ],
      ],
    );
  }
}

class _FacilityDetailInfoRow extends StatelessWidget {
  const _FacilityDetailInfoRow({required this.data});

  final _FacilityDetailRowData data;

  @override
  Widget build(BuildContext context) {
    final colors = EasySubwayPalette.of(context);
    final stacked = MediaQuery.textScalerOf(context).scale(14) > 20;
    final icon = data.assetPath != null
        ? AppSvgIcon(data.assetPath!, size: 22, color: colors.secondaryText)
        : AppSvgIcon.tabler(
            data.svgIconName!,
            size: 22,
            color: colors.secondaryText,
          );
    final label = Text(
      data.label,
      style: Theme.of(context).textTheme.bodyMedium?.copyWith(
        fontSize: 15,
        color: colors.secondaryText,
        height: 1.3,
      ),
    );
    final value = Text(
      keepWordsWholeIfSpaced(data.value),
      style: Theme.of(context).textTheme.bodyLarge?.copyWith(
        fontSize: 15,
        color: colors.text,
        height: 1.35,
      ),
    );
    return Padding(
      padding: const EdgeInsets.symmetric(
        horizontal: _facilityDetailHorizontalPadding,
        vertical: 15,
      ),
      child: stacked
          ? Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Row(
                  children: [
                    SizedBox(width: 24, height: 24, child: Center(child: icon)),
                    const SizedBox(width: 12),
                    Expanded(child: label),
                  ],
                ),
                const SizedBox(height: 4),
                Padding(padding: const EdgeInsets.only(left: 36), child: value),
              ],
            )
          : Row(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                SizedBox(width: 24, height: 24, child: Center(child: icon)),
                const SizedBox(width: 12),
                SizedBox(width: 104, child: label),
                const SizedBox(width: 12),
                Expanded(child: value),
              ],
            ),
    );
  }
}
