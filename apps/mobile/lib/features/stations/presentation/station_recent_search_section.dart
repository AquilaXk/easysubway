import 'package:clock/clock.dart';
import 'package:flutter/material.dart';

import '../../../accessible_design.dart';
import '../../../core/format/date_time_labels.dart';
import '../../../core/l10n/l10n.dart';
import '../../../core/ui/app_svg_icon.dart';
import '../../../core/ui/line_mark.dart';
import '../../../core/ui/name_with_marks.dart';
import '../../../design_tokens.dart';
import '../domain/station_line.dart';
import '../domain/station_models.dart';
import '../domain/station_repositories.dart';
import 'station_line_badges.dart';

/// 최근 검색 모두 지우기 확인 다이얼로그. `true`면 지우기.
Future<bool?> confirmClearRecentSearches(BuildContext context) {
  return showDialog<bool>(
    context: context,
    builder: (context) {
      final l10n = context.l10n;
      return AlertDialog(
        title: Text(l10n.searchRecentClearTitle),
        content: Text(l10n.searchRecentClearMessage),
        actions: [
          TextButton(
            onPressed: () => Navigator.of(context).pop(false),
            child: Text(l10n.commonCancel),
          ),
          TextButton(
            key: const Key('stationRecentSearchClearAllConfirm'),
            onPressed: () => Navigator.of(context).pop(true),
            child: Text(l10n.searchRecentClearConfirm),
          ),
        ],
      );
    },
  );
}

/// 역 검색 화면·노선도 임베디드 검색의 최근 목록. 역·경로를 한 시간순 목록으로
/// 통합한다. 상단은 `최근 검색` / `모두 지우기` 헤더다.
///
/// 상용 지하철 서비스처럼 헤더 아래와 항목 사이에 얇은 구분선을 두고, 항목마다
/// 검색한 날짜를 지우기 버튼 왼쪽에 쓴다. 지역 필터는 호출부가 [entries]를 좁혀
/// 전달한다.
class StationRecentSearchSection extends StatelessWidget {
  const StationRecentSearchSection({
    super.key,
    required this.entries,
    this.favorites = const [],
    this.onFavoriteSelected,
    required this.enabled,
    required this.onStationSelected,
    required this.onRouteSelected,
    required this.onRemove,
    required this.onClearAll,
  });

  final List<RecentSearchEntry> entries;
  final List<FavoriteStation> favorites;
  final ValueChanged<FavoriteStation>? onFavoriteSelected;
  final bool enabled;
  final ValueChanged<RecentStationSearchEntry> onStationSelected;
  final ValueChanged<RecentRouteSearchEntry> onRouteSelected;
  final ValueChanged<RecentSearchEntry> onRemove;
  final VoidCallback onClearAll;

  @override
  Widget build(BuildContext context) {
    final divider = Divider(
      height: 1,
      thickness: 1,
      color: EasySubwayPalette.of(context).line,
    );
    final hasEntries = entries.isNotEmpty;
    final hasFavorites = favorites.isNotEmpty;
    final now = clock.now();
    return Column(
      key: const Key('stationRecentSearchSection'),
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        // 내역이 없을 때는 헤더(최근 검색 / 모두 지우기)를 숨긴다.
        if (hasEntries)
          _RecentSearchHeader(enabled: enabled, onClearAll: onClearAll),
        if (!hasEntries && !hasFavorites)
          const _RecentSearchEmptyState()
        else ...[
          for (final favorite in favorites) ...[
            divider,
            _FavoriteStationItem(
              favorite: favorite,
              enabled: enabled,
              onSelected: onFavoriteSelected,
            ),
          ],
          for (final entry in entries) ...[
            divider,
            _RecentSearchItem(
              entry: entry,
              enabled: enabled,
              now: now,
              onStationSelected: onStationSelected,
              onRouteSelected: onRouteSelected,
              onRemove: onRemove,
            ),
          ],
        ],
      ],
    );
  }
}

class _FavoriteStationItem extends StatelessWidget {
  const _FavoriteStationItem({
    required this.favorite,
    required this.enabled,
    required this.onSelected,
  });

  final FavoriteStation favorite;
  final bool enabled;
  final ValueChanged<FavoriteStation>? onSelected;

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    final onSelected = this.onSelected;
    final isEnabled = enabled && onSelected != null;
    final name = favorite.localizedDisplayNameOf(l10n);
    final lineId = favorite.lineId.trim();
    final lines = lineId.isEmpty
        ? favorite.lines
        : favorite.lines
              .where((line) => line.id == lineId)
              .toList(growable: false);
    final displayLines = lines.isEmpty ? favorite.lines : lines;
    final lineNames = displayLines
        .map((line) => line.displayNameOf(l10n))
        .join(', ');
    final semanticsLabel = lineNames.isEmpty
        ? l10n.recentSearchFavoriteSelect(name)
        : l10n.recentSearchFavoriteSelectWithLines(name, lineNames);
    final titleStyle = Theme.of(context).textTheme.titleMedium?.copyWith(
      fontWeight: EasySubwayFontWeight.emphasis,
      color: EasySubwayPalette.of(context).text,
      height: 1.25,
    );
    final marks = displayLines.isEmpty
        ? AppSvgIcon.tabler(
            'train',
            size: 18,
            color: EasySubwayPalette.of(context).iconMuted,
          )
        : StationLineBadges(
            lines: displayLines,
            size: lineMarkDefaultSize,
            maxBadgeCount: 3,
            runSpacing: 4,
          );
    final item = InkWell(
      key: Key(
        'stationRecentFavorite-${favorite.stationId}-${favorite.lineId}',
      ),
      onTap: isEnabled ? () => onSelected(favorite) : null,
      child: ConstrainedBox(
        constraints: const BoxConstraints(
          minHeight: EasySubwayTouchTarget.iconOnly,
        ),
        child: Padding(
          padding: const EdgeInsets.symmetric(vertical: EasySubwaySpacing.xs),
          child: Row(
            children: [
              AppSvgIcon.tabler(
                'star-filled',
                size: 18,
                color: EasySubwayPalette.of(context).interactionPrimary,
              ),
              const SizedBox(width: EasySubwaySpacing.sm),
              Expanded(
                child: NameWithMarks(
                  name: Text(name, style: titleStyle),
                  marks: marks,
                  marksFirst: true,
                  gap: EasySubwaySpacing.sm,
                ),
              ),
            ],
          ),
        ),
      ),
    );
    return Semantics(
      label: semanticsLabel,
      button: true,
      enabled: isEnabled,
      onTap: isEnabled ? () => onSelected(favorite) : null,
      child: ExcludeSemantics(child: item),
    );
  }
}

class _RecentSearchHeader extends StatelessWidget {
  const _RecentSearchHeader({required this.enabled, required this.onClearAll});

  final bool enabled;
  final VoidCallback onClearAll;

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    final colors = EasySubwayPalette.of(context);
    final titleStyle = TextStyle(
      fontSize: EasySubwayTypography.section,
      fontWeight: EasySubwayFontWeight.emphasis,
      height: 1.0,
      color: colors.ink,
    );
    final clearStyle = TextStyle(
      fontSize: EasySubwayTypography.bodySmall,
      fontWeight: EasySubwayFontWeight.regular,
      height: 1.0,
      color: colors.accent,
    );
    // #2419 리뷰: GestureDetector만으로는 버튼 semantics·최소 터치 영역(48px)이
    // 없었다. InkWell + Semantics(button)로 복원하고, baseline 대신 center로
    // 정렬한다(48px 터치 영역이 텍스트보다 커서 baseline이 어긋난다).
    return Padding(
      padding: const EdgeInsets.only(bottom: EasySubwaySpacing.xs),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.center,
        children: [
          Expanded(child: Text(l10n.recentSearchTitle, style: titleStyle)),
          Semantics(
            button: true,
            enabled: enabled,
            label: l10n.recentSearchClearAll,
            onTap: enabled ? onClearAll : null,
            child: ExcludeSemantics(
              child: InkWell(
                key: const Key('stationRecentSearchClearAllButton'),
                onTap: enabled ? onClearAll : null,
                child: ConstrainedBox(
                  constraints: const BoxConstraints(
                    minWidth: EasySubwayTouchTarget.iconOnly,
                    minHeight: EasySubwayTouchTarget.iconOnly,
                  ),
                  child: Center(
                    child: Text(l10n.recentSearchClearAll, style: clearStyle),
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

class _RecentSearchEmptyState extends StatelessWidget {
  const _RecentSearchEmptyState();

  // 상용 지하철 서비스 빈 상태와 같은 연회색. 크기는 살짝 더 큼(아이콘 56·글자 16).
  static const _iconSize = 56.0;

  @override
  Widget build(BuildContext context) {
    final message = context.l10n.recentSearchEmpty;
    final emptyTone = EasySubwayPalette.of(context).inkMuted;
    final media = MediaQuery.of(context);
    final keyboardOpen = media.viewInsets.bottom > 0;
    final minHeight =
        (media.size.height -
                media.padding.top -
                media.viewInsets.bottom -
                easySubwayTopBarContentHeight -
                48)
            .clamp(220.0, 640.0);

    return Semantics(
      key: const Key('stationRecentSearchEmptyState'),
      container: true,
      excludeSemantics: true,
      label: message,
      child: SizedBox(
        width: double.infinity,
        height: minHeight,
        child: Align(
          // 정중앙보다 위: 키보드 있으면 더 위, 없으면 상단 1/3 부근.
          alignment: Alignment(0, keyboardOpen ? -0.75 : -0.55),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              Image.asset(
                'assets/illustrations/empty_recent_search_warning.png',
                key: const Key('stationRecentSearchEmptyImage'),
                width: _iconSize,
                height: _iconSize,
                color: emptyTone,
                colorBlendMode: BlendMode.srcIn,
                excludeFromSemantics: true,
              ),
              const SizedBox(height: EasySubwaySpacing.md),
              Text(
                message,
                textAlign: TextAlign.center,
                style: Theme.of(context).textTheme.bodyLarge?.copyWith(
                  color: emptyTone,
                  height: 1.35,
                  fontSize: EasySubwayTypography.bodySmall,
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}

class _RecentSearchItem extends StatelessWidget {
  const _RecentSearchItem({
    required this.entry,
    required this.enabled,
    required this.now,
    required this.onStationSelected,
    required this.onRouteSelected,
    required this.onRemove,
  });

  final RecentSearchEntry entry;
  final bool enabled;
  final DateTime now;
  final ValueChanged<RecentStationSearchEntry> onStationSelected;
  final ValueChanged<RecentRouteSearchEntry> onRouteSelected;
  final ValueChanged<RecentSearchEntry> onRemove;

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    final colors = EasySubwayPalette.of(context);
    final dateStyle = TextStyle(
      color: colors.inkMuted,
      fontSize: EasySubwayTypography.bodySmall,
      fontWeight: EasySubwayFontWeight.regular,
    );
    final entry = this.entry;
    final titleStyle = Theme.of(context).textTheme.titleMedium?.copyWith(
      fontWeight: EasySubwayFontWeight.regular,
      color: EasySubwayPalette.of(context).text,
      height: 1.25,
    );
    final (
      itemKey,
      removeKey,
      removeTooltip,
      semanticsLabel,
      title,
    ) = switch (entry) {
      RecentStationSearchEntry() => (
        Key('stationRecentSearchQuery-${entry.query}'),
        Key('stationRecentSearchRemove-${entry.query}'),
        l10n.recentSearchRemoveStation(entry.localizedDisplayNameOf(l10n)),
        _recentStationSemanticsLabel(l10n, entry),
        _StationQueryLabel(entry: entry, textStyle: titleStyle),
      ),
      RecentRouteSearchEntry() => (
        Key(
          'recentRouteSearch-${entry.originStationId}-'
          '${entry.waypointStationId ?? ''}-${entry.destinationStationId}',
        ),
        Key(
          'recentRouteSearchRemove-${entry.originStationId}-'
          '${entry.waypointStationId ?? ''}-${entry.destinationStationId}',
        ),
        l10n.recentSearchRemoveRoute(entry.localizedDisplayLabelOf(l10n)),
        l10n.recentSearchRouteSemantics(entry.localizedDisplayLabelOf(l10n)),
        _RouteStationsLabel(entry: entry, textStyle: titleStyle),
      ),
    };

    void onTap() {
      switch (entry) {
        case RecentStationSearchEntry():
          onStationSelected(entry);
        case RecentRouteSearchEntry():
          onRouteSelected(entry);
      }
    }

    final searchedOn = formatSpokenDateOf(l10n, entry.searchedAt, now: now);
    final date = ExcludeSemantics(
      child: Text(
        formatShortDateOf(l10n, entry.searchedAt, now: now),
        style: dateStyle,
      ),
    );
    // 날짜는 상용 지하철 서비스처럼 지우기 버튼 왼쪽에 둔다. 글자가 커서 날짜가 역
    // 이름 자리를 먹을 만큼 넓어지면(노선 마크와 같은 고정 배율 상한을 넘으면)
    // 이름 아래 줄로 내린다.
    final inlineDate =
        MediaQuery.textScalerOf(context).scale(1) <=
        lineMarkFixedChromeMaxTextScale;
    return Row(
      children: [
        Expanded(
          child: Semantics(
            label: l10n.recentSearchSearchedOn(semanticsLabel, searchedOn),
            button: true,
            enabled: enabled,
            onTap: enabled ? onTap : null,
            child: ExcludeSemantics(
              child: InkWell(
                key: itemKey,
                onTap: enabled ? onTap : null,
                // 탭 영역(낭독 노드 크기)이 최소 터치 영역을 채우도록 InkWell
                // 자체에 최소 높이를 둔다.
                child: ConstrainedBox(
                  constraints: const BoxConstraints(
                    minHeight: EasySubwayTouchTarget.iconOnly,
                  ),
                  child: Padding(
                    padding: const EdgeInsets.symmetric(
                      vertical: EasySubwaySpacing.xs,
                    ),
                    child: inlineDate
                        ? Row(children: [Expanded(child: title)])
                        : Column(
                            crossAxisAlignment: CrossAxisAlignment.start,
                            children: [title, date],
                          ),
                  ),
                ),
              ),
            ),
          ),
        ),
        if (inlineDate) date,
        IconButton(
          key: removeKey,
          tooltip: removeTooltip,
          onPressed: enabled ? () => onRemove(entry) : null,
          icon: AppSvgIcon.tabler(
            'x',
            size: 18,
            color: EasySubwayPalette.of(context).iconMuted,
          ),
        ),
      ],
    );
  }
}

/// 최근 검색어와 그 역의 노선 마크. 검색어가 우선이라 마크는 줄 폭의 일부만 쓰고
/// 넘치면 다음 줄로 접힌다.
class _StationQueryLabel extends StatelessWidget {
  const _StationQueryLabel({required this.entry, required this.textStyle});

  final RecentStationSearchEntry entry;
  final TextStyle? textStyle;

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    final marks = entry.lines.isEmpty
        ? AppSvgIcon.tabler(
            'train',
            size: 18,
            color: EasySubwayPalette.of(context).iconMuted,
          )
        : StationLineBadges(
            lines: entry.lines,
            size: lineMarkDefaultSize,
            maxBadgeCount: 3,
            runSpacing: 4,
          );
    return NameWithMarks(
      name: Text(entry.localizedDisplayNameOf(l10n), style: textStyle),
      marks: marks,
      marksFirst: true,
      gap: EasySubwaySpacing.sm,
    );
  }
}

class _RouteStationsLabel extends StatelessWidget {
  const _RouteStationsLabel({required this.entry, required this.textStyle});

  final RecentRouteSearchEntry entry;
  final TextStyle? textStyle;

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    final colors = EasySubwayPalette.of(context);
    final arrowStyle = TextStyle(
      color: colors.inkMuted,
      fontSize: EasySubwayTypography.body,
      fontWeight: EasySubwayFontWeight.regular,
      height: 1.25,
    );
    final waypointName = entry.waypointDisplayNameOf(l10n);
    final hasWaypoint = waypointName != null && waypointName.isNotEmpty;
    return SingleChildScrollView(
      scrollDirection: Axis.horizontal,
      child: Row(
        children: [
          _station(l10n, entry.originDisplayNameOf(l10n), entry.originLines),
          Padding(
            padding: const EdgeInsets.symmetric(horizontal: 4),
            child: Text('→', style: arrowStyle),
          ),
          if (hasWaypoint) ...[
            _station(l10n, waypointName, entry.waypointLines),
            Padding(
              padding: const EdgeInsets.symmetric(horizontal: 4),
              child: Text('→', style: arrowStyle),
            ),
          ],
          _station(
            l10n,
            entry.destinationDisplayNameOf(l10n),
            entry.destinationLines,
          ),
        ],
      ),
    );
  }

  Widget _station(
    AppLocalizations l10n,
    String label,
    List<StationSearchLine> lines,
  ) {
    return Row(
      mainAxisSize: MainAxisSize.min,
      children: [
        if (lines.isNotEmpty) ...[
          StationLineBadges(
            lines: lines,
            size: lineMarkDefaultSize,
            maxBadgeCount: 2,
          ),
          const SizedBox(width: 6),
        ],
        Text(label, style: textStyle),
      ],
    );
  }
}

String _recentStationSemanticsLabel(
  AppLocalizations l10n,
  RecentStationSearchEntry entry,
) {
  final displayName = entry.localizedDisplayNameOf(l10n);
  if (entry.lines.isEmpty) {
    return l10n.recentSearchStationSemantics(displayName);
  }
  final lineNames = entry.lines
      .map((line) => line.displayNameOf(l10n))
      .join(', ');
  return l10n.recentSearchStationLinesSemantics(displayName, lineNames);
}
