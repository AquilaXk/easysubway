part of 'station_detail_body.dart';

double _contactLabelWidth(BuildContext context, TextStyle style) {
  final painter = TextPainter(
    text: TextSpan(text: context.l10n.stationContactPhoneLabel, style: style),
    textDirection: Directionality.of(context),
    textScaler: MediaQuery.textScalerOf(context),
    maxLines: 1,
  )..layout();
  final width = painter.width <= 64 ? 64.0 : painter.width + 8;
  painter.dispose();
  return width;
}

class _StationOfficeContactSection extends StatelessWidget {
  const _StationOfficeContactSection({required this.detail});

  final StationDetail detail;

  String _lineNameFor(BuildContext context, StationContact contact) {
    final direct = contact.lineDisplayNameOf(context.l10n).trim();
    if (direct.isNotEmpty) {
      return direct;
    }
    for (final line in detail.lines) {
      if (line.id == contact.lineId && line.name.trim().isNotEmpty) {
        return line.displayNameOf(context.l10n).trim();
      }
    }
    return '';
  }

  @override
  Widget build(BuildContext context) {
    final contacts = detail.contacts;
    final showLineName = contacts.length > 1 || detail.lines.length > 1;
    return Column(
      key: const Key('stationOfficeContactSection'),
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        _StationDetailSectionTitle(title: context.l10n.stationContactTitle),
        const SizedBox(height: 10),
        for (var index = 0; index < contacts.length; index++) ...[
          if (index > 0) const SizedBox(height: EasySubwaySpacing.xs),
          _StationOfficeContactButton(
            contact: contacts[index],
            lineName: showLineName
                ? _lineNameFor(context, contacts[index])
                : '',
            showLabel: index == 0,
          ),
        ],
      ],
    );
  }
}

class _StationOfficeContactButton extends StatelessWidget {
  const _StationOfficeContactButton({
    required this.contact,
    required this.lineName,
    required this.showLabel,
  });

  final StationContact contact;
  final String lineName;
  final bool showLabel;

  Future<void> _callStationOffice(BuildContext context) async {
    final phone = contact.phone.trim();
    try {
      final opened = await launchUrl(Uri(scheme: 'tel', path: phone));
      if (!opened) {
        throw StateError('station office call launch failed');
      }
    } catch (error, stackTrace) {
      reportMobileError(
        error,
        stackTrace,
        context: '역무실 전화 연결 실행 중 예외가 발생했습니다.',
      );
      if (context.mounted) {
        ScaffoldMessenger.maybeOf(context)
          ?..hideCurrentSnackBar()
          ..showSnackBar(
            SnackBar(
              content: Text(context.l10n.stationContactCallFailed(phone)),
            ),
          );
      }
    }
  }

  @override
  Widget build(BuildContext context) {
    final hasLineName = lineName.isNotEmpty;
    final labelStyle = const TextStyle(
      fontSize: EasySubwayTypography.body,
      fontWeight: EasySubwayFontWeight.regular,
      color: EasySubwayAccessibleColors.secondaryText,
    );
    final l10n = context.l10n;
    final labelWidth = _contactLabelWidth(context, labelStyle);
    final semanticLabel = hasLineName
        ? l10n.stationContactCallWithLineSemantics(
            lineName,
            contact.spokenPhone,
          )
        : l10n.stationContactCallSemantics(contact.spokenPhone);
    void handleTap() => _callStationOffice(context);
    return Semantics(
      container: true,
      button: true,
      label: semanticLabel,
      onTap: handleTap,
      excludeSemantics: true,
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          SizedBox(
            width: labelWidth,
            child: showLabel
                ? Padding(
                    padding: const EdgeInsets.only(top: 12),
                    child: Text(
                      l10n.stationContactPhoneLabel,
                      maxLines: 1,
                      softWrap: false,
                      overflow: TextOverflow.visible,
                      style: TextStyle(
                        fontSize: EasySubwayTypography.body,
                        fontWeight: EasySubwayFontWeight.regular,
                        color: EasySubwayPalette.of(context).secondaryText,
                      ),
                    ),
                  )
                : null,
          ),
          Expanded(
            child: InkWell(
              key: Key('stationOfficeCallButton-${contact.lineId}'),
              borderRadius: BorderRadius.zero,
              onTap: handleTap,
              child: ConstrainedBox(
                constraints: const BoxConstraints(minWidth: 48, minHeight: 48),
                child: Align(
                  alignment: Alignment.centerLeft,
                  child: Wrap(
                    spacing: EasySubwaySpacing.sm,
                    runSpacing: EasySubwaySpacing.xs,
                    crossAxisAlignment: WrapCrossAlignment.center,
                    children: [
                      Text(
                        contact.phone,
                        style: TextStyle(
                          fontSize: EasySubwayTypography.body,
                          fontWeight: EasySubwayFontWeight.regular,
                          color: EasySubwayPalette.of(context).primary,
                          decoration: TextDecoration.underline,
                          decorationColor: EasySubwayPalette.of(
                            context,
                          ).primary,
                        ),
                      ),
                      if (hasLineName)
                        Text(
                          lineName,
                          style: TextStyle(
                            fontSize: EasySubwayTypography.body,
                            fontWeight: EasySubwayFontWeight.regular,
                            color: EasySubwayPalette.of(context).secondaryText,
                          ),
                        ),
                    ],
                  ),
                ),
              ),
            ),
          ),
        ],
      ),
    );
  }
}

/// 출구정보 래퍼 섹션.
class _StationExitInfoSection extends StatelessWidget {
  const _StationExitInfoSection({
    required this.station,
    required this.exits,
    required this.facilities,
    required this.mapLauncher,
    this.mapPreviewBuilder,
  });

  final StationDetail station;
  final List<StationExitInfo> exits;
  final List<StationFacilityInfo> facilities;
  final KakaoMapLauncher mapLauncher;
  final StationExitMapPreviewBuilder? mapPreviewBuilder;

  @override
  Widget build(BuildContext context) {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        _StationDetailSectionTitle(title: context.l10n.stationInfoExitTitle),
        const SizedBox(height: 12),
        StationExitSection(
          key: ValueKey('stationExitSection-${station.id}'),
          station: station,
          exits: exits,
          facilities: facilities,
          mapLauncher: mapLauncher,
          mapPreviewBuilder: mapPreviewBuilder,
        ),
      ],
    );
  }
}
