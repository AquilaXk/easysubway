import 'dart:async';

import 'package:flutter/material.dart';

import '../../../accessible_design.dart';
import '../../../core/ui/app_svg_icon.dart';
import '../../../core/ui/route_role_dot.dart';
import '../../../design_tokens.dart';
import '../../route_draft/domain/route_draft.dart';
import '../application/station_detail_controller.dart';
import '../domain/station_models.dart';
import '../domain/station_repositories.dart';
import 'station_timetable_screen.dart';

const _stationDetailActionRadius = BorderRadius.all(
  Radius.circular(EasySubwayRadius.control),
);

/// 역 상세 상단 액션 줄. 참조 앱처럼 출발·도착·전체 시간표·첫차·막차를 먼저 보여주고
/// 저장 버튼이 있으면 같은 줄(좁은 폭·큰 글자에서는 다음 줄)에 둔다.
class StationDetailRouteActions extends StatelessWidget {
  const StationDetailRouteActions({
    required this.detail,
    required this.routeDraftController,
    required this.favoriteController,
    this.timetableRepository,
    this.previousStationName,
    this.nextStationName,
    super.key,
  });

  final StationDetail detail;
  final RouteDraftPort? routeDraftController;
  final StationFavoriteToggleController? favoriteController;
  final StationTimetableRepository? timetableRepository;
  final String? previousStationName;
  final String? nextStationName;

  @override
  Widget build(BuildContext context) {
    final originButton = _StationRoutePointButton(
      buttonKey: const Key('stationDetailSetOriginButton'),
      label: '출발',
      dotColor: EasySubwayRouteDotColors.origin,
      onTap: () => _setOrigin(context),
    );
    final destinationButton = _StationRoutePointButton(
      buttonKey: const Key('stationDetailSetDestinationButton'),
      label: '도착',
      dotColor: EasySubwayRouteDotColors.destination,
      onTap: () => _setDestination(context),
    );
    final timetableButton = _StationActionOutlinedButton(
      buttonKey: const Key('stationTimetableButton'),
      svgIconName: 'calendar',
      label: '전체 시간표',
      onTap: () => _openTimetable(context),
    );
    final firstLastButton = _StationActionOutlinedButton(
      buttonKey: const Key('stationDetailBottomFirstLastButton'),
      svgIconName: 'train',
      label: '첫차·막차',
      onTap: () => _openTimetable(context, initialFilterFirstLast: true),
    );
    final favorite = favoriteController;
    final favoriteButton = favorite == null
        ? null
        : _StationFavoriteActionButton(detail: detail, controller: favorite);

    return LayoutBuilder(
      builder: (context, constraints) {
        final textScale = MediaQuery.textScalerOf(context).scale(14);
        final useTwoRows =
            textScale > 18 ||
            constraints.maxWidth < (favoriteButton == null ? 340 : 380);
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
              if (favoriteButton != null) ...[
                const SizedBox(height: EasySubwaySpacing.sm),
                favoriteButton,
              ],
            ],
          );
        }
        return Row(
          children: [
            Expanded(flex: 5, child: originButton),
            const SizedBox(width: EasySubwaySpacing.sm),
            Expanded(flex: 5, child: destinationButton),
            const SizedBox(width: EasySubwaySpacing.sm),
            if (favoriteButton != null) ...[
              Expanded(flex: 6, child: favoriteButton),
              const SizedBox(width: EasySubwaySpacing.sm),
            ],
            Expanded(flex: 9, child: timetableButton),
            const SizedBox(width: EasySubwaySpacing.sm),
            Expanded(flex: 9, child: firstLastButton),
          ],
        );
      },
    );
  }

  void _setOrigin(BuildContext context) {
    final station = RouteDraftStation(id: detail.id, nameKo: detail.nameKo);
    routeDraftController?.setOrigin(station);
    if (routeDraftController?.draft.hasSameOriginDestination ?? false) {
      return;
    }
    ScaffoldMessenger.of(context).showSnackBar(
      SnackBar(content: Text('${station.displayName}을 출발역으로 설정했습니다')),
    );
  }

  void _setDestination(BuildContext context) {
    final station = RouteDraftStation(id: detail.id, nameKo: detail.nameKo);
    routeDraftController?.setDestination(station);
    if (routeDraftController?.draft.hasSameOriginDestination ?? false) {
      return;
    }
    ScaffoldMessenger.of(context).showSnackBar(
      SnackBar(content: Text('${station.displayName}을 도착역으로 설정했습니다')),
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
            previousStation: previousStationName,
            nextStation: nextStationName,
            initialFilterFirstLast: initialFilterFirstLast,
          ),
        ),
      ),
    );
  }
}

class _StationRoutePointButton extends StatelessWidget {
  const _StationRoutePointButton({
    required this.buttonKey,
    required this.label,
    required this.dotColor,
    required this.onTap,
  });

  final Key buttonKey;
  final String label;
  final Color dotColor;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    return Material(
      color: EasySubwayAccessibleColors.surfaceBrandChrome,
      shape: const RoundedRectangleBorder(
        borderRadius: _stationDetailActionRadius,
        side: BorderSide(
          color: EasySubwayAccessibleColors.interactionSecondaryBorder,
          width: 1,
        ),
      ),
      child: InkWell(
        key: buttonKey,
        borderRadius: _stationDetailActionRadius,
        onTap: onTap,
        child: Container(
          constraints: const BoxConstraints(minHeight: 48),
          padding: const EdgeInsets.symmetric(horizontal: 4, vertical: 6),
          alignment: Alignment.center,
          child: Row(
            mainAxisSize: MainAxisSize.min,
            mainAxisAlignment: MainAxisAlignment.center,
            children: [
              RouteRoleDot(color: dotColor),
              const SizedBox(width: 5),
              Flexible(
                child: Text(
                  label,
                  textAlign: TextAlign.center,
                  style: const TextStyle(
                    fontSize: 14,
                    fontWeight: EasySubwayFontWeight.emphasis,
                    color: EasySubwayAccessibleColors.contentPrimary,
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

class _StationActionOutlinedButton extends StatelessWidget {
  const _StationActionOutlinedButton({
    required this.buttonKey,
    required this.svgIconName,
    required this.label,
    required this.onTap,
  });

  final Key buttonKey;
  final String svgIconName;
  final String label;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    return Material(
      color: EasySubwayAccessibleColors.surface,
      shape: const RoundedRectangleBorder(
        borderRadius: _stationDetailActionRadius,
        side: BorderSide(color: EasySubwayAccessibleColors.line),
      ),
      child: InkWell(
        key: buttonKey,
        borderRadius: _stationDetailActionRadius,
        onTap: onTap,
        child: Container(
          constraints: const BoxConstraints(minHeight: 48),
          padding: const EdgeInsets.symmetric(horizontal: 4, vertical: 6),
          alignment: Alignment.center,
          child: Wrap(
            alignment: WrapAlignment.center,
            crossAxisAlignment: WrapCrossAlignment.center,
            spacing: 4,
            runSpacing: 2,
            children: [
              AppSvgIcon.tabler(
                svgIconName,
                size: 15,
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

class _StationFavoriteActionButton extends StatelessWidget {
  const _StationFavoriteActionButton({
    required this.detail,
    required this.controller,
  });

  final StationDetail detail;
  final StationFavoriteToggleController controller;

  @override
  Widget build(BuildContext context) {
    return AnimatedBuilder(
      animation: controller,
      builder: (context, _) {
        final state = controller.state;
        final isFavorite = state.isFavorite;
        final label = switch (state.status) {
          StationFavoriteToggleStatus.checking => '확인 중',
          StationFavoriteToggleStatus.saving => '저장 중',
          StationFavoriteToggleStatus.removing => '해제 중',
          StationFavoriteToggleStatus.ready ||
          StationFavoriteToggleStatus.failure => isFavorite ? '저장됨' : '저장',
        };
        final actionLabel = state.status == StationFavoriteToggleStatus.checking
            ? '즐겨찾기 확인 중'
            : isFavorite
            ? '즐겨찾기 해제'
            : '즐겨찾기 저장';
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
        final foreground = isFavorite
            ? EasySubwayAccessibleColors.statusWarningContent
            : EasySubwayAccessibleColors.contentSecondary;
        return Semantics(
          container: true,
          label: '${detail.displayName} $actionLabel',
          button: true,
          onTap: onPressed,
          child: ExcludeSemantics(
            child: OutlinedButton.icon(
              key: const Key('stationFavoriteToggleButton'),
              onPressed: onPressed,
              style: OutlinedButton.styleFrom(
                minimumSize: const Size(48, 48),
                padding: const EdgeInsets.symmetric(horizontal: 4, vertical: 6),
                backgroundColor: isFavorite
                    ? EasySubwayAccessibleColors.statusWarningSurface
                    : EasySubwayAccessibleColors.surfaceSubtle,
                foregroundColor: foreground,
                side: BorderSide(
                  color: isFavorite
                      ? EasySubwayAccessibleColors.statusWarningContent
                      : EasySubwayAccessibleColors.borderSubtle,
                  width: 1,
                ),
                shape: const RoundedRectangleBorder(
                  borderRadius: _stationDetailActionRadius,
                ),
                textStyle: const TextStyle(
                  fontSize: 13,
                  fontWeight: EasySubwayFontWeight.regular,
                ),
              ),
              icon: AppSvgIcon.tabler(
                isFavorite ? 'star-filled' : 'star',
                size: 16,
                color: isFavorite
                    ? EasySubwayAccessibleColors.statusWarningContent
                    : EasySubwayAccessibleColors.contentMuted,
              ),
              label: Text(
                label,
                textAlign: TextAlign.center,
                style: const TextStyle(
                  fontSize: 13,
                  fontWeight: EasySubwayFontWeight.regular,
                ),
              ),
            ),
          ),
        );
      },
    );
  }
}
