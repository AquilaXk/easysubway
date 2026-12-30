import 'dart:async';

import 'package:easysubway_mobile/accessible_design.dart';
import 'package:easysubway_mobile/app/network_map_screen.dart';
import 'package:easysubway_mobile/core/ui/app_svg_icon.dart';
import 'package:easysubway_mobile/features/network_map/domain/network_map_models.dart';
import 'package:easysubway_mobile/features/route_draft/application/route_draft_controller.dart';
import 'package:easysubway_mobile/features/train_search/domain/train_booking_link.dart';
import 'package:easysubway_mobile/features/train_search/domain/train_search_models.dart';
import 'package:easysubway_mobile/features/train_search/domain/train_search_scope_policy.dart';
import 'package:easysubway_mobile/features/train_search/presentation/train_search_screen.dart';
import 'package:flutter/material.dart';
import 'package:flutter/semantics.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:url_launcher/url_launcher.dart';

class _FakeTrainSearchRepository implements TrainSearchRepository {
  _FakeTrainSearchRepository({
    this.stationsCompleter,
    this.stationError,
    this.searchCompleter,
    this.error,
    TrainSearchResult? result,
  }) : result = result ?? _result();

  final Completer<List<TrainStation>>? stationsCompleter;
  TrainSearchException? stationError;
  final Completer<TrainSearchResult>? searchCompleter;
  final TrainSearchException? error;
  final TrainSearchResult result;
  var searchCalls = 0;
  var stationCalls = 0;
  TrainSearchCriteria? lastCriteria;

  @override
  Future<List<TrainStation>> stations(
    String query, {
    TrainSearchTrainType? type,
  }) async {
    stationCalls++;
    if (stationError case final TrainSearchException error) throw error;
    if (stationsCompleter case final Completer<List<TrainStation>> completer) {
      return completer.future;
    }
    if (query.contains('서울')) {
      return const [TrainStation(id: 'NAT010000', name: '서울')];
    }
    if (query.contains('대전')) {
      return const [TrainStation(id: 'NAT011668', name: '대전')];
    }
    return const [];
  }

  @override
  Future<TrainSearchResult> search(TrainSearchCriteria criteria) async {
    searchCalls++;
    lastCriteria = criteria;
    if (error case final TrainSearchException error) throw error;
    if (searchCompleter case final Completer<TrainSearchResult> completer) {
      return completer.future;
    }
    return result;
  }
}

TrainSearchResult _result() => TrainSearchResult(
  observedAt: DateTime.parse('2026-07-19T12:00:00Z'),
  outbound: [
    TrainJourney(
      trainNumber: '101',
      trainType: TrainSearchTrainType.ktx,
      departureStationId: 'NAT010000',
      departureStationName: '서울',
      departureAt: DateTime.parse('2026-07-20T09:00:00+09:00'),
      arrivalStationId: 'NAT011668',
      arrivalStationName: '대전',
      arrivalAt: DateTime.parse('2026-07-20T10:02:00+09:00'),
      durationMinutes: 62,
      adultFareWon: 23700,
    ),
  ],
  inbound: const [],
);

Future<void> _selectStations(WidgetTester tester) async {
  await tester.enterText(
    find.byKey(const Key('trainSearchDepartureField')),
    '서울',
  );
  await tester.pump(const Duration(milliseconds: 300));
  await tester.tap(
    find.byKey(const Key('trainSearchStationSuggestion-departure-NAT010000')),
  );
  await tester.enterText(
    find.byKey(const Key('trainSearchArrivalField')),
    '대전',
  );
  await tester.pump(const Duration(milliseconds: 300));
  await tester.tap(
    find.byKey(const Key('trainSearchStationSuggestion-arrival-NAT011668')),
  );
  await tester.pump();
}

Future<void> _tapSubmit(WidgetTester tester) async {
  final scrollable = find
      .descendant(
        of: find.byKey(const Key('trainSearchScrollView')),
        matching: find.byType(Scrollable),
      )
      .first;
  await tester.scrollUntilVisible(
    find.byKey(const Key('trainSearchSubmitButton')),
    240,
    scrollable: scrollable,
  );
  await tester.ensureVisible(find.byKey(const Key('trainSearchSubmitButton')));
  await tester.pump();
  await tester.tap(find.byKey(const Key('trainSearchSubmitButton')));
}

void main() {
  testWidgets('역 선택 후 검색하면 KTX 시간·소요·성인 1인 운임을 표시하고 가짜 좌석 문구는 노출하지 않는다', (
    tester,
  ) async {
    final repository = _FakeTrainSearchRepository();
    await tester.pumpWidget(
      MaterialApp(
        home: TrainSearchScreen(
          repository: repository,
          now: () => DateTime.utc(2026, 7, 19, 3),
        ),
      ),
    );

    await _selectStations(tester);
    await _tapSubmit(tester);
    await tester.pumpAndSettle();
    await tester.scrollUntilVisible(
      find.byKey(const Key('trainSearchResults')),
      240,
      scrollable: find
          .descendant(
            of: find.byKey(const Key('trainSearchScrollView')),
            matching: find.byType(Scrollable),
          )
          .first,
    );

    expect(repository.searchCalls, 1);
    final card = find.byKey(const Key('trainSearchJourneyCard-outbound-101'));
    expect(card, findsOneWidget);
    expect(
      find.descendant(of: card, matching: find.text('KTX')),
      findsOneWidget,
    );
    expect(
      find.descendant(of: card, matching: find.text('101')),
      findsOneWidget,
    );
    expect(
      find.descendant(of: card, matching: find.text('서울(09:00)')),
      findsOneWidget,
    );
    expect(
      find.descendant(of: card, matching: find.text('대전(10:02)')),
      findsOneWidget,
    );
    expect(
      find.descendant(of: card, matching: find.text('소요시간 1시간 2분')),
      findsOneWidget,
    );
    expect(
      find.descendant(of: card, matching: find.text('어른 일반실')),
      findsOneWidget,
    );
    expect(
      find.descendant(of: card, matching: find.text('23,700원')),
      findsOneWidget,
    );
    expect(
      find.descendant(of: card, matching: find.text('예매하기')),
      findsOneWidget,
    );
    expect(find.text('일반 예매가능'), findsNothing);
    expect(find.text('NAT010000'), findsNothing);
    expect(
      find.byWidgetPredicate(
        (widget) =>
            widget is Semantics &&
            widget.properties.label ==
                '서울 출발, 대전 도착, KTX 101, '
                    '09:00 출발, 10:02 도착, 1시간 2분 소요, 성인 1인 23,700원',
      ),
      findsOneWidget,
    );
  });

  testWidgets('역 미선택 상태에서 열차 조회를 누르면 안내 오류를 표시한다', (tester) async {
    final repository = _FakeTrainSearchRepository();
    await tester.pumpWidget(
      MaterialApp(
        home: TrainSearchScreen(
          repository: repository,
          now: () => DateTime.utc(2026, 7, 19, 3),
        ),
      ),
    );

    await _tapSubmit(tester);
    await tester.pump();

    expect(repository.searchCalls, 0);
    expect(find.byKey(const Key('trainSearchError')), findsOneWidget);
    expect(find.text('출발역과 도착역을 선택해 주세요.'), findsOneWidget);
  });

  testWidgets('한국시간 03시 이후에는 새 service day를 기본 검색일로 사용한다', (tester) async {
    await tester.pumpWidget(
      MaterialApp(
        home: TrainSearchScreen(
          repository: _FakeTrainSearchRepository(),
          now: () => DateTime.utc(2026, 7, 19, 18, 30),
        ),
      ),
    );

    expect(find.text('2026.07.20 (월)'), findsOneWidget);
    expect(find.text('가는 날'), findsOneWidget);
  });

  testWidgets('출발·도착을 바꾸고 왕복 날짜를 검색 조건에 반영한다', (tester) async {
    final repository = _FakeTrainSearchRepository();
    await tester.pumpWidget(
      MaterialApp(
        home: TrainSearchScreen(
          repository: repository,
          now: () => DateTime.utc(2026, 7, 19, 3),
        ),
      ),
    );
    await _selectStations(tester);

    await tester.tap(find.byKey(const Key('trainSearchSwapButton')));
    await tester.tap(find.text('왕복'));
    await tester.pump();
    expect(
      find.byKey(const Key('trainSearchReturnDateButton')),
      findsOneWidget,
    );

    await _tapSubmit(tester);
    await tester.pumpAndSettle();

    expect(repository.lastCriteria!.departure.name, '대전');
    expect(repository.lastCriteria!.arrival.name, '서울');
    expect(repository.lastCriteria!.returnDate, DateTime(2026, 7, 19));
  });

  testWidgets('왕복 결과는 오는 편 구간(도착→출발)과 오는 날 이동 버튼을 별도로 표시한다', (tester) async {
    final roundTripResult = TrainSearchResult(
      observedAt: DateTime.parse('2026-07-19T12:00:00Z'),
      outbound: _result().outbound,
      inbound: [
        TrainJourney(
          trainNumber: '102',
          trainType: TrainSearchTrainType.ktx,
          departureStationId: 'NAT011668',
          departureStationName: '대전',
          departureAt: DateTime.parse('2026-07-20T14:00:00+09:00'),
          arrivalStationId: 'NAT010000',
          arrivalStationName: '서울',
          arrivalAt: DateTime.parse('2026-07-20T15:02:00+09:00'),
          durationMinutes: 62,
          adultFareWon: 23700,
        ),
      ],
    );
    final repository = _FakeTrainSearchRepository(result: roundTripResult);
    await tester.pumpWidget(
      MaterialApp(
        home: TrainSearchScreen(
          repository: repository,
          now: () => DateTime.utc(2026, 7, 19, 3),
        ),
      ),
    );
    await _selectStations(tester);
    await tester.tap(find.text('왕복'));
    await tester.pump();
    await _tapSubmit(tester);
    await tester.pumpAndSettle();

    final scrollable = find
        .descendant(
          of: find.byKey(const Key('trainSearchScrollView')),
          matching: find.byType(Scrollable),
        )
        .first;
    final inboundNextBtn = find.byKey(
      const Key('trainSearchReturnNextDayButton'),
    );
    await tester.scrollUntilVisible(
      inboundNextBtn,
      200,
      scrollable: scrollable,
    );
    await tester.ensureVisible(inboundNextBtn);
    await tester.pumpAndSettle();

    expect(find.text('오는 열차'), findsOneWidget);
    expect(find.text('1편'), findsWidgets);
    final inboundCard = find.byKey(
      const Key('trainSearchJourneyCard-inbound-102'),
    );
    expect(inboundCard, findsOneWidget);
    expect(
      find.descendant(of: inboundCard, matching: find.text('대전(14:00)')),
      findsOneWidget,
    );
    expect(
      find.descendant(of: inboundCard, matching: find.text('서울(15:02)')),
      findsOneWidget,
    );

    await tester.tap(inboundNextBtn);
    await tester.pumpAndSettle();

    expect(repository.lastCriteria!.departureDate, DateTime(2026, 7, 19));
    expect(repository.lastCriteria!.returnDate, DateTime(2026, 7, 20));
  });

  testWidgets('왕복 결과는 오는 열차가 없어도 빈 오는 편을 표시한다', (tester) async {
    final repository = _FakeTrainSearchRepository();
    await tester.pumpWidget(
      MaterialApp(
        home: TrainSearchScreen(
          repository: repository,
          now: () => DateTime.utc(2026, 7, 19, 3),
        ),
      ),
    );
    await _selectStations(tester);
    await tester.tap(find.text('왕복'));
    await tester.pump();
    await _tapSubmit(tester);
    await tester.pumpAndSettle();

    final scrollable = find
        .descendant(
          of: find.byKey(const Key('trainSearchScrollView')),
          matching: find.byType(Scrollable),
        )
        .first;
    await tester.scrollUntilVisible(
      find.text('운행 열차가 없습니다.'),
      200,
      scrollable: scrollable,
    );
    expect(find.text('오는 열차'), findsOneWidget);
    expect(find.text('0편'), findsOneWidget);
    expect(find.text('운행 열차가 없습니다.'), findsOneWidget);
  });

  testWidgets('출발 시각 시트에서 시간대를 선택하면 이전 출발 열차를 걸러내고 심야 열차는 유지한다', (
    tester,
  ) async {
    final multiTimeResult = TrainSearchResult(
      observedAt: DateTime.parse('2026-07-19T12:00:00Z'),
      outbound: [
        TrainJourney(
          trainNumber: '101',
          trainType: TrainSearchTrainType.ktx,
          departureStationId: 'NAT010000',
          departureStationName: '서울',
          departureAt: DateTime.parse('2026-07-20T09:00:00+09:00'),
          arrivalStationId: 'NAT011668',
          arrivalStationName: '대전',
          arrivalAt: DateTime.parse('2026-07-20T10:02:00+09:00'),
          durationMinutes: 62,
          adultFareWon: 23700,
        ),
        TrainJourney(
          trainNumber: '115',
          trainType: TrainSearchTrainType.ktx,
          departureStationId: 'NAT010000',
          departureStationName: '서울',
          departureAt: DateTime.parse('2026-07-20T14:30:00+09:00'),
          arrivalStationId: 'NAT011668',
          arrivalStationName: '대전',
          arrivalAt: DateTime.parse('2026-07-20T15:32:00+09:00'),
          durationMinutes: 62,
          adultFareWon: 23700,
        ),
        TrainJourney(
          trainNumber: '999',
          trainType: TrainSearchTrainType.mugunghwa,
          departureStationId: 'NAT010000',
          departureStationName: '서울',
          departureAt: DateTime.parse('2026-07-21T00:15:00+09:00'),
          arrivalStationId: 'NAT011668',
          arrivalStationName: '대전',
          arrivalAt: DateTime.parse('2026-07-21T02:10:00+09:00'),
          durationMinutes: 115,
          adultFareWon: 10800,
        ),
      ],
      inbound: const [],
    );
    await tester.pumpWidget(
      MaterialApp(
        home: TrainSearchScreen(
          repository: _FakeTrainSearchRepository(result: multiTimeResult),
          now: () => DateTime.utc(2026, 7, 19, 3),
        ),
      ),
    );

    expect(find.text('출발 시각'), findsOneWidget);
    expect(find.text('전체 시간'), findsOneWidget);

    await tester.tap(find.byKey(const Key('trainSearchDepartureTimeField')));
    await tester.pumpAndSettle();
    expect(find.text('출발 시각 선택'), findsOneWidget);

    final hour14 = find.byKey(const Key('trainSearchDepartureTimeOption-14'));
    await tester.scrollUntilVisible(
      hour14,
      120,
      scrollable: find.byType(Scrollable).last,
    );
    await tester.tap(hour14);
    await tester.pumpAndSettle();

    expect(find.text('14:00 이후'), findsOneWidget);

    await _selectStations(tester);
    await _tapSubmit(tester);
    await tester.pumpAndSettle();

    expect(
      find.byKey(const Key('trainSearchJourneyCard-outbound-101')),
      findsNothing,
    );
    expect(
      find.byKey(const Key('trainSearchJourneyCard-outbound-115')),
      findsOneWidget,
    );
    expect(
      find.byKey(const Key('trainSearchJourneyCard-outbound-999')),
      findsOneWidget,
    );
  });

  testWidgets('자정을 넘는 열차는 다음 날 도착을 화면과 semantics에 표시한다', (tester) async {
    final overnight = TrainSearchResult(
      observedAt: DateTime.parse('2026-07-19T12:00:00Z'),
      outbound: [
        TrainJourney(
          trainNumber: '999',
          trainType: TrainSearchTrainType.ktx,
          departureStationId: 'NAT010000',
          departureStationName: '서울',
          departureAt: DateTime.parse('2026-07-20T23:30:00+09:00'),
          arrivalStationId: 'NAT011668',
          arrivalStationName: '대전',
          arrivalAt: DateTime.parse('2026-07-21T00:30:00+09:00'),
          durationMinutes: 60,
          adultFareWon: 23700,
        ),
      ],
      inbound: const [],
    );
    await tester.pumpWidget(
      MaterialApp(
        home: TrainSearchScreen(
          repository: _FakeTrainSearchRepository(result: overnight),
          now: () => DateTime.utc(2026, 7, 19, 3),
        ),
      ),
    );
    await _selectStations(tester);
    await _tapSubmit(tester);
    await tester.pumpAndSettle();

    expect(find.text('서울(23:30)'), findsOneWidget);
    expect(find.text('대전(다음 날 00:30)'), findsOneWidget);
    expect(find.text('소요시간 1시간'), findsOneWidget);
    expect(
      find.byWidgetPredicate(
        (widget) =>
            widget is Semantics &&
            widget.properties.label?.contains(
                  '23:30 출발, 다음 날 00:30 도착, 1시간 소요',
                ) ==
                true,
      ),
      findsOneWidget,
    );
  });

  testWidgets('운임이 0원인 열차는 0원 대신 확인 안내 문구를 표시한다', (tester) async {
    final zeroFare = TrainSearchResult(
      observedAt: DateTime.parse('2026-07-19T12:00:00Z'),
      outbound: [
        TrainJourney(
          trainNumber: '405',
          trainType: TrainSearchTrainType.mugunghwa,
          departureStationId: 'NAT010000',
          departureStationName: '서울',
          departureAt: DateTime.parse('2026-07-20T09:00:00+09:00'),
          arrivalStationId: 'NAT011668',
          arrivalStationName: '대전',
          arrivalAt: DateTime.parse('2026-07-20T09:45:00+09:00'),
          durationMinutes: 45,
          adultFareWon: 0,
        ),
      ],
      inbound: const [],
    );
    await tester.pumpWidget(
      MaterialApp(
        home: TrainSearchScreen(
          repository: _FakeTrainSearchRepository(result: zeroFare),
          now: () => DateTime.utc(2026, 7, 19, 3),
        ),
      ),
    );
    await _selectStations(tester);
    await _tapSubmit(tester);
    await tester.pumpAndSettle();

    expect(find.text('운임 확인'), findsOneWidget);
    expect(find.text('0원'), findsNothing);
    expect(find.text('소요시간 45분'), findsOneWidget);

    final card = find.byKey(const Key('trainSearchJourneyCard-outbound-405'));
    final scrollable = find
        .descendant(
          of: find.byKey(const Key('trainSearchScrollView')),
          matching: find.byType(Scrollable),
        )
        .first;
    await tester.scrollUntilVisible(card, 200, scrollable: scrollable);
    await tester.ensureVisible(card);
    await tester.pumpAndSettle();
    await tester.tap(card);
    await tester.pumpAndSettle();

    expect(find.text('코레일에서 확인'), findsOneWidget);
  });

  testWidgets('역 교환은 진행 중인 자동완성 응답을 무효화한다', (tester) async {
    final completer = Completer<List<TrainStation>>();
    await tester.pumpWidget(
      MaterialApp(
        home: TrainSearchScreen(
          repository: _FakeTrainSearchRepository(stationsCompleter: completer),
          now: () => DateTime.utc(2026, 7, 19, 3),
        ),
      ),
    );

    await tester.enterText(
      find.byKey(const Key('trainSearchDepartureField')),
      '서울',
    );
    await tester.pump(const Duration(milliseconds: 300));
    await tester.tap(find.byKey(const Key('trainSearchSwapButton')));
    completer.complete(const [TrainStation(id: 'NAT010000', name: '서울')]);
    await tester.pump();

    expect(
      find.byKey(const Key('trainSearchStationSuggestion-departure-NAT010000')),
      findsNothing,
    );
  });

  testWidgets('역 자동완성은 마지막 입력만 300ms 뒤 조회한다', (tester) async {
    final repository = _FakeTrainSearchRepository();
    await tester.pumpWidget(
      MaterialApp(
        home: TrainSearchScreen(
          repository: repository,
          now: () => DateTime.utc(2026, 7, 19, 3),
        ),
      ),
    );

    final field = find.byKey(const Key('trainSearchDepartureField'));
    await tester.enterText(field, '서울');
    await tester.pump(const Duration(milliseconds: 200));
    await tester.enterText(field, '서울역');
    await tester.pump(const Duration(milliseconds: 299));

    expect(repository.stationCalls, 0);

    await tester.pump(const Duration(milliseconds: 1));
    expect(repository.stationCalls, 1);
  });

  testWidgets('역 자동완성 오류는 입력란에서 안내하고 다시 조회한다', (tester) async {
    final repository = _FakeTrainSearchRepository(
      stationError: const TrainSearchException(
        TrainSearchFailureKind.network,
        '인터넷 연결을 확인한 뒤 다시 시도해 주세요.',
      ),
    );
    await tester.pumpWidget(
      MaterialApp(
        home: TrainSearchScreen(
          repository: repository,
          now: () => DateTime.utc(2026, 7, 19, 3),
        ),
      ),
    );

    await tester.enterText(
      find.byKey(const Key('trainSearchDepartureField')),
      '서울',
    );
    await tester.pump(const Duration(milliseconds: 300));
    await tester.pump();

    expect(repository.stationCalls, 1);
    expect(find.byKey(const Key('trainSearchError')), findsNothing);
    expect(find.byKey(const Key('trainSearchRetryButton')), findsNothing);
    expect(
      find.byKey(const Key('trainSearchStationError-departure')),
      findsOneWidget,
    );
    expect(find.text('인터넷 연결을 확인한 뒤 다시 시도해 주세요.'), findsOneWidget);

    repository.stationError = null;
    await tester.tap(
      find.byKey(const Key('trainSearchStationRetry-departure')),
    );
    await tester.pump();

    expect(repository.stationCalls, 2);
    expect(
      find.byKey(const Key('trainSearchStationSuggestion-departure-NAT010000')),
      findsOneWidget,
    );
  });

  testWidgets('제출 직전 지난 service day를 오늘로 갱신하고 재확인을 요구한다', (tester) async {
    var now = DateTime.utc(2026, 7, 19, 3);
    final repository = _FakeTrainSearchRepository();
    await tester.pumpWidget(
      MaterialApp(
        home: TrainSearchScreen(repository: repository, now: () => now),
      ),
    );
    await _selectStations(tester);

    now = DateTime.utc(2026, 7, 20, 3);
    await _tapSubmit(tester);
    await tester.pump();

    expect(repository.searchCalls, 0);
    expect(find.text('가는 날이 지나 오늘로 변경했습니다. 날짜를 확인해 주세요.'), findsOneWidget);
    expect(find.text('2026.07.20 (월)'), findsOneWidget);
    expect(find.text('가는 날'), findsOneWidget);
  });

  testWidgets('검색 중 중복 제출을 막고 loading 상태를 알린다', (tester) async {
    final completer = Completer<TrainSearchResult>();
    final repository = _FakeTrainSearchRepository(searchCompleter: completer);
    await tester.pumpWidget(
      MaterialApp(
        home: TrainSearchScreen(
          repository: repository,
          now: () => DateTime.utc(2026, 7, 19, 3),
        ),
      ),
    );
    await _selectStations(tester);

    await _tapSubmit(tester);
    await tester.pump();
    await tester.tap(find.byKey(const Key('trainSearchSubmitButton')));
    await tester.pump();

    expect(repository.searchCalls, 1);
    expect(find.byKey(const Key('trainSearchLoading')), findsOneWidget);
    completer.complete(_result());
    await tester.pumpAndSettle();
  });

  testWidgets('unavailable은 이전 결과 없이 명시적 오류와 재시도를 표시한다', (tester) async {
    final repository = _FakeTrainSearchRepository(
      error: const TrainSearchException(
        TrainSearchFailureKind.unavailable,
        '기차 검색을 일시적으로 사용할 수 없습니다.',
      ),
    );
    await tester.pumpWidget(
      MaterialApp(
        home: TrainSearchScreen(
          repository: repository,
          now: () => DateTime.utc(2026, 7, 19, 3),
        ),
      ),
    );
    await _selectStations(tester);
    await _tapSubmit(tester);
    await tester.pumpAndSettle();

    expect(find.byKey(const Key('trainSearchError')), findsOneWidget);
    expect(find.text('기차 검색을 일시적으로 사용할 수 없습니다.'), findsOneWidget);
    expect(
      find.byKey(const Key('trainSearchJourneyCard-outbound-101')),
      findsNothing,
    );
  });

  testWidgets('검색 결과가 없으면 empty 상태를 명시한다', (tester) async {
    final repository = _FakeTrainSearchRepository(
      result: TrainSearchResult(
        observedAt: DateTime.parse('2026-07-19T12:00:00Z'),
        outbound: const [],
        inbound: const [],
      ),
    );
    await tester.pumpWidget(
      MaterialApp(
        home: TrainSearchScreen(
          repository: repository,
          now: () => DateTime.utc(2026, 7, 19, 3),
        ),
      ),
    );
    await _selectStations(tester);
    await _tapSubmit(tester);
    await tester.pumpAndSettle();

    expect(find.byKey(const Key('trainSearchEmpty')), findsOneWidget);
  });

  testWidgets('일부 열차종이 실패하면 결과를 유지하고 명시적 안내를 표시한다', (tester) async {
    final result = _result();
    final repository = _FakeTrainSearchRepository(
      result: TrainSearchResult(
        observedAt: result.observedAt,
        outbound: result.outbound,
        inbound: const [],
        unavailableTrainTypes: const [TrainSearchTrainType.ktxSancheon],
      ),
    );
    await tester.pumpWidget(
      MaterialApp(
        home: TrainSearchScreen(
          repository: repository,
          now: () => DateTime.utc(2026, 7, 19, 3),
        ),
      ),
    );
    await _selectStations(tester);
    await _tapSubmit(tester);
    await tester.pumpAndSettle();

    expect(
      find.byKey(const Key('trainSearchUnavailableNotice')),
      findsOneWidget,
    );
    expect(
      find.text('일부 열차종(KTX-산천)은 제공기관 응답을 받지 못해 결과에서 제외했습니다.'),
      findsOneWidget,
    );
    expect(
      find.byKey(const Key('trainSearchJourneyCard-outbound-101')),
      findsOneWidget,
    );
  });

  testWidgets('일부 열차종 실패와 빈 결과가 겹치면 제외 안내와 empty 상태를 함께 표시한다', (tester) async {
    final repository = _FakeTrainSearchRepository(
      result: TrainSearchResult(
        observedAt: DateTime.parse('2026-07-19T12:00:00Z'),
        outbound: const [],
        inbound: const [],
        unavailableTrainTypes: const [TrainSearchTrainType.ktxSancheon],
      ),
    );
    await tester.pumpWidget(
      MaterialApp(
        home: TrainSearchScreen(
          repository: repository,
          now: () => DateTime.utc(2026, 7, 19, 3),
        ),
      ),
    );
    await _selectStations(tester);
    await _tapSubmit(tester);
    await tester.pumpAndSettle();

    expect(
      find.byKey(const Key('trainSearchUnavailableNotice')),
      findsOneWidget,
    );
    expect(
      find.text('일부 열차종(KTX-산천)은 제공기관 응답을 받지 못해 결과에서 제외했습니다.'),
      findsOneWidget,
    );
    expect(find.byKey(const Key('trainSearchEmpty')), findsOneWidget);
  });

  testWidgets('200% 글자 크기에서도 검색 폼과 결과가 overflow 없이 스크롤된다', (tester) async {
    await tester.pumpWidget(
      MediaQuery(
        data: const MediaQueryData(textScaler: TextScaler.linear(2)),
        child: MaterialApp(
          home: TrainSearchScreen(
            repository: _FakeTrainSearchRepository(),
            now: () => DateTime.utc(2026, 7, 19, 3),
          ),
        ),
      ),
    );
    await _selectStations(tester);
    await _tapSubmit(tester);
    await tester.pumpAndSettle();

    expect(tester.takeException(), isNull);
    expect(find.byType(ListView), findsWidgets);
  });

  testWidgets('노선도 메뉴의 역 검색 바로 아래 기차 검색이 callback을 연다', (tester) async {
    var opened = false;
    await tester.pumpWidget(
      MaterialApp(
        home: NetworkMapScreen(
          repository: const _EmptyNetworkMapRepository(),
          routeDraftController: RouteDraftController(),
          onOpenStationSearch: (_, _) {},
          onOpenTrainSearch: () => opened = true,
        ),
      ),
    );
    await tester.pumpAndSettle();
    await tester.tap(find.byKey(const Key('networkMapMenuButton')));
    await tester.pumpAndSettle();

    final stationSearch = tester.getTopLeft(
      find.byKey(const Key('networkMapMenuStationSearchButton')),
    );
    final train = tester.getTopLeft(
      find.byKey(const Key('networkMapMenuTrainSearchButton')),
    );
    expect(train.dy, greaterThan(stationSearch.dy));

    await tester.tap(find.byKey(const Key('networkMapMenuTrainSearchButton')));
    await tester.pumpAndSettle();
    expect(opened, isTrue);
  });

  testWidgets('가는 날 탭 시 입력 포커스를 해제하고 즉시 캘린더 피커를 띄운다', (tester) async {
    final repository = _FakeTrainSearchRepository();
    await tester.pumpWidget(
      MaterialApp(
        home: TrainSearchScreen(
          repository: repository,
          now: () => DateTime.utc(2026, 7, 19, 3),
        ),
      ),
    );
    await tester.pumpAndSettle();

    await tester.enterText(
      find.byKey(const Key('trainSearchDepartureField')),
      '서',
    );
    await tester.pump();

    await tester.tap(find.byKey(const Key('trainSearchDepartureDateButton')));
    await tester.pumpAndSettle();

    expect(find.byType(DatePickerDialog), findsOneWidget);
  });

  testWidgets('기차 카드 탭 시 열차 상세 시트가 열리고 실제 구간·어른 운임과 예매 이동 안내를 표시한다', (
    tester,
  ) async {
    final repository = _FakeTrainSearchRepository();
    await tester.pumpWidget(
      MaterialApp(
        home: TrainSearchScreen(
          repository: repository,
          now: () => DateTime.utc(2026, 7, 19, 3),
        ),
      ),
    );

    await _selectStations(tester);
    await _tapSubmit(tester);
    await tester.pumpAndSettle();

    final scrollable = find
        .descendant(
          of: find.byKey(const Key('trainSearchScrollView')),
          matching: find.byType(Scrollable),
        )
        .first;
    final cardFinder = find.byKey(
      const Key('trainSearchJourneyCard-outbound-101'),
    );
    await tester.scrollUntilVisible(cardFinder, 200, scrollable: scrollable);
    await tester.ensureVisible(cardFinder);
    await tester.pumpAndSettle();

    await tester.tap(cardFinder);
    await tester.pumpAndSettle();

    final modal = find.byKey(const Key('trainModalSheet'));
    expect(modal, findsOneWidget);
    expect(find.text('열차 상세'), findsOneWidget);
    expect(
      find.descendant(of: modal, matching: find.text('KTX 101')),
      findsOneWidget,
    );
    expect(
      find.descendant(of: modal, matching: find.text('출발역')),
      findsOneWidget,
    );
    expect(
      find.descendant(of: modal, matching: find.text('도착역')),
      findsOneWidget,
    );
    expect(
      find.descendant(of: modal, matching: find.text('소요시간 1시간 2분')),
      findsOneWidget,
    );
    expect(
      find.descendant(of: modal, matching: find.text('어른 일반실')),
      findsOneWidget,
    );
    expect(
      find.descendant(of: modal, matching: find.text('23,700원')),
      findsOneWidget,
    );
    expect(find.text('코레일 공식 예매 페이지로 이동합니다.'), findsOneWidget);
    expect(find.text('코레일에서 예매'), findsOneWidget);

    // 추정 운임·가짜 중간 정차역은 표시하지 않는다
    expect(find.text('특실 / 우등실 (어른)'), findsNothing);
    expect(find.text('천안아산'), findsNothing);
  });

  testWidgets('열차종 필터 칩을 탭하면 결과 목록이 필터링된다', (tester) async {
    final multiResult = TrainSearchResult(
      observedAt: DateTime.parse('2026-07-19T12:00:00Z'),
      outbound: [
        TrainJourney(
          trainNumber: '101',
          trainType: TrainSearchTrainType.ktx,
          departureStationId: 'NAT010000',
          departureStationName: '서울',
          departureAt: DateTime.parse('2026-07-20T09:00:00+09:00'),
          arrivalStationId: 'NAT011668',
          arrivalStationName: '대전',
          arrivalAt: DateTime.parse('2026-07-20T10:02:00+09:00'),
          durationMinutes: 62,
          adultFareWon: 23700,
        ),
        TrainJourney(
          trainNumber: '665',
          trainType: TrainSearchTrainType.ktxSancheon,
          departureStationId: 'NAT010000',
          departureStationName: '수서',
          departureAt: DateTime.parse('2026-07-20T09:30:00+09:00'),
          arrivalStationId: 'NAT011668',
          arrivalStationName: '대전',
          arrivalAt: DateTime.parse('2026-07-20T10:32:00+09:00'),
          durationMinutes: 62,
          adultFareWon: 20100,
        ),
      ],
      inbound: const [],
    );
    final repository = _FakeTrainSearchRepository(result: multiResult);
    await tester.pumpWidget(
      MaterialApp(
        home: TrainSearchScreen(
          repository: repository,
          now: () => DateTime.utc(2026, 7, 19, 3),
        ),
      ),
    );

    await _selectStations(tester);
    await _tapSubmit(tester);
    await tester.pumpAndSettle();

    final card101 = find.byKey(
      const Key('trainSearchJourneyCard-outbound-101'),
    );
    final card665 = find.byKey(
      const Key('trainSearchJourneyCard-outbound-665'),
    );
    expect(card101, findsOneWidget);
    expect(card665, findsOneWidget);
    expect(find.textContaining('SRT'), findsNothing);

    final scrollable = find
        .descendant(
          of: find.byKey(const Key('trainSearchScrollView')),
          matching: find.byType(Scrollable),
        )
        .first;
    final ktxChip = find.widgetWithText(InkWell, 'KTX').first;
    await tester.scrollUntilVisible(ktxChip, 200, scrollable: scrollable);
    await tester.ensureVisible(ktxChip);
    await tester.pumpAndSettle();

    await tester.tap(ktxChip);
    await tester.pumpAndSettle();

    expect(card101, findsOneWidget);
    expect(card665, findsNothing);

    final sancheonChip = find.widgetWithText(InkWell, 'KTX-산천').first;
    await tester.tap(sancheonChip);
    await tester.pumpAndSettle();

    expect(card101, findsNothing);
    expect(card665, findsOneWidget);

    final allChip = find.widgetWithText(InkWell, '전체');
    await tester.tap(allChip);
    await tester.pumpAndSettle();

    expect(card101, findsOneWidget);
    expect(card665, findsOneWidget);
  });

  testWidgets('결과 헤더의 날짜 이동 화살표를 탭하면 다음·이전 날로 검색일이 이동한다', (tester) async {
    final repository = _FakeTrainSearchRepository();
    await tester.pumpWidget(
      MaterialApp(
        home: TrainSearchScreen(
          repository: repository,
          now: () => DateTime.utc(2026, 7, 19, 3),
        ),
      ),
    );

    await _selectStations(tester);
    await _tapSubmit(tester);
    await tester.pumpAndSettle();

    final scrollable = find
        .descendant(
          of: find.byKey(const Key('trainSearchScrollView')),
          matching: find.byType(Scrollable),
        )
        .first;
    final nextBtn = find.byKey(const Key('trainSearchNextDayButton'));
    await tester.scrollUntilVisible(nextBtn, 200, scrollable: scrollable);
    await tester.ensureVisible(nextBtn);
    await tester.pumpAndSettle();

    expect(find.text('2026.07.19 (일)'), findsWidgets);

    await tester.tap(nextBtn);
    await tester.pumpAndSettle();

    expect(find.text('2026.07.20 (월)'), findsWidgets);
    expect(repository.searchCalls, 2);

    final prevBtn = find.byKey(const Key('trainSearchPrevDayButton'));
    await tester.tap(prevBtn);
    await tester.pumpAndSettle();

    expect(find.text('2026.07.19 (일)'), findsWidgets);
    expect(repository.searchCalls, 3);
  });

  testWidgets('상단바 색 통일 기준과 슬롭 제거, 편도·왕복 세그먼트를 유지한다', (tester) async {
    final repository = _FakeTrainSearchRepository();
    await tester.pumpWidget(
      MaterialApp(
        home: TrainSearchScreen(
          repository: repository,
          now: () => DateTime.utc(2026, 7, 19, 3),
        ),
      ),
    );
    await tester.pumpAndSettle();

    final appBar = tester.widget<AppBar>(find.byType(AppBar));
    expect(appBar.backgroundColor, EasySubwayAccessibleColors.primary);
    expect(appBar.foregroundColor, Colors.white);
    expect(appBar.toolbarHeight, 60);
    expect(appBar.elevation, 0);

    expect(find.text('기차 조회'), findsOneWidget);
    final titleWidget = tester.widget<Text>(find.text('기차 조회'));
    expect(titleWidget.style?.color, Colors.white);
    expect(titleWidget.style?.fontSize, 21);
    expect(titleWidget.style?.fontWeight, EasySubwayFontWeight.emphasis);
    expect(find.text('전국 열차 시간표와 운임을 간편하게 조회하세요'), findsNothing);

    expect(find.text('편도'), findsOneWidget);
    expect(find.text('왕복'), findsOneWidget);
    expect(find.text('출발'), findsOneWidget);
    expect(find.text('도착'), findsOneWidget);
    expect(find.text('가는 날'), findsOneWidget);
    expect(find.text('출발 시각'), findsOneWidget);
    expect(find.text('열차종류'), findsOneWidget);
    expect(find.text('열차 조회'), findsOneWidget);

    // 제거된 슬롭·임시 구분자 확인
    expect(find.text('ㅣ'), findsNothing);
    expect(find.text('시외교통'), findsNothing);
    expect(find.text('승차권'), findsNothing);
    expect(find.text('어른 1명'), findsNothing);
    expect(find.text('일반좌석'), findsNothing);

    expect(
      find.byWidgetPredicate(
        (w) =>
            w is Semantics &&
            w.properties.button == true &&
            w.properties.label == '출발역과 도착역 맞바꾸기',
      ),
      findsOneWidget,
    );
    expect(
      tester.getSize(find.byKey(const Key('trainSearchSubmitButton'))).height,
      greaterThanOrEqualTo(54),
    );
  });

  testWidgets('열차종·출발 시각 선택 시트는 옵션의 버튼·선택 semantics와 읽기 순서를 유지한다', (
    tester,
  ) async {
    final semantics = tester.ensureSemantics();
    try {
      await tester.pumpWidget(
        MaterialApp(
          home: TrainSearchScreen(
            repository: _FakeTrainSearchRepository(),
            now: () => DateTime.utc(2026, 7, 19, 3),
          ),
        ),
      );
      await tester.pumpAndSettle();

      await tester.tap(find.byKey(const Key('trainSearchTrainTypeField')));
      await tester.pumpAndSettle();
      expect(
        tester
            .getSemantics(find.bySemanticsLabel('열차종류 선택'))
            .flagsCollection
            .isHeader,
        isTrue,
      );
      expect(
        tester.getSemantics(
          find.byKey(const Key('trainSearchTrainTypeOption-ALL')),
        ),
        isSemantics(
          label: '전체 열차',
          isButton: true,
          isSelected: true,
          hasTapAction: true,
        ),
      );
      expect(
        tester.getSemantics(
          find.byKey(const Key('trainSearchTrainTypeOption-KTX')),
        ),
        isSemantics(
          label: 'KTX',
          isButton: true,
          isSelected: false,
          hasTapAction: true,
        ),
      );
      const typeOptionOrder = [
        '전체 열차',
        'KTX',
        'KTX-산천',
        'ITX-마음',
        'ITX-새마을',
        '새마을호',
        '무궁화호',
        '누리로',
      ];
      final typeLabels = [
        for (final node in tester.semantics.simulatedAccessibilityTraversal())
          if (typeOptionOrder.contains(node.label)) node.label,
      ];
      expect(typeLabels, orderedEquals(typeOptionOrder));
      expect(
        tester.getSemantics(
          find.byKey(const Key('trainSearchTrainTypeCloseButton')),
        ),
        isSemantics(tooltip: '닫기', isButton: true, hasTapAction: true),
      );

      await tester.tap(find.byKey(const Key('trainSearchTrainTypeOption-KTX')));
      await tester.pumpAndSettle();
      expect(find.text('KTX'), findsOneWidget);

      await tester.tap(find.byKey(const Key('trainSearchTrainTypeField')));
      await tester.pumpAndSettle();
      expect(
        tester.getSemantics(
          find.byKey(const Key('trainSearchTrainTypeOption-KTX')),
        ),
        isSemantics(
          label: 'KTX',
          isButton: true,
          isSelected: true,
          hasTapAction: true,
        ),
      );
      await tester.tap(
        find.byKey(const Key('trainSearchTrainTypeCloseButton')),
      );
      await tester.pumpAndSettle();
      expect(
        tester
            .widget<InkWell>(find.byKey(const Key('trainSearchTrainTypeField')))
            .focusNode!
            .hasFocus,
        isTrue,
      );

      await tester.tap(find.byKey(const Key('trainSearchDepartureTimeField')));
      await tester.pumpAndSettle();
      expect(
        tester
            .getSemantics(find.bySemanticsLabel('출발 시각 선택'))
            .flagsCollection
            .isHeader,
        isTrue,
      );
      expect(
        tester.getSemantics(
          find.byKey(const Key('trainSearchDepartureTimeOption-ALL')),
        ),
        isSemantics(
          label: '전체 시간',
          isButton: true,
          isSelected: true,
          hasTapAction: true,
        ),
      );
      await tester.tap(
        find.byKey(const Key('trainSearchDepartureTimeOption-01')),
      );
      await tester.pumpAndSettle();
      expect(find.text('01:00 이후'), findsOneWidget);
      expect(
        tester
            .widget<InkWell>(
              find.byKey(const Key('trainSearchDepartureTimeField')),
            )
            .focusNode!
            .hasFocus,
        isTrue,
      );

      await tester.tap(find.byKey(const Key('trainSearchDepartureTimeField')));
      await tester.pumpAndSettle();
      expect(
        tester.getSemantics(
          find.byKey(const Key('trainSearchDepartureTimeOption-01')),
        ),
        isSemantics(
          label: '01:00 이후',
          isButton: true,
          isSelected: true,
          hasTapAction: true,
        ),
      );
    } finally {
      semantics.dispose();
    }
  });

  testWidgets('열차종류 탭 시 바텀시트가 열리고 열차종을 선택하면 조건에 반영된다', (tester) async {
    final repository = _FakeTrainSearchRepository();
    await tester.pumpWidget(
      MaterialApp(
        home: TrainSearchScreen(
          repository: repository,
          now: () => DateTime.utc(2026, 7, 19, 3),
        ),
      ),
    );
    await tester.pumpAndSettle();

    await tester.tap(find.byKey(const Key('trainSearchTrainTypeField')));
    await tester.pumpAndSettle();

    expect(find.text('열차종류 선택'), findsOneWidget);
    expect(
      find.byKey(const Key('trainSearchTrainTypeOption-KTX')),
      findsOneWidget,
    );

    await tester.tap(find.byKey(const Key('trainSearchTrainTypeOption-KTX')));
    await tester.pumpAndSettle();

    expect(find.text('KTX'), findsOneWidget);

    await _selectStations(tester);
    await _tapSubmit(tester);
    await tester.pumpAndSettle();

    expect(repository.searchCalls, 1);
    expect(repository.lastCriteria?.trainType, TrainSearchTrainType.ktx);
  });

  testWidgets('결과 카드 및 상세 시트에서 코레일 공식 예매 페이지 URL과 열차 파라미터로 이동한다', (
    tester,
  ) async {
    final repository = _FakeTrainSearchRepository();
    final launchedUrls = <Uri>[];
    await tester.pumpWidget(
      MaterialApp(
        home: TrainSearchScreen(
          repository: repository,
          now: () => DateTime.utc(2026, 7, 19, 3),
          onLaunchUrl: (uri) async {
            launchedUrls.add(uri);
            return true;
          },
        ),
      ),
    );

    await _selectStations(tester);
    await _tapSubmit(tester);
    await tester.pumpAndSettle();

    final bookingButton = find.byKey(
      const Key('trainSearchBookingButton-outbound-101'),
    );
    final scrollable = find
        .descendant(
          of: find.byKey(const Key('trainSearchScrollView')),
          matching: find.byType(Scrollable),
        )
        .first;
    await tester.scrollUntilVisible(bookingButton, 200, scrollable: scrollable);
    await tester.ensureVisible(bookingButton);
    await tester.pumpAndSettle();

    expect(find.text('예매하기'), findsOneWidget);
    await tester.tap(bookingButton);
    await tester.pumpAndSettle();

    expect(launchedUrls, hasLength(1));
    final firstUri = launchedUrls.single;
    expect(KorailBookingLink.isOfficialBookingUri(firstUri), isTrue);
    expect(firstUri.queryParameters['txtGoStart'], '서울');
    expect(firstUri.queryParameters['txtGoEnd'], '대전');
    expect(firstUri.queryParameters['txtGoAbrdDt'], '20260720');
    expect(firstUri.queryParameters['txtGoHour'], '090000');
    expect(firstUri.queryParameters['selGoTrain'], '00');
    expect(firstUri.queryParameters['txtTrnNo'], '101');

    // 상세 시트 열기 및 예매 CTA 탭
    final cardFinder = find.byKey(
      const Key('trainSearchJourneyCard-outbound-101'),
    );
    await tester.tap(cardFinder);
    await tester.pumpAndSettle();

    final modalCta = find.byKey(const Key('trainModalBookingButton'));
    expect(modalCta, findsOneWidget);
    expect(find.text('코레일에서 예매'), findsOneWidget);

    await tester.tap(modalCta);
    await tester.pumpAndSettle();

    expect(launchedUrls, hasLength(2));
    expect(launchedUrls.last, firstUri);
  });

  testWidgets('onLaunchUrl 실패 시 예매 실패 스낵바를 표시한다', (tester) async {
    final repository = _FakeTrainSearchRepository();
    await tester.pumpWidget(
      MaterialApp(
        home: TrainSearchScreen(
          repository: repository,
          now: () => DateTime.utc(2026, 7, 19, 3),
          onLaunchUrl: (_) async => false,
        ),
      ),
    );

    await _selectStations(tester);
    await _tapSubmit(tester);
    await tester.pumpAndSettle();

    final bookingButton = find.byKey(
      const Key('trainSearchBookingButton-outbound-101'),
    );
    final scrollable = find
        .descendant(
          of: find.byKey(const Key('trainSearchScrollView')),
          matching: find.byType(Scrollable),
        )
        .first;
    await tester.scrollUntilVisible(bookingButton, 200, scrollable: scrollable);
    await tester.ensureVisible(bookingButton);
    await tester.pumpAndSettle();

    await tester.tap(bookingButton);
    await tester.pumpAndSettle();

    expect(find.text('코레일 예매 페이지를 열 수 없습니다.'), findsOneWidget);
  });

  testWidgets('열차 종류 필터 모달에서 KTX 및 전체 열차 선택과 닫기가 정상 동작한다', (tester) async {
    final repository = _FakeTrainSearchRepository();
    await tester.pumpWidget(
      MaterialApp(
        home: TrainSearchScreen(
          repository: repository,
          now: () => DateTime.utc(2026, 7, 19, 3),
        ),
      ),
    );

    await tester.tap(find.byKey(const Key('trainSearchTrainTypeField')));
    await tester.pumpAndSettle();

    await tester.tap(find.byKey(const Key('trainSearchTrainTypeCloseButton')));
    await tester.pumpAndSettle();

    await tester.tap(find.byKey(const Key('trainSearchTrainTypeField')));
    await tester.pumpAndSettle();
    await tester.tap(find.byKey(const Key('trainSearchTrainTypeOption-KTX')));
    await tester.pumpAndSettle();

    await tester.tap(find.byKey(const Key('trainSearchTrainTypeField')));
    await tester.pumpAndSettle();
    expect(
      find.byWidgetPredicate(
        (w) =>
            w is AppSvgIcon && w.assetPath == 'assets/icons/tabler/check.svg',
      ),
      findsOneWidget,
    );
    await tester.tap(find.byKey(const Key('trainSearchTrainTypeOption-ALL')));
    await tester.pumpAndSettle();
  });

  testWidgets('왕복 모드에서 오는 날짜 탭 및 열차 상세 시트 닫기가 동작한다', (tester) async {
    final repository = _FakeTrainSearchRepository();
    await tester.pumpWidget(
      MaterialApp(
        home: TrainSearchScreen(
          repository: repository,
          now: () => DateTime.utc(2026, 7, 19, 3),
        ),
      ),
    );

    await tester.tap(find.text('왕복'));
    await tester.pumpAndSettle();

    await tester.tap(find.byKey(const Key('trainSearchReturnDateButton')));
    await tester.pumpAndSettle();
    expect(find.byType(DatePickerDialog), findsOneWidget);
    final cancelButton = find.text('Cancel');
    if (cancelButton.evaluate().isNotEmpty) {
      await tester.tap(cancelButton);
    } else {
      await tester.tap(find.text('취소'));
    }
    await tester.pumpAndSettle();

    await _selectStations(tester);
    await _tapSubmit(tester);
    await tester.pumpAndSettle();

    final card = find.byKey(const Key('trainSearchJourneyCard-outbound-101'));
    final scrollable = find
        .descendant(
          of: find.byKey(const Key('trainSearchScrollView')),
          matching: find.byType(Scrollable),
        )
        .first;
    await tester.scrollUntilVisible(card, 200, scrollable: scrollable);
    await tester.ensureVisible(card);
    await tester.pumpAndSettle();
    await tester.tap(card);
    await tester.pumpAndSettle();

    await tester.tap(find.byKey(const Key('trainModalCloseButton')));
    await tester.pumpAndSettle();
    expect(find.text('열차 상세'), findsNothing);
  });

  testWidgets('수서 출발 KTX-산천 열차도 코레일 공식 예매 URL로 열리며 화면에 SRT를 노출하지 않는다', (
    tester,
  ) async {
    final launchedUrls = <Uri>[];
    final repo = _FakeTrainSearchRepository(
      result: TrainSearchResult(
        observedAt: DateTime.parse('2026-07-19T12:00:00Z'),
        outbound: [
          TrainJourney(
            trainNumber: '301',
            trainType: TrainSearchTrainType.ktxSancheon,
            departureStationId: 'NAT010000',
            departureStationName: '수서',
            departureAt: DateTime.parse('2026-07-20T09:00:00+09:00'),
            arrivalStationId: 'NAT011668',
            arrivalStationName: '부산',
            arrivalAt: DateTime.parse('2026-07-20T10:02:00+09:00'),
            durationMinutes: 62,
            adultFareWon: 52000,
          ),
        ],
        inbound: const [],
      ),
    );

    await tester.pumpWidget(
      MaterialApp(
        home: TrainSearchScreen(
          repository: repo,
          onLaunchUrl: (url) async {
            launchedUrls.add(url);
            return true;
          },
        ),
      ),
    );
    await tester.pumpAndSettle();

    await tester.tap(find.byKey(const Key('trainSearchTrainTypeField')));
    await tester.pumpAndSettle();
    expect(find.textContaining('SRT'), findsNothing);
    expect(
      find.byKey(const Key('trainSearchTrainTypeOption-SRT')),
      findsNothing,
    );
    await tester.tap(find.byKey(const Key('trainSearchTrainTypeCloseButton')));
    await tester.pumpAndSettle();

    await _selectStations(tester);
    await _tapSubmit(tester);

    final card = find.byKey(const Key('trainSearchJourneyCard-outbound-301'));
    final scrollable = find
        .descendant(
          of: find.byKey(const Key('trainSearchScrollView')),
          matching: find.byType(Scrollable),
        )
        .first;
    await tester.scrollUntilVisible(card, 200, scrollable: scrollable);
    await tester.ensureVisible(card);
    await tester.pumpAndSettle();

    expect(
      find.descendant(of: card, matching: find.text('KTX-산천')),
      findsOneWidget,
    );
    expect(
      find.descendant(of: card, matching: find.text('301')),
      findsOneWidget,
    );
    expect(find.textContaining('SRT'), findsNothing);

    await tester.tap(
      find.byKey(const Key('trainSearchBookingButton-outbound-301')),
    );
    await tester.pumpAndSettle();

    expect(KorailBookingLink.isOfficialBookingUri(launchedUrls.single), isTrue);
    expect(launchedUrls.single.queryParameters['txtGoStart'], '수서');
    expect(launchedUrls.single.queryParameters['txtGoEnd'], '부산');
    expect(launchedUrls.single.queryParameters['txtTrnNo'], '301');
    expect(launchedUrls.any((uri) => uri.scheme == 'srt'), isFalse);
    expect(launchedUrls.any((uri) => uri.host.contains('srail')), isFalse);
  });

  testWidgets('왕복 모드에서 가는 날 다음 날 이동 시 오는 날이 출발일 이전이 되면 동기화된다', (tester) async {
    tester.view.physicalSize = const Size(1080, 2400);
    tester.view.devicePixelRatio = 1.0;
    addTearDown(() {
      tester.view.resetPhysicalSize();
      tester.view.resetDevicePixelRatio();
    });

    final repository = _FakeTrainSearchRepository();
    await tester.pumpWidget(
      MaterialApp(
        home: TrainSearchScreen(
          repository: repository,
          now: () => DateTime.utc(2026, 7, 19, 3),
        ),
      ),
    );
    await _selectStations(tester);
    await tester.tap(find.text('왕복'));
    await tester.pump();
    await _tapSubmit(tester);
    await tester.pumpAndSettle();

    await tester.tap(find.byKey(const Key('trainSearchNextDayButton')));
    await tester.pumpAndSettle();

    expect(repository.lastCriteria!.departureDate, DateTime(2026, 7, 20));
    expect(repository.lastCriteria!.returnDate, DateTime(2026, 7, 20));
  });

  testWidgets('2.0배 큰 글자(390dp)에서 역 입력과 일정 행이 세로로 배치되어 값이 말줄임되지 않는다', (
    tester,
  ) async {
    tester.view.physicalSize = const Size(390, 844);
    tester.view.devicePixelRatio = 1.0;
    tester.platformDispatcher.textScaleFactorTestValue = 2.0;
    addTearDown(() {
      tester.view.resetPhysicalSize();
      tester.view.resetDevicePixelRatio();
      tester.platformDispatcher.clearTextScaleFactorTestValue();
    });

    await tester.pumpWidget(
      MaterialApp(
        home: TrainSearchScreen(
          repository: _FakeTrainSearchRepository(),
          now: () => DateTime.utc(2026, 7, 19, 3),
        ),
      ),
    );
    await tester.pumpAndSettle();

    final dateLabelRect = tester.getRect(find.text('가는 날'));
    final dateValueRect = tester.getRect(find.text('2026.07.19 (일)'));
    expect(dateLabelRect.bottom, lessThanOrEqualTo(dateValueRect.top));

    final typeLabelRect = tester.getRect(find.text('열차종류'));
    final typeValueRect = tester.getRect(find.text('전체 열차'));
    expect(typeLabelRect.bottom, lessThanOrEqualTo(typeValueRect.top));
    expect(tester.takeException(), isNull);
  });

  testWidgets('2.0배 큰 글자(320dp) 고대비에서도 일정 선택·결과 카드·상세 시트가 overflow 없이 동작한다', (
    tester,
  ) async {
    tester.view.physicalSize = const Size(320, 800);
    tester.view.devicePixelRatio = 1.0;
    addTearDown(tester.view.reset);

    await tester.pumpWidget(
      MaterialApp(
        builder: (context, child) => MediaQuery(
          data: MediaQuery.of(context).copyWith(
            textScaler: const TextScaler.linear(2.0),
            highContrast: true,
          ),
          child: child!,
        ),
        theme: ThemeData(
          appBarTheme: const AppBarTheme(
            backgroundColor: Colors.white,
            foregroundColor: Colors.black,
            titleTextStyle: TextStyle(
              fontFamily: 'EasySubwayTestFont',
              fontSize: 22,
            ),
          ),
        ),
        home: TrainSearchScreen(
          repository: _FakeTrainSearchRepository(),
          now: () => DateTime.utc(2026, 7, 19, 3),
        ),
      ),
    );
    await tester.pumpAndSettle();

    expect(tester.takeException(), isNull);
    expect(
      tester.widget<Text>(find.text('기차 조회')).style?.fontFamily,
      'EasySubwayTestFont',
    );

    await _selectStations(tester);
    await _tapSubmit(tester);
    await tester.pumpAndSettle();
    expect(tester.takeException(), isNull);

    final card = find.byKey(const Key('trainSearchJourneyCard-outbound-101'));
    final scrollable = find
        .descendant(
          of: find.byKey(const Key('trainSearchScrollView')),
          matching: find.byType(Scrollable),
        )
        .first;
    await tester.scrollUntilVisible(card, 200, scrollable: scrollable);
    await tester.ensureVisible(card);
    await tester.pumpAndSettle();
    await tester.tap(card);
    await tester.pumpAndSettle();
    expect(find.text('열차 상세'), findsOneWidget);
    expect(tester.takeException(), isNull);
  });

  testWidgets('결과 카드 요약과 예매 버튼은 스크린리더 Semantics tap 액션으로도 동작한다', (
    tester,
  ) async {
    final semantics = tester.ensureSemantics();
    final launchedUrls = <Uri>[];
    try {
      await tester.pumpWidget(
        MaterialApp(
          home: TrainSearchScreen(
            repository: _FakeTrainSearchRepository(),
            now: () => DateTime.utc(2026, 7, 19, 3),
            onLaunchUrl: (uri) async {
              launchedUrls.add(uri);
              return true;
            },
          ),
        ),
      );
      await _selectStations(tester);
      await _tapSubmit(tester);
      await tester.pumpAndSettle();

      final bookingButton = find.byKey(
        const Key('trainSearchBookingButton-outbound-101'),
      );
      final scrollable = find
          .descendant(
            of: find.byKey(const Key('trainSearchScrollView')),
            matching: find.byType(Scrollable),
          )
          .first;
      await tester.scrollUntilVisible(
        bookingButton,
        200,
        scrollable: scrollable,
      );
      await tester.ensureVisible(bookingButton);
      await tester.pumpAndSettle();

      final bookingNode = tester.getSemantics(
        find.bySemanticsLabel(RegExp('코레일 예매 페이지 열기')),
      );
      bookingNode.owner!.performAction(bookingNode.id, SemanticsAction.tap);
      await tester.pumpAndSettle();
      expect(launchedUrls, hasLength(1));
      expect(
        KorailBookingLink.isOfficialBookingUri(launchedUrls.single),
        isTrue,
      );

      final summaryNode = tester.getSemantics(
        find.bySemanticsLabel(RegExp('성인 1인 23,700원')),
      );
      summaryNode.owner!.performAction(summaryNode.id, SemanticsAction.tap);
      await tester.pumpAndSettle();
      expect(find.text('열차 상세'), findsOneWidget);
      expect(
        tester
            .getSemantics(find.bySemanticsLabel('열차 상세'))
            .flagsCollection
            .isHeader,
        isTrue,
      );
    } finally {
      semantics.dispose();
    }
  });

  testWidgets('출발 시각 필터는 같은 날 새벽 00시대 열차는 제외하고 다음 날 심야 00시대 열차만 유지한다', (
    tester,
  ) async {
    final result = TrainSearchResult(
      observedAt: DateTime.parse('2026-07-20T00:00:00+09:00'),
      outbound: [
        TrainJourney(
          trainNumber: '001',
          trainType: TrainSearchTrainType.mugunghwa,
          departureStationId: 'NAT010000',
          departureStationName: '서울',
          departureAt: DateTime.parse('2026-07-20T00:30:00+09:00'),
          arrivalStationId: 'NAT011668',
          arrivalStationName: '대전',
          arrivalAt: DateTime.parse('2026-07-20T02:20:00+09:00'),
          durationMinutes: 110,
          adultFareWon: 10800,
        ),
        TrainJourney(
          trainNumber: '115',
          trainType: TrainSearchTrainType.ktx,
          departureStationId: 'NAT010000',
          departureStationName: '서울',
          departureAt: DateTime.parse('2026-07-20T14:30:00+09:00'),
          arrivalStationId: 'NAT011668',
          arrivalStationName: '대전',
          arrivalAt: DateTime.parse('2026-07-20T15:32:00+09:00'),
          durationMinutes: 62,
          adultFareWon: 23700,
        ),
        TrainJourney(
          trainNumber: '999',
          trainType: TrainSearchTrainType.mugunghwa,
          departureStationId: 'NAT010000',
          departureStationName: '서울',
          departureAt: DateTime.parse('2026-07-21T00:15:00+09:00'),
          arrivalStationId: 'NAT011668',
          arrivalStationName: '대전',
          arrivalAt: DateTime.parse('2026-07-21T02:10:00+09:00'),
          durationMinutes: 115,
          adultFareWon: 10800,
        ),
      ],
      inbound: const [],
    );
    await tester.pumpWidget(
      MaterialApp(
        home: TrainSearchScreen(
          repository: _FakeTrainSearchRepository(result: result),
          now: () => DateTime.utc(2026, 7, 20, 3),
        ),
      ),
    );
    await _selectStations(tester);
    await _tapSubmit(tester);
    await tester.pumpAndSettle();

    // 01:00 이후 선택: 같은 날 00:30은 제외, 14:30과 다음 날 00:15는 유지
    await tester.tap(find.byKey(const Key('trainSearchDepartureTimeField')));
    await tester.pumpAndSettle();
    await tester.tap(
      find.byKey(const Key('trainSearchDepartureTimeOption-01')),
    );
    await tester.pumpAndSettle();

    expect(
      find.byKey(const Key('trainSearchJourneyCard-outbound-001')),
      findsNothing,
    );
    expect(
      find.byKey(const Key('trainSearchJourneyCard-outbound-115')),
      findsOneWidget,
    );
    expect(
      find.byKey(const Key('trainSearchJourneyCard-outbound-999')),
      findsOneWidget,
    );

    // 14:00 이후 선택: 같은 날 00:30 제외, 14:30과 다음 날 00:15 유지
    await tester.tap(find.byKey(const Key('trainSearchDepartureTimeField')));
    await tester.pumpAndSettle();
    final hour14 = find.byKey(const Key('trainSearchDepartureTimeOption-14'));
    await tester.scrollUntilVisible(
      hour14,
      120,
      scrollable: find.byType(Scrollable).last,
    );
    await tester.tap(hour14);
    await tester.pumpAndSettle();

    expect(
      find.byKey(const Key('trainSearchJourneyCard-outbound-001')),
      findsNothing,
    );
    expect(
      find.byKey(const Key('trainSearchJourneyCard-outbound-115')),
      findsOneWidget,
    );
    expect(
      find.byKey(const Key('trainSearchJourneyCard-outbound-999')),
      findsOneWidget,
    );

    // 심야 열차 상세 시트는 실제 출발일(2026.07.21)을 표시한다
    final lateCard = find.byKey(
      const Key('trainSearchJourneyCard-outbound-999'),
    );
    final scrollable = find
        .descendant(
          of: find.byKey(const Key('trainSearchScrollView')),
          matching: find.byType(Scrollable),
        )
        .first;
    await tester.scrollUntilVisible(lateCard, 200, scrollable: scrollable);
    await tester.ensureVisible(lateCard);
    await tester.pumpAndSettle();
    await tester.tap(lateCard);
    await tester.pumpAndSettle();

    expect(find.text('2026.07.21 (화)'), findsOneWidget);
  });

  testWidgets('왕복 결과에서는 가는 열차와 오는 열차의 필터 칩·예매 버튼 스크린리더 라벨이 구분된다', (
    tester,
  ) async {
    final semantics = tester.ensureSemantics();
    try {
      final roundTripResult = TrainSearchResult(
        observedAt: DateTime.parse('2026-07-19T12:00:00Z'),
        outbound: _result().outbound,
        inbound: [
          TrainJourney(
            trainNumber: '101',
            trainType: TrainSearchTrainType.ktx,
            departureStationId: 'NAT011668',
            departureStationName: '대전',
            departureAt: DateTime.parse('2026-07-20T14:00:00+09:00'),
            arrivalStationId: 'NAT010000',
            arrivalStationName: '서울',
            arrivalAt: DateTime.parse('2026-07-20T15:02:00+09:00'),
            durationMinutes: 62,
            adultFareWon: 23700,
          ),
        ],
      );
      await tester.pumpWidget(
        MaterialApp(
          home: TrainSearchScreen(
            repository: _FakeTrainSearchRepository(result: roundTripResult),
            now: () => DateTime.utc(2026, 7, 19, 3),
          ),
        ),
      );
      await _selectStations(tester);
      await tester.tap(find.text('왕복'));
      await tester.pump();
      await _tapSubmit(tester);
      await tester.pumpAndSettle();

      expect(find.bySemanticsLabel('가는 열차 KTX'), findsOneWidget);
      expect(find.bySemanticsLabel('오는 열차 KTX'), findsOneWidget);
      expect(
        find.bySemanticsLabel('가는 열차, KTX 101, 09:00 출발, 코레일 예매 페이지 열기'),
        findsOneWidget,
      );
      expect(
        find.bySemanticsLabel('오는 열차, KTX 101, 14:00 출발, 코레일 예매 페이지 열기'),
        findsOneWidget,
      );
    } finally {
      semantics.dispose();
    }
  });

  testWidgets('상세 시트에서 예매 실행이 실패하면 시트를 닫고 실패 스낵바를 표시한다', (tester) async {
    await tester.pumpWidget(
      MaterialApp(
        home: TrainSearchScreen(
          repository: _FakeTrainSearchRepository(),
          now: () => DateTime.utc(2026, 7, 19, 3),
          onLaunchUrl: (_) async => false,
        ),
      ),
    );
    await _selectStations(tester);
    await _tapSubmit(tester);
    await tester.pumpAndSettle();

    final card = find.byKey(const Key('trainSearchJourneyCard-outbound-101'));
    final scrollable = find
        .descendant(
          of: find.byKey(const Key('trainSearchScrollView')),
          matching: find.byType(Scrollable),
        )
        .first;
    await tester.scrollUntilVisible(card, 200, scrollable: scrollable);
    await tester.ensureVisible(card);
    await tester.pumpAndSettle();
    await tester.tap(card);
    await tester.pumpAndSettle();

    expect(find.byKey(const Key('trainModalSheet')), findsOneWidget);
    await tester.tap(find.byKey(const Key('trainModalBookingButton')));
    await tester.pumpAndSettle();

    expect(find.byKey(const Key('trainModalSheet')), findsNothing);
    expect(find.text('코레일 예매 페이지를 열 수 없습니다.'), findsOneWidget);
  });

  testWidgets('같은 구간에 동일 열차번호가 중복돼도 충돌 없이 모두 표시한다', (tester) async {
    final duplicateNumberResult = TrainSearchResult(
      observedAt: DateTime.parse('2026-07-19T12:00:00Z'),
      outbound: [
        TrainJourney(
          trainNumber: '101',
          trainType: TrainSearchTrainType.ktx,
          departureStationId: 'NAT010000',
          departureStationName: '서울',
          departureAt: DateTime.parse('2026-07-20T09:00:00+09:00'),
          arrivalStationId: 'NAT011668',
          arrivalStationName: '대전',
          arrivalAt: DateTime.parse('2026-07-20T10:02:00+09:00'),
          durationMinutes: 62,
          adultFareWon: 23700,
        ),
        TrainJourney(
          trainNumber: '101',
          trainType: TrainSearchTrainType.mugunghwa,
          departureStationId: 'NAT010000',
          departureStationName: '서울',
          departureAt: DateTime.parse('2026-07-20T11:00:00+09:00'),
          arrivalStationId: 'NAT011668',
          arrivalStationName: '대전',
          arrivalAt: DateTime.parse('2026-07-20T12:55:00+09:00'),
          durationMinutes: 115,
          adultFareWon: 10800,
        ),
      ],
      inbound: const [],
    );
    await tester.pumpWidget(
      MaterialApp(
        home: TrainSearchScreen(
          repository: _FakeTrainSearchRepository(result: duplicateNumberResult),
          now: () => DateTime.utc(2026, 7, 19, 3),
        ),
      ),
    );
    await _selectStations(tester);
    await _tapSubmit(tester);
    await tester.pumpAndSettle();

    expect(tester.takeException(), isNull);
    expect(
      find.byKey(const Key('trainSearchJourneyCard-outbound-101')),
      findsOneWidget,
    );
    expect(find.text('101'), findsNWidgets(2));
    expect(
      find.descendant(
        of: find.byKey(const Key('trainSearchJourneyCard-outbound-101')),
        matching: find.text('KTX'),
      ),
      findsOneWidget,
    );
    expect(find.bySemanticsLabel(RegExp('무궁화호 101')), findsWidgets);
  });

  testWidgets('같은 구간·시각의 중복 열차는 열차번호가 낮은 한 편만 표시한다', (tester) async {
    final duplicateScheduleResult = TrainSearchResult(
      observedAt: DateTime.parse('2026-07-19T12:00:00Z'),
      outbound: [
        TrainJourney(
          trainNumber: '251',
          trainType: TrainSearchTrainType.ktxSancheon,
          departureStationId: 'NAT010000',
          departureStationName: '서울',
          departureAt: DateTime.parse('2026-07-20T09:00:00+09:00'),
          arrivalStationId: 'NAT011668',
          arrivalStationName: '대전',
          arrivalAt: DateTime.parse('2026-07-20T10:02:00+09:00'),
          durationMinutes: 62,
          adultFareWon: 23700,
        ),
        TrainJourney(
          trainNumber: '201',
          trainType: TrainSearchTrainType.ktx,
          departureStationId: 'NAT010000',
          departureStationName: '서울',
          departureAt: DateTime.parse('2026-07-20T09:00:00+09:00'),
          arrivalStationId: 'NAT011668',
          arrivalStationName: '대전',
          arrivalAt: DateTime.parse('2026-07-20T10:02:00+09:00'),
          durationMinutes: 62,
          adultFareWon: 23700,
        ),
      ],
      inbound: const [],
    );
    await tester.pumpWidget(
      MaterialApp(
        home: TrainSearchScreen(
          repository: _FakeTrainSearchRepository(
            result: duplicateScheduleResult,
          ),
          now: () => DateTime.utc(2026, 7, 19, 3),
        ),
      ),
    );
    await _selectStations(tester);
    await _tapSubmit(tester);
    await tester.pumpAndSettle();

    expect(
      find.byKey(const Key('trainSearchJourneyCard-outbound-201')),
      findsOneWidget,
    );
    expect(
      find.byKey(const Key('trainSearchJourneyCard-outbound-251')),
      findsNothing,
    );
    expect(find.text('1편'), findsOneWidget);
  });

  testWidgets('역 입력창에서 키보드 검색 액션 제출 시 즉시 역을 조회하고 일치 역을 선택한다', (tester) async {
    final repository = _FakeTrainSearchRepository();
    await tester.pumpWidget(
      MaterialApp(
        home: TrainSearchScreen(
          repository: repository,
          now: () => DateTime.utc(2026, 7, 19, 3),
        ),
      ),
    );

    final departureField = find.byKey(const Key('trainSearchDepartureField'));
    await tester.enterText(departureField, '서울');
    await tester.testTextInput.receiveAction(TextInputAction.search);
    await tester.pump();

    expect(repository.stationCalls, 1);
    expect(
      find.byKey(const Key('trainSearchStationSuggestion-departure-NAT010000')),
      findsOneWidget,
    );

    // 제안 목록이 열린 상태에서 키보드 검색을 누르면 정확히 일치하는 역을 선택한다
    final arrivalField = find.byKey(const Key('trainSearchArrivalField'));
    await tester.enterText(arrivalField, '대전');
    await tester.pump(const Duration(milliseconds: 300));
    expect(
      find.byKey(const Key('trainSearchStationSuggestion-arrival-NAT011668')),
      findsOneWidget,
    );

    await tester.testTextInput.receiveAction(TextInputAction.search);
    await tester.pump();
    expect(
      find.byKey(const Key('trainSearchStationSuggestion-arrival-NAT011668')),
      findsNothing,
    );
  });

  testWidgets('결과 헤더의 날짜 이동 버튼과 열차종 필터 칩은 스크린리더 Semantics tap 액션으로도 동작한다', (
    tester,
  ) async {
    final semantics = tester.ensureSemantics();
    try {
      final multiResult = TrainSearchResult(
        observedAt: DateTime.parse('2026-07-19T12:00:00Z'),
        outbound: [
          ..._result().outbound,
          TrainJourney(
            trainNumber: '665',
            trainType: TrainSearchTrainType.ktxSancheon,
            departureStationId: 'NAT010000',
            departureStationName: '서울',
            departureAt: DateTime.parse('2026-07-20T09:30:00+09:00'),
            arrivalStationId: 'NAT011668',
            arrivalStationName: '대전',
            arrivalAt: DateTime.parse('2026-07-20T10:32:00+09:00'),
            durationMinutes: 62,
            adultFareWon: 20100,
          ),
        ],
        inbound: const [],
      );
      final repository = _FakeTrainSearchRepository(result: multiResult);
      await tester.pumpWidget(
        MaterialApp(
          home: TrainSearchScreen(
            repository: repository,
            now: () => DateTime.utc(2026, 7, 19, 3),
          ),
        ),
      );
      await _selectStations(tester);
      await _tapSubmit(tester);
      await tester.pumpAndSettle();

      final nextNode = tester.getSemantics(find.bySemanticsLabel('다음 날짜'));
      nextNode.owner!.performAction(nextNode.id, SemanticsAction.tap);
      await tester.pumpAndSettle();
      expect(repository.searchCalls, 2);
      expect(repository.lastCriteria!.departureDate, DateTime(2026, 7, 20));

      final prevNode = tester.getSemantics(find.bySemanticsLabel('이전 날짜'));
      prevNode.owner!.performAction(prevNode.id, SemanticsAction.tap);
      await tester.pumpAndSettle();
      expect(repository.searchCalls, 3);
      expect(repository.lastCriteria!.departureDate, DateTime(2026, 7, 19));

      final ktxChipNode = tester.getSemantics(find.bySemanticsLabel('KTX'));
      ktxChipNode.owner!.performAction(ktxChipNode.id, SemanticsAction.tap);
      await tester.pumpAndSettle();
      expect(
        find.byKey(const Key('trainSearchJourneyCard-outbound-101')),
        findsOneWidget,
      );
      expect(
        find.byKey(const Key('trainSearchJourneyCard-outbound-665')),
        findsNothing,
      );
    } finally {
      semantics.dispose();
    }
  });

  testWidgets('일정 선택 행과 맞바꾸기 버튼은 스크린리더 라벨을 중복 낭독하지 않는다', (tester) async {
    final semantics = tester.ensureSemantics();
    try {
      await tester.pumpWidget(
        MaterialApp(
          home: TrainSearchScreen(
            repository: _FakeTrainSearchRepository(),
            now: () => DateTime.utc(2026, 7, 19, 3),
          ),
        ),
      );
      await tester.pumpAndSettle();

      final dateNode = tester.getSemantics(
        find.byKey(const Key('trainSearchDepartureDateButton')),
      );
      expect(dateNode.label, '가는 날 2026.07.19 (일)');
      expect(
        dateNode.getSemanticsData().hasAction(SemanticsAction.tap),
        isTrue,
      );

      final swapNode = tester.getSemantics(
        find.byKey(const Key('trainSearchSwapButton')),
      );
      expect(swapNode.label, '출발역과 도착역 맞바꾸기');
      expect(swapNode.tooltip, isEmpty);
    } finally {
      semantics.dispose();
    }
  });

  testWidgets('최대 조회 가능일(1년 후)에서 다음 날짜 이동은 막히고 날짜 피커를 다시 열어도 크래시하지 않는다', (
    tester,
  ) async {
    var now = DateTime.utc(2026, 7, 19, 3);
    final repository = _FakeTrainSearchRepository();
    await tester.pumpWidget(
      MaterialApp(
        home: TrainSearchScreen(repository: repository, now: () => now),
      ),
    );
    await _selectStations(tester);

    // 시계가 1년 전으로 당겨진 것과 동일한 경계(가는 날 == lastDate)를 만든다.
    now = DateTime.utc(2025, 7, 19, 3);
    await _tapSubmit(tester);
    await tester.pumpAndSettle();

    final scrollable = find
        .descendant(
          of: find.byKey(const Key('trainSearchScrollView')),
          matching: find.byType(Scrollable),
        )
        .first;
    final nextBtn = find.byKey(const Key('trainSearchNextDayButton'));
    await tester.scrollUntilVisible(nextBtn, 200, scrollable: scrollable);
    await tester.ensureVisible(nextBtn);
    await tester.pumpAndSettle();

    await tester.tap(nextBtn);
    await tester.pumpAndSettle();

    // 최대 조회일 이후로 넘어가지 않아야 하며, 날짜 피커를 열어도 AssertionError가 나지 않아야 한다.
    expect(repository.searchCalls, 1);

    final departureDateBtn = find.byKey(
      const Key('trainSearchDepartureDateButton'),
    );
    await tester.scrollUntilVisible(
      departureDateBtn,
      -200,
      scrollable: scrollable,
    );
    await tester.ensureVisible(departureDateBtn);
    await tester.pumpAndSettle();

    // 시계가 더 이전으로 바뀌어 현재 선택일이 lastDate를 넘겨도 날짜 피커가 안전하게 열려야 한다.
    now = DateTime.utc(2025, 7, 1, 3);
    await tester.tap(departureDateBtn);
    await tester.pumpAndSettle();
    expect(find.byType(DatePickerDialog), findsOneWidget);
    expect(tester.takeException(), isNull);
  });

  testWidgets('조회 폼·열차 카드·상세 시트의 글자 위계와 참조 기준 SVG 아이콘을 유지한다', (tester) async {
    await tester.pumpWidget(
      MaterialApp(
        home: TrainSearchScreen(
          repository: _FakeTrainSearchRepository(),
          now: () => DateTime.utc(2026, 7, 19, 3),
        ),
      ),
    );
    await tester.pumpAndSettle();

    bool hasTablerIcon(String name, {Finder? within}) {
      final base = find.byWidgetPredicate(
        (w) =>
            w is AppSvgIcon && w.assetPath == 'assets/icons/tabler/$name.svg',
      );
      final target = within == null
          ? base
          : find.descendant(of: within, matching: base);
      return target.evaluate().isNotEmpty;
    }

    // 조회 폼 SVG 및 섹션 헤더 확인
    expect(find.text('일정 및 열차'), findsOneWidget);
    expect(hasTablerIcon('send'), isTrue);
    expect(hasTablerIcon('map-pin'), isTrue);
    expect(hasTablerIcon('arrows-exchange'), isTrue);
    expect(hasTablerIcon('calendar'), isTrue);
    expect(hasTablerIcon('clock'), isTrue);
    expect(hasTablerIcon('train'), isTrue);

    await _selectStations(tester);
    await _tapSubmit(tester);
    await tester.pumpAndSettle();

    final card = find.byKey(const Key('trainSearchJourneyCard-outbound-101'));
    final scrollable = find
        .descendant(
          of: find.byKey(const Key('trainSearchScrollView')),
          matching: find.byType(Scrollable),
        )
        .first;
    await tester.scrollUntilVisible(card, 200, scrollable: scrollable);
    await tester.ensureVisible(card);
    await tester.pumpAndSettle();

    // 열차 카드 글자 크기 위계: 출발역(시각) > 운임 > 열차번호 > 소요시간 > 푸터 라벨
    final focalSize = tester
        .widget<Text>(
          find.descendant(of: card, matching: find.text('서울(09:00)')),
        )
        .style!
        .fontSize!;
    final fareSize = tester
        .widget<Text>(find.descendant(of: card, matching: find.text('23,700원')))
        .style!
        .fontSize!;
    final trainNoSize = tester
        .widget<Text>(find.descendant(of: card, matching: find.text('101')))
        .style!
        .fontSize!;
    final durationSize = tester
        .widget<Text>(
          find.descendant(of: card, matching: find.text('소요시간 1시간 2분')),
        )
        .style!
        .fontSize!;
    final captionSize = tester
        .widget<Text>(find.descendant(of: card, matching: find.text('어른 일반실')))
        .style!
        .fontSize!;

    expect(focalSize, greaterThan(fareSize));
    expect(fareSize, greaterThan(trainNoSize));
    expect(trainNoSize, greaterThan(durationSize));
    expect(durationSize, greaterThan(captionSize));

    expect(hasTablerIcon('train', within: card), isTrue);
    expect(hasTablerIcon('arrow-right', within: card), isTrue);
    expect(hasTablerIcon('clock', within: card), isTrue);
    expect(hasTablerIcon('external-link', within: card), isTrue);
    expect(
      find.descendant(
        of: card,
        matching: find.byWidgetPredicate(
          (w) =>
              w is DecoratedBox && w.position == DecorationPosition.foreground,
        ),
      ),
      findsOneWidget,
    );
    expect(
      find.ancestor(
        of: find.widgetWithText(InkWell, '누리로'),
        matching: find.byType(Wrap),
      ),
      findsWidgets,
    );

    // 상세 시트 3단 헤더 위계 및 SVG 확인
    await tester.tap(card);
    await tester.pumpAndSettle();

    final modal = find.byKey(const Key('trainModalSheet'));
    expect(modal, findsOneWidget);
    final modalTrainSize = tester
        .widget<Text>(
          find.descendant(of: modal, matching: find.text('KTX 101')),
        )
        .style!
        .fontSize!;
    final modalTimeSize = tester
        .widget<Text>(find.descendant(of: modal, matching: find.text('09:00')))
        .style!
        .fontSize!;
    final modalMetaSize = tester
        .widget<Text>(
          find.descendant(of: modal, matching: find.text('소요시간 1시간 2분')),
        )
        .style!
        .fontSize!;
    expect(modalTrainSize, greaterThan(modalTimeSize));
    expect(modalTimeSize, greaterThan(modalMetaSize));
    expect(hasTablerIcon('send', within: modal), isTrue);
    expect(hasTablerIcon('map-pin', within: modal), isTrue);
    expect(hasTablerIcon('arrow-right', within: modal), isTrue);
    expect(hasTablerIcon('train', within: modal), isTrue);
    expect(hasTablerIcon('clock', within: modal), isTrue);
    expect(hasTablerIcon('external-link', within: modal), isTrue);
  });

  testWidgets('긴 역명과 다음 날 심야 도착 열차도 320dp 2.0배 상세 시트에서 overflow 없이 표시된다', (
    tester,
  ) async {
    tester.view.physicalSize = const Size(320, 800);
    tester.view.devicePixelRatio = 1.0;
    tester.platformDispatcher.textScaleFactorTestValue = 2.0;
    addTearDown(() {
      tester.view.reset();
      tester.platformDispatcher.clearTextScaleFactorTestValue();
    });

    final longOvernight = TrainSearchResult(
      observedAt: DateTime.parse('2026-07-19T12:00:00Z'),
      outbound: [
        TrainJourney(
          trainNumber: '172',
          trainType: TrainSearchTrainType.ktx,
          departureStationId: 'NAT010000',
          departureStationName: '서울',
          departureAt: DateTime.parse('2026-07-20T22:15:00+09:00'),
          arrivalStationId: 'NAT013841',
          arrivalStationName: '울산(통도사)',
          arrivalAt: DateTime.parse('2026-07-21T00:30:00+09:00'),
          durationMinutes: 135,
          adultFareWon: 53500,
        ),
      ],
      inbound: const [],
    );

    await tester.pumpWidget(
      MaterialApp(
        home: TrainSearchScreen(
          repository: _FakeTrainSearchRepository(result: longOvernight),
          now: () => DateTime.utc(2026, 7, 19, 3),
        ),
      ),
    );
    await _selectStations(tester);
    await _tapSubmit(tester);
    await tester.pumpAndSettle();
    expect(tester.takeException(), isNull);

    final card = find.byKey(const Key('trainSearchJourneyCard-outbound-172'));
    final scrollable = find
        .descendant(
          of: find.byKey(const Key('trainSearchScrollView')),
          matching: find.byType(Scrollable),
        )
        .first;
    await tester.scrollUntilVisible(card, 200, scrollable: scrollable);
    await tester.ensureVisible(card);
    await tester.pumpAndSettle();
    await tester.tap(card);
    await tester.pumpAndSettle();

    expect(find.byKey(const Key('trainModalSheet')), findsOneWidget);
    expect(find.text('울산(통도사)'), findsWidgets);
    expect(find.text('다음 날 00:30'), findsOneWidget);
    expect(find.text('소요시간 2시간 15분'), findsWidgets);
    expect(tester.takeException(), isNull);
  });

  testWidgets('열차 카드와 상세 시트가 소요시간 경계값(59분·60분·61분·정각·2시간 10분)을 한국어 형식으로 표기한다', (
    tester,
  ) async {
    final boundaryResult = TrainSearchResult(
      observedAt: DateTime.parse('2026-07-19T12:00:00Z'),
      outbound: [
        TrainJourney(
          trainNumber: '501',
          trainType: TrainSearchTrainType.ktx,
          departureStationId: 'NAT010000',
          departureStationName: '서울',
          departureAt: DateTime.parse('2026-07-20T08:00:00+09:00'),
          arrivalStationId: 'NAT011668',
          arrivalStationName: '대전',
          arrivalAt: DateTime.parse('2026-07-20T08:59:00+09:00'),
          durationMinutes: 59,
          adultFareWon: 23700,
        ),
        TrainJourney(
          trainNumber: '502',
          trainType: TrainSearchTrainType.ktx,
          departureStationId: 'NAT010000',
          departureStationName: '서울',
          departureAt: DateTime.parse('2026-07-20T09:00:00+09:00'),
          arrivalStationId: 'NAT011668',
          arrivalStationName: '대전',
          arrivalAt: DateTime.parse('2026-07-20T10:00:00+09:00'),
          durationMinutes: 60,
          adultFareWon: 23700,
        ),
        TrainJourney(
          trainNumber: '503',
          trainType: TrainSearchTrainType.ktx,
          departureStationId: 'NAT010000',
          departureStationName: '서울',
          departureAt: DateTime.parse('2026-07-20T10:00:00+09:00'),
          arrivalStationId: 'NAT011668',
          arrivalStationName: '대전',
          arrivalAt: DateTime.parse('2026-07-20T11:01:00+09:00'),
          durationMinutes: 61,
          adultFareWon: 23700,
        ),
        TrainJourney(
          trainNumber: '504',
          trainType: TrainSearchTrainType.itxSaemaeul,
          departureStationId: 'NAT010000',
          departureStationName: '서울',
          departureAt: DateTime.parse('2026-07-20T11:00:00+09:00'),
          arrivalStationId: 'NAT011668',
          arrivalStationName: '대전',
          arrivalAt: DateTime.parse('2026-07-20T13:00:00+09:00'),
          durationMinutes: 120,
          adultFareWon: 16000,
        ),
        TrainJourney(
          trainNumber: '505',
          trainType: TrainSearchTrainType.mugunghwa,
          departureStationId: 'NAT010000',
          departureStationName: '서울',
          departureAt: DateTime.parse('2026-07-20T12:00:00+09:00'),
          arrivalStationId: 'NAT011668',
          arrivalStationName: '대전',
          arrivalAt: DateTime.parse('2026-07-20T14:01:00+09:00'),
          durationMinutes: 121,
          adultFareWon: 10800,
        ),
        TrainJourney(
          trainNumber: '506',
          trainType: TrainSearchTrainType.mugunghwa,
          departureStationId: 'NAT010000',
          departureStationName: '서울',
          departureAt: DateTime.parse('2026-07-20T13:00:00+09:00'),
          arrivalStationId: 'NAT011668',
          arrivalStationName: '대전',
          arrivalAt: DateTime.parse('2026-07-20T15:10:00+09:00'),
          durationMinutes: 130,
          adultFareWon: 10800,
        ),
      ],
      inbound: const [],
    );

    await tester.pumpWidget(
      MaterialApp(
        home: TrainSearchScreen(
          repository: _FakeTrainSearchRepository(result: boundaryResult),
          now: () => DateTime.utc(2026, 7, 19, 3),
        ),
      ),
    );
    await _selectStations(tester);
    await _tapSubmit(tester);
    await tester.pumpAndSettle();

    final scrollable = find
        .descendant(
          of: find.byKey(const Key('trainSearchScrollView')),
          matching: find.byType(Scrollable),
        )
        .first;

    final expected = <(String, String, String, String)>[
      ('501', '소요시간 59분', '서울(08:00)', '대전(08:59)'),
      ('502', '소요시간 1시간', '서울(09:00)', '대전(10:00)'),
      ('503', '소요시간 1시간 1분', '서울(10:00)', '대전(11:01)'),
      ('504', '소요시간 2시간', '서울(11:00)', '대전(13:00)'),
      ('505', '소요시간 2시간 1분', '서울(12:00)', '대전(14:01)'),
      ('506', '소요시간 2시간 10분', '서울(13:00)', '대전(15:10)'),
    ];

    for (final (trainNo, durationText, depText, arrText) in expected) {
      final card = find.byKey(Key('trainSearchJourneyCard-outbound-$trainNo'));
      await tester.scrollUntilVisible(card, 200, scrollable: scrollable);
      await tester.ensureVisible(card);
      await tester.pumpAndSettle();

      expect(
        find.descendant(of: card, matching: find.text(durationText)),
        findsOneWidget,
      );
      expect(
        find.descendant(of: card, matching: find.text(depText)),
        findsOneWidget,
      );
      expect(
        find.descendant(of: card, matching: find.text(arrText)),
        findsOneWidget,
      );
    }

    // 시:분 콜론 형식으로 소요시간을 노출하지 않는다
    expect(find.text('2:01'), findsNothing);
    expect(find.text('02:01'), findsNothing);
    expect(find.text('2:10'), findsNothing);
    expect(find.text('02:10'), findsNothing);

    // 상세 시트에서도 동일한 표기와 출발·도착 시각 유지 확인
    final card506 = find.byKey(
      const Key('trainSearchJourneyCard-outbound-506'),
    );
    await tester.tap(card506);
    await tester.pumpAndSettle();

    final modal = find.byKey(const Key('trainModalSheet'));
    expect(modal, findsOneWidget);
    expect(
      find.descendant(of: modal, matching: find.text('소요시간 2시간 10분')),
      findsOneWidget,
    );
    expect(
      find.descendant(of: modal, matching: find.text('13:00')),
      findsOneWidget,
    );
    expect(
      find.descendant(of: modal, matching: find.text('15:10')),
      findsOneWidget,
    );
  });

  testWidgets('소요시간이 0분 이하이면 카드·상세 시트 모두 추정 표기 없이 생략한다(fail-closed)', (
    tester,
  ) async {
    final invalidDurationResult = TrainSearchResult(
      observedAt: DateTime.parse('2026-07-19T12:00:00Z'),
      outbound: [
        TrainJourney(
          trainNumber: '600',
          trainType: TrainSearchTrainType.ktx,
          departureStationId: 'NAT010000',
          departureStationName: '서울',
          departureAt: DateTime.parse('2026-07-20T09:00:00+09:00'),
          arrivalStationId: 'NAT011668',
          arrivalStationName: '대전',
          arrivalAt: DateTime.parse('2026-07-20T11:10:00+09:00'),
          durationMinutes: 0,
          adultFareWon: 23700,
        ),
      ],
      inbound: const [],
    );

    await tester.pumpWidget(
      MaterialApp(
        home: TrainSearchScreen(
          repository: _FakeTrainSearchRepository(result: invalidDurationResult),
          now: () => DateTime.utc(2026, 7, 19, 3),
        ),
      ),
    );
    await _selectStations(tester);
    await _tapSubmit(tester);
    await tester.pumpAndSettle();

    final card = find.byKey(const Key('trainSearchJourneyCard-outbound-600'));
    final scrollable = find
        .descendant(
          of: find.byKey(const Key('trainSearchScrollView')),
          matching: find.byType(Scrollable),
        )
        .first;
    await tester.scrollUntilVisible(card, 200, scrollable: scrollable);
    await tester.ensureVisible(card);
    await tester.pumpAndSettle();

    expect(
      find.descendant(of: card, matching: find.textContaining('소요시간')),
      findsNothing,
    );
    expect(
      find.descendant(of: card, matching: find.text('서울(09:00)')),
      findsOneWidget,
    );
    expect(
      find.descendant(of: card, matching: find.text('대전(11:10)')),
      findsOneWidget,
    );
    expect(
      find.byWidgetPredicate(
        (widget) =>
            widget is Semantics &&
            widget.properties.label ==
                '서울 출발, 대전 도착, KTX 600, 09:00 출발, 11:10 도착, 성인 1인 23,700원',
      ),
      findsOneWidget,
    );

    await tester.tap(card);
    await tester.pumpAndSettle();

    final modal = find.byKey(const Key('trainModalSheet'));
    expect(modal, findsOneWidget);
    expect(
      find.descendant(of: modal, matching: find.textContaining('소요시간')),
      findsNothing,
    );
    expect(
      find.descendant(of: modal, matching: find.text('09:00')),
      findsOneWidget,
    );
    expect(
      find.descendant(of: modal, matching: find.text('11:10')),
      findsOneWidget,
    );
  });

  testWidgets('결과 헤더의 날짜·캘린더를 탭하면 날짜 피커가 열리고 날짜 변경 시 자동 재조회한다', (tester) async {
    final repository = _FakeTrainSearchRepository();
    await tester.pumpWidget(
      MaterialApp(
        home: TrainSearchScreen(
          repository: repository,
          now: () => DateTime.utc(2026, 7, 19, 3),
        ),
      ),
    );
    await _selectStations(tester);
    await _tapSubmit(tester);
    await tester.pumpAndSettle();

    final dateButton = find.byKey(const Key('trainSearchResultDateButton'));
    final scrollable = find
        .descendant(
          of: find.byKey(const Key('trainSearchScrollView')),
          matching: find.byType(Scrollable),
        )
        .first;
    await tester.scrollUntilVisible(dateButton, 200, scrollable: scrollable);
    await tester.ensureVisible(dateButton);
    await tester.pumpAndSettle();

    await tester.tap(dateButton);
    await tester.pumpAndSettle();
    expect(find.byType(DatePickerDialog), findsOneWidget);

    await tester.tap(find.text('21'));
    await tester.pumpAndSettle();
    final confirm = find.text('OK');
    if (confirm.evaluate().isNotEmpty) {
      await tester.tap(confirm);
    } else {
      await tester.tap(find.text('확인'));
    }
    await tester.pumpAndSettle();

    expect(repository.searchCalls, 2);
    expect(repository.lastCriteria!.departureDate, DateTime(2026, 7, 21));
  });

  testWidgets('결과 카드 하단 운임 셀도 스크린리더 Semantics tap으로 열차 상세 시트를 연다', (
    tester,
  ) async {
    final semantics = tester.ensureSemantics();
    try {
      await tester.pumpWidget(
        MaterialApp(
          home: TrainSearchScreen(
            repository: _FakeTrainSearchRepository(),
            now: () => DateTime.utc(2026, 7, 19, 3),
          ),
        ),
      );
      await _selectStations(tester);
      await _tapSubmit(tester);
      await tester.pumpAndSettle();

      final card = find.byKey(const Key('trainSearchJourneyCard-outbound-101'));
      final scrollable = find
          .descendant(
            of: find.byKey(const Key('trainSearchScrollView')),
            matching: find.byType(Scrollable),
          )
          .first;
      await tester.scrollUntilVisible(card, 200, scrollable: scrollable);
      await tester.ensureVisible(card);
      await tester.pumpAndSettle();

      final fareNode = tester.getSemantics(
        find.bySemanticsLabel(RegExp('어른 일반실 23,700원, 열차 상세 보기')),
      );
      fareNode.owner!.performAction(fareNode.id, SemanticsAction.tap);
      await tester.pumpAndSettle();
      expect(find.text('열차 상세'), findsOneWidget);
    } finally {
      semantics.dispose();
    }
  });

  test(
    'defaultTrainLaunchUrl은 canLaunchUrl 예외 발생 시 안전하게 false를 반환한다',
    () async {
      final result = await defaultTrainLaunchUrl(
        Uri.parse('https://example.com'),
      );
      expect(result, isFalse);
    },
  );

  test(
    'defaultTrainLaunchUrl은 canLaunch가 true일 때 launch를 실행하고 결과를 반환한다',
    () async {
      final result = await defaultTrainLaunchUrl(
        Uri.parse('https://example.com'),
        canLaunch: (uri) async => true,
        launch: (uri, {LaunchMode mode = LaunchMode.platformDefault}) async =>
            true,
      );
      expect(result, isTrue);
    },
  );

  test(
    'defaultTrainLaunchUrl은 PlatformException·MissingPluginException·ArgumentError를 false로 처리한다',
    () async {
      for (final Object error in [
        PlatformException(code: 'UNAVAILABLE'),
        MissingPluginException(),
        ArgumentError('invalid uri'),
      ]) {
        final result = await defaultTrainLaunchUrl(
          Uri.parse('https://example.com'),
          canLaunch: (_) => Future<bool>.error(error),
        );
        expect(result, isFalse, reason: error.runtimeType.toString());
      }
    },
  );

  testWidgets('왕복 날짜 선택·오는 편 이전 날짜/필터·복수 자동완성·운임 셀 직접 탭·시각 시트 닫기/전체 선택을 처리한다', (
    tester,
  ) async {
    final semantics = tester.ensureSemantics();
    try {
      final repo = _MultiSuggestionRoundTripRepository();
      await tester.pumpWidget(
        MaterialApp(
          home: TrainSearchScreen(
            repository: repo,
            now: () => DateTime.utc(2026, 7, 19, 3),
          ),
        ),
      );

      // 1) 복수 자동완성 제안(2개 이상)으로 구분선 Divider 렌더링 검증.
      await tester.enterText(
        find.byKey(const Key('trainSearchDepartureField')),
        '서울',
      );
      await tester.pump(const Duration(milliseconds: 300));
      expect(
        find.byKey(
          const Key('trainSearchStationSuggestion-departure-NAT010000'),
        ),
        findsOneWidget,
      );
      expect(
        find.byKey(
          const Key('trainSearchStationSuggestion-departure-NAT010001'),
        ),
        findsOneWidget,
      );
      await tester.tap(
        find.byKey(
          const Key('trainSearchStationSuggestion-departure-NAT010000'),
        ),
      );
      await tester.enterText(
        find.byKey(const Key('trainSearchArrivalField')),
        '대전',
      );
      await tester.pump(const Duration(milliseconds: 300));
      await tester.tap(
        find.byKey(const Key('trainSearchStationSuggestion-arrival-NAT011668')),
      );
      await tester.pump();

      // 2) 출발 시각 바텀시트 닫기 버튼 및 전체 시간 옵션 선택 검증.
      await tester.tap(find.byKey(const Key('trainSearchDepartureTimeField')));
      await tester.pumpAndSettle();
      await tester.tap(
        find.byKey(const Key('trainSearchDepartureTimeCloseButton')),
      );
      await tester.pumpAndSettle();

      await tester.tap(find.byKey(const Key('trainSearchDepartureTimeField')));
      await tester.pumpAndSettle();
      await tester.tap(
        find.byKey(const Key('trainSearchDepartureTimeOption-ALL')),
      );
      await tester.pumpAndSettle();

      // 3) 왕복 전환 후 폼에서 가는 날(20일, resubmitOnSelect=false -> _clearResult)과
      //    오는 날(22일, _departureDate.isAfter(serviceDay) 분기) 선택.
      await tester.tap(find.byKey(const Key('trainSearchTripType-roundTrip')));
      await tester.pump();

      await tester.tap(find.byKey(const Key('trainSearchDepartureDateButton')));
      await tester.pumpAndSettle();
      await tester.tap(find.text('20'));
      await tester.tap(find.text('OK'));
      await tester.pumpAndSettle();

      await tester.tap(find.byKey(const Key('trainSearchReturnDateButton')));
      await tester.pumpAndSettle();
      await tester.tap(find.text('22'));
      await tester.tap(find.text('OK'));
      await tester.pumpAndSettle();

      // 4) 왕복 조회 실행.
      await _tapSubmit(tester);
      await tester.pumpAndSettle();
      expect(repo.searchCalls, 1);

      final scrollable = find
          .descendant(
            of: find.byKey(const Key('trainSearchScrollView')),
            matching: find.byType(Scrollable),
          )
          .first;

      // 5) 결과 헤더 날짜 버튼 Semantics tap으로 날짜 선택기 오픈 후 닫기.
      final dateButton = find.byKey(const Key('trainSearchResultDateButton'));
      await tester.scrollUntilVisible(dateButton, 200, scrollable: scrollable);
      await tester.pumpAndSettle();
      final dateSemantics = tester.getSemantics(
        find.bySemanticsLabel(RegExp(r'가는 날 2026\.07\.20.*날짜 변경')),
      );
      dateSemantics.owner!.performAction(dateSemantics.id, SemanticsAction.tap);
      await tester.pumpAndSettle();
      await tester.tap(find.text('Cancel'));
      await tester.pumpAndSettle();

      // 6) 결과 카드 하단 운임 셀 InkWell 직접 탭으로 열차 상세 시트 오픈 및 닫기.
      final fareText = find.text('어른 일반실').first;
      await tester.scrollUntilVisible(fareText, 200, scrollable: scrollable);
      await tester.ensureVisible(fareText);
      await tester.pumpAndSettle();
      await tester.tap(fareText);
      await tester.pumpAndSettle();
      expect(find.text('열차 상세'), findsOneWidget);
      await tester.tap(find.byKey(const Key('trainModalCloseButton')));
      await tester.pumpAndSettle();

      // 7) 오는 편 섹션: 이전 날짜 이동(_goToPreviousReturnDay) 및 열차종 필터(KTX -> 전체).
      final returnPrevButton = find.byKey(
        const Key('trainSearchReturnPrevDayButton'),
      );
      await tester.scrollUntilVisible(
        returnPrevButton,
        240,
        scrollable: scrollable,
      );
      await tester.ensureVisible(returnPrevButton);
      await tester.pumpAndSettle();
      await tester.tap(returnPrevButton);
      await tester.pumpAndSettle();
      expect(repo.searchCalls, 2);

      final inboundKtxChip = find.bySemanticsLabel('오는 열차 KTX');
      await tester.scrollUntilVisible(
        inboundKtxChip,
        200,
        scrollable: scrollable,
      );
      await tester.ensureVisible(inboundKtxChip);
      await tester.pumpAndSettle();
      await tester.tap(inboundKtxChip);
      await tester.pumpAndSettle();

      final inboundAllChip = find.bySemanticsLabel('오는 열차 전체');
      await tester.tap(inboundAllChip);
      await tester.pumpAndSettle();
    } finally {
      semantics.dispose();
    }
  });

  testWidgets('오늘 열차 목록 첫 진입은 현재 시각 이후 출발 열차부터 보여 준다', (tester) async {
    final result = TrainSearchResult(
      observedAt: DateTime.parse('2026-07-19T03:00:00Z'),
      outbound: [
        TrainJourney(
          trainNumber: '201',
          trainType: TrainSearchTrainType.ktxSancheon,
          departureStationId: 'NAT010000',
          departureStationName: '서울',
          departureAt: DateTime.parse('2026-07-19T05:03:00+09:00'),
          arrivalStationId: 'NAT011668',
          arrivalStationName: '대전',
          arrivalAt: DateTime.parse('2026-07-19T06:02:00+09:00'),
          durationMinutes: 59,
          adultFareWon: 21600,
        ),
        TrainJourney(
          trainNumber: '202',
          trainType: TrainSearchTrainType.ktxSancheon,
          departureStationId: 'NAT010000',
          departureStationName: '서울',
          departureAt: DateTime.parse('2026-07-19T13:00:00+09:00'),
          arrivalStationId: 'NAT011668',
          arrivalStationName: '대전',
          arrivalAt: DateTime.parse('2026-07-19T14:02:00+09:00'),
          durationMinutes: 62,
          adultFareWon: 21600,
        ),
      ],
      inbound: const [],
    );
    await tester.pumpWidget(
      MaterialApp(
        home: TrainSearchScreen(
          repository: _FakeTrainSearchRepository(result: result),
          now: () => DateTime.utc(2026, 7, 19, 3),
        ),
      ),
    );
    await _selectStations(tester);
    await _tapSubmit(tester);
    await tester.pumpAndSettle();

    expect(
      find.byKey(const Key('trainSearchJourneyCard-outbound-201')),
      findsNothing,
    );
    expect(
      find.byKey(const Key('trainSearchJourneyCard-outbound-202')),
      findsOneWidget,
    );
    expect(find.text('1편'), findsOneWidget);
  });

  testWidgets('오늘 05시대 열차는 UTC 기준 관찰 시각과 비교해 제외하고 현재 이후 열차만 보여 준다', (
    tester,
  ) async {
    final result = TrainSearchResult(
      observedAt: DateTime.parse('2026-12-22T05:00:00Z'),
      outbound: [
        TrainJourney(
          trainNumber: '201',
          trainType: TrainSearchTrainType.ktx,
          departureStationId: 'NAT010000',
          departureStationName: '서울',
          departureAt: DateTime.parse('2026-12-22T05:30:00+09:00'),
          arrivalStationId: 'NAT011668',
          arrivalStationName: '대전',
          arrivalAt: DateTime.parse('2026-12-22T06:32:00+09:00'),
          durationMinutes: 62,
          adultFareWon: 23700,
        ),
        TrainJourney(
          trainNumber: '202',
          trainType: TrainSearchTrainType.ktx,
          departureStationId: 'NAT010000',
          departureStationName: '서울',
          departureAt: DateTime.parse('2026-12-22T14:30:00+09:00'),
          arrivalStationId: 'NAT011668',
          arrivalStationName: '대전',
          arrivalAt: DateTime.parse('2026-12-22T15:32:00+09:00'),
          durationMinutes: 62,
          adultFareWon: 23700,
        ),
      ],
      inbound: const [],
    );
    await tester.pumpWidget(
      MaterialApp(
        home: TrainSearchScreen(
          repository: _FakeTrainSearchRepository(result: result),
          now: () => DateTime.utc(2026, 12, 22, 5),
        ),
      ),
    );
    await _selectStations(tester);
    await _tapSubmit(tester);
    await tester.pumpAndSettle();

    expect(
      find.byKey(const Key('trainSearchJourneyCard-outbound-201')),
      findsNothing,
    );
    expect(
      find.byKey(const Key('trainSearchJourneyCard-outbound-202')),
      findsOneWidget,
    );
    expect(find.text('1편'), findsOneWidget);
  });

  testWidgets('심야(03시 미만) 열차만 있는 결과에서도 legDate 기준 출발 시각 필터가 동작한다', (
    tester,
  ) async {
    final repo = _FakeTrainSearchRepository(
      result: TrainSearchResult(
        observedAt: DateTime.parse('2026-07-19T12:00:00Z'),
        outbound: [
          TrainJourney(
            trainNumber: '901',
            trainType: TrainSearchTrainType.ktx,
            departureStationId: 'NAT010000',
            departureStationName: '서울',
            departureAt: DateTime.parse('2026-07-19T00:30:00+09:00'),
            arrivalStationId: 'NAT011668',
            arrivalStationName: '대전',
            arrivalAt: DateTime.parse('2026-07-19T01:32:00+09:00'),
            durationMinutes: 62,
            adultFareWon: 23700,
          ),
        ],
        inbound: const [],
      ),
    );
    await tester.pumpWidget(
      MaterialApp(
        home: TrainSearchScreen(
          repository: repo,
          now: () => DateTime.utc(2026, 7, 19, 3),
        ),
      ),
    );
    await _selectStations(tester);

    await tester.tap(find.byKey(const Key('trainSearchDepartureTimeField')));
    await tester.pumpAndSettle();
    await tester.tap(
      find.byKey(const Key('trainSearchDepartureTimeOption-00')),
    );
    await tester.pumpAndSettle();

    await _tapSubmit(tester);
    await tester.pumpAndSettle();

    expect(
      find.byKey(const Key('trainSearchJourneyCard-outbound-901')),
      findsOneWidget,
    );
  });

  testWidgets('고대비 모드에서 일반 열차종 뱃지도 테두리와 대비색을 유지한다', (tester) async {
    final result = TrainSearchResult(
      observedAt: DateTime.parse('2026-07-19T12:00:00Z'),
      outbound: [
        TrainJourney(
          trainNumber: '101',
          trainType: TrainSearchTrainType.mugunghwa,
          departureStationId: 'NAT010000',
          departureStationName: '서울',
          departureAt: DateTime.parse('2026-07-20T09:00:00+09:00'),
          arrivalStationId: 'NAT011668',
          arrivalStationName: '대전',
          arrivalAt: DateTime.parse('2026-07-20T10:02:00+09:00'),
          durationMinutes: 62,
          adultFareWon: 10800,
        ),
      ],
      inbound: const [],
    );
    await tester.pumpWidget(
      MaterialApp(
        builder: (context, child) => MediaQuery(
          data: MediaQuery.of(context).copyWith(
            textScaler: const TextScaler.linear(2.0),
            highContrast: true,
          ),
          child: child!,
        ),
        home: TrainSearchScreen(
          repository: _FakeTrainSearchRepository(result: result),
          now: () => DateTime.utc(2026, 7, 19, 3),
        ),
      ),
    );
    await _selectStations(tester);
    await _tapSubmit(tester);
    await tester.pumpAndSettle();

    expect(
      find.byKey(const Key('trainSearchJourneyCard-outbound-101')),
      findsOneWidget,
    );
    expect(tester.takeException(), isNull);
  });

  testWidgets('같은 일정·같은 열차번호면 열차종 api 값 순으로 한 편만 남긴다', (tester) async {
    final result = TrainSearchResult(
      observedAt: DateTime.parse('2026-07-19T12:00:00Z'),
      outbound: [
        TrainJourney(
          trainNumber: '101',
          trainType: TrainSearchTrainType.mugunghwa,
          departureStationId: 'NAT010000',
          departureStationName: '서울',
          departureAt: DateTime.parse('2026-07-20T09:00:00+09:00'),
          arrivalStationId: 'NAT011668',
          arrivalStationName: '대전',
          arrivalAt: DateTime.parse('2026-07-20T10:02:00+09:00'),
          durationMinutes: 62,
          adultFareWon: 10800,
        ),
        TrainJourney(
          trainNumber: '101',
          trainType: TrainSearchTrainType.ktx,
          departureStationId: 'NAT010000',
          departureStationName: '서울',
          departureAt: DateTime.parse('2026-07-20T09:00:00+09:00'),
          arrivalStationId: 'NAT011668',
          arrivalStationName: '대전',
          arrivalAt: DateTime.parse('2026-07-20T10:02:00+09:00'),
          durationMinutes: 62,
          adultFareWon: 23700,
        ),
      ],
      inbound: const [],
    );
    await tester.pumpWidget(
      MaterialApp(
        home: TrainSearchScreen(
          repository: _FakeTrainSearchRepository(result: result),
          now: () => DateTime.utc(2026, 7, 19, 3),
        ),
      ),
    );
    await _selectStations(tester);
    await _tapSubmit(tester);
    await tester.pumpAndSettle();

    expect(
      find.byKey(const Key('trainSearchJourneyCard-outbound-101')),
      findsOneWidget,
    );
    expect(find.text('1편'), findsOneWidget);
    expect(tester.takeException(), isNull);
  });
}

class _MultiSuggestionRoundTripRepository extends _FakeTrainSearchRepository {
  _MultiSuggestionRoundTripRepository()
    : super(
        result: TrainSearchResult(
          observedAt: DateTime.parse('2026-07-19T12:00:00Z'),
          outbound: [
            TrainJourney(
              trainNumber: '101',
              trainType: TrainSearchTrainType.ktx,
              departureStationId: 'NAT010000',
              departureStationName: '서울',
              departureAt: DateTime.parse('2026-07-20T09:00:00+09:00'),
              arrivalStationId: 'NAT011668',
              arrivalStationName: '대전',
              arrivalAt: DateTime.parse('2026-07-20T10:02:00+09:00'),
              durationMinutes: 62,
              adultFareWon: 23700,
            ),
          ],
          inbound: [
            TrainJourney(
              trainNumber: '102',
              trainType: TrainSearchTrainType.ktx,
              departureStationId: 'NAT011668',
              departureStationName: '대전',
              departureAt: DateTime.parse('2026-07-22T18:00:00+09:00'),
              arrivalStationId: 'NAT010000',
              arrivalStationName: '서울',
              arrivalAt: DateTime.parse('2026-07-22T19:02:00+09:00'),
              durationMinutes: 62,
              adultFareWon: 23700,
            ),
          ],
        ),
      );

  @override
  Future<List<TrainStation>> stations(
    String query, {
    TrainSearchTrainType? type,
  }) async {
    stationCalls++;
    if (query.contains('서울')) {
      return const [
        TrainStation(id: 'NAT010000', name: '서울'),
        TrainStation(id: 'NAT010001', name: '서대전'),
      ];
    }
    return super.stations(query, type: type);
  }
}

class _EmptyNetworkMapRepository implements NetworkMapRepository {
  const _EmptyNetworkMapRepository();

  @override
  Future<NetworkMapData> getNetworkMap({String? region, String? lineId}) async {
    return const NetworkMapData(
      regions: [NetworkMapRegion(name: '수도권')],
      selectedRegion: '수도권',
      lines: [],
      stations: [],
      edges: [],
      positionSources: [],
    );
  }
}
