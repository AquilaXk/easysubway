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
                text,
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
  const _FacilitySummaryItem({
    super.key,
    required this.entry,
    required this.onTap,
  });

  final _FacilityEntry entry;
  final VoidCallback onTap;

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
      constraints: const BoxConstraints(
        minHeight: EasySubwayTouchTarget.iconOnly,
      ),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.center,
        children: [
          _FacilityIconSlot(
            assetPath: entry.kind.assetPath,
            color: attentionColor ?? colors.secondaryText,
          ),
          const SizedBox(width: 10),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              mainAxisSize: MainAxisSize.min,
              children: [
                Text(
                  entry.label,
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
                    attention.statusTitleOf(l10n),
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
          AppSvgIcon.tabler(
            'chevron-right',
            size: 15,
            color: colors.disclosure,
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
      button: true,
      label: labelParts.join(', '),
      hint: l10n.stationFacilityDetailOpenHint,
      onTap: onTap,
      excludeSemantics: true,
      child: InkWell(
        onTap: onTap,
        borderRadius: const BorderRadius.all(
          Radius.circular(EasySubwayRadius.control),
        ),
        child: content,
      ),
    );
  }
}

class _FacilitySummaryGrid extends StatelessWidget {
  const _FacilitySummaryGrid({
    required this.entries,
    required this.onSelectEntry,
  });

  final List<_FacilityEntry> entries;
  final ValueChanged<_FacilityEntry> onSelectEntry;

  @override
  Widget build(BuildContext context) {
    final stackSingleColumn = MediaQuery.textScalerOf(context).scale(14) > 20;
    Widget item(_FacilityEntry entry) => _FacilitySummaryItem(
      key: Key('stationFacilitySummaryItem-${entry.label}'),
      entry: entry,
      onTap: () => onSelectEntry(entry),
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
  escalator,
  transferParking,
  bicycleStorage,
  wheelchairLift,
  ramp,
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
    _FacilityLabel.escalator => l10n.facilityNameEscalator,
    _FacilityLabel.transferParking => l10n.facilityLabelTransferParking,
    _FacilityLabel.bicycleStorage => l10n.facilityLabelBicycleStorage,
    _FacilityLabel.wheelchairLift => l10n.facilityNameWheelchairLift,
    _FacilityLabel.ramp => l10n.facilityTypeRamp,
    _FacilityLabel.meetingPoint => l10n.facilityLabelMeetingPoint,
    _FacilityLabel.cultureSpace => l10n.facilityLabelCultureSpace,
    _FacilityLabel.documentKiosk => l10n.facilityLabelDocumentKiosk,
    _FacilityLabel.accessibleToilet => l10n.facilityTypeAccessibleToilet,
    _FacilityLabel.nursingFacility => l10n.facilityLabelNursingFacility,
    _FacilityLabel.wheelchairCharging => l10n.facilityLabelWheelchairCharging,
  };
}

Future<void> _showStationFacilityDetailSheet({
  required BuildContext context,
  required StationDetail station,
  required _FacilityEntry entry,
  required List<StationExitInfo> exits,
  required FavoriteFacilityRepository? favoriteFacilityRepository,
  required Future<void> Function(FacilityReportTarget target)
  onOpenFacilityReport,
}) {
  return showModalBottomSheet<void>(
    context: context,
    isScrollControlled: true,
    useSafeArea: true,
    backgroundColor: EasySubwayPalette.of(context).surface,
    shape: const RoundedRectangleBorder(
      borderRadius: BorderRadius.vertical(
        top: Radius.circular(EasySubwayRadius.sheet),
      ),
    ),
    builder: (_) => _StationFacilityDetailSheet(
      station: station,
      entry: entry,
      exits: exits,
      favoriteFacilityRepository: favoriteFacilityRepository,
      onOpenFacilityReport: onOpenFacilityReport,
    ),
  );
}

class _StationFacilityDetailSheet extends StatefulWidget {
  const _StationFacilityDetailSheet({
    required this.station,
    required this.entry,
    required this.exits,
    required this.favoriteFacilityRepository,
    required this.onOpenFacilityReport,
  });

  final StationDetail station;
  final _FacilityEntry entry;
  final List<StationExitInfo> exits;
  final FavoriteFacilityRepository? favoriteFacilityRepository;
  final Future<void> Function(FacilityReportTarget target) onOpenFacilityReport;

  @override
  State<_StationFacilityDetailSheet> createState() =>
      _StationFacilityDetailSheetState();
}

class _StationFacilityDetailSheetState
    extends State<_StationFacilityDetailSheet> {
  final Set<String> _favoriteIds = <String>{};
  final Set<String> _busyIds = <String>{};

  @override
  void initState() {
    super.initState();
    unawaited(_loadFavorites());
  }

  Future<void> _loadFavorites() async {
    final repository = widget.favoriteFacilityRepository;
    if (repository == null) {
      return;
    }
    try {
      final favorites = await repository.listFavoriteFacilities();
      if (!mounted) {
        return;
      }
      setState(() {
        _favoriteIds
          ..clear()
          ..addAll(favorites.map((item) => item.facilityId));
      });
    } catch (error, stackTrace) {
      reportMobileError(
        error,
        stackTrace,
        context: '역 상세 시설 즐겨찾기 목록 로드 중 예외가 발생했습니다.',
      );
    }
  }

  Future<void> _toggleFavorite(StationFacilityInfo facility) async {
    final repository = widget.favoriteFacilityRepository;
    if (repository == null || _busyIds.contains(facility.id)) {
      return;
    }
    final wasFavorite = _favoriteIds.contains(facility.id);
    setState(() => _busyIds.add(facility.id));
    final l10n = context.l10n;
    try {
      if (wasFavorite) {
        await repository.removeFavoriteFacility(facility.id);
      } else {
        await repository.saveFavoriteFacility(facility.id);
      }
      if (!mounted) {
        return;
      }
      setState(() {
        if (wasFavorite) {
          _favoriteIds.remove(facility.id);
        } else {
          _favoriteIds.add(facility.id);
        }
      });
      ScaffoldMessenger.maybeOf(context)
        ?..hideCurrentSnackBar()
        ..showSnackBar(
          SnackBar(
            content: Text(
              wasFavorite
                  ? l10n.stationFacilityFavoriteRemoved
                  : l10n.stationFacilityFavoriteAdded,
            ),
          ),
        );
    } catch (error, stackTrace) {
      reportMobileError(
        error,
        stackTrace,
        context: '역 상세 시설 즐겨찾기 변경 중 예외가 발생했습니다.',
      );
      if (!mounted) {
        return;
      }
      ScaffoldMessenger.maybeOf(context)
        ?..hideCurrentSnackBar()
        ..showSnackBar(
          SnackBar(content: Text(l10n.favoriteFacilityChangeFailed)),
        );
    } finally {
      if (mounted) {
        setState(() => _busyIds.remove(facility.id));
      }
    }
  }

  StationExitInfo? _exitFor(StationFacilityInfo facility) {
    final exitId = facility.exitId.trim();
    if (exitId.isEmpty) {
      return null;
    }
    for (final exit in widget.exits) {
      if (exit.id == exitId) {
        return exit;
      }
    }
    return null;
  }

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    final colors = EasySubwayPalette.of(context);
    final canFavorite = widget.favoriteFacilityRepository != null;
    return SafeArea(
      child: ConstrainedBox(
        constraints: BoxConstraints(
          maxHeight: MediaQuery.sizeOf(context).height * 0.78,
        ),
        child: Column(
          key: const Key('stationFacilityDetailSheet'),
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Padding(
              padding: const EdgeInsets.fromLTRB(
                EasySubwaySpacing.lg,
                EasySubwaySpacing.sm,
                EasySubwaySpacing.xs,
                EasySubwaySpacing.sm,
              ),
              child: Row(
                children: [
                  Expanded(
                    child: Semantics(
                      header: true,
                      child: Text(
                        widget.entry.label,
                        style: TextStyle(
                          fontSize: 18,
                          fontWeight: EasySubwayFontWeight.emphasis,
                          color: colors.ink,
                        ),
                      ),
                    ),
                  ),
                  IconButton(
                    key: const Key('stationFacilityDetailCloseButton'),
                    tooltip: l10n.commonClose,
                    style: IconButton.styleFrom(
                      minimumSize: const Size.square(
                        EasySubwayTouchTarget.iconOnly,
                      ),
                    ),
                    onPressed: () => Navigator.of(context).pop(),
                    icon: AppSvgIcon.tabler(
                      'x',
                      size: 20,
                      color: colors.secondaryText,
                    ),
                  ),
                ],
              ),
            ),
            Divider(height: 1, thickness: 1, color: colors.line),
            Flexible(
              child: ListView.separated(
                shrinkWrap: true,
                padding: const EdgeInsets.all(EasySubwaySpacing.lg),
                itemCount: widget.entry.facilities.length,
                separatorBuilder: (_, _) =>
                    const SizedBox(height: EasySubwaySpacing.md),
                itemBuilder: (context, index) {
                  final facility = widget.entry.facilities[index];
                  final connectedExit = _exitFor(facility);
                  final floor = facility.detailFloorLabel;
                  final location = facility.detailLocationLabelOf(l10n);
                  final statusPresentation = facility.statusPresentationOf(
                    l10n,
                  );
                  final statusColor = switch (statusPresentation.severity) {
                    FacilityStatusSeverity.blocked => colors.danger,
                    FacilityStatusSeverity.caution => colors.warn,
                    FacilityStatusSeverity.needsInfo => colors.info,
                    FacilityStatusSeverity.normal => colors.good,
                  };
                  final isFavorite = _favoriteIds.contains(facility.id);
                  final isBusy = _busyIds.contains(facility.id);
                  return DecoratedBox(
                    key: Key('stationFacilityDetailCard-${facility.id}'),
                    decoration: ShapeDecoration(
                      color: colors.surface,
                      shape: RoundedRectangleBorder(
                        borderRadius: const BorderRadius.all(
                          Radius.circular(EasySubwayRadius.card),
                        ),
                        side: BorderSide(color: colors.line),
                      ),
                    ),
                    child: Padding(
                      padding: const EdgeInsets.all(EasySubwaySpacing.md),
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.stretch,
                        children: [
                          Text(
                            facility.displayNameOf(l10n),
                            style: TextStyle(
                              fontSize: 16,
                              fontWeight: EasySubwayFontWeight.emphasis,
                              color: colors.ink,
                            ),
                          ),
                          const SizedBox(height: EasySubwaySpacing.sm),
                          if (facility.hasExplicitStatus)
                            _FacilityDetailMetaRow(
                              label: l10n.stationFacilityDetailStatusLabel,
                              value: facility.statusTitleOf(l10n),
                              valueColor: statusColor,
                            ),
                          if (floor.isNotEmpty)
                            _FacilityDetailMetaRow(
                              label: l10n.stationFacilityDetailFloorLabel,
                              value: floor,
                            ),
                          if (connectedExit != null)
                            _FacilityDetailMetaRow(
                              label: l10n.stationFacilityDetailExitLabel,
                              value: connectedExit.displayNameOf(l10n),
                            ),
                          if (location.isNotEmpty)
                            Padding(
                              padding: const EdgeInsets.only(
                                top: EasySubwaySpacing.xs,
                              ),
                              child: Text(
                                location,
                                style: TextStyle(
                                  fontSize: 14,
                                  color: colors.secondaryText,
                                  height: 1.4,
                                ),
                              ),
                            ),
                          const SizedBox(height: EasySubwaySpacing.md),
                          Wrap(
                            spacing: EasySubwaySpacing.sm,
                            runSpacing: EasySubwaySpacing.sm,
                            children: [
                              if (canFavorite)
                                OutlinedButton.icon(
                                  key: Key(
                                    'stationFacilityFavoriteButton-${facility.id}',
                                  ),
                                  style: OutlinedButton.styleFrom(
                                    minimumSize: const Size(
                                      EasySubwayTouchTarget.iconOnly,
                                      EasySubwayTouchTarget.iconOnly,
                                    ),
                                    foregroundColor: colors.ink,
                                    side: BorderSide(color: colors.line),
                                  ),
                                  onPressed: isBusy
                                      ? null
                                      : () => unawaited(
                                          _toggleFavorite(facility),
                                        ),
                                  icon: AppSvgIcon.tabler(
                                    isFavorite ? 'star-filled' : 'star',
                                    size: 18,
                                    color: isFavorite
                                        ? colors.primary
                                        : colors.secondaryText,
                                  ),
                                  label: Text(
                                    isFavorite
                                        ? l10n.stationFacilityFavoriteRemove
                                        : l10n.stationFacilityFavoriteAdd,
                                  ),
                                ),
                              FilledButton.icon(
                                key: Key(
                                  'stationFacilityReportButton-${facility.id}',
                                ),
                                style: FilledButton.styleFrom(
                                  minimumSize: const Size(
                                    EasySubwayTouchTarget.iconOnly,
                                    EasySubwayTouchTarget.iconOnly,
                                  ),
                                  backgroundColor: colors.primary,
                                  foregroundColor: colors.onPrimary,
                                ),
                                onPressed: () {
                                  final target =
                                      FacilityReportTarget.fromStationFacility(
                                        station: widget.station,
                                        facility: facility,
                                        l10n: l10n,
                                      );
                                  Navigator.of(context).pop();
                                  unawaited(
                                    widget.onOpenFacilityReport(target),
                                  );
                                },
                                icon: AppSvgIcon.tabler(
                                  'flag',
                                  size: 18,
                                  color: colors.onPrimary,
                                ),
                                label: Text(
                                  l10n.stationFacilityDetailReportButton,
                                ),
                              ),
                            ],
                          ),
                        ],
                      ),
                    ),
                  );
                },
              ),
            ),
          ],
        ),
      ),
    );
  }
}

class _FacilityDetailMetaRow extends StatelessWidget {
  const _FacilityDetailMetaRow({
    required this.label,
    required this.value,
    this.valueColor,
  });

  final String label;
  final String value;
  final Color? valueColor;

  @override
  Widget build(BuildContext context) {
    final colors = EasySubwayPalette.of(context);
    return Padding(
      padding: const EdgeInsets.only(bottom: EasySubwaySpacing.xs),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          SizedBox(
            width: 84,
            child: Text(
              label,
              style: TextStyle(fontSize: 13, color: colors.secondaryText),
            ),
          ),
          Expanded(
            child: Text(
              value,
              style: TextStyle(
                fontSize: 14,
                fontWeight: EasySubwayFontWeight.emphasis,
                color: valueColor ?? colors.ink,
              ),
            ),
          ),
        ],
      ),
    );
  }
}
