part of 'train_search_screen.dart';

extension _TrainSearchInputSections on _TrainSearchScreenState {
  Widget _stationPairSection({required bool highContrast}) {
    final stackStations = MediaQuery.textScalerOf(context).scale(16) > 22;
    final swapBorderColor = highContrast
        ? EasySubwayAccessibleColors.highContrastText
        : EasySubwayAccessibleColors.borderSubtle;
    final swapIconColor = highContrast
        ? EasySubwayAccessibleColors.highContrastText
        : EasySubwayAccessibleColors.interactionOnBrand;

    final swapButton = Semantics(
      button: true,
      label: '출발역과 도착역 맞바꾸기',
      child: Material(
        color: EasySubwayAccessibleColors.surfaceSubtle,
        shape: const CircleBorder(),
        elevation: 0,
        child: InkWell(
          key: const Key('trainSearchSwapButton'),
          customBorder: const CircleBorder(),
          splashColor: Colors.transparent,
          highlightColor: Colors.transparent,
          splashFactory: NoSplash.splashFactory,
          onTap: _loading ? null : _swapStations,
          child: Tooltip(
            message: '출발역과 도착역 맞바꾸기',
            child: DecoratedBox(
              decoration: ShapeDecoration(
                shape: CircleBorder(
                  side: BorderSide(
                    color: swapBorderColor,
                    width: highContrast ? 1.5 : 1,
                  ),
                ),
              ),
              child: SizedBox(
                width: EasySubwayTouchTarget.iconOnly,
                height: EasySubwayTouchTarget.iconOnly,
                child: Center(
                  child: AppSvgIcon.tabler(
                    stackStations ? 'arrows-up-down' : 'arrows-exchange',
                    size: 20,
                    color: swapIconColor,
                  ),
                ),
              ),
            ),
          ),
        ),
      ),
    );

    if (stackStations) {
      return Padding(
        padding: const EdgeInsets.fromLTRB(16, 12, 16, 12),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            _stackedStationRow(
              slot: _StationSlot.departure,
              controller: _departureController,
              label: '출발',
              hint: '출발역 입력',
              fieldKey: const Key('trainSearchDepartureField'),
              highContrast: highContrast,
            ),
            Padding(
              padding: const EdgeInsets.symmetric(vertical: 8),
              child: Row(
                children: [
                  Expanded(
                    child: Divider(
                      height: 1,
                      thickness: 1,
                      color: swapBorderColor,
                    ),
                  ),
                  const SizedBox(width: 8),
                  swapButton,
                ],
              ),
            ),
            _stackedStationRow(
              slot: _StationSlot.arrival,
              controller: _arrivalController,
              label: '도착',
              hint: '도착역 입력',
              fieldKey: const Key('trainSearchArrivalField'),
              highContrast: highContrast,
            ),
          ],
        ),
      );
    }

    return Padding(
      padding: const EdgeInsets.fromLTRB(16, 12, 16, 14),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.end,
        children: [
          Expanded(
            child: _compactStationColumn(
              slot: _StationSlot.departure,
              controller: _departureController,
              label: '출발',
              hint: '출발역',
              fieldKey: const Key('trainSearchDepartureField'),
              highContrast: highContrast,
            ),
          ),
          Padding(
            padding: const EdgeInsets.only(left: 8, right: 8, bottom: 2),
            child: swapButton,
          ),
          Expanded(
            child: _compactStationColumn(
              slot: _StationSlot.arrival,
              controller: _arrivalController,
              label: '도착',
              hint: '도착역',
              fieldKey: const Key('trainSearchArrivalField'),
              highContrast: highContrast,
            ),
          ),
        ],
      ),
    );
  }

  Widget _compactStationColumn({
    required _StationSlot slot,
    required TextEditingController controller,
    required String label,
    required String hint,
    required Key fieldKey,
    required bool highContrast,
  }) {
    final borderColor = highContrast
        ? EasySubwayAccessibleColors.highContrastText
        : EasySubwayAccessibleColors.borderSubtle;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Text(
          label,
          textAlign: TextAlign.center,
          style: const TextStyle(
            fontSize: 13,
            fontWeight: EasySubwayFontWeight.regular,
            color: EasySubwayAccessibleColors.contentSecondary,
          ),
        ),
        const SizedBox(height: 6),
        DecoratedBox(
          decoration: ShapeDecoration(
            color: EasySubwayAccessibleColors.surfaceSubtle,
            shape: RoundedRectangleBorder(
              borderRadius: BorderRadius.circular(EasySubwayRadius.control),
              side: BorderSide(
                color: borderColor,
                width: highContrast ? 1.5 : 1,
              ),
            ),
          ),
          child: TextField(
            key: fieldKey,
            controller: controller,
            enabled: !_loading,
            textAlign: TextAlign.center,
            textInputAction: TextInputAction.search,
            style: const TextStyle(
              fontSize: 19,
              fontWeight: EasySubwayFontWeight.emphasis,
              color: EasySubwayAccessibleColors.contentPrimary,
            ),
            decoration: InputDecoration(
              hintText: hint,
              hintStyle: const TextStyle(
                fontSize: 17,
                fontWeight: EasySubwayFontWeight.regular,
                color: EasySubwayAccessibleColors.contentMuted,
              ),
              border: InputBorder.none,
              isDense: true,
              constraints: const BoxConstraints(
                minHeight: EasySubwayTouchTarget.iconOnly,
              ),
              contentPadding: const EdgeInsets.symmetric(
                horizontal: 10,
                vertical: 12,
              ),
            ),
            onChanged: (value) => _handleStationQueryChanged(slot, value),
            onSubmitted: (value) => _handleStationSubmitted(slot, value),
          ),
        ),
      ],
    );
  }

  Widget _stackedStationRow({
    required _StationSlot slot,
    required TextEditingController controller,
    required String label,
    required String hint,
    required Key fieldKey,
    required bool highContrast,
  }) {
    final borderColor = highContrast
        ? EasySubwayAccessibleColors.highContrastText
        : EasySubwayAccessibleColors.borderSubtle;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Text(
          label,
          style: const TextStyle(
            fontSize: 14,
            fontWeight: EasySubwayFontWeight.regular,
            color: EasySubwayAccessibleColors.contentSecondary,
          ),
        ),
        const SizedBox(height: 4),
        DecoratedBox(
          decoration: ShapeDecoration(
            color: EasySubwayAccessibleColors.surfaceSubtle,
            shape: RoundedRectangleBorder(
              borderRadius: BorderRadius.circular(EasySubwayRadius.control),
              side: BorderSide(
                color: borderColor,
                width: highContrast ? 1.5 : 1,
              ),
            ),
          ),
          child: TextField(
            key: fieldKey,
            controller: controller,
            enabled: !_loading,
            textInputAction: TextInputAction.search,
            style: const TextStyle(
              fontSize: 18,
              fontWeight: EasySubwayFontWeight.emphasis,
              color: EasySubwayAccessibleColors.contentPrimary,
            ),
            decoration: InputDecoration(
              hintText: hint,
              hintStyle: const TextStyle(
                fontSize: 17,
                fontWeight: EasySubwayFontWeight.regular,
                color: EasySubwayAccessibleColors.contentMuted,
              ),
              border: InputBorder.none,
              isDense: true,
              constraints: const BoxConstraints(
                minHeight: EasySubwayTouchTarget.iconOnly,
              ),
              contentPadding: const EdgeInsets.symmetric(
                horizontal: 12,
                vertical: 12,
              ),
            ),
            onChanged: (value) => _handleStationQueryChanged(slot, value),
            onSubmitted: (value) => _handleStationSubmitted(slot, value),
          ),
        ),
      ],
    );
  }

  void _handleStationQueryChanged(_StationSlot slot, String value) {
    _stationDebounce?.cancel();
    final requestToken = ++_stationRequestToken;
    _updateState(() {
      if (slot == _StationSlot.departure) {
        _departure = null;
      } else {
        _arrival = null;
      }
      _suggestionSlot = null;
      _suggestions = const [];
      _suggestionError = null;
      _clearResult();
    });
    if (value.trim().runes.length < 2) return;
    _stationDebounce = Timer(
      _TrainSearchScreenState._stationDebounceDuration,
      () => unawaited(_loadStations(slot, value, requestToken)),
    );
  }

  void _handleStationSubmitted(_StationSlot slot, String value) {
    final normalized = value.trim();
    if (normalized.runes.length < 2) return;
    if (_suggestionSlot == slot) {
      for (final station in _suggestions) {
        if (station.name == normalized) {
          _selectStation(slot, station);
          return;
        }
      }
    }
    _stationDebounce?.cancel();
    final requestToken = ++_stationRequestToken;
    unawaited(_loadStations(slot, normalized, requestToken));
  }

  Widget _suggestionList(_StationSlot slot) {
    if (_suggestionSlot != slot) {
      return const SizedBox.shrink();
    }
    if (_suggestionError case final String error) {
      return Semantics(
        liveRegion: true,
        child: Column(
          key: Key('trainSearchStationError-${slot.name}'),
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            const Divider(
              height: 1,
              thickness: 1,
              color: EasySubwayAccessibleColors.borderSubtle,
            ),
            Padding(
              padding: const EdgeInsets.fromLTRB(16, 10, 8, 10),
              child: Wrap(
                crossAxisAlignment: WrapCrossAlignment.center,
                spacing: 8,
                children: [
                  Text(
                    error,
                    style: const TextStyle(
                      fontSize: 13,
                      color: EasySubwayAccessibleColors.statusDangerContent,
                    ),
                  ),
                  TextButton(
                    key: Key('trainSearchStationRetry-${slot.name}'),
                    onPressed: () => _retryStationSearch(slot),
                    child: const Text('역 다시 조회'),
                  ),
                ],
              ),
            ),
          ],
        ),
      );
    }
    if (_suggestions.isEmpty) return const SizedBox.shrink();
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        const Divider(
          height: 1,
          thickness: 1,
          color: EasySubwayAccessibleColors.borderSubtle,
        ),
        ColoredBox(
          color: EasySubwayAccessibleColors.surfaceSubtle,
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              for (var i = 0; i < _suggestions.length; i++) ...[
                if (i > 0)
                  const Divider(
                    height: 1,
                    thickness: 1,
                    indent: 16,
                    endIndent: 16,
                    color: EasySubwayAccessibleColors.borderSubtle,
                  ),
                InkWell(
                  key: Key(
                    'trainSearchStationSuggestion-${slot.name}-${_suggestions[i].id}',
                  ),
                  splashColor: Colors.transparent,
                  highlightColor: Colors.transparent,
                  splashFactory: NoSplash.splashFactory,
                  onTap: () => _selectStation(slot, _suggestions[i]),
                  child: ConstrainedBox(
                    constraints: const BoxConstraints(
                      minHeight: EasySubwayTouchTarget.iconOnly,
                    ),
                    child: Padding(
                      padding: const EdgeInsets.symmetric(
                        horizontal: 16,
                        vertical: 12,
                      ),
                      child: Row(
                        children: [
                          const AppSvgIcon.tabler(
                            'map-pin',
                            size: 18,
                            color: EasySubwayAccessibleColors.contentSecondary,
                          ),
                          const SizedBox(width: 10),
                          Expanded(
                            child: Text(
                              _suggestions[i].name,
                              style: const TextStyle(
                                fontSize: 16,
                                fontWeight: EasySubwayFontWeight.regular,
                                color:
                                    EasySubwayAccessibleColors.contentPrimary,
                              ),
                            ),
                          ),
                          const AppSvgIcon.tabler(
                            'chevron-right',
                            size: 16,
                            color: EasySubwayAccessibleColors.contentMuted,
                          ),
                        ],
                      ),
                    ),
                  ),
                ),
              ],
            ],
          ),
        ),
      ],
    );
  }

  Widget _scheduleSelectionRow({
    required Key key,
    required String iconName,
    required String label,
    required String value,
    required bool highContrast,
    required VoidCallback? onTap,
    String? semanticsLabel,
  }) {
    final stackField = MediaQuery.textScalerOf(context).scale(16) > 22;
    final iconColor = _trainActionColor(highContrast: highContrast);
    const chevron = AppSvgIcon.tabler(
      'chevron-right',
      color: EasySubwayAccessibleColors.contentMuted,
      size: 18,
    );

    return Semantics(
      button: true,
      label: semanticsLabel ?? '$label $value',
      child: InkWell(
        key: key,
        onTap: _loading ? null : onTap,
        splashColor: Colors.transparent,
        highlightColor: Colors.transparent,
        splashFactory: NoSplash.splashFactory,
        child: ConstrainedBox(
          constraints: const BoxConstraints(minHeight: 52),
          child: Padding(
            padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 12),
            child: stackField
                ? Column(
                    crossAxisAlignment: CrossAxisAlignment.stretch,
                    children: [
                      Row(
                        children: [
                          AppSvgIcon.tabler(
                            iconName,
                            size: 20,
                            color: iconColor,
                          ),
                          const SizedBox(width: 10),
                          Expanded(
                            child: Text(
                              label,
                              style: const TextStyle(
                                fontSize: 14,
                                fontWeight: EasySubwayFontWeight.regular,
                                color:
                                    EasySubwayAccessibleColors.contentSecondary,
                              ),
                            ),
                          ),
                          chevron,
                        ],
                      ),
                      const SizedBox(height: 6),
                      Text(
                        value,
                        style: const TextStyle(
                          fontSize: 16,
                          fontWeight: EasySubwayFontWeight.emphasis,
                          color: EasySubwayAccessibleColors.contentPrimary,
                        ),
                      ),
                    ],
                  )
                : Row(
                    children: [
                      AppSvgIcon.tabler(iconName, size: 20, color: iconColor),
                      const SizedBox(width: 10),
                      Text(
                        label,
                        style: const TextStyle(
                          fontSize: 14,
                          fontWeight: EasySubwayFontWeight.regular,
                          color: EasySubwayAccessibleColors.contentSecondary,
                        ),
                      ),
                      const SizedBox(width: 12),
                      Expanded(
                        child: Text(
                          value,
                          textAlign: TextAlign.right,
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                          style: const TextStyle(
                            fontSize: 16,
                            fontWeight: EasySubwayFontWeight.emphasis,
                            color: EasySubwayAccessibleColors.contentPrimary,
                          ),
                        ),
                      ),
                      const SizedBox(width: 6),
                      chevron,
                    ],
                  ),
          ),
        ),
      ),
    );
  }
}
