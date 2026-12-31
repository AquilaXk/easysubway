part of 'station_timetable_screen.dart';

extension _StationTimetableControls on _StationTimetableScreenState {
  String _dayTypeLabel(StationTimetableDayType dayType) {
    final l10n = context.l10n;
    return switch (dayType) {
      StationTimetableDayType.weekday => l10n.stationTimetableWeekday,
      StationTimetableDayType.saturday => l10n.stationTimetableSaturday,
      StationTimetableDayType.sundayHoliday =>
        l10n.stationTimetableSundayHoliday,
    };
  }

  /// 요일 라디오(평일·토요일·공휴일)와 조건부 급행 체크박스 바.
  /// 큰 글자 배율에서 한 줄에 다 들어가지 않으면 자연스럽게 다음 줄로 내린다.
  Widget _buildDayAndFilterBar({required bool showExpressFilter}) {
    final colors = EasySubwayPalette.of(context);
    return ColoredBox(
      color: colors.scaffold,
      child: Padding(
        padding: const EdgeInsets.symmetric(horizontal: 12),
        child: Wrap(
          alignment: WrapAlignment.spaceBetween,
          crossAxisAlignment: WrapCrossAlignment.center,
          spacing: EasySubwaySpacing.sm,
          runSpacing: 0,
          children: [
            Wrap(
              crossAxisAlignment: WrapCrossAlignment.center,
              spacing: 2,
              children: [
                for (final dayType in StationTimetableDayType.values)
                  _buildDayRadio(dayType),
              ],
            ),
            if (showExpressFilter) _buildExpressCheckbox(),
          ],
        ),
      ),
    );
  }

  Widget _buildDayRadio(StationTimetableDayType dayType) {
    final colors = EasySubwayPalette.of(context);
    final isSelected = _dayType == dayType;
    final label = _dayTypeLabel(dayType);
    void onTap() {
      _updateState(() {
        _dayType = dayType;
        _requestedDayType = dayType;
      });
      unawaited(_load());
    }

    return Semantics(
      inMutuallyExclusiveGroup: true,
      button: true,
      selected: isSelected,
      label: label,
      onTap: onTap,
      excludeSemantics: true,
      child: GestureDetector(
        key: Key('stationTimetableDay-${dayType.name}'),
        behavior: HitTestBehavior.opaque,
        onTap: onTap,
        child: ConstrainedBox(
          constraints: const BoxConstraints(
            minWidth: EasySubwayTouchTarget.iconOnly,
            minHeight: EasySubwayTouchTarget.iconOnly,
          ),
          child: Padding(
            padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 10),
            child: Row(
              mainAxisSize: MainAxisSize.min,
              children: [
                SizedBox(
                  width: 8,
                  height: 8,
                  child: DecoratedBox(
                    decoration: ShapeDecoration(
                      color: isSelected ? colors.text : Colors.transparent,
                      shape: CircleBorder(
                        side: isSelected
                            ? BorderSide.none
                            : BorderSide(
                                color: colors.secondaryText,
                                width: 1.5,
                              ),
                      ),
                    ),
                  ),
                ),
                const SizedBox(width: 6),
                Flexible(
                  child: Text(
                    label,
                    style: TextStyle(
                      fontSize: EasySubwayTypography.body,
                      fontWeight: isSelected
                          ? EasySubwayFontWeight.emphasis
                          : EasySubwayFontWeight.regular,
                      color: isSelected ? colors.text : colors.secondaryText,
                    ),
                  ),
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }

  Widget _buildExpressCheckbox() {
    final colors = EasySubwayPalette.of(context);
    final l10n = context.l10n;
    final label = l10n.stationTimetableFilterExpress;
    void onTap() {
      _updateState(() {
        _filterExpress = !_filterExpress;
      });
    }

    return Semantics(
      key: Key('stationTimetableFilter-$label'),
      button: true,
      checked: _filterExpress,
      label: l10n.stationTimetableFilterExpressSemantics,
      onTap: onTap,
      excludeSemantics: true,
      child: GestureDetector(
        behavior: HitTestBehavior.opaque,
        onTap: onTap,
        child: ConstrainedBox(
          constraints: const BoxConstraints(
            minWidth: EasySubwayTouchTarget.iconOnly,
            minHeight: EasySubwayTouchTarget.iconOnly,
          ),
          child: Padding(
            padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 10),
            child: Row(
              mainAxisSize: MainAxisSize.min,
              children: [
                Container(
                  width: 15,
                  height: 15,
                  decoration: BoxDecoration(
                    color: _filterExpress ? colors.text : colors.surface,
                    borderRadius: BorderRadius.circular(2),
                    border: Border.all(
                      color: _filterExpress
                          ? colors.text
                          : colors.secondaryText,
                      width: 1.2,
                    ),
                  ),
                  alignment: Alignment.center,
                  child: _filterExpress
                      ? AppSvgIcon.tabler(
                          'check',
                          size: 11,
                          color: colors.surface,
                        )
                      : null,
                ),
                const SizedBox(width: 6),
                Flexible(
                  child: Text(
                    label,
                    style: TextStyle(
                      fontSize: EasySubwayTypography.bodySmall,
                      fontWeight: _filterExpress
                          ? EasySubwayFontWeight.emphasis
                          : EasySubwayFontWeight.regular,
                      color: _filterExpress
                          ? colors.text
                          : colors.secondaryText,
                    ),
                  ),
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }

  List<int> _getSortedDeparturesHours(
    List<StationTimetableDirection> visibleDirections,
  ) {
    final set = <int>{};
    for (final dir in visibleDirections) {
      final filtered = _filterDepartures(dir);
      for (final dep in filtered) {
        set.add(_departureToHour(dep));
      }
    }
    return _sortSubwayHours(set);
  }

  /// 정적 방면 헤더. 탭 필터 없이 2열 균등 분할과 중앙 1px 구분선을 유지하며
  /// 양쪽 열이 같은 글자 굵기·색을 쓴다.
  Widget _buildDirectionHeader({
    required List<StationTimetableDirection> directions,
  }) {
    if (directions.isEmpty) return const SizedBox.shrink();
    final colors = EasySubwayPalette.of(context);

    if (directions.length == 1) {
      return ColoredBox(
        color: colors.surface,
        child: _buildDirectionHeaderCell(directions.first, 0),
      );
    }

    return ColoredBox(
      color: colors.surface,
      child: IntrinsicHeight(
        child: Row(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Expanded(child: _buildDirectionHeaderCell(directions[0], 0)),
            VerticalDivider(width: 1, thickness: 1, color: colors.line),
            Expanded(child: _buildDirectionHeaderCell(directions[1], 1)),
          ],
        ),
      ),
    );
  }

  Widget _buildDirectionHeaderCell(
    StationTimetableDirection direction,
    int index,
  ) {
    // 환승역에서 다른 노선 탭으로 바꾸면 역 상세의 이전/다음 역은 주 노선 이름이다.
    // 시간표 노선이 처음 열린 노선과 같을 때만 그 인접역 문맥을 보조 이름으로 쓰고,
    // 다른 노선에서는 해당 시간표가 준 노선별 방면 이름을 그대로 유지한다.
    final l10n = context.l10n;
    final colors = EasySubwayPalette.of(context);
    final sameLineAsDetailNeighbors = _lineId == _initialLineId();
    final directionBase = direction.localizedDirectionBaseOf(l10n);
    final trimmedName = direction.name.trim();
    final rawDirectionBase =
        (trimmedName.endsWith('방면') || trimmedName.endsWith('방향'))
        ? trimmedName.substring(0, trimmedName.length - 2).trim()
        : trimmedName;
    final displayName = formatStationDirectionName(
      direction.name,
      previousStation: sameLineAsDetailNeighbors
          ? widget.previousStation
          : null,
      nextStation: sameLineAsDetailNeighbors ? widget.nextStation : null,
      previousStationDisplayName: sameLineAsDetailNeighbors
          ? widget.previousStationDisplayName
          : null,
      nextStationDisplayName: sameLineAsDetailNeighbors
          ? widget.nextStationDisplayName
          : null,
      fallbackStationDisplayName:
          directionBase.isNotEmpty && directionBase != rawDirectionBase
          ? directionBase
          : null,
      directionIndex: index,
      l10n: l10n,
    );

    return Container(
      key: Key('stationTimetableDirection-${direction.name}'),
      constraints: const BoxConstraints(minHeight: 40),
      padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 8),
      alignment: Alignment.center,
      child: Text(
        displayName,
        textAlign: TextAlign.center,
        softWrap: true,
        style: TextStyle(
          fontSize: EasySubwayTypography.body,
          fontWeight: EasySubwayFontWeight.emphasis,
          color: colors.text,
        ),
      ),
    );
  }
}
