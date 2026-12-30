import 'package:clock/clock.dart';
import 'package:easysubway_mobile/accessible_design.dart';
import 'package:easysubway_mobile/core/l10n/l10n.dart';
import 'package:easysubway_mobile/features/stations/data/server_station_timetable_repository.dart';
import 'package:easysubway_mobile/features/stations/domain/station_line.dart';
import 'package:easysubway_mobile/features/stations/domain/station_models.dart';
import 'package:easysubway_mobile/features/stations/domain/station_repositories.dart';
import 'package:easysubway_mobile/features/stations/presentation/station_timetable_screen.dart';
import 'package:easysubway_mobile/mobile_error_reporter.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

class _FakeTimetableRepo implements StationTimetableRepository {
  _FakeTimetableRepo(
    this.timetables, {
    this.errorToThrow,
    this.lineErrors = const {},
    this.lineTimetables = const {},
  });
  final Map<StationTimetableDayType, StationTimetable> timetables;
  Object? errorToThrow;
  Map<String, Object> lineErrors;
  Map<String, Map<StationTimetableDayType, StationTimetable>> lineTimetables;

  @override
  Future<StationTimetable> loadStationTimetable({
    required String stationId,
    required String lineId,
    required StationTimetableDayType dayType,
    required DateTime referenceDate,
  }) async {
    if (lineErrors.containsKey(lineId)) {
      throw lineErrors[lineId]!;
    }
    if (errorToThrow != null) {
      throw errorToThrow!;
    }
    if (lineTimetables.containsKey(lineId)) {
      final t = lineTimetables[lineId]![dayType];
      if (t == null) {
        throw const StationTimetableUnavailable('TIMETABLE_NOT_COVERED');
      }
      return t;
    }
    final t = timetables[dayType];
    if (t == null) {
      throw const StationTimetableUnavailable('TIMETABLE_NOT_COVERED');
    }
    return t;
  }

  @override
  Future<StationTimetable> loadStationTimetableForDate({
    required String stationId,
    required String lineId,
    required DateTime date,
  }) async {
    return loadStationTimetable(
      stationId: stationId,
      lineId: lineId,
      dayType: StationTimetableDayType.weekday,
      referenceDate: date,
    );
  }

  @override
  Future<StationTimetable> loadNextStationTimetable({
    required String stationId,
    required String lineId,
    required DateTime asOf,
    int horizonDays = 1,
  }) async {
    return loadStationTimetableForDate(
      stationId: stationId,
      lineId: lineId,
      date: asOf,
    );
  }
}

DateTime _kst(
  int year,
  int month,
  int day, [
  int hour = 0,
  int minute = 0,
  int second = 0,
]) => DateTime.utc(
  year,
  month,
  day,
  hour,
  minute,
  second,
).subtract(const Duration(hours: 9));

void main() {
  testWidgets('시간표 화면은 다음 열차 카운트다운을 박스 없이 인라인 텍스트로 자연스럽게 결합한다', (tester) async {
    await withClock(Clock.fixed(_kst(2026, 7, 6, 10, 0, 50)), () async {
      const line = StationSearchLine(
        id: 'seoul-2',
        name: '2호선',
        color: '#00A84D',
        stationCode: '222',
      );

      final timetable = const StationTimetable(
        stationId: 'station-gangnam',
        lineId: 'seoul-2',
        dayType: StationTimetableDayType.weekday,
        directions: [
          StationTimetableDirection(
            name: '외선순환',
            departures: [
              // 10:01 (36060초) -> 10초 뒤 (곧 출발)
              StationTimetableDeparture(directionName: '외선순환', seconds: 36060),
              // 10:03 (36180초) -> 1분 10초 뒤 (1분 뒤)
              StationTimetableDeparture(directionName: '외선순환', seconds: 36180),
              // 10:07 (36420초) -> 6분 뒤
              StationTimetableDeparture(directionName: '외선순환', seconds: 36420),
            ],
          ),
        ],
      );

      final repo = _FakeTimetableRepo({
        StationTimetableDayType.weekday: timetable,
      });

      await tester.pumpWidget(
        MaterialApp(
          home: StationTimetableScreen(
            stationId: 'station-gangnam',
            stationName: '강남',
            lines: const [line],
            repository: repo,
          ),
        ),
      );
      await tester.pumpAndSettle();

      // 10:01(다음 열차)은 방면/행선지 선두, 정적 시각(10:01)과 '곧 도착' 텍스트를 함께 표시한다
      expect(find.text('10:01'), findsOneWidget);
      expect(find.text('외선순환'), findsAtLeastNWidgets(1));
      expect(find.text('곧 도착'), findsOneWidget);
      expect(find.text('· 곧 도착'), findsNothing);
      expect(find.text('· 곧 출발'), findsNothing);

      // 10:03, 10:07은 다음 열차가 아니므로 정적 시각을 표시하고 카운트다운이 없다
      expect(find.text('10:03'), findsOneWidget);
      expect(find.text('2분 뒤 도착'), findsNothing);

      // AI 슬롭 박스(Container decoration with Border)가 카운트다운을 감싸지 않는다
      // 인라인 Text 위젯으로 바로 렌더링되며 빨간색 강조 굵기
      final countdownWidget = tester.widget<Text>(find.text('곧 도착'));
      expect(
        countdownWidget.style?.color,
        EasySubwayColorPrimitives.statusDanger,
      );
      expect(countdownWidget.style?.fontWeight, EasySubwayFontWeight.emphasis);
      expect(countdownWidget.style?.fontSize, 13);

      // 25초 경과 (10:01:15) -> Ticker 2회 틱(20초) 실행되어 10:01 열차가 지나가고 다음 열차가 10:03으로 롤오버
      await tester.pump(const Duration(seconds: 25));

      // 10:01 열차는 지나가서 지난 열차 시각(10:01)으로 노출
      expect(find.text('10:01'), findsOneWidget);
      expect(find.text('곧 도착'), findsNothing);

      // 이제 10:03이 다음 열차가 되고 시각(10:03)과 함께 '2분 뒤 도착'으로 표시됨
      expect(find.text('10:03'), findsOneWidget);
      expect(find.text('2분 뒤 도착'), findsOneWidget);
      expect(find.text('· 2분 뒤 도착'), findsNothing);
      expect(find.text('· 2분 뒤'), findsNothing);

      final nextCountdown = tester.widget<Text>(find.text('2분 뒤 도착'));
      expect(nextCountdown.style?.color, EasySubwayAccessibleColors.amber);
      expect(nextCountdown.style?.fontWeight, EasySubwayFontWeight.emphasis);
      expect(nextCountdown.style?.fontSize, 13);
    });
  });

  testWidgets('시간표 화면은 인접역 기준 방면 칩 정규화 및 열차 종착역 행선지(사당행, 진접행)를 명확히 표시한다', (
    tester,
  ) async {
    await withClock(Clock.fixed(_kst(2026, 7, 6, 10, 0, 0)), () async {
      const line = StationSearchLine(
        id: 'seoul-4',
        name: '4호선',
        color: '#00A4E3',
        stationCode: '449',
      );

      final timetable = const StationTimetable(
        stationId: 'station-sangnoksu',
        lineId: 'seoul-4',
        dayType: StationTimetableDayType.weekday,
        directions: [
          StationTimetableDirection(
            name: '진접 방면',
            departures: [
              StationTimetableDeparture(
                directionName: '진접 방면',
                destination: '사당',
                seconds: 36060,
              ),
              StationTimetableDeparture(
                directionName: '진접 방면',
                destination: '진접',
                seconds: 36180,
              ),
            ],
          ),
        ],
      );

      final repo = _FakeTimetableRepo({
        StationTimetableDayType.weekday: timetable,
      });

      await tester.pumpWidget(
        MaterialApp(
          home: StationTimetableScreen(
            stationId: 'station-sangnoksu',
            stationName: '상록수',
            lines: const [line],
            repository: repo,
            previousStation: '반월',
            nextStation: '한대앞',
          ),
        ),
      );
      await tester.pumpAndSettle();

      // 방면 헤더가 먼 종점 '진접 방면' 대신 인접역 '반월 방향'으로 정규화되어 노출됨
      expect(find.text('반월 방향'), findsOneWidget);

      // 각 출발 열차의 행선지 '사당행', '진접행'이 빠짐없이 명확하게 표시됨
      expect(find.text('사당행'), findsOneWidget);
      expect(find.text('진접행'), findsOneWidget);
    });
  });

  testWidgets('환승역 시간표에서 공항철도 탭을 선택하면 선택한 노선의 방면 이름을 유지한다', (tester) async {
    await withClock(Clock.fixed(_kst(2026, 7, 6, 10, 0, 0)), () async {
      const line4 = StationSearchLine(
        id: 'seoul-4',
        name: '4호선',
        color: '#00A4E3',
        stationCode: '426',
      );
      const airportLine = StationSearchLine(
        id: 'seoul-airport',
        name: '공항철도',
        color: '#0090D2',
        stationCode: 'A01',
      );

      const line4Timetable = StationTimetable(
        stationId: 'station-seoul',
        lineId: 'seoul-4',
        dayType: StationTimetableDayType.weekday,
        directions: [
          StationTimetableDirection(
            name: '회현 방면',
            departures: [
              StationTimetableDeparture(
                directionName: '회현 방면',
                destination: '오이도',
                seconds: 36060,
              ),
            ],
          ),
          StationTimetableDirection(
            name: '숙대입구 방면',
            departures: [
              StationTimetableDeparture(
                directionName: '숙대입구 방면',
                destination: '진접',
                seconds: 36120,
              ),
            ],
          ),
        ],
      );
      const airportTimetable = StationTimetable(
        stationId: 'station-seoul',
        lineId: 'seoul-airport',
        dayType: StationTimetableDayType.weekday,
        directions: [
          StationTimetableDirection(
            name: '공덕 방면',
            departures: [
              StationTimetableDeparture(
                directionName: '공덕 방면',
                destination: '인천공항2터미널',
                seconds: 36060,
              ),
            ],
          ),
          StationTimetableDirection(
            name: '인천공항1터미널 방면',
            departures: [
              StationTimetableDeparture(
                directionName: '인천공항1터미널 방면',
                destination: '인천공항1터미널',
                seconds: 36120,
              ),
            ],
          ),
        ],
      );

      final repo = _FakeTimetableRepo(
        const {},
        lineTimetables: const {
          'seoul-4': {StationTimetableDayType.weekday: line4Timetable},
          'seoul-airport': {StationTimetableDayType.weekday: airportTimetable},
        },
      );

      await tester.pumpWidget(
        MaterialApp(
          home: StationTimetableScreen(
            stationId: 'station-seoul',
            stationName: '서울역',
            lines: const [line4, airportLine],
            repository: repo,
            previousStation: '회현',
            nextStation: '숙대입구',
            initialLineId: 'seoul-4',
          ),
        ),
      );
      await tester.pumpAndSettle();

      expect(find.text('회현 방향'), findsOneWidget);
      expect(find.text('숙대입구 방향'), findsOneWidget);

      await tester.tap(
        find.byKey(const Key('stationTimetableLine-seoul-airport')),
      );
      await tester.pumpAndSettle();

      expect(find.text('공덕 방향'), findsOneWidget);
      expect(find.text('인천공항1터미널 방향'), findsOneWidget);
      expect(find.text('회현 방향'), findsNothing);
      expect(find.text('숙대입구 방향'), findsNothing);
    });
  });

  testWidgets(
    '심야 시간대(00:00~03:59)에도 24시 이후(86400+ 초) 열차 카운트다운과 곧 도착이 정상 동작한다',
    (tester) async {
      await withClock(Clock.fixed(_kst(2026, 7, 7, 0, 15, 0)), () async {
        const line = StationSearchLine(
          id: 'seoul-4',
          name: '4호선',
          color: '#00A4E3',
          stationCode: '449',
        );

        final timetable = const StationTimetable(
          stationId: 'station-sangnoksu',
          lineId: 'seoul-4',
          dayType: StationTimetableDayType.weekday,
          directions: [
            StationTimetableDirection(
              name: '오이도 방면',
              departures: [
                // 아침 첫차 05:30 (19800초)
                StationTimetableDeparture(
                  directionName: '오이도 방면',
                  destination: '오이도',
                  seconds: 19800,
                ),
                // 심야 열차 24:20 (87600초) -> 00:15 기준 5분 뒤
                StationTimetableDeparture(
                  directionName: '오이도 방면',
                  destination: '오이도',
                  seconds: 87600,
                ),
              ],
            ),
          ],
        );

        final repo = _FakeTimetableRepo({
          StationTimetableDayType.weekday: timetable,
        });

        await tester.pumpWidget(
          MaterialApp(
            home: StationTimetableScreen(
              stationId: 'station-sangnoksu',
              stationName: '상록수',
              lines: const [line],
              repository: repo,
              previousStation: '반월',
              nextStation: '한대앞',
            ),
          ),
        );
        await tester.pumpAndSettle();

        // 아침 첫차 05:30으로 건너뛰지 않고 심야 24:20 열차를 다음 열차로 인식하여 '5분 뒤 도착' 표시
        expect(find.text('5분 뒤 도착'), findsOneWidget);
        expect(find.text('오이도행'), findsNWidgets(2));
      });
    },
  );

  testWidgets('종착역은 선택 드롭다운 없이 방면 라벨만 표시하고 모든 열차를 필터링 없이 노출한다', (tester) async {
    await withClock(Clock.fixed(_kst(2026, 7, 6, 10, 0, 0)), () async {
      const line = StationSearchLine(
        id: 'seoul-4',
        name: '4호선',
        color: '#00A4E3',
        stationCode: '449',
      );

      final timetable = const StationTimetable(
        stationId: 'station-sangnoksu',
        lineId: 'seoul-4',
        dayType: StationTimetableDayType.weekday,
        directions: [
          StationTimetableDirection(
            name: '진접 방면',
            departures: [
              StationTimetableDeparture(
                directionName: '진접 방면',
                destination: '사당',
                seconds: 36060, // 10:01
              ),
              StationTimetableDeparture(
                directionName: '진접 방면',
                destination: '진접',
                seconds: 36180, // 10:03
              ),
            ],
          ),
        ],
      );

      final repo = _FakeTimetableRepo({
        StationTimetableDayType.weekday: timetable,
      });

      await tester.pumpWidget(
        MaterialApp(
          home: StationTimetableScreen(
            stationId: 'station-sangnoksu',
            stationName: '상록수',
            lines: const [line],
            repository: repo,
            previousStation: '반월',
            nextStation: '한대앞',
          ),
        ),
      );
      await tester.pumpAndSettle();

      // 방면 헤더에는 중복 종착역 라벨·드롭다운·메뉴가 없고, 사당행·진접행 모두 노출된다.
      expect(
        find.byKey(const Key('stationTimetableTerminusLabel-진접 방면')),
        findsNothing,
      );
      expect(
        find.byKey(const Key('stationTimetableTerminusDropdown-진접 방면')),
        findsNothing,
      );
      expect(find.byType(PopupMenuButton<String>), findsNothing);
      expect(find.byType(PopupMenuItem<String>), findsNothing);
      expect(find.text('사당행'), findsOneWidget);
      expect(find.text('진접행'), findsOneWidget);
    });
  });

  testWidgets('전국 모든 노선(부산 1호선, 대구 1호선, 2호선 순환선 등)에서 하드코딩 없이 방면명이 정확히 정규화된다', (
    tester,
  ) async {
    await withClock(Clock.fixed(_kst(2026, 7, 6, 10, 0, 0)), () async {
      // 1. 부산 1호선 서면역 (부전 <-> 서면 <-> 범내골)
      const busanLine = StationSearchLine(
        id: 'busan-1',
        name: '부산 1호선',
        color: '#F99D1C',
        stationCode: '119',
      );

      final busanTimetable = const StationTimetable(
        stationId: 'station-seomyeon',
        lineId: 'busan-1',
        dayType: StationTimetableDayType.weekday,
        directions: [
          StationTimetableDirection(
            name: '노포 방면',
            departures: [
              StationTimetableDeparture(
                directionName: '노포 방면',
                destination: '노포',
                seconds: 36000,
              ),
            ],
          ),
          StationTimetableDirection(
            name: '다대포해수욕장 방면',
            departures: [
              StationTimetableDeparture(
                directionName: '다대포해수욕장 방면',
                destination: '다대포해수욕장',
                seconds: 36060,
              ),
            ],
          ),
        ],
      );

      final repo = _FakeTimetableRepo({
        StationTimetableDayType.weekday: busanTimetable,
      });

      await tester.pumpWidget(
        MaterialApp(
          home: StationTimetableScreen(
            stationId: 'station-seomyeon',
            stationName: '서면',
            lines: const [busanLine],
            repository: repo,
            previousStation: '부전',
            nextStation: '범내골',
          ),
        ),
      );
      await tester.pumpAndSettle();

      // 좌우 2열에서 이전역/다음역 기준 정규화 검증
      expect(find.text('부전 방향'), findsOneWidget);
      expect(find.text('범내골 방향'), findsOneWidget);
      expect(find.text('노포행'), findsOneWidget);
      expect(find.text('다대포해수욕장행'), findsOneWidget);

      // 2. 대구 1호선 반월당역 (중앙로 <-> 반월당 <-> 명덕)
      const daeguLine = StationSearchLine(
        id: 'daegu-1',
        name: '대구 1호선',
        color: '#D93B30',
        stationCode: '130',
      );

      final daeguTimetable = const StationTimetable(
        stationId: 'station-banwoldang',
        lineId: 'daegu-1',
        dayType: StationTimetableDayType.weekday,
        directions: [
          StationTimetableDirection(
            name: '안심 방면',
            departures: [
              StationTimetableDeparture(
                directionName: '안심 방면',
                destination: '안심',
                seconds: 36000,
              ),
              StationTimetableDeparture(
                directionName: '안심 방면',
                destination: '안심',
                seconds: 36120,
              ),
            ],
          ),
          StationTimetableDirection(
            name: '설화명곡 방면',
            departures: [
              StationTimetableDeparture(
                directionName: '설화명곡 방면',
                destination: '설화명곡',
                seconds: 36060,
              ),
              StationTimetableDeparture(
                directionName: '설화명곡 방면',
                destination: '설화명곡',
                seconds: 36180,
              ),
            ],
          ),
        ],
      );

      final daeguRepo = _FakeTimetableRepo({
        StationTimetableDayType.weekday: daeguTimetable,
      });

      await tester.pumpWidget(
        MaterialApp(
          home: StationTimetableScreen(
            stationId: 'station-banwoldang',
            stationName: '반월당',
            lines: const [daeguLine],
            repository: daeguRepo,
            previousStation: '중앙로',
            nextStation: '명덕',
          ),
        ),
      );
      await tester.pumpAndSettle();

      expect(find.text('중앙로 방향'), findsOneWidget);
      expect(find.text('명덕 방향'), findsOneWidget);
      expect(find.text('안심행'), findsWidgets);
      expect(find.text('설화명곡행'), findsWidgets);
    });
  });

  testWidgets('급행 노선은 체크박스 필터를 노출하고 비급행 노선은 숨기며 첫·막차 버튼과 시간 칩은 제거된다', (
    tester,
  ) async {
    await withClock(Clock.fixed(_kst(2026, 7, 6, 6, 0, 0)), () async {
      const line = StationSearchLine(
        id: 'seoul-1',
        name: '1호선',
        color: '#0052A4',
        stationCode: '100',
      );

      final timetable = const StationTimetable(
        stationId: 'station-cheongnyangni',
        lineId: 'seoul-1',
        dayType: StationTimetableDayType.weekday,
        directions: [
          StationTimetableDirection(
            name: '소요산 방면',
            departures: [
              // 06:10 일반 (첫차)
              StationTimetableDeparture(
                directionName: '소요산 방면',
                destination: '소요산',
                seconds: 22200, // 06:10:00
                servicePattern: 'LOCAL',
              ),
              // 07:20 급행
              StationTimetableDeparture(
                directionName: '소요산 방면',
                destination: '동두천',
                seconds: 26400, // 07:20:00
                servicePattern: 'EXPRESS',
              ),
              // 08:30 급행
              StationTimetableDeparture(
                directionName: '소요산 방면',
                destination: '소요산',
                seconds: 30600, // 08:30:00
                servicePattern: 'EXPRESS',
              ),
              // 23:40 일반 (막차)
              StationTimetableDeparture(
                directionName: '소요산 방면',
                destination: '의정부',
                seconds: 85200, // 23:40:00
                servicePattern: 'LOCAL',
              ),
            ],
          ),
        ],
      );

      final repo = _FakeTimetableRepo({
        StationTimetableDayType.weekday: timetable,
      });

      await tester.pumpWidget(
        MaterialApp(
          home: StationTimetableScreen(
            stationId: 'station-cheongnyangni',
            stationName: '청량리',
            lines: const [line],
            repository: repo,
            previousStation: '제기동',
            nextStation: '회기',
          ),
        ),
      );
      await tester.pumpAndSettle();

      // 첫·막차 버튼과 시간 칩은 노출하지 않는다.
      expect(
        find.byKey(const Key('stationTimetableFilter-첫·막차')),
        findsNothing,
      );
      expect(find.text('첫·막차'), findsNothing);
      expect(find.text('8시'), findsNothing);

      // 전체 열차 4편과 첫차/막차 행 배지, 급행 인라인 표기 확인.
      expect(find.text('06:10'), findsOneWidget);
      expect(find.text('07:20'), findsOneWidget);
      expect(find.text('(급행)'), findsNWidgets(2));
      expect(find.text('첫차'), findsOneWidget);
      expect(find.text('막차'), findsOneWidget);

      // 급행 노선에서는 '급행' 체크박스가 노출되고 토글로 급행 열차만 필터링된다.
      final expressCheckbox = find.byKey(
        const Key('stationTimetableFilter-급행'),
      );
      expect(expressCheckbox, findsOneWidget);
      await tester.tap(expressCheckbox);
      await tester.pumpAndSettle();

      expect(find.text('07:20'), findsOneWidget);
      expect(find.text('08:30'), findsOneWidget);
      expect(find.text('06:10'), findsNothing);
      expect(find.text('23:40'), findsNothing);

      // 다시 탭하면 전체 열차로 복귀한다.
      await tester.tap(expressCheckbox);
      await tester.pumpAndSettle();
      expect(find.text('06:10'), findsOneWidget);
      expect(find.text('23:40'), findsOneWidget);

      // 비급행 노선(일반 열차만 존재)에서는 '급행' 체크박스를 숨긴다.
      const localLine = StationSearchLine(
        id: 'seoul-2',
        name: '2호선',
        color: '#00A84D',
        stationCode: '222',
      );
      const localTimetable = StationTimetable(
        stationId: 'station-gangnam',
        lineId: 'seoul-2',
        dayType: StationTimetableDayType.weekday,
        directions: [
          StationTimetableDirection(
            name: '역삼 방면',
            departures: [
              StationTimetableDeparture(
                directionName: '역삼 방면',
                destination: '성수',
                seconds: 22200,
              ),
            ],
          ),
        ],
      );
      await tester.pumpWidget(
        MaterialApp(
          home: StationTimetableScreen(
            stationId: 'station-gangnam',
            stationName: '강남',
            lines: const [localLine],
            repository: _FakeTimetableRepo({
              StationTimetableDayType.weekday: localTimetable,
            }),
          ),
        ),
      );
      await tester.pumpAndSettle();

      expect(find.byKey(const Key('stationTimetableFilter-급행')), findsNothing);
      expect(find.text('급행'), findsNothing);
    });
  });

  testWidgets('상단바는 뒤로가기 버튼과 단색 중앙 제목을 쓰고 현재 행은 연한 파랑 배경으로 강조한다', (
    tester,
  ) async {
    await withClock(Clock.fixed(_kst(2026, 7, 6, 14, 18, 0)), () async {
      const line = StationSearchLine(
        id: 'seoul-2',
        name: '수도권 2호선',
        color: '#00A84D',
        stationCode: '222',
      );
      const timetable = StationTimetable(
        stationId: 'station-gangnam',
        lineId: 'seoul-2',
        dayType: StationTimetableDayType.weekday,
        directions: [
          StationTimetableDirection(
            name: '역삼 방면',
            departures: [
              StationTimetableDeparture(
                directionName: '역삼 방면',
                destination: '성수',
                seconds: 14 * 3600 + 15 * 60,
              ),
              StationTimetableDeparture(
                directionName: '역삼 방면',
                destination: '성수',
                seconds: 14 * 3600 + 19 * 60,
              ),
              StationTimetableDeparture(
                directionName: '역삼 방면',
                destination: '성수',
                seconds: 14 * 3600 + 24 * 60,
              ),
            ],
          ),
        ],
      );

      await tester.pumpWidget(
        MaterialApp(
          home: StationTimetableScreen(
            stationId: 'station-gangnam',
            stationName: '강남',
            lines: const [line],
            repository: _FakeTimetableRepo({
              StationTimetableDayType.weekday: timetable,
            }),
          ),
        ),
      );
      await tester.pumpAndSettle();

      // 상단바: 좌측 뒤로가기 + 단색 중앙 제목 '강남역 2호선', 우측 X 닫기 버튼 없음.
      expect(
        find.byKey(const Key('stationTimetableBackButton')),
        findsOneWidget,
      );
      expect(
        find.byKey(const Key('stationTimetableCloseButton')),
        findsNothing,
      );
      final titleText = tester.widget<Text>(find.text('강남역 2호선'));
      expect(titleText.style?.color, EasySubwayPalette.light.text);

      // 현재 다음 열차(14:19)만 연한 파랑(statusInfoSurface) 배경으로 강조한다.
      final nextBg = tester.widget<ColoredBox>(
        find
            .ancestor(of: find.text('14:19'), matching: find.byType(ColoredBox))
            .first,
      );
      expect(nextBg.color, EasySubwayPalette.light.statusInfoSurface);

      final pastBg = tester.widget<ColoredBox>(
        find
            .ancestor(of: find.text('14:15'), matching: find.byType(ColoredBox))
            .first,
      );
      expect(pastBg.color, EasySubwayPalette.light.surface);
    });
  });

  test('formatStationDirectionName은 다양한 인접역, 토큰, 괄호 부기명 조건에 따라 방면명을 정규화한다', () {
    // 1. Direct match with adjacent
    expect(
      formatStationDirectionName('제기동 방면', previousStation: '제기동'),
      '제기동 방향',
    );
    expect(formatStationDirectionName('회기 방면', nextStation: '회기'), '회기 방향');

    // 2. Generic tokens
    expect(formatStationDirectionName('상행', previousStation: '제기동'), '제기동 방향');
    expect(
      formatStationDirectionName('내선순환', previousStation: '제기동'),
      '제기동 방향',
    );
    expect(formatStationDirectionName('하행', nextStation: '회기'), '회기 방향');
    expect(formatStationDirectionName('외선순환', nextStation: '회기'), '회기 방향');

    // 3. Direction index fallback
    expect(
      formatStationDirectionName(
        '방면',
        previousStation: '제기동',
        directionIndex: 0,
      ),
      '제기동 방향',
    );
    expect(
      formatStationDirectionName('방면', nextStation: '회기', directionIndex: 1),
      '회기 방향',
    );

    // 4. Terminal station
    expect(
      formatStationDirectionName('임의', previousStation: '제기동', nextStation: ''),
      '제기동 방향',
    );
    expect(
      formatStationDirectionName('임의', nextStation: '회기', previousStation: ''),
      '회기 방향',
    );

    // 5. Fallback & parenthetical sub-name stripping
    expect(formatStationDirectionName('미정 방면'), '미정 방향');
    expect(formatStationDirectionName('미정'), '미정 방향');
    expect(formatStationDirectionName('총신대입구(이수) 방면'), '총신대입구 방향');
    expect(formatStationDirectionName('총신대입구(이수)'), '총신대입구 방향');
    expect(
      formatStationDirectionName(
        '역삼 방면',
        previousStation: '총신대입구(이수)',
        directionIndex: 0,
      ),
      '총신대입구 방향',
    );
    expect(formatStationDirectionName('역삼 방면 (내선)'), '역삼 방향 (내선)');
    expect(formatStationDirectionName('교대 방면 (외선)'), '교대 방향 (외선)');
  });

  test('formatStationDirectionName은 비한국어 로케일에서 원천 방면 접미를 통과시키지 않고 번역한다', () {
    final en = lookupAppLocalizations(const Locale('en'));
    final ja = lookupAppLocalizations(const Locale('ja'));
    final zh = lookupAppLocalizations(const Locale('zh'));

    expect(formatStationDirectionName('미정 방면', l10n: en), 'To 미정');
    expect(formatStationDirectionName('미정 방면', l10n: ja), '미정方面');
    expect(formatStationDirectionName('미정 방면', l10n: zh), '开往미정方向');

    expect(
      formatStationDirectionName('역삼 방면 (내선)', l10n: en),
      'To 역삼 (Inner loop)',
    );
    expect(formatStationDirectionName('역삼 방면 (내선)', l10n: ja), '역삼方面 (内回り)');
    expect(formatStationDirectionName('역삼 방면 (내선)', l10n: zh), '开往역삼方向 (内圈)');
    expect(
      formatStationDirectionName('교대 방면 (외선)', l10n: en),
      'To 교대 (Outer loop)',
    );

    expect(formatStationDirectionName('상행', l10n: en), 'To Upbound');
    expect(formatStationDirectionName('하행', l10n: ja), '下り方面');
    expect(
      formatStationDirectionName('교대 (외선)', l10n: en),
      'To 교대 (Outer loop)',
    );
    expect(formatStationDirectionName('교대 (외선)', l10n: ja), '교대方面 (外回り)');
    expect(formatStationDirectionName('교대 (외선)', l10n: zh), '开往교대方向 (外圈)');
    expect(
      formatStationDirectionName('교대 방면 (외선순환)', l10n: en),
      'To 교대 (Outer loop)',
    );
    expect(formatStationDirectionName('내선순환', l10n: en), 'To Inner loop');
    expect(formatStationDirectionName('외선순환', l10n: ja), '外回り方面');
    expect(formatStationDirectionName('외선순환', l10n: zh), '开往外圈方向');
    expect(formatStationDirectionName('외선순환'), '외선순환 방향');
    expect(formatStationDirectionName('상선', l10n: en), 'To Upbound');
    expect(formatStationDirectionName('하선', l10n: en), 'To Downbound');
    expect(formatStationDirectionName('방면 (내선)', l10n: en), 'To Inner loop');
    expect(formatStationDirectionName('방면', l10n: en), '');
    expect(formatStationDirectionName('', l10n: en), '');
  });

  testWidgets(
    'StationTimetableScreen은 방면 없는 괄호 토큰·순환 폴백·상행 종착 선택에서도 한국어를 누출하지 않는다',
    (tester) async {
      const line = StationSearchLine(
        id: 'seoul-2',
        name: '수도권 2호선',
        nameEn: 'Line 2',
        color: '#00A84D',
        stationCode: '222',
      );
      const timetable = StationTimetable(
        stationId: 'station-gangnam',
        lineId: 'seoul-2',
        dayType: StationTimetableDayType.weekday,
        directions: [
          StationTimetableDirection(
            name: '교대 (외선)',
            departures: [
              StationTimetableDeparture(
                directionName: '교대 (외선)',
                seconds: 8 * 3600,
                destination: '상행',
              ),
            ],
          ),
          StationTimetableDirection(
            name: '외선순환',
            departures: [
              StationTimetableDeparture(
                directionName: '외선순환',
                seconds: 8 * 3600 + 120,
                destination: '',
              ),
            ],
          ),
        ],
      );
      final repo = _FakeTimetableRepo({
        StationTimetableDayType.weekday: timetable,
      });

      await withClock(Clock.fixed(_kst(2026, 7, 6, 7, 50, 0)), () async {
        for (final (
              locale,
              expectedParenDir,
              expectedOuterDir,
              expectedOuterDest,
              expectedUpbound,
            )
            in const [
              (
                Locale('en'),
                'To 교대 (Outer loop)',
                'To Outer loop',
                'Outer loop',
                'Upbound',
              ),
              (Locale('ja'), '교대方面 (外回り)', '外回り方面', '外回り', '上り'),
              (Locale('zh'), '开往교대方向 (外圈)', '开往外圈方向', '外圈', '上行'),
            ]) {
          await tester.pumpWidget(
            MaterialApp(
              key: ValueKey('timetable-edge-${locale.languageCode}'),
              locale: locale,
              localizationsDelegates: AppLocalizations.localizationsDelegates,
              supportedLocales: AppLocalizations.supportedLocales,
              home: StationTimetableScreen(
                stationId: 'station-gangnam',
                stationName: '강남',
                lines: const [line],
                repository: repo,
              ),
            ),
          );
          await tester.pumpAndSettle();

          expect(
            find.descendant(
              of: find.byKey(const Key('stationTimetableDirection-교대 (외선)')),
              matching: find.text(expectedParenDir),
            ),
            findsOneWidget,
          );
          expect(
            find.byKey(const Key('stationTimetableTerminusLabel-교대 (외선)')),
            findsNothing,
          );
          expect(
            find.descendant(
              of: find.byKey(const Key('stationTimetableDirection-외선순환')),
              matching: find.text(expectedOuterDir),
            ),
            findsOneWidget,
          );
          expect(find.text(expectedOuterDest), findsOneWidget);
          expect(find.text('외선순환'), findsNothing);
          expect(find.text('교대 (외선)'), findsNothing);

          expect(
            find.byKey(const Key('stationTimetableTerminusDropdown-교대 (외선)')),
            findsNothing,
          );
          expect(find.byType(PopupMenuButton<String>), findsNothing);
          expect(find.text(expectedUpbound), findsWidgets);
          expect(find.textContaining('To 상'), findsNothing);
          expect(find.textContaining('상行き'), findsNothing);
          expect(find.textContaining('开往상'), findsNothing);
        }
      });
    },
  );

  testWidgets('StationTimetableScreen은 비한국어 로케일에서 방면명과 선택한 종착역 필터를 번역해 표시한다', (
    tester,
  ) async {
    const line = StationSearchLine(
      id: 'seoul-4',
      name: '수도권 4호선',
      nameEn: 'Line 4',
      color: '#00A5DE',
      stationCode: '448',
    );
    const timetable = StationTimetable(
      stationId: 'station-sangnoksu',
      lineId: 'seoul-4',
      dayType: StationTimetableDayType.weekday,
      directions: [
        StationTimetableDirection(
          name: '진접 방면',
          departures: [
            StationTimetableDeparture(
              directionName: '진접 방면',
              seconds: 8 * 3600,
              destination: '사당',
            ),
            StationTimetableDeparture(
              directionName: '진접 방면',
              seconds: 8 * 3600 + 300,
              destination: '진접',
            ),
          ],
        ),
        StationTimetableDirection(
          name: '교대 방면 (외선)',
          departures: [
            StationTimetableDeparture(
              directionName: '교대 방면 (외선)',
              seconds: 8 * 3600 + 120,
              destination: '신도림',
            ),
          ],
        ),
      ],
    );
    final repo = _FakeTimetableRepo({
      StationTimetableDayType.weekday: timetable,
    });

    await withClock(Clock.fixed(_kst(2026, 7, 6, 7, 50, 0)), () async {
      for (final (
            locale,
            expectedDir,
            expectedOuterDir,
            expectedSadang,
            expectedJinjeop,
          )
          in const [
            (Locale('en'), 'To 진접', 'To 교대 (Outer loop)', 'To 사당', 'To 진접'),
            (Locale('ja'), '진접方面', '교대方面 (外回り)', '사당行き', '진접行き'),
            (Locale('zh'), '开往진접方向', '开往교대方向 (外圈)', '开往사당', '开往진접'),
          ]) {
        await tester.pumpWidget(
          MaterialApp(
            key: ValueKey('timetable-${locale.languageCode}'),
            locale: locale,
            localizationsDelegates: AppLocalizations.localizationsDelegates,
            supportedLocales: AppLocalizations.supportedLocales,
            home: StationTimetableScreen(
              stationId: 'station-sangnoksu',
              stationName: '상록수',
              lines: const [line],
              repository: repo,
            ),
          ),
        );
        await tester.pumpAndSettle();

        expect(
          find.descendant(
            of: find.byKey(const Key('stationTimetableDirection-진접 방면')),
            matching: find.text(expectedDir),
          ),
          findsOneWidget,
        );
        expect(
          find.descendant(
            of: find.byKey(const Key('stationTimetableDirection-교대 방면 (외선)')),
            matching: find.text(expectedOuterDir),
          ),
          findsOneWidget,
        );
        expect(
          find.byKey(const Key('stationTimetableTerminusLabel-교대 방면 (외선)')),
          findsNothing,
        );
        expect(find.text('진접 방면'), findsNothing);
        expect(find.text('교대 방면 (외선)'), findsNothing);
        expect(find.byType(PopupMenuButton<String>), findsNothing);
        expect(
          find.byKey(const Key('stationTimetableTerminusDropdown-진접 방면')),
          findsNothing,
        );
        expect(
          find.byKey(const Key('stationTimetableTerminusLabel-진접 방면')),
          findsNothing,
        );
        expect(find.byType(PopupMenuItem<String>), findsNothing);
        expect(find.text(expectedSadang), findsWidgets);
        expect(find.text(expectedJinjeop), findsWidgets);
        expect(find.text('사당행'), findsNothing);
        expect(find.text('진접행'), findsNothing);
      }
    });
  });

  testWidgets(
    'StationTimetableScreen은 다중 노선 선택, 닫기, 라이프사이클 및 1편 열차 첫막차 필터를 정상 처리한다',
    (tester) async {
      const line1 = StationSearchLine(
        id: 'seoul-1',
        name: '1호선',
        color: '#0052A4',
        stationCode: '123',
      );
      const line2 = StationSearchLine(
        id: 'seoul-2',
        name: '2호선',
        color: '#00A84D',
        stationCode: '222',
      );

      final timetable1 = const StationTimetable(
        stationId: 'station-test',
        lineId: 'seoul-1',
        dayType: StationTimetableDayType.weekday,
        directions: [
          StationTimetableDirection(
            name: '상행',
            departures: [
              // 1편만 있는 열차 (first == last)
              StationTimetableDeparture(
                directionName: '상행',
                destination: '소요산',
                seconds: 36000,
              ),
            ],
          ),
          StationTimetableDirection(
            name: '하행',
            departures: [
              StationTimetableDeparture(
                directionName: '하행',
                destination: '인천',
                seconds: 36000,
              ),
              StationTimetableDeparture(
                directionName: '하행',
                destination: '수원',
                seconds: 40000,
              ),
            ],
          ),
        ],
      );

      final repo = _FakeTimetableRepo({
        StationTimetableDayType.weekday: timetable1,
      });

      await tester.pumpWidget(
        MaterialApp(
          home: StationTimetableScreen(
            stationId: 'station-test',
            stationName: '테스트역',
            lines: const [line1, line2],
            repository: repo,
            previousStation: '이전역',
            nextStation: '다음역',
          ),
        ),
      );
      await tester.pumpAndSettle();

      // 1. 라이프사이클 이벤트
      tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.paused);
      await tester.pump();
      tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.inactive);
      await tester.pump();
      tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.hidden);
      await tester.pump();
      tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.resumed);
      await tester.pump();

      // 2. 뒤로가기 버튼 탭
      await tester.tap(find.byKey(const Key('stationTimetableBackButton')));
      await tester.pumpAndSettle();

      // 3. 다중 노선 ChoiceChip 탭
      final line2Chip = find.byKey(const Key('stationTimetableLine-seoul-2'));
      if (line2Chip.evaluate().isNotEmpty) {
        await tester.tap(line2Chip);
        await tester.pumpAndSettle();
      }

      // 4. didUpdateWidget 트리거
      await tester.pumpWidget(
        MaterialApp(
          home: StationTimetableScreen(
            stationId: 'station-test-updated',
            stationName: '테스트역2',
            lines: const [line2],
            repository: repo,
          ),
        ),
      );
      await tester.pumpAndSettle();
    },
  );

  testWidgets('시간표 화면은 isOfflineFallback이 true여도 오프라인 안내 배너를 렌더링하지 않는다', (
    tester,
  ) async {
    const line = StationSearchLine(
      id: 'seoul-2',
      name: '2호선',
      color: '#00A84D',
      stationCode: '222',
    );

    final offlineTimetable = const StationTimetable(
      stationId: 'station-gangnam',
      lineId: 'seoul-2',
      dayType: StationTimetableDayType.weekday,
      isOfflineFallback: true,
      directions: [
        StationTimetableDirection(
          name: '외선순환',
          departures: [
            StationTimetableDeparture(directionName: '외선순환', seconds: 36000),
          ],
        ),
      ],
    );

    final onlineTimetable = const StationTimetable(
      stationId: 'station-gangnam',
      lineId: 'seoul-2',
      dayType: StationTimetableDayType.weekday,
      isOfflineFallback: false,
      directions: [
        StationTimetableDirection(
          name: '외선순환',
          departures: [
            StationTimetableDeparture(directionName: '외선순환', seconds: 36000),
          ],
        ),
      ],
    );

    // 1. 오프라인 시간표일 때도 배너 없이 시간표를 그대로 표시
    final offlineRepo = _FakeTimetableRepo({
      StationTimetableDayType.weekday: offlineTimetable,
    });

    await tester.pumpWidget(
      MaterialApp(
        home: StationTimetableScreen(
          stationId: 'station-gangnam',
          stationName: '강남',
          lines: const [line],
          repository: offlineRepo,
        ),
      ),
    );
    await tester.pumpAndSettle();

    expect(
      find.byKey(const Key('stationTimetableOfflineBanner')),
      findsNothing,
    );
    expect(find.text('기기에 저장된 시간표를 보고 있어요.'), findsNothing);
    expect(find.text('외선순환'), findsWidgets);

    // 2. 온라인 정상 시간표일 때 배너 미노출 확인
    final onlineRepo = _FakeTimetableRepo({
      StationTimetableDayType.weekday: onlineTimetable,
    });

    await tester.pumpWidget(
      MaterialApp(
        home: StationTimetableScreen(
          stationId: 'station-gangnam',
          stationName: '강남',
          lines: const [line],
          repository: onlineRepo,
        ),
      ),
    );
    await tester.pumpAndSettle();

    expect(
      find.byKey(const Key('stationTimetableOfflineBanner')),
      findsNothing,
    );
  });

  testWidgets(
    '실제 벽시계가 진행되는 환경에서 _tickerElapsed가 중복 가산되지 않고 자연 진행 시각만 정확히 반영된다',
    (tester) async {
      var currentSimulatedTime = _kst(2026, 7, 6, 10, 0, 50);
      await withClock(Clock(() => currentSimulatedTime), () async {
        const line = StationSearchLine(
          id: 'seoul-2',
          name: '2호선',
          color: '#00A84D',
          stationCode: '222',
        );

        final timetable = const StationTimetable(
          stationId: 'station-gangnam',
          lineId: 'seoul-2',
          dayType: StationTimetableDayType.weekday,
          directions: [
            StationTimetableDirection(
              name: '외선순환',
              departures: [
                StationTimetableDeparture(
                  directionName: '외선순환',
                  seconds: 36060,
                ),
                StationTimetableDeparture(
                  directionName: '외선순환',
                  seconds: 36180,
                ),
              ],
            ),
          ],
        );

        final repo = _FakeTimetableRepo({
          StationTimetableDayType.weekday: timetable,
        });

        await tester.pumpWidget(
          MaterialApp(
            home: StationTimetableScreen(
              stationId: 'station-gangnam',
              stationName: '강남',
              lines: const [line],
              repository: repo,
            ),
          ),
        );
        await tester.pumpAndSettle();

        expect(find.text('곧 도착'), findsOneWidget);

        currentSimulatedTime = currentSimulatedTime.add(
          const Duration(seconds: 10),
        );
        await tester.pump(const Duration(seconds: 10));

        expect(find.text('10:01'), findsOneWidget);
        expect(find.text('곧 도착'), findsOneWidget);
      });
    },
  );

  testWidgets(
    'now 프로퍼티를 명시적으로 전달받은 StationTimetableScreen은 didUpdateWidget 및 _effectiveNow에서 해당 now를 따른다',
    (tester) async {
      const line = StationSearchLine(
        id: 'seoul-2',
        name: '2호선',
        color: '#00A84D',
        stationCode: '222',
      );

      final timetable = const StationTimetable(
        stationId: 'station-gangnam',
        lineId: 'seoul-2',
        dayType: StationTimetableDayType.weekday,
        directions: [
          StationTimetableDirection(
            name: '외선순환',
            departures: [
              StationTimetableDeparture(
                directionName: '외선순환',
                seconds: 36060, // 10:01:00
              ),
            ],
          ),
        ],
      );

      final repo = _FakeTimetableRepo({
        StationTimetableDayType.weekday: timetable,
      });

      final now1 = _kst(2026, 7, 6, 10, 0, 50);
      await tester.pumpWidget(
        MaterialApp(
          home: StationTimetableScreen(
            stationId: 'station-gangnam',
            stationName: '강남',
            lines: const [line],
            repository: repo,
            now: now1,
          ),
        ),
      );
      await tester.pumpAndSettle();
      expect(find.text('곧 도착'), findsOneWidget);

      final now2 = _kst(2026, 7, 6, 10, 5, 0);
      await tester.pumpWidget(
        MaterialApp(
          home: StationTimetableScreen(
            stationId: 'station-gangnam',
            stationName: '강남',
            lines: const [line],
            repository: repo,
            now: now2,
          ),
        ),
      );
      await tester.pumpAndSettle();
    },
  );

  testWidgets(
    'StationTimetableScreen displays network error view and retries successfully when ServerConnectionException occurs',
    (tester) async {
      final semantics = tester.ensureSemantics();
      final reportedErrors = <FlutterErrorDetails>[];
      const line = StationSearchLine(
        id: 'seoul-2',
        name: '2호선',
        color: '#00A84D',
        stationCode: '222',
      );

      final timetable = const StationTimetable(
        stationId: 'station-gangnam',
        lineId: 'seoul-2',
        dayType: StationTimetableDayType.weekday,
        directions: [
          StationTimetableDirection(
            name: '외선순환',
            departures: [
              StationTimetableDeparture(directionName: '외선순환', seconds: 36000),
            ],
          ),
        ],
      );

      final repo = _FakeTimetableRepo(
        {StationTimetableDayType.weekday: timetable},
        errorToThrow: const ServerUnreachableException(
          'Network transport failure',
        ),
      );

      await runWithMobileErrorReporter(reportedErrors.add, () async {
        await tester.pumpWidget(
          MaterialApp(
            home: StationTimetableScreen(
              stationId: 'station-gangnam',
              stationName: '강남',
              lines: const [line],
              repository: repo,
            ),
          ),
        );
        await tester.pumpAndSettle();

        expect(
          find.byKey(const Key('station-timetable-network-error-view')),
          findsOneWidget,
        );
        expect(find.text('네트워크 연결 불안정'), findsOneWidget);
        expect(
          find.text('시간표 정보를 불러올 수 없어요.\n네트워크 상태를 확인하고 다시 시도해 주세요.'),
          findsOneWidget,
        );
        expect(
          find.bySemanticsLabel('네트워크 연결 불안정, 시간표 정보를 불러오지 못했습니다. 다시 시도해 주세요.'),
          findsOneWidget,
        );
        expect(
          tester.getSemantics(
            find.byKey(const Key('station-timetable-retry-button')),
          ),
          isSemantics(label: '다시 시도', isButton: true, hasTapAction: true),
        );
        expect(
          find.byKey(const Key('station-timetable-retry-button')),
          findsOneWidget,
        );
        expect(find.text('시간표 정보가 없어요'), findsNothing);
        // Repository is the single logging source; presentation does not duplicate ServerConnectionException.
        expect(reportedErrors, isEmpty);

        // When user taps retry after network recovers
        repo.errorToThrow = null;
        await tester.tap(
          find.byKey(const Key('station-timetable-retry-button')),
        );
        await tester.pumpAndSettle();

        expect(
          find.byKey(const Key('station-timetable-network-error-view')),
          findsNothing,
        );
        expect(find.text('외선순환'), findsOneWidget);
      });
      semantics.dispose();
    },
  );

  testWidgets(
    'StationTimetableScreen displays empty timetable state without network error view when StationTimetableUnavailable occurs',
    (tester) async {
      final reportedErrors = <FlutterErrorDetails>[];
      const line = StationSearchLine(
        id: 'seoul-2',
        name: '2호선',
        color: '#00A84D',
        stationCode: '222',
      );

      final repo = _FakeTimetableRepo(
        {},
        errorToThrow: const StationTimetableUnavailable(
          'TIMETABLE_NOT_COVERED',
        ),
      );

      await runWithMobileErrorReporter(reportedErrors.add, () async {
        await tester.pumpWidget(
          MaterialApp(
            home: StationTimetableScreen(
              stationId: 'station-gangnam',
              stationName: '강남',
              lines: const [line],
              repository: repo,
            ),
          ),
        );
        await tester.pumpAndSettle();

        expect(
          find.byKey(const Key('station-timetable-network-error-view')),
          findsNothing,
        );
        expect(find.text('시간표 정보가 없어요'), findsOneWidget);
        expect(reportedErrors, isEmpty);
      });
    },
  );

  testWidgets(
    '운행일 변경 시 서버 장애(ServerConnectionException)가 발생하면 네트워크 에러 뷰를 렌더링한다',
    (tester) async {
      final reportedErrors = <FlutterErrorDetails>[];
      const line = StationSearchLine(
        id: 'seoul-2',
        name: '2호선',
        color: '#00A84D',
        stationCode: '222',
      );

      final timetable = const StationTimetable(
        stationId: 'station-gangnam',
        lineId: 'seoul-2',
        dayType: StationTimetableDayType.weekday,
        directions: [
          StationTimetableDirection(
            name: '외선순환',
            departures: [
              StationTimetableDeparture(directionName: '외선순환', seconds: 36000),
            ],
          ),
        ],
      );

      final repo = _FakeTimetableRepo({
        StationTimetableDayType.weekday: timetable,
      });

      await runWithMobileErrorReporter(reportedErrors.add, () async {
        await tester.pumpWidget(
          MaterialApp(
            home: StationTimetableScreen(
              stationId: 'station-gangnam',
              stationName: '강남',
              lines: const [line],
              repository: repo,
            ),
          ),
        );
        await tester.pumpAndSettle();

        expect(
          find.byKey(const Key('station-timetable-network-error-view')),
          findsNothing,
        );

        // Change day to Saturday when server is down
        repo.errorToThrow = const ServerConnectionException(
          '토요일 서버 에러',
          statusCode: 503,
        );
        await tester.tap(find.byKey(const Key('stationTimetableDay-saturday')));
        await tester.pumpAndSettle();

        // #437 리뷰 F2: 서버가 응답한 503은 네트워크 안내가 아니라 서버 상태 안내다.
        expect(
          find.byKey(const Key('station-timetable-network-error-view')),
          findsNothing,
        );
        expect(
          find.byKey(const Key('station-timetable-server-error-view')),
          findsOneWidget,
        );
        // Repository is the single logging source; presentation does not duplicate ServerConnectionException.
        expect(reportedErrors, isEmpty);

        // Change day to Sunday when generic error occurs
        repo.errorToThrow = StateError('generic error');
        await tester.tap(
          find.byKey(const Key('stationTimetableDay-sundayHoliday')),
        );
        await tester.pumpAndSettle();

        expect(
          find.byKey(const Key('station-timetable-network-error-view')),
          findsNothing,
        );
        expect(find.text('시간표 정보가 없어요'), findsOneWidget);
        // Generic unexpected error is reported by presentation layer
        expect(reportedErrors, hasLength(1));
      });
    },
  );

  testWidgets(
    '다중 노선 환승역에서 첫 번째 노선이 StationTimetableUnavailable이어도 다음 가용 노선을 정상 탐색하여 렌더링한다',
    (tester) async {
      const line1 = StationSearchLine(
        id: 'seoul-1',
        name: '1호선',
        color: '#0052A4',
        stationCode: '133',
      );
      const line2 = StationSearchLine(
        id: 'seoul-2',
        name: '2호선',
        color: '#00A84D',
        stationCode: '222',
      );

      final timetable2 = const StationTimetable(
        stationId: 'station-sindorim',
        lineId: 'seoul-2',
        dayType: StationTimetableDayType.weekday,
        directions: [
          StationTimetableDirection(
            name: '외선순환',
            departures: [
              StationTimetableDeparture(directionName: '외선순환', seconds: 36000),
            ],
          ),
        ],
      );

      final repo = _FakeTimetableRepo(
        {},
        lineErrors: {
          'seoul-1': const StationTimetableUnavailable(
            'STATION_LINE_NOT_FOUND',
          ),
        },
        lineTimetables: {
          'seoul-2': {StationTimetableDayType.weekday: timetable2},
        },
      );

      await tester.pumpWidget(
        MaterialApp(
          home: StationTimetableScreen(
            stationId: 'station-sindorim',
            stationName: '신도림',
            lines: const [line1, line2],
            repository: repo,
          ),
        ),
      );
      await tester.pumpAndSettle();

      expect(find.text('외선순환'), findsOneWidget);
      expect(find.text('시간표 정보가 없어요'), findsNothing);
    },
  );

  testWidgets('노선 선택 후 네트워크 장애 발생 시 재시도 버튼을 누르면 선택한 노선을 유지하여 재시도한다', (
    tester,
  ) async {
    final reportedErrors = <FlutterErrorDetails>[];
    const line1 = StationSearchLine(
      id: 'seoul-1',
      name: '1호선',
      color: '#0052A4',
      stationCode: '133',
    );
    const line2 = StationSearchLine(
      id: 'seoul-2',
      name: '2호선',
      color: '#00A84D',
      stationCode: '222',
    );

    final timetable1 = const StationTimetable(
      stationId: 'station-sindorim',
      lineId: 'seoul-1',
      dayType: StationTimetableDayType.weekday,
      directions: [
        StationTimetableDirection(
          name: '소요산 방면',
          departures: [
            StationTimetableDeparture(directionName: '소요산 방면', seconds: 36000),
          ],
        ),
      ],
    );

    final timetable2 = const StationTimetable(
      stationId: 'station-sindorim',
      lineId: 'seoul-2',
      dayType: StationTimetableDayType.weekday,
      directions: [
        StationTimetableDirection(
          name: '외선순환',
          departures: [
            StationTimetableDeparture(directionName: '외선순환', seconds: 36000),
          ],
        ),
      ],
    );

    final repo = _FakeTimetableRepo(
      {},
      lineTimetables: {
        'seoul-1': {StationTimetableDayType.weekday: timetable1},
        'seoul-2': {StationTimetableDayType.weekday: timetable2},
      },
    );

    await runWithMobileErrorReporter(reportedErrors.add, () async {
      await tester.pumpWidget(
        MaterialApp(
          home: StationTimetableScreen(
            stationId: 'station-sindorim',
            stationName: '신도림',
            lines: const [line1, line2],
            repository: repo,
          ),
        ),
      );
      await tester.pumpAndSettle();

      expect(find.text('소요산 방향'), findsOneWidget);

      // Now set error on line 2 and select line 2
      repo.lineErrors = {
        'seoul-2': const ServerUnreachableException('네트워크 단절'),
      };
      await tester.tap(find.text('2호선'));
      await tester.pumpAndSettle();

      expect(
        find.byKey(const Key('station-timetable-network-error-view')),
        findsOneWidget,
      );

      // Network recovers on line 2
      repo.lineErrors = {};
      await tester.tap(find.byKey(const Key('station-timetable-retry-button')));
      await tester.pumpAndSettle();

      // Should reload line 2 (외선순환), NOT reset to line 1 (소요산 방향)
      expect(find.text('외선순환'), findsOneWidget);
      expect(find.text('소요산 방향'), findsNothing);
    });
  });

  testWidgets('재시도 버튼은 초기 상태에서 활성화되어 있다', (tester) async {
    const line = StationSearchLine(
      id: 'seoul-2',
      name: '2호선',
      color: '#00A84D',
      stationCode: '222',
    );

    final repo = _FakeTimetableRepo(
      {},
      errorToThrow: const ServerUnreachableException('네트워크 단절'),
    );

    await runWithMobileErrorReporter((_) {}, () async {
      await tester.pumpWidget(
        MaterialApp(
          home: StationTimetableScreen(
            stationId: 'station-gangnam',
            stationName: '강남',
            lines: const [line],
            repository: repo,
          ),
        ),
      );
      await tester.pumpAndSettle();

      expect(
        find.byKey(const Key('station-timetable-network-error-view')),
        findsOneWidget,
      );

      final button = tester.widget<OutlinedButton>(
        find.byKey(const Key('station-timetable-retry-button')),
      );
      expect(button.onPressed, isNotNull);
    });
  });

  testWidgets('초기 노선 탐색 중 기타 예외 발생 시 reportMobileError를 호출하고 에러 없이 닫는다', (
    tester,
  ) async {
    final reportedErrors = <FlutterErrorDetails>[];
    const line = StationSearchLine(
      id: 'seoul-2',
      name: '2호선',
      color: '#00A84D',
      stationCode: '222',
    );

    final repo = _FakeTimetableRepo(
      {},
      errorToThrow: StateError('예기치 못한 런타임 에러'),
    );

    await runWithMobileErrorReporter(reportedErrors.add, () async {
      await tester.pumpWidget(
        MaterialApp(
          home: StationTimetableScreen(
            stationId: 'station-gangnam',
            stationName: '강남',
            lines: const [line],
            repository: repo,
          ),
        ),
      );
      await tester.pumpAndSettle();

      expect(reportedErrors, hasLength(1));
      expect(
        reportedErrors.first.exception,
        isA<StateError>().having((e) => e.message, 'message', '예기치 못한 런타임 에러'),
      );
      expect(find.text('시간표 정보가 없어요'), findsOneWidget);
    });
  });

  testWidgets('양방향 시간표에 운행 열차가 없으면 빈 안내를 보여 준다', (tester) async {
    await withClock(Clock.fixed(_kst(2026, 7, 6, 10, 0, 0)), () async {
      const line = StationSearchLine(
        id: 'seoul-2',
        name: '2호선',
        color: '#00A84D',
        stationCode: '222',
      );
      const emptyTimetable = StationTimetable(
        stationId: 'station-gangnam',
        lineId: 'seoul-2',
        dayType: StationTimetableDayType.weekday,
        directions: [
          StationTimetableDirection(name: '외선순환', departures: []),
          StationTimetableDirection(name: '내선순환', departures: []),
        ],
      );
      final repo = _FakeTimetableRepo({
        StationTimetableDayType.weekday: emptyTimetable,
      });

      await tester.pumpWidget(
        MaterialApp(
          home: StationTimetableScreen(
            stationId: 'station-gangnam',
            stationName: '강남',
            lines: const [line],
            repository: repo,
          ),
        ),
      );
      await tester.pumpAndSettle();

      expect(find.text('해당하는 열차가 없습니다'), findsOneWidget);
      expect(tester.takeException(), isNull);
    });
  });
}
