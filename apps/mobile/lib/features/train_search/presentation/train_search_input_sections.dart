part of 'train_search_screen.dart';

extension _TrainSearchInputSections on _TrainSearchScreenState {
  Widget _stationRow({
    required _StationSlot slot,
    required TextEditingController controller,
    required String label,
    required Key key,
    required bool isDeparture,
  }) {
    final stackField = MediaQuery.textScalerOf(context).scale(16) > 26;
    final leadingIcon = Padding(
      padding: const EdgeInsets.all(1),
      child: SvgPicture.asset(
        isDeparture ? 'assets/icons/depart.svg' : 'assets/icons/arrive.svg',
        width: 22,
        height: 22,
        colorFilter: ColorFilter.mode(
          isDeparture
              ? EasySubwayAccessibleColors.mint
              : EasySubwayAccessibleColors.red,
          BlendMode.srcIn,
        ),
      ),
    );
    final labelText = Text(
      label,
      style: const TextStyle(
        fontSize: 18,
        fontWeight: EasySubwayFontWeight.regular,
        color: EasySubwayAccessibleColors.text,
      ),
    );
    final stationInput = Expanded(
      child: TextField(
        key: key,
        controller: controller,
        enabled: !_loading,
        textInputAction: TextInputAction.search,
        style: const TextStyle(
          fontSize: 20,
          fontWeight: EasySubwayFontWeight.regular,
          color: EasySubwayAccessibleColors.text,
        ),
        decoration: InputDecoration(
          hintText: isDeparture ? '출발역 입력' : '도착역 입력',
          hintStyle: const TextStyle(
            fontSize: 18,
            fontWeight: EasySubwayFontWeight.regular,
            color: EasySubwayAccessibleColors.mutedText,
          ),
          border: InputBorder.none,
          isDense: true,
          constraints: const BoxConstraints(
            minHeight: EasySubwayTouchTarget.iconOnly,
          ),
          // 줄 높이(20sp 글자 28dp)에 위아래 10dp를 더해 48dp를 채우므로 힌트·입력
          // 글자가 라벨·아이콘과 같은 가운데 줄에 온다.
          contentPadding: const EdgeInsets.symmetric(vertical: 10),
        ),
        onChanged: (value) {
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
        },
      ),
    );
    const searchIcon = AppSvgIcon.tabler(
      'search',
      size: 20,
      color: EasySubwayAccessibleColors.mutedText,
    );

    if (stackField) {
      return Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Row(children: [leadingIcon, const SizedBox(width: 8), labelText]),
          const SizedBox(height: 2),
          Row(children: [stationInput, searchIcon]),
        ],
      );
    }

    return Row(
      children: [
        leadingIcon,
        const SizedBox(width: 8),
        labelText,
        const SizedBox(width: 14),
        stationInput,
        searchIcon,
      ],
    );
  }

  Widget _suggestionList(_StationSlot slot) {
    if (_suggestionSlot != slot) {
      return const SizedBox.shrink();
    }
    if (_suggestionError case final String error) {
      return Semantics(
        liveRegion: true,
        child: Container(
          key: Key('trainSearchStationError-${slot.name}'),
          padding: const EdgeInsets.fromLTRB(12, 8, 4, 8),
          margin: const EdgeInsets.only(top: 4),
          decoration: ShapeDecoration(
            color: EasySubwayAccessibleColors.surface,
            shape: RoundedRectangleBorder(
              borderRadius: BorderRadius.circular(EasySubwayRadius.control),
              side: const BorderSide(color: EasySubwayAccessibleColors.line),
            ),
          ),
          child: Wrap(
            crossAxisAlignment: WrapCrossAlignment.center,
            children: [
              Text(
                error,
                style: const TextStyle(
                  fontSize: 13,
                  color: EasySubwayAccessibleColors.red,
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
      );
    }
    if (_suggestions.isEmpty) return const SizedBox.shrink();
    return Container(
      margin: const EdgeInsets.only(top: 4),
      decoration: ShapeDecoration(
        color: EasySubwayAccessibleColors.surface,
        shape: RoundedRectangleBorder(
          borderRadius: BorderRadius.circular(EasySubwayRadius.control),
          side: const BorderSide(color: EasySubwayAccessibleColors.line),
        ),
      ),
      child: Material(
        color: Colors.transparent,
        child: Column(
          children: [
            for (final station in _suggestions)
              ListTile(
                key: Key(
                  'trainSearchStationSuggestion-${slot.name}-${station.id}',
                ),
                title: Text(
                  station.name,
                  style: const TextStyle(
                    fontWeight: EasySubwayFontWeight.regular,
                    fontSize: 17,
                  ),
                ),
                subtitle: Text(
                  station.id,
                  style: const TextStyle(
                    fontSize: 13,
                    color: EasySubwayAccessibleColors.secondaryText,
                  ),
                ),
                trailing: const AppSvgIcon.tabler(
                  'chevron-right',
                  size: 16,
                  color: EasySubwayAccessibleColors.mutedText,
                ),
                onTap: () => _selectStation(slot, station),
              ),
          ],
        ),
      ),
    );
  }

  Widget _scheduleSelectionRow({
    required Key key,
    required Widget icon,
    required String label,
    required String value,
    required VoidCallback? onTap,
    String? semanticsLabel,
  }) {
    final stackField = MediaQuery.textScalerOf(context).scale(16) > 26;
    const chevron = AppSvgIcon.tabler(
      'chevron-down',
      color: EasySubwayAccessibleColors.mutedText,
      size: 20,
    );
    return Semantics(
      button: true,
      label: semanticsLabel ?? '$label $value',
      child: Material(
        color: EasySubwayAccessibleColors.surfaceScaffold,
        borderRadius: BorderRadius.circular(EasySubwayRadius.control),
        child: InkWell(
          key: key,
          onTap: _loading ? null : onTap,
          borderRadius: BorderRadius.circular(EasySubwayRadius.control),
          child: Container(
            padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 15),
            decoration: ShapeDecoration(
              shape: RoundedRectangleBorder(
                borderRadius: BorderRadius.circular(EasySubwayRadius.control),
                side: const BorderSide(color: EasySubwayAccessibleColors.line),
              ),
            ),
            child: stackField
                ? Column(
                    crossAxisAlignment: CrossAxisAlignment.stretch,
                    children: [
                      Row(
                        children: [
                          SizedBox(
                            width: 28,
                            height: 28,
                            child: Center(child: icon),
                          ),
                          const SizedBox(width: 8),
                          Expanded(
                            child: Text(
                              label,
                              style: const TextStyle(
                                fontSize: 16,
                                fontWeight: EasySubwayFontWeight.regular,
                                color: EasySubwayAccessibleColors.secondaryText,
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
                          fontWeight: EasySubwayFontWeight.regular,
                          color: EasySubwayAccessibleColors.text,
                        ),
                      ),
                    ],
                  )
                : Row(
                    children: [
                      SizedBox(
                        width: 28,
                        height: 28,
                        child: Center(child: icon),
                      ),
                      const SizedBox(width: 8),
                      SizedBox(
                        width: 72,
                        child: FittedBox(
                          fit: BoxFit.scaleDown,
                          alignment: Alignment.centerLeft,
                          child: Text(
                            label,
                            style: const TextStyle(
                              fontSize: 16,
                              fontWeight: EasySubwayFontWeight.regular,
                              color: EasySubwayAccessibleColors.secondaryText,
                            ),
                          ),
                        ),
                      ),
                      const Padding(
                        padding: EdgeInsets.symmetric(horizontal: 10),
                        child: Text(
                          'ㅣ',
                          style: TextStyle(
                            fontSize: 14,
                            fontWeight: EasySubwayFontWeight.regular,
                            color: EasySubwayAccessibleColors.line,
                          ),
                        ),
                      ),
                      Expanded(
                        child: Text(
                          value,
                          style: const TextStyle(
                            fontSize: 16,
                            fontWeight: EasySubwayFontWeight.regular,
                            color: EasySubwayAccessibleColors.text,
                          ),
                          overflow: TextOverflow.ellipsis,
                        ),
                      ),
                      chevron,
                    ],
                  ),
          ),
        ),
      ),
    );
  }
}
