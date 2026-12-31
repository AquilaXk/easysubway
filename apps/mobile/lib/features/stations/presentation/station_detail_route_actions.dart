import 'dart:async';

import 'package:flutter/material.dart';

import '../../../accessible_design.dart';
import '../../../core/l10n/l10n.dart';
import '../../../core/ui/app_svg_icon.dart';
import '../../../design_tokens.dart';
import '../../route_draft/domain/route_draft.dart';
import '../application/station_detail_controller.dart';
import '../domain/station_models.dart';
import '../domain/station_repositories.dart';
import 'station_timetable_screen.dart';

/// 역 상세 액션 줄. 참조 앱처럼 얇은 테두리 박스 안 1행 4칸
/// (`출발 | 도착 | 시간표 | ☆`)으로 두고 칸 사이에 구분선을 둔다.
/// 저장은 별 아이콘만 보이고 스크린리더 라벨은 유지한다.
class StationDetailRouteActions extends StatelessWidget {
  const StationDetailRouteActions({
    required this.detail,
    required this.routeDraftController,
    required this.favoriteController,
    this.timetableRepository,
    this.previousStationName,
    this.nextStationName,
    this.previousStationRawName,
    this.nextStationRawName,
    this.selectedLineId,
    super.key,
  });

  final StationDetail detail;
  final RouteDraftPort? routeDraftController;
  final StationFavoriteToggleController? favoriteController;
  final StationTimetableRepository? timetableRepository;
  final String? previousStationName;
  final String? nextStationName;

  /// 시간표 방면 문자열과 대조할 한국어 인접역명.
  final String? previousStationRawName;
  final String? nextStationRawName;
  final String? selectedLineId;

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    final colors = EasySubwayPalette.of(context);
    final favorite = favoriteController;
    final cells = <Widget>[
      _StationActionCell(
        buttonKey: const Key('stationDetailSetOriginButton'),
        semanticsLabel: l10n.networkMapRoleSetOriginVerb,
        backgroundColor: colors.interactionSecondarySurface,
        foregroundColor: colors.accent,
        onTap: () => _setOrigin(context),
        child: _StationActionLabel(
          l10n.networkMapRouteSlotOrigin,
          color: colors.accent,
        ),
      ),
      _StationActionCell(
        buttonKey: const Key('stationDetailSetDestinationButton'),
        semanticsLabel: l10n.networkMapRoleSetDestinationVerb,
        backgroundColor: colors.accent,
        foregroundColor: colors.onPrimary,
        onTap: () => _setDestination(context),
        child: _StationActionLabel(
          l10n.networkMapRouteSlotDestination,
          color: colors.onPrimary,
        ),
      ),
      _StationActionCell(
        buttonKey: const Key('stationTimetableButton'),
        semanticsLabel: l10n.stationActionTimetableSemantics,
        backgroundColor: colors.surface,
        foregroundColor: colors.ink,
        onTap: () => _openTimetable(context),
        child: _StationActionLabel(
          l10n.stationActionTimetableLabel,
          color: colors.ink,
        ),
      ),
      if (favorite != null)
        _StationFavoriteCell(detail: detail, controller: favorite),
    ];

    return Material(
      key: const Key('stationDetailActionRow'),
      color: colors.surface,
      shape: RoundedRectangleBorder(
        borderRadius: BorderRadius.circular(EasySubwayRadius.control),
        side: BorderSide(color: colors.line),
      ),
      clipBehavior: Clip.antiAlias,
      child: IntrinsicHeight(
        child: Row(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            for (var i = 0; i < cells.length; i++) ...[
              if (i > 0)
                VerticalDivider(width: 1, thickness: 1, color: colors.line),
              Expanded(child: cells[i]),
            ],
          ],
        ),
      ),
    );
  }

  RouteDraftStation _draftStation() => RouteDraftStation(
    id: detail.id,
    nameKo: detail.nameKo,
    nameEn: detail.nameEn,
    nameJa: detail.nameJa,
    nameZhHans: detail.nameZhHans,
    nameZhHant: detail.nameZhHant,
  );

  void _setOrigin(BuildContext context) {
    final station = _draftStation();
    routeDraftController?.setOrigin(station);
    if (routeDraftController?.draft.hasSameOriginDestination ?? false) {
      return;
    }
    ScaffoldMessenger.of(context).showSnackBar(
      SnackBar(
        content: Text(
          context.l10n.stationActionOriginSet(
            station.displayNameOf(context.l10n),
          ),
        ),
      ),
    );
  }

  void _setDestination(BuildContext context) {
    final station = _draftStation();
    routeDraftController?.setDestination(station);
    if (routeDraftController?.draft.hasSameOriginDestination ?? false) {
      return;
    }
    ScaffoldMessenger.of(context).showSnackBar(
      SnackBar(
        content: Text(
          context.l10n.stationActionDestinationSet(
            station.displayNameOf(context.l10n),
          ),
        ),
      ),
    );
  }

  void _openTimetable(BuildContext context) {
    unawaited(
      Navigator.of(context).push(
        MaterialPageRoute<void>(
          builder: (_) => StationTimetableScreen(
            stationId: detail.id,
            stationName: detail.nameKo,
            stationNameEn: detail.nameEn,
            stationNameJa: detail.nameJa,
            stationNameZhHans: detail.nameZhHans,
            stationNameZhHant: detail.nameZhHant,
            lines: detail.lines,
            repository: timetableRepository,
            previousStation: previousStationRawName ?? previousStationName,
            nextStation: nextStationRawName ?? nextStationName,
            previousStationDisplayName: previousStationName,
            nextStationDisplayName: nextStationName,
            initialLineId: selectedLineId,
          ),
        ),
      ),
    );
  }
}

class _StationActionLabel extends StatelessWidget {
  const _StationActionLabel(this.label, {required this.color});

  final String label;
  final Color color;

  @override
  Widget build(BuildContext context) {
    return Text(
      label,
      textAlign: TextAlign.center,
      style: TextStyle(
        fontSize: EasySubwayTypography.section,
        fontWeight: EasySubwayFontWeight.emphasis,
        color: color,
        height: 1.25,
      ),
    );
  }
}

class _StationActionCell extends StatelessWidget {
  const _StationActionCell({
    required this.buttonKey,
    required this.semanticsLabel,
    required this.backgroundColor,
    required this.foregroundColor,
    required this.onTap,
    required this.child,
  });

  final Key buttonKey;
  final String semanticsLabel;
  final Color backgroundColor;
  final Color foregroundColor;
  final VoidCallback onTap;
  final Widget child;

  @override
  Widget build(BuildContext context) {
    return Semantics(
      container: true,
      button: true,
      label: semanticsLabel,
      onTap: onTap,
      excludeSemantics: true,
      child: Material(
        color: backgroundColor,
        child: InkWell(
          key: buttonKey,
          onTap: onTap,
          child: ConstrainedBox(
            constraints: const BoxConstraints(minHeight: 48, minWidth: 48),
            child: Padding(
              padding: const EdgeInsets.symmetric(horizontal: 4, vertical: 8),
              child: Center(
                child: DefaultTextStyle.merge(
                  style: TextStyle(color: foregroundColor),
                  child: IconTheme.merge(
                    data: IconThemeData(color: foregroundColor),
                    child: child,
                  ),
                ),
              ),
            ),
          ),
        ),
      ),
    );
  }
}

class _StationFavoriteCell extends StatelessWidget {
  const _StationFavoriteCell({required this.detail, required this.controller});

  final StationDetail detail;
  final StationFavoriteToggleController controller;

  @override
  Widget build(BuildContext context) {
    return AnimatedBuilder(
      animation: controller,
      builder: (context, _) {
        final l10n = context.l10n;
        final state = controller.state;
        final isFavorite = state.isFavorite;
        final actionLabel = state.status == StationFavoriteToggleStatus.checking
            ? l10n.stationFavoriteChecking
            : isFavorite
            ? l10n.stationFavoriteRemove
            : l10n.stationFavoriteSave;
        final onPressed = state.isBusy
            ? null
            : () async {
                if (isFavorite) {
                  await controller.remove();
                } else {
                  await controller.save();
                }
                if (!context.mounted) {
                  return;
                }
                final message = controller.state.message;
                if (message.isNotEmpty) {
                  ScaffoldMessenger.of(context)
                    ..clearSnackBars()
                    ..showSnackBar(SnackBar(content: Text(message)));
                }
              };
        final iconColor = isFavorite
            ? EasySubwayPalette.of(context).statusWarningContent
            : EasySubwayPalette.of(context).contentSecondary;
        return Semantics(
          container: true,
          button: true,
          label: '${detail.displayNameOf(l10n)} $actionLabel',
          onTap: onPressed,
          excludeSemantics: true,
          child: InkWell(
            key: const Key('stationFavoriteToggleButton'),
            onTap: onPressed,
            child: ConstrainedBox(
              constraints: const BoxConstraints(minHeight: 48, minWidth: 48),
              child: Padding(
                padding: const EdgeInsets.all(8),
                child: Center(
                  // 참조 앱 별 가시 크기(53×51px)에 맞춘 25dp 상자.
                  child: AppSvgIcon(
                    isFavorite
                        ? 'assets/icons/station_star_filled.svg'
                        : 'assets/icons/station_star.svg',
                    size: 25,
                    color: iconColor,
                  ),
                ),
              ),
            ),
          ),
        );
      },
    );
  }
}
