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
        child: Padding(
          padding: const EdgeInsets.symmetric(vertical: 4),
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
                    fontSize: EasySubwayTypography.body,
                    fontWeight: EasySubwayFontWeight.regular,
                    color: EasySubwayPalette.of(context).secondaryText,
                    height: 1.3,
                  ),
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}

/// 설치 시설 쉼표 나열 목록.
///
/// 정상·미확인 시설은 이름만 쓰고, 고장·점검 중·폐쇄·제보됨처럼 주의가
/// 필요한 시설만 이름 뒤에 상태 문구를 붙인다. 어절 보호를 유지해 좁은 폭이나
/// 큰 글씨에서도 어절 중간에서 줄바꿈되지 않게 한다.
class _FacilitySummaryList extends StatelessWidget {
  const _FacilitySummaryList({required this.entries});

  final List<_FacilityEntry> entries;

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    final colors = EasySubwayPalette.of(context);
    final baseStyle = TextStyle(
      fontSize: EasySubwayTypography.bodySmall,
      fontWeight: EasySubwayFontWeight.regular,
      color: colors.secondaryText,
      height: 1.55,
    );

    final plainParts = <String>[];
    final items = <({String label, String? status, Color? statusColor})>[];
    for (final entry in entries) {
      final attention = entry.attentionFacility;
      if (attention == null) {
        plainParts.add(entry.label);
        items.add((label: entry.label, status: null, statusColor: null));
        continue;
      }
      final presentation = attention.statusPresentationOf(l10n);
      final statusTitle = presentation.statusTitle;
      final statusColor =
          presentation.severity == FacilityStatusSeverity.blocked
          ? colors.danger
          : colors.warn;
      plainParts.add('${entry.label} $statusTitle');
      items.add((
        label: entry.label,
        status: statusTitle,
        statusColor: statusColor,
      ));
    }

    final plainSummary = plainParts.join(', ');
    final protectWords = plainSummary.contains(' ');
    String formatText(String value) =>
        protectWords ? keepWordsWhole(value) : value;

    final spans = <InlineSpan>[];
    for (var index = 0; index < items.length; index++) {
      final item = items[index];
      if (index > 0) {
        spans.add(TextSpan(text: protectWords ? '\u2060, ' : ', '));
      }
      spans.add(TextSpan(text: formatText(item.label)));
      if (item.status != null) {
        spans.add(const TextSpan(text: ' '));
        spans.add(
          TextSpan(
            text: formatText(item.status!),
            style: TextStyle(
              fontWeight: EasySubwayFontWeight.emphasis,
              color: item.statusColor,
            ),
          ),
        );
      }
    }

    return Semantics(
      container: true,
      label: plainSummary,
      excludeSemantics: true,
      child: Text.rich(
        TextSpan(style: baseStyle, children: spans),
        key: const Key('stationFacilitySummary'),
      ),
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
  elevator,
  transferParking,
  bicycleStorage,
  documentKiosk,
  customerInfoCenter,
  wheelchair,
  touristCenter,
  trainOffice,
  meetingPoint,
  cultureSpace,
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
    _FacilityLabel.elevator => l10n.facilityNameElevator,
    _FacilityLabel.transferParking => l10n.facilityLabelTransferParking,
    _FacilityLabel.bicycleStorage => l10n.facilityLabelBicycleStorage,
    _FacilityLabel.documentKiosk => l10n.facilityLabelDocumentKiosk,
    _FacilityLabel.customerInfoCenter => l10n.facilityLabelCustomerInfoCenter,
    _FacilityLabel.wheelchair => l10n.facilityLabelWheelchair,
    _FacilityLabel.touristCenter => l10n.facilityLabelTouristCenter,
    _FacilityLabel.trainOffice => l10n.facilityLabelTrainOffice,
    _FacilityLabel.meetingPoint => l10n.facilityLabelMeetingPoint,
    _FacilityLabel.cultureSpace => l10n.facilityLabelCultureSpace,
  };
}
