part of 'train_search_screen.dart';

extension _TrainSearchInputSections on _TrainSearchScreenState {
  Widget _stationPairSection({required bool highContrast}) {
    final l10n = context.l10n;
    final stackStations = MediaQuery.textScalerOf(context).scale(16) > 22;
    final swapBorderColor = highContrast
        ? EasySubwayPalette.of(context).highContrastText
        : EasySubwayPalette.of(context).borderSubtle;
    final swapIconColor = highContrast
        ? EasySubwayPalette.of(context).highContrastText
        : EasySubwayPalette.of(context).interactionOnBrand;

    final swapButton = Semantics(
      button: true,
      label: l10n.trainSearchSwapStations,
      child: Material(
        color: EasySubwayPalette.of(context).surfaceSubtle,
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
            message: l10n.trainSearchSwapStations,
            excludeFromSemantics: true,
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
        padding: const EdgeInsets.fromLTRB(16, 14, 16, 14),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            _stationInputField(
              slot: _StationSlot.departure,
              controller: _departureController,
              iconName: 'send',
              label: l10n.networkMapRouteSlotOrigin,
              hint: l10n.trainSearchDepartureStationHint,
              fieldKey: const Key('trainSearchDepartureField'),
              highContrast: highContrast,
              compact: false,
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
            _stationInputField(
              slot: _StationSlot.arrival,
              controller: _arrivalController,
              iconName: 'map-pin',
              label: l10n.networkMapRouteSlotDestination,
              hint: l10n.trainSearchArrivalStationHint,
              fieldKey: const Key('trainSearchArrivalField'),
              highContrast: highContrast,
              compact: false,
            ),
          ],
        ),
      );
    }

    return Padding(
      padding: const EdgeInsets.fromLTRB(16, 14, 16, 16),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.end,
        children: [
          Expanded(
            child: _stationInputField(
              slot: _StationSlot.departure,
              controller: _departureController,
              iconName: 'send',
              label: l10n.networkMapRouteSlotOrigin,
              hint: l10n.searchSlotOrigin,
              fieldKey: const Key('trainSearchDepartureField'),
              highContrast: highContrast,
              compact: true,
            ),
          ),
          Padding(
            padding: const EdgeInsets.only(left: 8, right: 8, bottom: 2),
            child: swapButton,
          ),
          Expanded(
            child: _stationInputField(
              slot: _StationSlot.arrival,
              controller: _arrivalController,
              iconName: 'map-pin',
              label: l10n.networkMapRouteSlotDestination,
              hint: l10n.searchSlotDestination,
              fieldKey: const Key('trainSearchArrivalField'),
              highContrast: highContrast,
              compact: true,
            ),
          ),
        ],
      ),
    );
  }

  Widget _stationInputField({
    required _StationSlot slot,
    required TextEditingController controller,
    required String iconName,
    required String label,
    required String hint,
    required Key fieldKey,
    required bool highContrast,
    required bool compact,
  }) {
    final borderColor = highContrast
        ? EasySubwayPalette.of(context).highContrastText
        : EasySubwayPalette.of(context).borderSubtle;
    final labelIconColor = _trainActionColor(
      highContrast: highContrast,
      colors: EasySubwayPalette.of(context),
    );
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Row(
          mainAxisSize: MainAxisSize.min,
          children: [
            AppSvgIcon.tabler(iconName, size: 15, color: labelIconColor),
            const SizedBox(width: 5),
            Flexible(
              child: Text(
                label,
                style: TextStyle(
                  fontSize: EasySubwayTypography.bodySmall,
                  fontWeight: EasySubwayFontWeight.emphasis,
                  color: EasySubwayPalette.of(context).contentPrimary,
                  height: 1.2,
                ),
              ),
            ),
          ],
        ),
        const SizedBox(height: 8),
        DecoratedBox(
          decoration: ShapeDecoration(
            color: EasySubwayPalette.of(context).surfaceSubtle,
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
            textAlign: compact ? TextAlign.center : TextAlign.start,
            textInputAction: TextInputAction.search,
            style: TextStyle(
              fontSize: EasySubwayTypography.title,
              fontWeight: EasySubwayFontWeight.emphasis,
              color: EasySubwayPalette.of(context).contentPrimary,
              letterSpacing: -0.3,
            ),
            decoration: InputDecoration(
              hintText: hint,
              hintStyle: TextStyle(
                fontSize: EasySubwayTypography.section,
                fontWeight: EasySubwayFontWeight.regular,
                color: EasySubwayPalette.of(context).contentMuted,
              ),
              border: InputBorder.none,
              isDense: true,
              constraints: const BoxConstraints(
                minHeight: EasySubwayTouchTarget.iconOnly,
              ),
              contentPadding: EdgeInsets.symmetric(
                horizontal: compact ? 10 : 12,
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
            Divider(
              height: 1,
              thickness: 1,
              color: EasySubwayPalette.of(context).borderSubtle,
            ),
            Padding(
              padding: const EdgeInsets.fromLTRB(16, 10, 8, 10),
              child: Wrap(
                crossAxisAlignment: WrapCrossAlignment.center,
                spacing: 8,
                children: [
                  Text(
                    error,
                    style: TextStyle(
                      fontSize: EasySubwayTypography.label,
                      color: EasySubwayPalette.of(context).statusDangerContent,
                    ),
                  ),
                  TextButton(
                    key: Key('trainSearchStationRetry-${slot.name}'),
                    onPressed: () => _retryStationSearch(slot),
                    child: Text(context.l10n.trainSearchStationRetry),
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
        Divider(
          height: 1,
          thickness: 1,
          color: EasySubwayPalette.of(context).borderSubtle,
        ),
        ColoredBox(
          color: EasySubwayPalette.of(context).surfaceSubtle,
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              for (var i = 0; i < _suggestions.length; i++) ...[
                if (i > 0)
                  Divider(
                    height: 1,
                    thickness: 1,
                    indent: 16,
                    endIndent: 16,
                    color: EasySubwayPalette.of(context).borderSubtle,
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
                          AppSvgIcon.tabler(
                            'map-pin',
                            size: 18,
                            color: EasySubwayPalette.of(
                              context,
                            ).contentSecondary,
                          ),
                          const SizedBox(width: 10),
                          Expanded(
                            child: Text(
                              _suggestions[i].name,
                              style: TextStyle(
                                fontSize: EasySubwayTypography.section,
                                fontWeight: EasySubwayFontWeight.regular,
                                color: EasySubwayPalette.of(
                                  context,
                                ).contentPrimary,
                              ),
                            ),
                          ),
                          AppSvgIcon.tabler(
                            'chevron-right',
                            size: 16,
                            color: EasySubwayPalette.of(context).contentMuted,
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
    required VoidCallback onTap,
    required FocusNode focusNode,
  }) {
    final iconColor = highContrast
        ? EasySubwayPalette.of(context).highContrastText
        : EasySubwayPalette.of(context).contentSecondary;

    return Semantics(
      button: true,
      enabled: !_loading,
      label: '$label $value',
      child: InkWell(
        key: key,
        focusNode: focusNode,
        onTap: _loading ? null : onTap,
        splashColor: Colors.transparent,
        highlightColor: Colors.transparent,
        splashFactory: NoSplash.splashFactory,
        child: ExcludeSemantics(
          child: ConstrainedBox(
            constraints: const BoxConstraints(minHeight: 60),
            child: Padding(
              padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 10),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                mainAxisAlignment: MainAxisAlignment.center,
                children: [
                  Text(
                    label,
                    style: TextStyle(
                      fontSize: EasySubwayTypography.label,
                      fontWeight: EasySubwayFontWeight.regular,
                      color: EasySubwayPalette.of(context).contentSecondary,
                      height: 1.25,
                    ),
                  ),
                  const SizedBox(height: 4),
                  Row(
                    crossAxisAlignment: CrossAxisAlignment.center,
                    children: [
                      Expanded(
                        child: Text(
                          value,
                          style: TextStyle(
                            fontSize: EasySubwayTypography.title,
                            fontWeight: EasySubwayFontWeight.emphasis,
                            color: EasySubwayPalette.of(context).contentPrimary,
                            letterSpacing: -0.2,
                            fontFeatures: _tabularFigures,
                            height: 1.3,
                          ),
                        ),
                      ),
                      const SizedBox(width: 12),
                      AppSvgIcon.tabler(iconName, size: 20, color: iconColor),
                    ],
                  ),
                ],
              ),
            ),
          ),
        ),
      ),
    );
  }
}
