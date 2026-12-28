part of 'station_detail_body.dart';

class _TagRule {
  const _TagRule(this.keywords, this.tag);

  final List<String> keywords;
  final _TagCode tag;

  bool matches(String text) => keywords.any(text.contains);
}

class _FacilityTagItem extends StatelessWidget {
  const _FacilityTagItem({
    required this.assetPath,
    required this.label,
    this.tag,
    this.announcement,
  });

  final String assetPath;
  final String label;
  final String? tag;
  final String? announcement;

  @override
  Widget build(BuildContext context) {
    final text = tag == null ? label : '$label $tag';
    // 상용 지하철 서비스처럼 `승강장 양쪽` 한 줄 글자로 쓴다. 값을 상자로 감싸지 않는다.
    return Semantics(
      key: Key('stationFacilityTagItem-$text'),
      container: true,
      label: announcement ?? text,
      excludeSemantics: true,
      child: ConstrainedBox(
        constraints: const BoxConstraints(minHeight: 35),
        child: Row(
          crossAxisAlignment: CrossAxisAlignment.center,
          children: [
            _FacilityIconSlot(
              assetPath: assetPath,
              color: EasySubwayPalette.of(context).secondaryText,
            ),
            const SizedBox(width: 12),
            Flexible(
              child: Text(
                keepWordsWholeIfSpaced(text),
                style: TextStyle(
                  fontSize: 15,
                  fontWeight: EasySubwayFontWeight.regular,
                  color: EasySubwayPalette.of(context).secondaryText,
                  height: 1.3,
                ),
              ),
            ),
          ],
        ),
      ),
    );
  }
}

class _FacilitySummaryItem extends StatelessWidget {
  const _FacilitySummaryItem({super.key, required this.entry});

  final _FacilityEntry entry;

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    final colors = EasySubwayPalette.of(context);
    final attention = entry.attentionFacility;
    final severity = entry.primary.statusPresentationOf(l10n).severity;
    Color? attentionColor;
    if (attention != null) {
      attentionColor = severity == FacilityStatusSeverity.blocked
          ? colors.danger
          : colors.warn;
    }
    final content = ConstrainedBox(
      constraints: const BoxConstraints(minHeight: 34),
      child: Row(
        crossAxisAlignment: attention == null
            ? CrossAxisAlignment.center
            : CrossAxisAlignment.start,
        children: [
          Padding(
            padding: EdgeInsets.only(top: attention == null ? 0 : 2),
            child: _FacilityIconSlot(
              assetPath: entry.kind.assetPath,
              color: attentionColor ?? colors.secondaryText,
            ),
          ),
          const SizedBox(width: 12),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              mainAxisSize: MainAxisSize.min,
              children: [
                Text(
                  keepWordsWholeIfSpaced(entry.label),
                  style: TextStyle(
                    fontSize: 15,
                    fontWeight: EasySubwayFontWeight.regular,
                    color: attentionColor ?? colors.secondaryText,
                    height: 1.3,
                  ),
                ),
                if (attention != null) ...[
                  const SizedBox(height: 2),
                  Text(
                    keepWordsWholeIfSpaced(attention.statusTitleOf(l10n)),
                    style: TextStyle(
                      fontSize: 11,
                      fontWeight: EasySubwayFontWeight.emphasis,
                      color: attentionColor,
                      height: 1.25,
                    ),
                  ),
                ],
              ],
            ),
          ),
        ],
      ),
    );
    final labelParts = [
      entry.label,
      if (attention != null) attention.statusTitleOf(l10n),
    ];
    return Semantics(
      container: true,
      label: labelParts.join(', '),
      excludeSemantics: true,
      child: content,
    );
  }
}

class _FacilitySummaryGrid extends StatelessWidget {
  const _FacilitySummaryGrid({required this.entries});

  final List<_FacilityEntry> entries;

  @override
  Widget build(BuildContext context) {
    final stackSingleColumn = MediaQuery.textScalerOf(context).scale(14) > 20;
    Widget item(_FacilityEntry entry) => _FacilitySummaryItem(
      key: Key('stationFacilitySummaryItem-${entry.label}'),
      entry: entry,
    );
    if (stackSingleColumn) {
      return Column(
        key: const Key('stationFacilitySummary'),
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [for (final entry in entries) item(entry)],
      );
    }
    return Column(
      key: const Key('stationFacilitySummary'),
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        for (var index = 0; index < entries.length; index += 2)
          Row(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Expanded(child: item(entries[index])),
              const SizedBox(width: 8),
              Expanded(
                child: index + 1 < entries.length
                    ? item(entries[index + 1])
                    : const SizedBox.shrink(),
              ),
            ],
          ),
      ],
    );
  }
}

/// 시설정보 태그를 2열로 놓는다. 큰 글씨 배율에서는 한 칸씩 놓는다.
class _FacilityTagGrid extends StatelessWidget {
  const _FacilityTagGrid({required this.items});

  final List<Widget> items;

  @override
  Widget build(BuildContext context) {
    final stackSingleColumn = MediaQuery.textScalerOf(context).scale(14) > 20;
    if (stackSingleColumn) {
      return Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          for (var index = 0; index < items.length; index++) ...[
            if (index > 0) const SizedBox(height: 4),
            items[index],
          ],
        ],
      );
    }
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        for (var index = 0; index < items.length; index += 2)
          Row(
            children: [
              Expanded(child: items[index]),
              const SizedBox(width: 8),
              Expanded(
                child: index + 1 < items.length
                    ? items[index + 1]
                    : const SizedBox.shrink(),
              ),
            ],
          ),
      ],
    );
  }
}

enum _TagCode {
  doorLeft,
  doorRight,
  bothSides,
  platformCenter,
  platformOneSide,
  platformDoubleTrack,
  crossConnected,
  crossBlocked,
  toiletInside,
  toiletOutside,
  toiletBoth,
}

enum _FacilityLabel {
  customerInfoCenter,
  elevator,
  transferParking,
  bicycleStorage,
  wheelchairLift,
  meetingPoint,
  cultureSpace,
  documentKiosk,
  accessibleToilet,
  nursingFacility,
  wheelchairCharging,
}

String _tagLabel(AppLocalizations l10n, _TagCode code) {
  return switch (code) {
    _TagCode.doorLeft => l10n.stationTagSideLeft,
    _TagCode.doorRight => l10n.stationTagSideRight,
    _TagCode.bothSides => l10n.stationTagBothSides,
    _TagCode.platformCenter => l10n.stationTagPlatformCenter,
    _TagCode.platformOneSide => l10n.stationTagPlatformOneSide,
    _TagCode.platformDoubleTrack => l10n.stationTagPlatformDoubleTrack,
    _TagCode.crossConnected => l10n.stationTagCrossConnected,
    _TagCode.crossBlocked => l10n.stationTagCrossBlocked,
    _TagCode.toiletInside => l10n.stationTagToiletInside,
    _TagCode.toiletOutside => l10n.stationTagToiletOutside,
    _TagCode.toiletBoth => l10n.stationTagToiletBoth,
  };
}

String _facilityLabelOf(AppLocalizations l10n, _FacilityLabel label) {
  return switch (label) {
    _FacilityLabel.customerInfoCenter => l10n.facilityLabelCustomerInfoCenter,
    _FacilityLabel.elevator => l10n.facilityNameElevator,
    _FacilityLabel.transferParking => l10n.facilityLabelTransferParking,
    _FacilityLabel.bicycleStorage => l10n.facilityLabelBicycleStorage,
    _FacilityLabel.wheelchairLift => l10n.facilityNameWheelchairLift,
    _FacilityLabel.meetingPoint => l10n.facilityLabelMeetingPoint,
    _FacilityLabel.cultureSpace => l10n.facilityLabelCultureSpace,
    _FacilityLabel.documentKiosk => l10n.facilityLabelDocumentKiosk,
    _FacilityLabel.accessibleToilet => l10n.facilityTypeAccessibleToilet,
    _FacilityLabel.nursingFacility => l10n.facilityLabelNursingFacility,
    _FacilityLabel.wheelchairCharging => l10n.facilityLabelWheelchairCharging,
  };
}
