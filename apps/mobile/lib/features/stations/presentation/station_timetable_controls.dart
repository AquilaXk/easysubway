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

  /// 요일 탭과 필터 칩. 큰 글자에서 한 줄에 다 들어가지 않으면 필터 칩이 다음
  /// 줄로 내려가 잘리지 않고 위쪽 선택 밑줄과도 간격을 둔다.
  Widget _buildDayAndFilterBar() {
    final l10n = context.l10n;
    return ColoredBox(
      color: EasySubwayPalette.of(context).surface,
      child: Padding(
        padding: const EdgeInsets.fromLTRB(16, 2, 16, 8),
        child: Wrap(
          alignment: WrapAlignment.spaceBetween,
          crossAxisAlignment: WrapCrossAlignment.center,
          spacing: EasySubwaySpacing.sm,
          runSpacing: EasySubwaySpacing.sm,
          children: [
            Wrap(
              crossAxisAlignment: WrapCrossAlignment.center,
              children: [
                for (final dayType in StationTimetableDayType.values)
                  _buildDayTab(dayType),
              ],
            ),
            Wrap(
              crossAxisAlignment: WrapCrossAlignment.center,
              spacing: 6,
              children: [
                _buildFilterCapsule(
                  label: l10n.stationTimetableFilterFirstLast,
                  semanticLabel: l10n.stationTimetableFilterFirstLastSemantics,
                  isSelected: _filterFirstLast,
                  onTap: () {
                    _updateState(() {
                      _filterFirstLast = !_filterFirstLast;
                    });
                  },
                ),
                _buildFilterCapsule(
                  label: l10n.stationTimetableFilterExpress,
                  semanticLabel: l10n.stationTimetableFilterExpressSemantics,
                  isSelected: _filterExpress,
                  onTap: () {
                    _updateState(() {
                      _filterExpress = !_filterExpress;
                    });
                  },
                ),
              ],
            ),
          ],
        ),
      ),
    );
  }

  Widget _buildDayTab(StationTimetableDayType dayType) {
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
      button: true,
      selected: isSelected,
      label: label,
      onTap: onTap,
      excludeSemantics: true,
      child: InkWell(
        key: Key('stationTimetableDay-${dayType.name}'),
        onTap: onTap,
        child: ConstrainedBox(
          constraints: const BoxConstraints(
            minWidth: EasySubwayTouchTarget.iconOnly,
            minHeight: EasySubwayTouchTarget.iconOnly,
          ),
          child: Padding(
            padding: const EdgeInsets.symmetric(horizontal: 10),
            child: IntrinsicWidth(
              child: Column(
                mainAxisSize: MainAxisSize.min,
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  Padding(
                    padding: const EdgeInsets.only(top: 14, bottom: 8),
                    child: Text(
                      label,
                      textAlign: TextAlign.center,
                      style: TextStyle(
                        fontSize: isSelected ? 16 : 15,
                        fontWeight: isSelected
                            ? EasySubwayFontWeight.emphasis
                            : EasySubwayFontWeight.regular,
                        color: isSelected
                            ? EasySubwayPalette.of(context).primary
                            : EasySubwayPalette.of(context).secondaryText,
                      ),
                    ),
                  ),
                  SizedBox(
                    height: 2.5,
                    child: ColoredBox(
                      color: isSelected
                          ? EasySubwayPalette.of(context).primary
                          : Colors.transparent,
                    ),
                  ),
                ],
              ),
            ),
          ),
        ),
      ),
    );
  }

  Widget _buildFilterCapsule({
    required String label,
    required String semanticLabel,
    required bool isSelected,
    required VoidCallback onTap,
  }) {
    return Semantics(
      key: Key('stationTimetableFilter-$label'),
      button: true,
      toggled: isSelected,
      label: semanticLabel,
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
          child: Center(
            widthFactor: 1.0,
            heightFactor: 1.0,
            child: DecoratedBox(
              decoration: ShapeDecoration(
                color: isSelected
                    ? EasySubwayPalette.of(context).surfaceBrandChrome
                    : EasySubwayPalette.of(context).surface,
                shape: RoundedRectangleBorder(
                  borderRadius: BorderRadius.circular(EasySubwayRadius.control),
                  side: BorderSide(
                    color: isSelected
                        ? EasySubwayPalette.of(context).primary
                        : EasySubwayPalette.of(context).line,
                    width: 1,
                  ),
                ),
              ),
              child: Padding(
                padding: const EdgeInsets.symmetric(
                  horizontal: 10,
                  vertical: 5,
                ),
                child: Text(
                  label,
                  style: TextStyle(
                    color: isSelected
                        ? EasySubwayPalette.of(context).primary
                        : EasySubwayPalette.of(context).secondaryText,
                    fontSize: 13,
                    fontWeight: isSelected
                        ? EasySubwayFontWeight.emphasis
                        : EasySubwayFontWeight.regular,
                  ),
                ),
              ),
            ),
          ),
        ),
      ),
    );
  }

  Widget _buildHourSelector(List<int> availableHours, List<int> renderedHours) {
    return Container(
      color: EasySubwayPalette.of(context).surface,
      child: SingleChildScrollView(
        scrollDirection: Axis.horizontal,
        padding: const EdgeInsets.symmetric(horizontal: 16),
        child: Row(
          children: [
            for (final hour in availableHours)
              _buildHourPill(hour, renderedHours),
          ],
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

  Widget _buildHourPill(int hour, List<int> sortedDepHours) {
    final isSelected = _selectedHour == hour;
    final label = context.l10n.stationTimetableHourLabel(hour);
    void onTap() => _scrollToHour(hour, sortedDepHours);
    return Padding(
      key: _hourPillKeys.putIfAbsent(hour, GlobalKey.new),
      padding: const EdgeInsets.only(right: 8),
      child: Semantics(
        button: true,
        selected: isSelected,
        label: label,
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
            child: Center(
              widthFactor: 1.0,
              heightFactor: 1.0,
              child: Container(
                padding: const EdgeInsets.symmetric(
                  horizontal: 14,
                  vertical: 7,
                ),
                decoration: BoxDecoration(
                  color: isSelected
                      ? EasySubwayPalette.of(context).surfaceBrandChrome
                      : EasySubwayPalette.of(context).surface,
                  borderRadius: BorderRadius.circular(8),
                  border: Border.all(
                    color: isSelected
                        ? EasySubwayPalette.of(context).primary
                        : EasySubwayPalette.of(context).line,
                    width: isSelected ? 1.2 : 1.0,
                  ),
                ),
                child: Text(
                  label,
                  style: TextStyle(
                    color: isSelected
                        ? EasySubwayPalette.of(context).primary
                        : EasySubwayPalette.of(context).secondaryText,
                    fontSize: 14,
                    fontWeight: isSelected
                        ? EasySubwayFontWeight.emphasis
                        : EasySubwayFontWeight.regular,
                  ),
                ),
              ),
            ),
          ),
        ),
      ),
    );
  }

  /// 방면 칩과 종착역 라벨은 서로 겹치지 않는 48dp 높이를 각자 가져 두 줄이 96dp이다.
  /// 이전 시각 높이(72dp)에는 들어가지 않으므로 위아래 여백은 두지 않고 그 높이를 그대로
  /// 쓴다. 라벨은 선택지가 아니므로 방면 칩과 같은 기준선·중심 Y를 유지하도록 최소
  /// 크기만 맞춘다.
  Widget _buildDirectionHeader({
    required List<StationTimetableDirection> directions,
  }) {
    if (directions.isEmpty) return const SizedBox.shrink();

    if (directions.length == 1) {
      final direction = directions.first;
      final origIndex = _timetable?.directions.indexOf(direction) ?? 0;
      return Container(
        color: EasySubwayPalette.of(context).surfaceSubtle,
        padding: const EdgeInsets.symmetric(horizontal: 16),
        child: Column(
          children: [
            _buildDirectionTitleChip(direction, origIndex >= 0 ? origIndex : 0),
            const SizedBox(height: 2),
            _buildTerminusLabel(direction),
          ],
        ),
      );
    }

    final left = directions[0];
    final right = directions[1];

    return Container(
      color: EasySubwayPalette.of(context).surfaceSubtle,
      child: IntrinsicHeight(
        child: Row(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Expanded(
              child: Padding(
                padding: const EdgeInsets.symmetric(horizontal: 4),
                child: Wrap(
                  alignment: WrapAlignment.center,
                  runAlignment: WrapAlignment.center,
                  crossAxisAlignment: WrapCrossAlignment.center,
                  spacing: 4,
                  children: [
                    _buildDirectionTitleChip(left, 0),
                    _buildTerminusLabel(left),
                  ],
                ),
              ),
            ),
            VerticalDivider(
              width: 1,
              thickness: 1,
              color: EasySubwayPalette.of(context).line,
            ),
            Expanded(
              child: Padding(
                padding: const EdgeInsets.symmetric(horizontal: 4),
                child: Wrap(
                  alignment: WrapAlignment.center,
                  runAlignment: WrapAlignment.center,
                  crossAxisAlignment: WrapCrossAlignment.center,
                  spacing: 4,
                  children: [
                    _buildDirectionTitleChip(right, 1),
                    _buildTerminusLabel(right),
                  ],
                ),
              ),
            ),
          ],
        ),
      ),
    );
  }

  Widget _buildDirectionTitleChip(
    StationTimetableDirection direction,
    int index,
  ) {
    // 환승역에서 다른 노선 탭으로 바꾸면 역 상세의 이전/다음 역은 주 노선 이름이다.
    // 시간표 노선이 처음 열린 노선과 같을 때만 그 인접역 문맥을 보조 이름으로 쓰고,
    // 다른 노선에서는 해당 시간표가 준 노선별 방면 이름을 그대로 유지한다.
    final l10n = context.l10n;
    final sameLineAsDetailNeighbors = _lineId == _initialLineId();
    final directionBase = direction.localizedDirectionBaseOf(l10n);
    final rawDirectionBase = direction.name.endsWith('방면')
        ? direction.name.substring(0, direction.name.length - 2).trim()
        : direction.name.trim();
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
    final isSelected =
        _selectedDirectionFilter == direction.name ||
        (_selectedDirectionFilter == null && _directionName == direction.name);

    return Theme(
      data: Theme.of(context).copyWith(
        canvasColor: EasySubwayPalette.of(context).surfaceSubtle,
        chipTheme: Theme.of(context).chipTheme.copyWith(
          backgroundColor: EasySubwayPalette.of(context).surfaceSubtle,
          selectedColor: EasySubwayPalette.of(context).surfaceSubtle,
          surfaceTintColor: Colors.transparent,
        ),
      ),
      child: ChoiceChip(
        key: Key('stationTimetableDirection-${direction.name}'),
        materialTapTargetSize: MaterialTapTargetSize.padded,
        label: ConstrainedBox(
          constraints: const BoxConstraints(
            minWidth: EasySubwayTouchTarget.iconOnly,
            minHeight: EasySubwayTouchTarget.iconOnly,
          ),
          child: Align(
            alignment: Alignment.center,
            widthFactor: 1.0,
            child: Padding(
              padding: const EdgeInsets.symmetric(horizontal: 4, vertical: 4),
              child: Text(
                displayName,
                textAlign: TextAlign.center,
                softWrap: true,
                style: TextStyle(
                  fontSize: 15,
                  fontWeight: isSelected
                      ? EasySubwayFontWeight.emphasis
                      : EasySubwayFontWeight.regular,
                  color: isSelected
                      ? EasySubwayPalette.of(context).text
                      : EasySubwayPalette.of(context).secondaryText,
                ),
              ),
            ),
          ),
        ),
        selected: isSelected,
        onSelected: (_) {
          _updateState(() {
            _directionName = direction.name;
            _selectedDirectionFilter =
                _selectedDirectionFilter == direction.name
                ? null
                : direction.name;
          });
        },
        color: WidgetStatePropertyAll(
          EasySubwayPalette.of(context).surfaceSubtle,
        ),
        backgroundColor: EasySubwayPalette.of(context).surfaceSubtle,
        selectedColor: EasySubwayPalette.of(context).surfaceSubtle,
        surfaceTintColor: Colors.transparent,
        elevation: 0,
        pressElevation: 0,
        side: BorderSide.none,
        padding: EdgeInsets.zero,
        labelPadding: EdgeInsets.zero,
        showCheckmark: false,
      ),
    );
  }

  /// 방면 헤더의 종착역은 선택 드롭다운이 아니라 일반 라벨로 표시한다.
  /// 양방향 시간표가 좌우로 나란히 보이는 화면이라 방면·종착역 선택지가 필요 없다.
  Widget _buildTerminusLabel(StationTimetableDirection direction) {
    final l10n = context.l10n;
    final destinationBareLabels = <String, String>{};
    for (final departure in direction.departures) {
      final rawDest = departure.destination.trim();
      if (rawDest.isEmpty) {
        continue;
      }
      final key = rawDest.endsWith('행')
          ? rawDest.substring(0, rawDest.length - 1).trim()
          : rawDest;
      destinationBareLabels.putIfAbsent(
        rawDest,
        () => departure.localizedDestinationOf(l10n),
      );
      if (key.isNotEmpty) {
        destinationBareLabels.putIfAbsent(
          key,
          () => departure.localizedDestinationOf(l10n),
        );
      }
    }
    String localizedTerminusLabel(String raw) {
      final trimmed = raw.trim();
      if (trimmed.isEmpty) {
        return '';
      }
      final (:base, :qualifier) = _parseDirectionParts(trimmed);
      final baseWithoutSuffix = base.endsWith('행')
          ? base.substring(0, base.length - 1).trim()
          : base;
      // 방면 칩(`사당 방면`, `To Sadang`, `开往舍堂方向`, `サダン方面`)과 겹치지 않도록
      // 접두·접미사 없는 역명만 표시한다.
      final bare =
          destinationBareLabels[trimmed] ??
          destinationBareLabels[base] ??
          destinationBareLabels[baseWithoutSuffix];
      if (bare != null && bare.isNotEmpty) {
        return bare;
      }
      final parsedDirection = _parseDirectionParts(direction.name);
      final directionBase = parsedDirection.base;
      final directionQualifier = parsedDirection.qualifier;
      final resolvedQualifier = qualifier ?? directionQualifier;
      if (base == directionBase) {
        final localizedBase = localizedStationName(
          l10n,
          base,
          nameEn: direction.nameEn,
          nameJa: direction.nameJa,
          nameZhHans: direction.nameZhHans,
          nameZhHant: direction.nameZhHant,
        );
        if (resolvedQualifier != null) {
          return '$localizedBase (${_localizeDirectionToken(resolvedQualifier, l10n)})';
        }
        if (localizedBase.isNotEmpty) {
          return localizedBase;
        }
      }
      if (resolvedQualifier != null) {
        return '$base (${_localizeDirectionToken(resolvedQualifier, l10n)})';
      }
      return trimmed;
    }

    final currentRaw = _getDefaultTerminus(direction);
    final current = currentRaw == _allTerminus
        ? l10n.stationTimetableAllDestinations
        : localizedTerminusLabel(currentRaw);

    return ConstrainedBox(
      key: Key('stationTimetableTerminusLabel-${direction.name}'),
      constraints: const BoxConstraints(
        minWidth: EasySubwayTouchTarget.iconOnly,
        minHeight: EasySubwayTouchTarget.iconOnly,
      ),
      child: Align(
        alignment: Alignment.center,
        widthFactor: 1.0,
        child: Padding(
          padding: const EdgeInsets.symmetric(horizontal: 4),
          child: Text(
            current,
            textAlign: TextAlign.center,
            softWrap: true,
            style: TextStyle(
              color: EasySubwayPalette.of(context).secondaryText,
              fontSize: 13,
              fontWeight: EasySubwayFontWeight.regular,
            ),
          ),
        ),
      ),
    );
  }
}
