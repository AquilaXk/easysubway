import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_svg/flutter_svg.dart';
import 'package:url_launcher/url_launcher.dart';

import '../../../accessible_design.dart';
import '../../../app/easy_subway_family_app_bar.dart';
import '../../../core/ui/app_svg_icon.dart';
import '../../../core/ui/subway_badge.dart';
import '../../../core/ui/subway_segmented_tabs.dart';
import '../../../design_tokens.dart';
import '../domain/train_search_models.dart';
import '../domain/train_search_scope_policy.dart';

part 'train_search_input_sections.dart';
part 'train_search_result_sections.dart';
part 'train_timetable_modal_content.dart';

Color _trainOperatorBadgeColor(TrainSearchTrainType trainType) =>
    trainType == TrainSearchTrainType.srt
    ? const Color(0xFF8B1538)
    : const Color(0xFF003893);

Color _trainModalPrimaryColor(
  TrainSearchTrainType trainType, {
  required bool highContrast,
}) => trainType == TrainSearchTrainType.srt
    ? const Color(0xFF8B1538)
    : (highContrast
          ? EasySubwayAccessibleColors.highContrastPrimary
          : EasySubwayAccessibleColors.interactionOnBrand);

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
  TrainSearchTrainType? _trainType;
  TrainSearchTrainType? _resultsFilterType;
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
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final highContrast = MediaQuery.highContrastOf(context);
    final brandActionColor = highContrast
        ? EasySubwayAccessibleColors.highContrastPrimary
        : EasySubwayAccessibleColors.primary;
    return Scaffold(
      backgroundColor: EasySubwayAccessibleColors.surfaceScaffold,
      appBar: EasySubwayFamilyAppBar(
        title: Builder(
          builder: (context) {
            final appBarTheme = Theme.of(context).appBarTheme;
            final titleColor = highContrast
                ? (appBarTheme.foregroundColor ??
                      EasySubwayAccessibleColors.highContrastText)
                : EasySubwayAccessibleColors.onPrimary;
            final baseStyle =
                appBarTheme.titleTextStyle ??
                Theme.of(context).textTheme.titleLarge;
            return Text(
              '기차 조회',
              style: (baseStyle ?? const TextStyle()).copyWith(
                color: titleColor,
                fontSize: 22,
                fontWeight: EasySubwayFontWeight.emphasis,
                letterSpacing: -0.4,
              ),
            );
          },
        ),
        dividerKey: const Key('trainSearchHeaderDivider'),
      ),
      body: SafeArea(
        child: ListView(
          key: const Key('trainSearchScrollView'),
          padding: const EdgeInsets.fromLTRB(16, 16, 16, 24),
          children: [
            // Main Station Selection Card
            DecoratedBox(
              decoration: ShapeDecoration(
                color: EasySubwayAccessibleColors.surface,
                shape: RoundedRectangleBorder(
                  borderRadius: BorderRadius.circular(EasySubwayRadius.control),
                  side: const BorderSide(
                    color: EasySubwayAccessibleColors.line,
                  ),
                ),
              ),
              child: Stack(
                alignment: Alignment.centerRight,
                children: [
                  Column(
                    children: [
                      // Departure Row
                      Padding(
                        padding: const EdgeInsets.fromLTRB(16, 14, 56, 12),
                        child: _stationRow(
                          slot: _StationSlot.departure,
                          controller: _departureController,
                          label: '출발',
                          key: const Key('trainSearchDepartureField'),
                          isDeparture: true,
                        ),
                      ),
                      const Divider(
                        height: 1,
                        thickness: 1,
                        color: EasySubwayAccessibleColors.line,
                        indent: 16,
                        endIndent: 56,
                      ),
                      // Arrival Row
                      Padding(
                        padding: const EdgeInsets.fromLTRB(16, 12, 56, 14),
                        child: _stationRow(
                          slot: _StationSlot.arrival,
                          controller: _arrivalController,
                          label: '도착',
                          key: const Key('trainSearchArrivalField'),
                          isDeparture: false,
                        ),
                      ),
                    ],
                  ),
                  // Center Swap Button
                  Positioned(
                    right: 12,
                    child: Semantics(
                      button: true,
                      label: '출발역과 도착역 맞바꾸기',
                      child: Material(
                        color: EasySubwayAccessibleColors.surfaceDefault,
                        shape: const CircleBorder(),
                        elevation: 0,
                        child: InkWell(
                          key: const Key('trainSearchSwapButton'),
                          customBorder: const CircleBorder(),
                          splashColor: Colors.transparent,
                          highlightColor: Colors.transparent,
                          onTap: _loading ? null : _swapStations,
                          child: Tooltip(
                            message: '출발역과 도착역 맞바꾸기',
                            child: DecoratedBox(
                              decoration: const ShapeDecoration(
                                shape: CircleBorder(
                                  side: BorderSide(
                                    color:
                                        EasySubwayAccessibleColors.borderSubtle,
                                    width: 1,
                                  ),
                                ),
                              ),
                              child: SizedBox(
                                width: EasySubwayTouchTarget.iconOnly,
                                height: EasySubwayTouchTarget.iconOnly,
                                child: Center(
                                  child: SvgPicture.asset(
                                    'assets/icons/transfer.svg',
                                    width: 20,
                                    height: 20,
                                    colorFilter: ColorFilter.mode(
                                      highContrast
                                          ? EasySubwayAccessibleColors
                                                .highContrastText
                                          : EasySubwayAccessibleColors
                                                .interactionOnBrand,
                                      BlendMode.srcIn,
                                    ),
                                  ),
                                ),
                              ),
                            ),
                          ),
                        ),
                      ),
                    ),
                  ),
                ],
              ),
            ),
            _suggestionList(_StationSlot.departure),
            _suggestionList(_StationSlot.arrival),

            const SizedBox(height: 14),

            // Schedule Section
            Container(
              padding: const EdgeInsets.all(16),
              decoration: ShapeDecoration(
                color: EasySubwayAccessibleColors.surface,
                shape: RoundedRectangleBorder(
                  borderRadius: BorderRadius.circular(EasySubwayRadius.control),
                  side: const BorderSide(
                    color: EasySubwayAccessibleColors.line,
                  ),
                ),
              ),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  SizedBox(
                    width: double.infinity,
                    child: Wrap(
                      alignment: WrapAlignment.spaceBetween,
                      crossAxisAlignment: WrapCrossAlignment.center,
                      spacing: 8,
                      runSpacing: 6,
                      children: [
                        const Text(
                          '일정 선택',
                          style: TextStyle(
                            fontSize: 18,
                            fontWeight: EasySubwayFontWeight.emphasis,
                            color: EasySubwayAccessibleColors.text,
                          ),
                        ),
                        // Roundtrip Toggle / Segment
                        Semantics(
                          label: '여정 종류',
                          child: InkWell(
                            key: const Key('trainSearchTripType'),
                            onTap: _loading
                                ? null
                                : () {
                                    setState(() {
                                      _roundTrip = !_roundTrip;
                                      _returnDate = _roundTrip
                                          ? _departureDate
                                          : null;
                                      _clearResult();
                                    });
                                  },
                            borderRadius: BorderRadius.circular(
                              EasySubwayRadius.control,
                            ),
                            child: ConstrainedBox(
                              constraints: const BoxConstraints(
                                minHeight: EasySubwayTouchTarget.iconOnly,
                              ),
                              child: Padding(
                                padding: const EdgeInsets.symmetric(
                                  horizontal: 8,
                                  vertical: 6,
                                ),
                                child: Row(
                                  mainAxisSize: MainAxisSize.min,
                                  children: [
                                    AppSvgIcon.tabler(
                                      _roundTrip ? 'square-check' : 'square',
                                      size: 22,
                                      color: _roundTrip
                                          ? brandActionColor
                                          : EasySubwayAccessibleColors
                                                .mutedText,
                                    ),
                                    const SizedBox(width: 4),
                                    const Text(
                                      '왕복',
                                      style: TextStyle(
                                        fontSize: 16,
                                        fontWeight:
                                            EasySubwayFontWeight.regular,
                                        color: EasySubwayAccessibleColors
                                            .secondaryText,
                                      ),
                                    ),
                                  ],
                                ),
                              ),
                            ),
                          ),
                        ),
                      ],
                    ),
                  ),
                  const SizedBox(height: 14),

                  // Going Day Button
                  _scheduleSelectionRow(
                    key: const Key('trainSearchDepartureDateButton'),
                    icon: SvgPicture.asset(
                      'assets/icons/calendar.svg',
                      width: 22,
                      height: 22,
                      colorFilter: ColorFilter.mode(
                        brandActionColor,
                        BlendMode.srcIn,
                      ),
                    ),
                    label: '가는 날',
                    value: _formatDateWithWeekday(_departureDate),
                    onTap: () => _pickDate(returnDate: false),
                  ),
                  if (_roundTrip) ...[
                    const SizedBox(height: 10),
                    _scheduleSelectionRow(
                      key: const Key('trainSearchReturnDateButton'),
                      icon: SvgPicture.asset(
                        'assets/icons/calendar.svg',
                        width: 22,
                        height: 22,
                        colorFilter: ColorFilter.mode(
                          brandActionColor,
                          BlendMode.srcIn,
                        ),
                      ),
                      label: '오는 날',
                      value: _formatDateWithWeekday(
                        _returnDate ?? _departureDate,
                      ),
                      onTap: () => _pickDate(returnDate: true),
                    ),
                  ],

                  const SizedBox(height: 10),

                  // Train Type Row
                  _scheduleSelectionRow(
                    key: const Key('trainSearchTrainTypeField'),
                    icon: SvgPicture.asset(
                      'assets/icons/train.svg',
                      width: 28,
                      height: 28,
                      colorFilter: ColorFilter.mode(
                        brandActionColor,
                        BlendMode.srcIn,
                      ),
                    ),
                    label: '열차종류',
                    value: _trainType?.labelKo ?? '전체 열차',
                    onTap: _pickTrainType,
                  ),

                  const SizedBox(height: 18),

                  // Wide Blue Submit CTA Button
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
                        foregroundColor: EasySubwayAccessibleColors.surface,
                        shape: RoundedRectangleBorder(
                          borderRadius: BorderRadius.circular(
                            EasySubwayRadius.control,
                          ),
                        ),
                        elevation: 0,
                      ),
                      child: const Text(
                        '시간표 조회',
                        style: TextStyle(
                          fontSize: 18,
                          fontWeight: EasySubwayFontWeight.emphasis,
                          letterSpacing: -0.3,
                        ),
                      ),
                    ),
                  ),
                ],
              ),
            ),

            const SizedBox(height: 16),
            _resultBody(),
          ],
        ),
      ),
    );
  }

  void _updateState(VoidCallback fn) => setState(fn);

  String _weekdayKo(DateTime date) {
    const days = ['월', '화', '수', '목', '금', '토', '일'];
    return days[date.weekday - 1];
  }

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
        _suggestionError = error.message;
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

  Future<void> _pickDate({required bool returnDate}) async {
    _stationDebounce?.cancel();
    FocusScope.of(context).unfocus();
    final serviceDay = _currentServiceDay();
    final initialDate = returnDate
        ? (_returnDate ?? _departureDate)
        : _departureDate;
    final selected = await showDatePicker(
      context: context,
      initialDate: initialDate.isBefore(serviceDay) ? serviceDay : initialDate,
      firstDate: returnDate && _departureDate.isAfter(serviceDay)
          ? _departureDate
          : serviceDay,
      lastDate: DateTime(serviceDay.year + 1, serviceDay.month, serviceDay.day),
      initialEntryMode: DatePickerEntryMode.calendarOnly,
    );
    if (selected == null || !mounted) return;
    setState(() {
      if (returnDate) {
        _returnDate = selected;
      } else {
        _departureDate = selected;
        if (_returnDate != null && _returnDate!.isBefore(selected)) {
          _returnDate = selected;
        }
      }
      _clearResult();
    });
  }

  String _formatDateWithWeekday(DateTime value) =>
      '${_formatDate(value)} (${_weekdayKo(value)})';

  Future<void> _pickTrainType() async {
    _stationDebounce?.cancel();
    FocusScope.of(context).unfocus();
    final result =
        await showModalBottomSheet<({bool chosen, TrainSearchTrainType? type})>(
          context: context,
          isScrollControlled: true,
          backgroundColor: EasySubwayAccessibleColors.surface,
          shape: const RoundedRectangleBorder(
            borderRadius: BorderRadius.vertical(
              top: Radius.circular(EasySubwayRadius.control),
            ),
          ),
          builder: (context) {
            return SafeArea(
              child: Padding(
                padding: const EdgeInsets.only(top: 8, bottom: 16),
                child: Column(
                  mainAxisSize: MainAxisSize.min,
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    Padding(
                      padding: const EdgeInsets.fromLTRB(20, 8, 8, 8),
                      child: Row(
                        mainAxisAlignment: MainAxisAlignment.spaceBetween,
                        children: [
                          const Text(
                            '열차종류 선택',
                            style: TextStyle(
                              fontSize: 18,
                              fontWeight: EasySubwayFontWeight.emphasis,
                              color: EasySubwayAccessibleColors.text,
                            ),
                          ),
                          IconButton(
                            key: const Key('trainSearchTrainTypeCloseButton'),
                            icon: const AppSvgIcon.tabler(
                              'x',
                              size: 22,
                              color: EasySubwayAccessibleColors.contentPrimary,
                            ),
                            onPressed: () => Navigator.of(context).pop(),
                            tooltip: '닫기',
                          ),
                        ],
                      ),
                    ),
                    const Divider(
                      height: 1,
                      color: EasySubwayAccessibleColors.line,
                    ),
                    Flexible(
                      child: SingleChildScrollView(
                        child: Column(
                          mainAxisSize: MainAxisSize.min,
                          children: [
                            ListTile(
                              key: const Key('trainSearchTrainTypeOption-ALL'),
                              contentPadding: const EdgeInsets.symmetric(
                                horizontal: 20,
                                vertical: 2,
                              ),
                              title: Text(
                                '전체 열차',
                                style: TextStyle(
                                  fontSize: 17,
                                  fontWeight: _trainType == null
                                      ? EasySubwayFontWeight.emphasis
                                      : EasySubwayFontWeight.regular,
                                  color: _trainType == null
                                      ? EasySubwayAccessibleColors.primary
                                      : EasySubwayAccessibleColors.text,
                                ),
                              ),
                              trailing: _trainType == null
                                  ? const AppSvgIcon.tabler(
                                      'check',
                                      size: 20,
                                      color: EasySubwayAccessibleColors.primary,
                                    )
                                  : null,
                              onTap: () => Navigator.of(
                                context,
                              ).pop((chosen: true, type: null)),
                            ),
                            for (final type in TrainSearchTrainType.values)
                              ListTile(
                                key: Key(
                                  'trainSearchTrainTypeOption-${type.apiValue}',
                                ),
                                contentPadding: const EdgeInsets.symmetric(
                                  horizontal: 20,
                                  vertical: 2,
                                ),
                                title: Text(
                                  type.labelKo,
                                  style: TextStyle(
                                    fontSize: 17,
                                    fontWeight: _trainType == type
                                        ? EasySubwayFontWeight.emphasis
                                        : EasySubwayFontWeight.regular,
                                    color: _trainType == type
                                        ? EasySubwayAccessibleColors.primary
                                        : EasySubwayAccessibleColors.text,
                                  ),
                                ),
                                trailing: _trainType == type
                                    ? const AppSvgIcon.tabler(
                                        'check',
                                        size: 20,
                                        color:
                                            EasySubwayAccessibleColors.primary,
                                      )
                                    : null,
                                onTap: () => Navigator.of(
                                  context,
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
    if (!mounted || result == null || !result.chosen) return;
    setState(() {
      _trainType = result.type;
      _clearResult();
    });
  }

  bool get _canGoPreviousDay => _departureDate.isAfter(_currentServiceDay());

  void _goToPreviousDay() {
    if (!_canGoPreviousDay) return;
    setState(() {
      _departureDate = _departureDate.subtract(const Duration(days: 1));
    });
    unawaited(_submit());
  }

  void _goToNextDay() {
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

  Future<void> _submit() async {
    if (_loading) return;
    final departure = _departure;
    final arrival = _arrival;
    if (departure == null || arrival == null) {
      return;
    }
    if (departure.id == arrival.id) {
      setState(() => _error = '서로 다른 출발역과 도착역을 선택해 주세요.');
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
        _error = '가는 날이 지나 오늘로 변경했습니다. 날짜를 확인해 주세요.';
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
        _resultsFilterType = null;
      });
    } on TrainSearchException catch (error) {
      if (!mounted || requestToken != _searchRequestToken) return;
      setState(() {
        _loading = false;
        _result = null;
        _resultIsRoundTrip = false;
        _resultsFilterType = null;
        _error = error.message;
      });
    }
  }

  void _clearResult() {
    _searchRequestToken++;
    _result = null;
    _resultIsRoundTrip = false;
    _resultsFilterType = null;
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
    final departure = _koreaTime(journey.departureAt);
    final arrival = _koreaTime(journey.arrivalAt);
    final departureDay = DateTime.utc(
      departure.year,
      departure.month,
      departure.day,
    );
    final arrivalDay = DateTime.utc(arrival.year, arrival.month, arrival.day);
    final dayOffset = arrivalDay.difference(departureDay).inDays;
    final prefix = switch (dayOffset) {
      0 => '',
      1 => '다음 날 ',
      _ => '$dayOffset일 후 ',
    };
    return '$prefix${_formatTime(journey.arrivalAt)}';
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
