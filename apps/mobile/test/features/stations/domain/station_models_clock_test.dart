import 'package:clock/clock.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:easysubway_mobile/core/l10n/l10n.dart';
import 'package:easysubway_mobile/features/stations/domain/station_line.dart';
import 'package:easysubway_mobile/features/stations/domain/station_models.dart';
import 'package:easysubway_mobile/features/stations/domain/station_repositories.dart';

void main() {
  group('Station verified clock and relative label', () {
    test('withClock Zone 안에서 relative label이 격리된 시계를 따른다', () {
      final fixedDate = DateTime(2026, 7, 10, 12, 0, 0);
      withClock(Clock.fixed(fixedDate), () {
        expect(stationVerifiedRelativeLabel('2026-07-10'), '오늘');
        expect(stationVerifiedRelativeLabel('2026-07-09'), '어제');
        expect(stationVerifiedRelativeLabel('2026-07-07'), '3일 전');
        expect(stationVerifiedRelativeLabel('2026-06-26'), '2주 전');
        expect(stationVerifiedRelativeLabel('2026-05-01'), '2026-05-01');
      });
    });

    test('선택적 now 매개변수를 직접 지정하면 clock과 무관하게 지정된 시각이 적용된다', () {
      final customNow = DateTime(2026, 8, 1, 9, 0, 0);
      expect(stationVerifiedRelativeLabel('2026-08-01', now: customNow), '오늘');
      expect(stationVerifiedRelativeLabel('2026-07-31', now: customNow), '어제');
      expect(
        stationVerifiedRelativeLabel('2026-07-28', now: customNow),
        '4일 전',
      );
    });

    test('withClock 내부 예외가 발생하더라도 외부 Zone의 기본 클록 상태는 오염되지 않는다', () {
      final anomalyTime = DateTime(2099, 1, 1);
      expect(
        () => withClock(Clock.fixed(anomalyTime), () {
          expect(clock.now(), anomalyTime);
          throw Exception('simulated failure inside withClock');
        }),
        throwsA(isA<Exception>()),
      );
      // withClock 외부에서는 2099년이 아닌 실제 현재 시각으로 자동 복원됨
      expect(clock.now().year, lessThan(2099));
    });

    test('withClock Zone 안에서 CurrentLocation.qualityStatus가 격리된 시계를 따른다', () {
      final fixedNow = DateTime(2026, 7, 10, 12, 0, 0);
      withClock(Clock.fixed(fixedNow), () {
        // 10초 전 측정된 위치: freshPrecise
        final freshSample = CurrentLocation(
          latitude: 37.5,
          longitude: 127.0,
          accuracyMeters: 10.0,
          measuredAt: DateTime(2026, 7, 10, 11, 59, 50),
          permissionPrecision: LocationPermissionPrecision.precise,
        );
        expect(
          freshSample.qualityStatus(),
          CurrentLocationQualityStatus.freshPrecise,
        );
        expect(freshSample.canUseForNearbySearch(), true);
        expect(freshSample.nearbySearchBlockedMessage(), isNull);

        // 10분 전 측정된 위치: stale (_nearbyLocationMaxAge: 5분)
        final staleSample = CurrentLocation(
          latitude: 37.5,
          longitude: 127.0,
          accuracyMeters: 10.0,
          measuredAt: DateTime(2026, 7, 10, 11, 50, 0),
          permissionPrecision: LocationPermissionPrecision.precise,
        );
        expect(staleSample.qualityStatus(), CurrentLocationQualityStatus.stale);
        expect(staleSample.canUseForNearbySearch(), false);
        expect(staleSample.nearbySearchBlockedMessage(), isNotNull);

        const mockedSample = CurrentLocation(
          latitude: 37.5,
          longitude: 127.0,
          isMocked: true,
        );
        expect(
          mockedSample.qualityStatus(),
          CurrentLocationQualityStatus.mocked,
        );
        expect(mockedSample.nearbySearchBlockedMessage(), contains('모의 위치'));

        const unavailableSample = CurrentLocation(
          latitude: 37.5,
          longitude: 127.0,
        );
        expect(
          unavailableSample.qualityStatus(),
          CurrentLocationQualityStatus.unavailable,
        );
        expect(
          unavailableSample.nearbySearchBlockedMessage(),
          contains('정확도 정보'),
        );

        final coarseSample = CurrentLocation(
          latitude: 37.5,
          longitude: 127.0,
          accuracyMeters: 15.0,
          measuredAt: fixedNow,
          permissionPrecision: LocationPermissionPrecision.approximate,
        );
        expect(
          coarseSample.qualityStatus(),
          CurrentLocationQualityStatus.coarse,
        );
        expect(coarseSample.nearbySearchBlockedMessage(), contains('정확도가 낮아'));
      });
    });

    test('StationTimetable·Direction·Departure 모델이 접근성 라벨과 copyWith를 보존한다', () {
      const localDep = StationTimetableDeparture(
        directionName: '상행',
        seconds: 5 * 3600 + 30 * 60,
        destination: '사당',
      );
      const expressDep = StationTimetableDeparture(
        directionName: '하행',
        seconds: 25 * 3600 + 5 * 60,
        destination: '진접행',
        servicePattern: 'EXPRESS',
      );
      const emptyDestDep = StationTimetableDeparture(
        directionName: '내선',
        seconds: 9 * 3600,
      );

      expect(localDep.isExpress, isFalse);
      expect(localDep.isItxCheongchun, isFalse);
      expect(localDep.timeLabel, '05:30');
      expect(localDep.destinationLabel, '사당행');
      expect(localDep.semanticLabel, '상행, 사당행, 05시 30분 출발');

      expect(expressDep.isExpress, isTrue);
      expect(expressDep.isItxCheongchun, isFalse);
      expect(expressDep.timeLabel, '01:05');
      expect(expressDep.destinationLabel, '진접행');
      expect(expressDep.semanticLabel, '하행, 진접행, 급행, 01시 05분 출발');

      const itxDep = StationTimetableDeparture(
        directionName: '춘천 방면',
        seconds: 8 * 3600 + 50 * 60,
        destination: '춘천',
        servicePattern: 'EXPRESS',
        serviceClass: 'ITX_CHEONGCHUN',
      );
      expect(itxDep.isExpress, isFalse);
      expect(itxDep.isItxCheongchun, isTrue);
      expect(itxDep.semanticLabel, '춘천 방면, 춘천행, ITX-청춘, 08시 50분 출발');
      expect(
        itxDep.semanticLabelOf(lookupAppLocalizations(const Locale('en'))),
        'To 춘천, To 춘천, ITX-Cheongchun, 08:50 departure',
      );
      expect(
        itxDep.semanticLabelOf(lookupAppLocalizations(const Locale('ja'))),
        '춘천方面, 춘천行き, ITX-青春, 08時50分発',
      );
      expect(
        itxDep.semanticLabelOf(lookupAppLocalizations(const Locale('zh'))),
        '开往춘천方向, 开往춘천, ITX-青春, 08:50发车',
      );

      expect(emptyDestDep.destinationLabel, '');
      expect(emptyDestDep.semanticLabel, '내선, 09시 00분 출발');

      const direction = StationTimetableDirection(
        name: '상행',
        departures: [localDep, expressDep],
      );
      expect(direction.firstDeparture, localDep);
      expect(direction.lastDeparture, expressDep);

      // 런타임 생성자 경로(비-const 인스턴스)도 동일하게 동작한다.
      final runtimeDeparture = StationTimetableDeparture(
        directionName: '상행',
        seconds: 5 * 3600 + 30 * 60,
        departureAt: DateTime(2026, 12, 13, 5, 30),
        destination: '사당',
      );
      final runtimeDirection = StationTimetableDirection(
        name: '상행',
        departures: [runtimeDeparture],
      );
      expect(runtimeDirection.firstDeparture.departureAt?.hour, 5);

      const timetable = StationTimetable(
        stationId: 's1',
        lineId: 'L1',
        dayType: StationTimetableDayType.weekday,
        directions: [direction],
        serviceDate: '2026-12-13',
      );
      expect(timetable.isAvailable, isTrue);
      expect(StationTimetableDayType.saturday.label, '토요일');

      final copied = timetable.copyWith(
        stationId: 's2',
        lineId: 'L2',
        dayType: StationTimetableDayType.sundayHoliday,
        directions: const [],
        isOfflineFallback: true,
      );
      expect(copied.stationId, 's2');
      expect(copied.lineId, 'L2');
      expect(copied.dayType, StationTimetableDayType.sundayHoliday);
      expect(copied.isAvailable, isFalse);
      expect(copied.isOfflineFallback, isTrue);
      expect(copied.serviceDate, '2026-12-13');

      final unchanged = timetable.copyWith();
      expect(unchanged.stationId, 's1');
      expect(unchanged.lineId, 'L1');
      expect(unchanged.dayType, StationTimetableDayType.weekday);
      expect(unchanged.isOfflineFallback, isFalse);
    });

    test(
      'SearchHistoryRepository.listRecentEntries가 clock.now()를 참조한다',
      () async {
        final fixedDate = DateTime(2026, 7, 10, 12, 0, 0);
        await withClock(Clock.fixed(fixedDate), () async {
          final repo = _TestSearchHistoryRepository(['강남', '역삼']);
          final entries = await repo.listRecentEntries();
          expect(entries.length, 2);
          expect((entries[0] as RecentStationSearchEntry).query, '강남');
          expect(entries[0].searchedAt.year, 2026);
        });
      },
    );
  });
}

class _TestSearchHistoryRepository extends SearchHistoryRepository {
  final List<String> _queries;
  _TestSearchHistoryRepository(this._queries);

  @override
  Future<List<String>> listRecentQueries() async => _queries;

  @override
  Future<void> recordSearch(
    String query, {
    String? region,
    String? stationId,
    StationSearchLine? line,
  }) async {}

  @override
  Future<void> clearSearches() async {}

  @override
  Future<void> removeSearch(String query, {String? region}) async {}
}
