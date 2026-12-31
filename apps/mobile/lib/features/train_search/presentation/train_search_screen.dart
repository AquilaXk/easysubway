import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:url_launcher/url_launcher.dart';

import '../../../accessible_design.dart';
import '../../../app/app_components.dart';
import '../../../core/l10n/l10n.dart';
import '../../../core/ui/app_svg_icon.dart';
import '../../../core/ui/subway_badge.dart';
import '../../../core/ui/subway_segmented_tabs.dart';
import '../../../design_tokens.dart';
import '../domain/train_booking_link.dart';
import '../domain/train_duration_formatter.dart';
import '../domain/train_search_models.dart';
import '../domain/train_search_scope_policy.dart';

part 'train_search_input_sections.dart';
part 'train_search_result_sections.dart';
part 'train_search_result_controls.dart';
part 'train_search_journey_card.dart';
part 'train_timetable_modal_content.dart';

const _tabularFigures = <FontFeature>[FontFeature.tabularFigures()];

bool _isHighSpeedTrain(TrainSearchTrainType type) =>
    type == TrainSearchTrainType.ktx ||
    type == TrainSearchTrainType.ktxSancheon;

Color _trainActionColor({
  required bool highContrast,
  required EasySubwayPalette colors,
}) => highContrast ? colors.highContrastPrimary : colors.accent;

Color _trainEmphasisColor({
  required bool highContrast,
  required EasySubwayPalette colors,
}) => highContrast ? colors.highContrastPrimary : colors.interactionOnBrand;

enum _StationSlot { departure, arrival }

class TrainSearchScreen extends StatefulWidget {
  const TrainSearchScreen({
    required this.repository,
    this.now = DateTime.now,
    this.onLaunchUrl,
    super.key,
  });

  final TrainSearchRepository repository;
  final DateTime Function() now;
  final Future<bool> Function(Uri uri)? onLaunchUrl;

  @override
  State<TrainSearchScreen> createState() => _TrainSearchScreenState();
}

class _TrainSearchScreenState extends State<TrainSearchScreen> {
  static const _stationDebounceDuration = Duration(milliseconds: 300);

  final _departureController = TextEditingController();
  final _arrivalController = TextEditingController();
  final _departureDateFocusNode = FocusNode();
  final _returnDateFocusNode = FocusNode();
  final _departureTimeFocusNode = FocusNode();
  final _trainTypeFocusNode = FocusNode();
  TrainStation? _departure;
  TrainStation? _arrival;
  _StationSlot? _suggestionSlot;
  List<TrainStation> _suggestions = const [];
  String? _suggestionError;
  Timer? _stationDebounce;
  int _stationRequestToken = 0;
  int _searchRequestToken = 0;
  late DateTime _departureDate;
  DateTime? _returnDate;
  int? _departureMinHour;
  TrainSearchTrainType? _trainType;
  TrainSearchTrainType? _outboundFilterType;
  TrainSearchTrainType? _inboundFilterType;
  bool _roundTrip = false;
  bool _loading = false;
  TrainSearchResult? _result;
  bool _resultIsRoundTrip = false;
  String? _error;

  @override
  void initState() {
    super.initState();
    _departureDate = _currentServiceDay();
  }

  @override
  void dispose() {
    _stationDebounce?.cancel();
    _departureController.dispose();
    _arrivalController.dispose();
    _departureDateFocusNode.dispose();
    _returnDateFocusNode.dispose();
    _departureTimeFocusNode.dispose();
    _trainTypeFocusNode.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    final highContrast = MediaQuery.highContrastOf(context);
    final brandActionColor = _trainActionColor(
      highContrast: highContrast,
      colors: EasySubwayPalette.of(context),
    );
    final borderColor = highContrast
        ? EasySubwayPalette.of(context).highContrastText
        : EasySubwayPalette.of(context).borderSubtle;

    return Scaffold(
      backgroundColor: EasySubwayPalette.of(context).surfaceScaffold,
      appBar: easySubwayPageAppBar(
        context,
        title: l10n.networkMapMenuTrainSearch,
        dividerKey: const Key('trainSearchHeaderDivider'),
      ),
      body: SafeArea(
        child: ListView(
          key: const Key('trainSearchScrollView'),
          padding: const EdgeInsets.fromLTRB(16, 12, 16, 24),
          children: [
            SubwaySegmentedTabs<bool>(
              key: const Key('trainSearchTripType'),
              options: [
                SubwaySegmentOption<bool>(
                  value: false,
                  label: l10n.trainSearchTripOneWay,
                  itemKey: const Key('trainSearchTripType-oneWay'),
                ),
                SubwaySegmentOption<bool>(
                  value: true,
                  label: l10n.trainSearchTripRoundTrip,
                  itemKey: const Key('trainSearchTripType-roundTrip'),
                ),
              ],
              selectedValue: _roundTrip,
              onChanged: _loading
                  ? null
                  : (roundTrip) {
                      if (_roundTrip == roundTrip) return;
                      setState(() {
                        _roundTrip = roundTrip;
                        _returnDate = _roundTrip ? _departureDate : null;
                        _clearResult();
                      });
                    },
            ),
            const SizedBox(height: 12),

            // 통합 조회 조건 카드: 출발·도착 선택 + 일정·시각·열차종류
            DecoratedBox(
              decoration: ShapeDecoration(
                color: EasySubwayPalette.of(context).surfaceDefault,
                shape: RoundedRectangleBorder(
                  borderRadius: BorderRadius.circular(EasySubwayRadius.control),
                  side: BorderSide(
                    color: borderColor,
                    width: highContrast ? 1.5 : 1,
                  ),
                ),
              ),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  _stationPairSection(highContrast: highContrast),
                  _suggestionList(_StationSlot.departure),
                  _suggestionList(_StationSlot.arrival),
                  Divider(height: 1, thickness: 1, color: borderColor),
                  Padding(
                    padding: const EdgeInsets.fromLTRB(16, 14, 16, 4),
                    child: Text(
                      l10n.trainSearchSectionSchedule,
                      style: TextStyle(
                        fontSize: EasySubwayTypography.body,
                        fontWeight: EasySubwayFontWeight.emphasis,
                        color: EasySubwayPalette.of(context).contentPrimary,
                        letterSpacing: -0.2,
                      ),
                    ),
                  ),
                  _scheduleSelectionRow(
                    key: const Key('trainSearchDepartureDateButton'),
                    iconName: 'calendar',
                    label: l10n.trainSearchOutboundDate,
                    value: _formatDateWithWeekday(_departureDate),
                    highContrast: highContrast,
                    focusNode: _departureDateFocusNode,
                    onTap: () => _pickDate(returnDate: false),
                  ),
                  if (_roundTrip) ...[
                    _insetDivider(borderColor),
                    _scheduleSelectionRow(
                      key: const Key('trainSearchReturnDateButton'),
                      iconName: 'calendar',
                      label: l10n.trainSearchReturnDate,
                      value: _formatDateWithWeekday(
                        _returnDate ?? _departureDate,
                      ),
                      highContrast: highContrast,
                      focusNode: _returnDateFocusNode,
                      onTap: () => _pickDate(returnDate: true),
                    ),
                  ],
                  _insetDivider(borderColor),
                  _scheduleSelectionRow(
                    key: const Key('trainSearchDepartureTimeField'),
                    iconName: 'clock',
                    label: l10n.trainSearchDepartureTime,
                    value: _formatMinHour(_departureMinHour, l10n),
                    highContrast: highContrast,
                    focusNode: _departureTimeFocusNode,
                    onTap: _pickDepartureTime,
                  ),
                  _insetDivider(borderColor),
                  _scheduleSelectionRow(
                    key: const Key('trainSearchTrainTypeField'),
                    iconName: 'train',
                    label: l10n.trainSearchTrainType,
                    value:
                        _trainType?.labelOf(l10n) ??
                        l10n.trainSearchAllTrainTypes,
                    highContrast: highContrast,
                    focusNode: _trainTypeFocusNode,
                    onTap: _pickTrainType,
                  ),
                  const SizedBox(height: 4),
                ],
              ),
            ),

            const SizedBox(height: 14),

            // 열차 조회 기본 CTA
            ConstrainedBox(
              constraints: const BoxConstraints(
                minWidth: double.infinity,
                minHeight: 54,
              ),
              child: FilledButton(
                key: const Key('trainSearchSubmitButton'),
                onPressed: _loading ? null : _submit,
                style: FilledButton.styleFrom(
                  backgroundColor: brandActionColor,
                  foregroundColor: EasySubwayPalette.of(context).onPrimary,
                  shape: RoundedRectangleBorder(
                    borderRadius: BorderRadius.circular(
                      EasySubwayRadius.control,
                    ),
                  ),
                  elevation: 0,
                ),
                child: Text(
                  l10n.trainSearchSubmit,
                  style: TextStyle(
                    fontSize: EasySubwayTypography.title,
                    fontWeight: EasySubwayFontWeight.emphasis,
                    color: EasySubwayPalette.of(context).onPrimary,
                    letterSpacing: -0.2,
                  ),
                ),
              ),
            ),

            const SizedBox(height: 16),
            _resultBody(),
          ],
        ),
      ),
    );
  }

  Widget _insetDivider(Color color) =>
      Divider(height: 1, thickness: 1, color: color, indent: 16, endIndent: 16);

  void _updateState(VoidCallback fn) => setState(fn);

  String _weekdayOf(DateTime date, AppLocalizations l10n) {
    return switch (date.weekday) {
      DateTime.monday => l10n.weekdayShortMon,
      DateTime.tuesday => l10n.weekdayShortTue,
      DateTime.wednesday => l10n.weekdayShortWed,
      DateTime.thursday => l10n.weekdayShortThu,
      DateTime.friday => l10n.weekdayShortFri,
      DateTime.saturday => l10n.weekdayShortSat,
      _ => l10n.weekdayShortSun,
    };
  }

  String _formatMinHour(int? hour, AppLocalizations l10n) => hour == null
      ? l10n.trainSearchAllHours
      : l10n.trainSearchHourFrom(hour.toString().padLeft(2, '0'));

  Future<void> _loadStations(
    _StationSlot slot,
    String query,
    int requestToken,
  ) async {
    final normalized = query.trim();
    try {
      final stations = await widget.repository.stations(
        normalized,
        type: _trainType,
      );
      if (!mounted || requestToken != _stationRequestToken) return;
      setState(() {
        _suggestionSlot = slot;
        _suggestions = stations;
        _suggestionError = null;
      });
    } on TrainSearchException catch (error) {
      if (!mounted || requestToken != _stationRequestToken) return;
      setState(() {
        _suggestionSlot = slot;
        _suggestions = const [];
        _suggestionError = error.messageOf(context.l10n);
      });
    }
  }

  void _retryStationSearch(_StationSlot slot) {
    _stationDebounce?.cancel();
    final query = slot == _StationSlot.departure
        ? _departureController.text
        : _arrivalController.text;
    final requestToken = ++_stationRequestToken;
    setState(() {
      _suggestionSlot = slot;
      _suggestions = const [];
      _suggestionError = null;
    });
    unawaited(_loadStations(slot, query, requestToken));
  }

  void _selectStation(_StationSlot slot, TrainStation station) {
    _stationDebounce?.cancel();
    _stationRequestToken++;
    setState(() {
      if (slot == _StationSlot.departure) {
        _departure = station;
        _departureController.text = station.name;
      } else {
        _arrival = station;
        _arrivalController.text = station.name;
      }
      _suggestionSlot = null;
      _suggestions = const [];
      _suggestionError = null;
      _clearResult();
    });
  }

  void _swapStations() {
    _stationDebounce?.cancel();
    _stationRequestToken++;
    setState(() {
      final station = _departure;
      _departure = _arrival;
      _arrival = station;
      final text = _departureController.text;
      _departureController.text = _arrivalController.text;
      _arrivalController.text = text;
      _suggestionSlot = null;
      _suggestions = const [];
      _suggestionError = null;
      _clearResult();
    });
  }

  Future<void> _pickDate({
    required bool returnDate,
    bool resubmitOnSelect = false,
  }) async {
    _stationDebounce?.cancel();
    FocusScope.of(context).unfocus();
    final serviceDay = _currentServiceDay();
    final lastDate = _maxServiceDay(serviceDay);
    final rawFirstDate = returnDate && _departureDate.isAfter(serviceDay)
        ? _departureDate
        : serviceDay;
    final firstDate = rawFirstDate.isAfter(lastDate) ? lastDate : rawFirstDate;
    final rawInitialDate = returnDate
        ? (_returnDate ?? _departureDate)
        : _departureDate;
    final initialDate = rawInitialDate.isBefore(firstDate)
        ? firstDate
        : (rawInitialDate.isAfter(lastDate) ? lastDate : rawInitialDate);
    final selected = await showDatePicker(
      context: context,
      initialDate: initialDate,
      firstDate: firstDate,
      lastDate: lastDate,
      initialEntryMode: DatePickerEntryMode.calendarOnly,
    );
    if (!mounted) return;
    (returnDate ? _returnDateFocusNode : _departureDateFocusNode)
        .requestFocus();
    if (selected == null) return;
    setState(() {
      if (returnDate) {
        _returnDate = selected;
      } else {
        _departureDate = selected;
        if (_returnDate != null && _returnDate!.isBefore(selected)) {
          _returnDate = selected;
        }
      }
      if (!resubmitOnSelect) {
        _clearResult();
      }
    });
    if (resubmitOnSelect) {
      unawaited(_submit());
    }
  }

  String _formatDateWithWeekday(DateTime value) =>
      '${_formatDate(value)} (${_weekdayOf(value, context.l10n)})';

  Future<void> _pickDepartureTime() async {
    _stationDebounce?.cancel();
    FocusScope.of(context).unfocus();
    final result = await showModalBottomSheet<({bool chosen, int? hour})>(
      context: context,
      isScrollControlled: true,
      backgroundColor: EasySubwayPalette.of(context).surfaceDefault,
      shape: const RoundedRectangleBorder(
        borderRadius: BorderRadius.vertical(
          top: Radius.circular(EasySubwayRadius.control),
        ),
      ),
      builder: (modalContext) {
        final highContrast = MediaQuery.highContrastOf(modalContext);
        final selectedColor = _trainEmphasisColor(
          highContrast: highContrast,
          colors: EasySubwayPalette.of(context),
        );
        return SafeArea(
          child: ConstrainedBox(
            constraints: BoxConstraints(
              maxHeight: MediaQuery.sizeOf(modalContext).height * 0.65,
            ),
            child: Padding(
              padding: const EdgeInsets.only(top: 8, bottom: 12),
              child: Column(
                mainAxisSize: MainAxisSize.min,
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  _sheetHeader(
                    title: context.l10n.trainSearchDepartureTimeSheetTitle,
                    closeKey: const Key('trainSearchDepartureTimeCloseButton'),
                    onClose: () => Navigator.of(modalContext).pop(),
                  ),
                  Divider(
                    height: 1,
                    color: EasySubwayPalette.of(context).borderSubtle,
                  ),
                  Flexible(
                    child: ListView(
                      shrinkWrap: true,
                      children: [
                        _sheetOptionRow(
                          key: const Key('trainSearchDepartureTimeOption-ALL'),
                          label: context.l10n.trainSearchAllHours,
                          selected: _departureMinHour == null,
                          selectedColor: selectedColor,
                          onTap: () => Navigator.of(
                            modalContext,
                          ).pop((chosen: true, hour: null)),
                        ),
                        for (var hour = 0; hour < 24; hour++)
                          _sheetOptionRow(
                            key: Key(
                              'trainSearchDepartureTimeOption-${hour.toString().padLeft(2, '0')}',
                            ),
                            label: context.l10n.trainSearchHourFrom(
                              hour.toString().padLeft(2, '0'),
                            ),
                            selected: _departureMinHour == hour,
                            selectedColor: selectedColor,
                            onTap: () => Navigator.of(
                              modalContext,
                            ).pop((chosen: true, hour: hour)),
                          ),
                      ],
                    ),
                  ),
                ],
              ),
            ),
          ),
        );
      },
    );
    if (!mounted) return;
    _departureTimeFocusNode.requestFocus();
    if (result == null || !result.chosen) return;
    setState(() {
      _departureMinHour = result.hour;
    });
  }

  Future<void> _pickTrainType() async {
    _stationDebounce?.cancel();
    FocusScope.of(context).unfocus();
    final result =
        await showModalBottomSheet<({bool chosen, TrainSearchTrainType? type})>(
          context: context,
          isScrollControlled: true,
          backgroundColor: EasySubwayPalette.of(context).surfaceDefault,
          shape: const RoundedRectangleBorder(
            borderRadius: BorderRadius.vertical(
              top: Radius.circular(EasySubwayRadius.control),
            ),
          ),
          builder: (modalContext) {
            final highContrast = MediaQuery.highContrastOf(modalContext);
            final selectedColor = _trainEmphasisColor(
              highContrast: highContrast,
              colors: EasySubwayPalette.of(context),
            );
            return SafeArea(
              child: Padding(
                padding: const EdgeInsets.only(top: 8, bottom: 12),
                child: Column(
                  mainAxisSize: MainAxisSize.min,
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    _sheetHeader(
                      title: context.l10n.trainSearchTrainTypeSheetTitle,
                      closeKey: const Key('trainSearchTrainTypeCloseButton'),
                      onClose: () => Navigator.of(modalContext).pop(),
                    ),
                    Divider(
                      height: 1,
                      color: EasySubwayPalette.of(context).borderSubtle,
                    ),
                    Flexible(
                      child: SingleChildScrollView(
                        child: Column(
                          mainAxisSize: MainAxisSize.min,
                          children: [
                            _sheetOptionRow(
                              key: const Key('trainSearchTrainTypeOption-ALL'),
                              label: context.l10n.trainSearchAllTrainTypes,
                              selected: _trainType == null,
                              selectedColor: selectedColor,
                              onTap: () => Navigator.of(
                                modalContext,
                              ).pop((chosen: true, type: null)),
                            ),
                            for (final type in TrainSearchTrainType.values)
                              _sheetOptionRow(
                                key: Key(
                                  'trainSearchTrainTypeOption-${type.apiValue}',
                                ),
                                label: type.labelOf(context.l10n),
                                selected: _trainType == type,
                                selectedColor: selectedColor,
                                onTap: () => Navigator.of(
                                  modalContext,
                                ).pop((chosen: true, type: type)),
                              ),
                          ],
                        ),
                      ),
                    ),
                  ],
                ),
              ),
            );
          },
        );
    if (!mounted) return;
    _trainTypeFocusNode.requestFocus();
    if (result == null || !result.chosen) return;
    setState(() {
      _trainType = result.type;
      _clearResult();
    });
  }

  Widget _sheetHeader({
    required String title,
    required Key closeKey,
    required VoidCallback onClose,
  }) {
    return Padding(
      padding: const EdgeInsets.fromLTRB(20, 4, 8, 4),
      child: Row(
        mainAxisAlignment: MainAxisAlignment.spaceBetween,
        children: [
          Expanded(
            child: Semantics(
              header: true,
              child: Text(
                title,
                style: TextStyle(
                  fontSize: EasySubwayTypography.title,
                  fontWeight: EasySubwayFontWeight.emphasis,
                  color: EasySubwayPalette.of(context).contentPrimary,
                ),
              ),
            ),
          ),
          IconButton(
            key: closeKey,
            style: IconButton.styleFrom(
              minimumSize: const Size.square(EasySubwayTouchTarget.iconOnly),
              tapTargetSize: MaterialTapTargetSize.shrinkWrap,
              padding: EdgeInsets.zero,
            ),
            icon: AppSvgIcon.tabler(
              'x',
              size: 22,
              color: EasySubwayPalette.of(context).contentPrimary,
            ),
            onPressed: onClose,
            tooltip: context.l10n.commonClose,
          ),
        ],
      ),
    );
  }

  Widget _sheetOptionRow({
    required Key key,
    required String label,
    required bool selected,
    required Color selectedColor,
    required VoidCallback onTap,
  }) {
    return Semantics(
      key: key,
      container: true,
      button: true,
      selected: selected,
      label: label,
      onTap: onTap,
      child: ExcludeSemantics(
        child: InkWell(
          onTap: onTap,
          splashColor: Colors.transparent,
          highlightColor: Colors.transparent,
          splashFactory: NoSplash.splashFactory,
          child: ConstrainedBox(
            constraints: const BoxConstraints(
              minHeight: EasySubwayTouchTarget.general,
            ),
            child: Padding(
              padding: const EdgeInsets.symmetric(horizontal: 20, vertical: 12),
              child: Row(
                children: [
                  Expanded(
                    child: Text(
                      label,
                      style: TextStyle(
                        fontSize: EasySubwayTypography.section,
                        fontWeight: selected
                            ? EasySubwayFontWeight.emphasis
                            : EasySubwayFontWeight.regular,
                        color: selected
                            ? selectedColor
                            : EasySubwayPalette.of(context).contentPrimary,
                      ),
                    ),
                  ),
                  if (selected)
                    AppSvgIcon.tabler('check', size: 20, color: selectedColor),
                ],
              ),
            ),
          ),
        ),
      ),
    );
  }

  DateTime _maxServiceDay([DateTime? serviceDay]) {
    final base = serviceDay ?? _currentServiceDay();
    return DateTime(base.year + 1, base.month, base.day);
  }

  bool get _canGoPreviousDay => _departureDate.isAfter(_currentServiceDay());

  bool get _canGoNextDay => _departureDate.isBefore(_maxServiceDay());

  bool get _canGoPreviousReturnDay =>
      (_returnDate ?? _departureDate).isAfter(_departureDate);

  bool get _canGoNextReturnDay =>
      (_returnDate ?? _departureDate).isBefore(_maxServiceDay());

  void _goToPreviousDay() {
    if (!_canGoPreviousDay) return;
    setState(() {
      _departureDate = _departureDate.subtract(const Duration(days: 1));
    });
    unawaited(_submit());
  }

  void _goToNextDay() {
    if (!_canGoNextDay) return;
    setState(() {
      _departureDate = _departureDate.add(const Duration(days: 1));
      if (_roundTrip &&
          _returnDate != null &&
          _returnDate!.isBefore(_departureDate)) {
        _returnDate = _departureDate;
      }
    });
    unawaited(_submit());
  }

  void _goToPreviousReturnDay() {
    if (!_canGoPreviousReturnDay) return;
    setState(() {
      _returnDate = (_returnDate ?? _departureDate).subtract(
        const Duration(days: 1),
      );
    });
    unawaited(_submit());
  }

  void _goToNextReturnDay() {
    if (!_canGoNextReturnDay) return;
    setState(() {
      _returnDate = (_returnDate ?? _departureDate).add(
        const Duration(days: 1),
      );
    });
    unawaited(_submit());
  }

  Future<void> _submit() async {
    if (_loading) return;
    final departure = _departure;
    final arrival = _arrival;
    final l10n = context.l10n;
    if (departure == null || arrival == null) {
      setState(() => _error = l10n.trainSearchSelectStationsError);
      return;
    }
    if (departure.id == arrival.id) {
      setState(() => _error = l10n.trainSearchSameStationError);
      return;
    }
    final serviceDay = _currentServiceDay();
    if (_departureDate.isBefore(serviceDay)) {
      setState(() {
        _departureDate = serviceDay;
        if (_roundTrip &&
            (_returnDate == null || _returnDate!.isBefore(serviceDay))) {
          _returnDate = serviceDay;
        }
        _clearResult();
        _error = l10n.trainSearchPastDateAdjusted;
      });
      return;
    }
    final requestToken = ++_searchRequestToken;
    final isRoundTrip = _roundTrip;
    setState(() {
      _loading = true;
      _result = null;
      _resultIsRoundTrip = false;
      _error = null;
    });
    try {
      final result = await widget.repository.search(
        TrainSearchCriteria(
          departure: departure,
          arrival: arrival,
          departureDate: _departureDate,
          returnDate: _roundTrip ? _returnDate : null,
          trainType: _trainType,
        ),
      );
      if (!mounted || requestToken != _searchRequestToken) return;
      setState(() {
        _loading = false;
        _result = result;
        _resultIsRoundTrip = isRoundTrip;
        _outboundFilterType = null;
        _inboundFilterType = null;
      });
    } on TrainSearchException catch (error) {
      if (!mounted || requestToken != _searchRequestToken) return;
      setState(() {
        _loading = false;
        _result = null;
        _resultIsRoundTrip = false;
        _outboundFilterType = null;
        _inboundFilterType = null;
        _error = error.messageOf(context.l10n);
      });
    }
  }

  void _clearResult() {
    _searchRequestToken++;
    _result = null;
    _resultIsRoundTrip = false;
    _outboundFilterType = null;
    _inboundFilterType = null;
    _error = null;
  }

  DateTime _currentServiceDay() {
    final koreaNow = widget.now().toUtc().add(const Duration(hours: 9));
    final calendarDay = _dateOnly(koreaNow);
    return koreaNow.hour < 3
        ? calendarDay.subtract(const Duration(days: 1))
        : calendarDay;
  }

  DateTime _dateOnly(DateTime value) =>
      DateTime(value.year, value.month, value.day);

  String _formatDate(DateTime value) =>
      '${value.year}.${value.month.toString().padLeft(2, '0')}.'
      '${value.day.toString().padLeft(2, '0')}';

  String _formatTime(DateTime value) {
    final koreaTime = _koreaTime(value);
    return '${koreaTime.hour.toString().padLeft(2, '0')}:'
        '${koreaTime.minute.toString().padLeft(2, '0')}';
  }

  String _formatArrivalTime(TrainJourney journey) {
    final l10n = context.l10n;
    final time = _formatTime(journey.arrivalAt);
    final departure = _koreaTime(journey.departureAt);
    final arrival = _koreaTime(journey.arrivalAt);
    final departureDay = DateTime.utc(
      departure.year,
      departure.month,
      departure.day,
    );
    final arrivalDay = DateTime.utc(arrival.year, arrival.month, arrival.day);
    final dayOffset = arrivalDay.difference(departureDay).inDays;
    return switch (dayOffset) {
      0 => time,
      1 => l10n.trainSearchArrivalNextDay(time),
      _ => l10n.trainSearchArrivalDaysLater(dayOffset, time),
    };
  }

  String _formatFare(int won) => won > 0
      ? context.l10n.trainSearchFareWon(_formatNumber(won))
      : context.l10n.trainSearchFareCheck;

  DateTime _legBaseKstDay(List<TrainJourney> journeys, DateTime legDate) {
    DateTime? earliestDay;
    for (final journey in journeys) {
      final korea = _koreaTime(journey.departureAt);
      final day = DateTime.utc(korea.year, korea.month, korea.day);
      if (earliestDay == null || day.isBefore(earliestDay)) {
        earliestDay = day;
      }
    }
    if (earliestDay != null) {
      final hasDaytimeOnEarliest = journeys.any((journey) {
        final korea = _koreaTime(journey.departureAt);
        final day = DateTime.utc(korea.year, korea.month, korea.day);
        return day == earliestDay && korea.hour >= 3;
      });
      if (hasDaytimeOnEarliest) return earliestDay;
    }
    return DateTime.utc(legDate.year, legDate.month, legDate.day);
  }

  int _effectiveDepartureHour(DateTime value, DateTime baseKstDay) {
    final korea = _koreaTime(value);
    final journeyDay = DateTime.utc(korea.year, korea.month, korea.day);
    final dayOffset = journeyDay.difference(baseKstDay).inDays;
    final normalizedOffset = dayOffset > 0 ? dayOffset : 0;
    return normalizedOffset * 24 + korea.hour;
  }

  DateTime _koreaTime(DateTime value) =>
      value.toUtc().add(const Duration(hours: 9));

  String _formatNumber(int value) {
    final digits = value.toString();
    final buffer = StringBuffer();
    for (var index = 0; index < digits.length; index++) {
      if (index > 0 && (digits.length - index) % 3 == 0) buffer.write(',');
      buffer.write(digits[index]);
    }
    return buffer.toString();
  }
}
