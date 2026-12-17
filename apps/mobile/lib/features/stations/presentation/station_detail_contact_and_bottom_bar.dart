part of 'station_detail_body.dart';

class _StationOfficeContactSection extends StatelessWidget {
  const _StationOfficeContactSection({required this.detail});

  final StationDetail detail;

  String _lineNameFor(StationContact contact) {
    final direct = contact.lineName.trim();
    if (direct.isNotEmpty) {
      return direct;
    }
    for (final line in detail.lines) {
      if (line.id == contact.lineId && line.name.trim().isNotEmpty) {
        return line.name.trim();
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
        Semantics(
          header: true,
          child: const Text(
            '역무실 전화',
            style: TextStyle(
              fontSize: 16,
              fontWeight: EasySubwayFontWeight.emphasis,
              color: EasySubwayAccessibleColors.text,
            ),
          ),
        ),
        const SizedBox(height: EasySubwaySpacing.sm),
        for (var index = 0; index < contacts.length; index++) ...[
          if (index > 0) const SizedBox(height: EasySubwaySpacing.sm),
          _StationOfficeContactButton(
            contact: contacts[index],
            lineName: showLineName ? _lineNameFor(contacts[index]) : '',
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
  });

  final StationContact contact;
  final String lineName;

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
            SnackBar(content: Text('전화 앱을 열 수 없어요. $phone 번호로 직접 연락해 주세요.')),
          );
      }
    }
  }

  @override
  Widget build(BuildContext context) {
    final hasLineName = lineName.isNotEmpty;
    final semanticLabel = hasLineName
        ? '$lineName, 역무실에 전화하기, ${contact.spokenPhone}'
        : '역무실에 전화하기, ${contact.spokenPhone}';
    void handleTap() => _callStationOffice(context);
    return Semantics(
      container: true,
      button: true,
      label: semanticLabel,
      onTap: handleTap,
      excludeSemantics: true,
      child: Material(
        color: EasySubwayAccessibleColors.surface,
        shape: RoundedRectangleBorder(
          borderRadius: BorderRadius.circular(EasySubwayRadius.control),
          side: const BorderSide(
            color: EasySubwayAccessibleColors.borderSubtle,
          ),
        ),
        child: InkWell(
          key: Key('stationOfficeCallButton-${contact.lineId}'),
          borderRadius: BorderRadius.circular(EasySubwayRadius.control),
          onTap: handleTap,
          child: ConstrainedBox(
            constraints: const BoxConstraints(minWidth: 48, minHeight: 48),
            child: Padding(
              padding: const EdgeInsets.symmetric(
                horizontal: EasySubwaySpacing.md,
                vertical: EasySubwaySpacing.sm,
              ),
              child: Align(
                alignment: Alignment.centerLeft,
                child: Wrap(
                  spacing: EasySubwaySpacing.sm,
                  runSpacing: EasySubwaySpacing.xs,
                  crossAxisAlignment: WrapCrossAlignment.center,
                  children: [
                    if (hasLineName)
                      Text(
                        lineName,
                        style: const TextStyle(
                          fontSize: 14,
                          fontWeight: EasySubwayFontWeight.regular,
                          color: EasySubwayAccessibleColors.secondaryText,
                        ),
                      ),
                    Text(
                      '역무실 전화 ${contact.phone}',
                      style: const TextStyle(
                        fontSize: 14,
                        fontWeight: EasySubwayFontWeight.emphasis,
                        color: EasySubwayAccessibleColors.primary,
                      ),
                    ),
                  ],
                ),
              ),
            ),
          ),
        ),
      ),
    );
  }
}

/// 상용 지하철 서비스와 같은 출구정보 래퍼 섹션.
class _StationExitInfoSection extends StatelessWidget {
  const _StationExitInfoSection({
    required this.station,
    required this.exits,
    required this.mapLauncher,
    this.mapPreviewBuilder,
  });

  final StationDetail station;
  final List<StationExitInfo> exits;
  final KakaoMapLauncher mapLauncher;
  final StationExitMapPreviewBuilder? mapPreviewBuilder;

  @override
  Widget build(BuildContext context) {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        const Text(
          '출구정보',
          style: TextStyle(
            fontSize: 20,
            fontWeight: EasySubwayFontWeight.emphasis,
            color: EasySubwayAccessibleColors.text,
            letterSpacing: -0.3,
          ),
        ),
        const SizedBox(height: 12),
        StationExitSection(
          key: ValueKey('stationExitSection-${station.id}'),
          station: station,
          exits: exits,
          mapLauncher: mapLauncher,
          mapPreviewBuilder: mapPreviewBuilder,
        ),
      ],
    );
  }
}

/// 상용 지하철 서비스와 같은 하단 고정 액션바 (Sticky Bottom Bar).
///
/// 하단 고정 액션바.
///
/// 반응형 버튼 배치는 `duobaseio/forui` (MIT) 버튼 그룹 패턴을 따라 기본 폭에서는
/// 한 줄(`[출발] [도착] [전체 시간표] [첫차·막차]`), 큰 글자나 좁은 폭에서는
/// 2x2 그리드(`1행: 출발·도착`, `2행: 전체 시간표·첫차·막차`)로 배치한다.
class _StationDetailStickyBottomBar extends StatelessWidget {
  const _StationDetailStickyBottomBar({
    required this.detail,
    required this.routeDraftController,
    required this.timetableRepository,
    required this.previousStation,
    required this.nextStation,
  });

  final StationDetail detail;
  final RouteDraftPort? routeDraftController;
  final StationTimetableRepository? timetableRepository;
  final StationDetailNeighbor? previousStation;
  final StationDetailNeighbor? nextStation;

  @override
  Widget build(BuildContext context) {
    final originButton = Material(
      color: EasySubwayAccessibleColors.surfaceBrandChrome,
      shape: RoundedRectangleBorder(
        borderRadius: BorderRadius.circular(EasySubwayRadius.control),
        side: const BorderSide(
          color: EasySubwayAccessibleColors.interactionSecondaryBorder,
          width: 1,
        ),
      ),
      child: InkWell(
        key: const Key('stationDetailSetOriginButton'),
        borderRadius: BorderRadius.circular(EasySubwayRadius.control),
        onTap: () {
          final station = RouteDraftStation(
            id: detail.id,
            nameKo: detail.nameKo,
          );
          routeDraftController?.setOrigin(station);
          if (routeDraftController?.draft.hasSameOriginDestination ?? false) {
            return;
          }
          ScaffoldMessenger.of(context).showSnackBar(
            SnackBar(content: Text('${station.displayName}을 출발역으로 설정했습니다')),
          );
        },
        child: Container(
          constraints: const BoxConstraints(minHeight: 48),
          padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 6),
          alignment: Alignment.center,
          child: const Row(
            mainAxisSize: MainAxisSize.min,
            children: [
              RouteRoleDot(color: EasySubwayRouteDotColors.origin),
              SizedBox(width: 5),
              Text(
                '출발',
                textAlign: TextAlign.center,
                style: TextStyle(
                  fontSize: 14,
                  fontWeight: EasySubwayFontWeight.emphasis,
                  color: EasySubwayAccessibleColors.contentPrimary,
                ),
              ),
            ],
          ),
        ),
      ),
    );

    final destinationButton = Material(
      color: EasySubwayAccessibleColors.surfaceBrandChrome,
      shape: RoundedRectangleBorder(
        borderRadius: BorderRadius.circular(EasySubwayRadius.control),
        side: const BorderSide(
          color: EasySubwayAccessibleColors.interactionSecondaryBorder,
          width: 1,
        ),
      ),
      child: InkWell(
        key: const Key('stationDetailSetDestinationButton'),
        borderRadius: BorderRadius.circular(EasySubwayRadius.control),
        onTap: () {
          final station = RouteDraftStation(
            id: detail.id,
            nameKo: detail.nameKo,
          );
          routeDraftController?.setDestination(station);
          if (routeDraftController?.draft.hasSameOriginDestination ?? false) {
            return;
          }
          ScaffoldMessenger.of(context).showSnackBar(
            SnackBar(content: Text('${station.displayName}을 도착역으로 설정했습니다')),
          );
        },
        child: Container(
          constraints: const BoxConstraints(minHeight: 48),
          padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 6),
          alignment: Alignment.center,
          child: const Row(
            mainAxisSize: MainAxisSize.min,
            children: [
              RouteRoleDot(color: EasySubwayRouteDotColors.destination),
              SizedBox(width: 5),
              Text(
                '도착',
                textAlign: TextAlign.center,
                style: TextStyle(
                  fontSize: 14,
                  fontWeight: EasySubwayFontWeight.emphasis,
                  color: EasySubwayAccessibleColors.contentPrimary,
                ),
              ),
            ],
          ),
        ),
      ),
    );

    final timetableButton = _StationBottomBarOutlinedButton(
      buttonKey: const Key('stationTimetableButton'),
      svgIconName: 'calendar',
      iconSize: 15,
      label: '전체 시간표',
      onTap: () => _openTimetable(context),
    );

    final firstLastButton = _StationBottomBarOutlinedButton(
      buttonKey: const Key('stationDetailBottomFirstLastButton'),
      svgIconName: 'train',
      iconSize: 15,
      label: '첫차·막차',
      onTap: () => _openTimetable(context, initialFilterFirstLast: true),
    );

    return ColoredBox(
      color: EasySubwayAccessibleColors.surface,
      child: Column(
        mainAxisSize: MainAxisSize.min,
        children: [
          const Divider(
            height: 1,
            thickness: 1,
            color: EasySubwayAccessibleColors.line,
          ),
          Padding(
            padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 8),
            child: SafeArea(
              top: false,
              child: LayoutBuilder(
                builder: (context, constraints) {
                  final useTwoRows =
                      MediaQuery.textScalerOf(context).scale(14) > 18 ||
                      constraints.maxWidth < 340;
                  if (useTwoRows) {
                    return Column(
                      mainAxisSize: MainAxisSize.min,
                      children: [
                        Row(
                          children: [
                            Expanded(child: originButton),
                            const SizedBox(width: EasySubwaySpacing.sm),
                            Expanded(child: destinationButton),
                          ],
                        ),
                        const SizedBox(height: EasySubwaySpacing.sm),
                        Row(
                          children: [
                            Expanded(child: timetableButton),
                            const SizedBox(width: EasySubwaySpacing.sm),
                            Expanded(child: firstLastButton),
                          ],
                        ),
                      ],
                    );
                  }
                  return Row(
                    children: [
                      Expanded(flex: 5, child: originButton),
                      const SizedBox(width: EasySubwaySpacing.sm),
                      Expanded(flex: 5, child: destinationButton),
                      const SizedBox(width: EasySubwaySpacing.sm),
                      Expanded(flex: 9, child: timetableButton),
                      const SizedBox(width: EasySubwaySpacing.sm),
                      Expanded(flex: 9, child: firstLastButton),
                    ],
                  );
                },
              ),
            ),
          ),
        ],
      ),
    );
  }

  void _openTimetable(
    BuildContext context, {
    bool initialFilterFirstLast = false,
  }) {
    unawaited(
      Navigator.of(context).push(
        MaterialPageRoute<void>(
          builder: (_) => StationTimetableScreen(
            stationId: detail.id,
            stationName: detail.nameKo,
            lines: detail.lines,
            repository: timetableRepository,
            previousStation: previousStation?.nameKo,
            nextStation: nextStation?.nameKo,
            initialFilterFirstLast: initialFilterFirstLast,
          ),
        ),
      ),
    );
  }
}

/// 하단 액션바의 흰색 아웃라인 버튼(아이콘 + 라벨).
///
/// 큰 글자에서 라벨이 버튼 폭을 넘으면 줄바꿈해 잘리지 않게 한다.
class _StationBottomBarOutlinedButton extends StatelessWidget {
  const _StationBottomBarOutlinedButton({
    required this.buttonKey,
    required this.svgIconName,
    required this.iconSize,
    required this.label,
    required this.onTap,
  });

  final Key buttonKey;
  final String svgIconName;
  final double iconSize;
  final String label;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    return Material(
      color: EasySubwayAccessibleColors.surface,
      shape: RoundedRectangleBorder(
        borderRadius: BorderRadius.circular(EasySubwayRadius.control),
        side: const BorderSide(color: EasySubwayAccessibleColors.line),
      ),
      child: InkWell(
        key: buttonKey,
        borderRadius: BorderRadius.circular(EasySubwayRadius.control),
        onTap: onTap,
        child: Container(
          constraints: const BoxConstraints(minHeight: 48),
          padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 6),
          alignment: Alignment.center,
          child: Wrap(
            alignment: WrapAlignment.center,
            crossAxisAlignment: WrapCrossAlignment.center,
            spacing: 4,
            runSpacing: 2,
            children: [
              AppSvgIcon.tabler(
                svgIconName,
                size: iconSize,
                color: EasySubwayAccessibleColors.text,
              ),
              Text(
                label,
                textAlign: TextAlign.center,
                style: const TextStyle(
                  fontSize: 13,
                  fontWeight: EasySubwayFontWeight.regular,
                  color: EasySubwayAccessibleColors.text,
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}
