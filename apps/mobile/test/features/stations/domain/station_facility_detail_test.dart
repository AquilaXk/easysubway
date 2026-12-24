import 'package:easysubway_mobile/core/l10n/l10n.dart';
import 'package:easysubway_mobile/features/stations/domain/station_models.dart';
import 'package:flutter_test/flutter_test.dart';

StationFacilityInfo _facility({
  String id = 'facility-test',
  String name = '강남역 ELEVATOR 2',
  String type = 'ELEVATOR',
  String floorFrom = '',
  String floorTo = '',
  String description = '',
  String status = 'UNKNOWN',
  String lastUpdatedAt = '2026-12-22',
}) {
  return StationFacilityInfo(
    id: id,
    stationId: 'station-gangnam',
    exitId: '',
    type: type,
    name: name,
    floorFrom: floorFrom,
    floorTo: floorTo,
    description: description,
    status: status,
    dataConfidence: 'HIGH',
    lastUpdatedAt: lastUpdatedAt,
  );
}

void main() {
  test('상세 위치와 층 정보를 화면용으로 분리한다', () {
    final detailed = _facility(
      floorFrom: 'B3',
      floorTo: 'B1',
      description: '(B2) 2호선 역삼 방향 승강장',
      status: 'BROKEN',
      lastUpdatedAt: '2026-12-22',
    );
    expect(detailed.detailLocationLabel, '(B2) 2호선 역삼 방향 승강장');
    expect(detailed.detailFloorLabel, 'B3 ↔ B1');
    expect(detailed.hasExplicitStatus, isTrue);

    final unknown = _facility(description: '3번 출구 측', status: 'UNKNOWN');
    expect(unknown.hasExplicitStatus, isFalse);

    final floorOnly = _facility(floorFrom: 'B1');
    expect(floorOnly.detailFloorLabel, 'B1');
    expect(floorOnly.detailLocationLabel, '');

    expect(_facility(floorTo: '1F').detailFloorLabel, '1F');
    expect(
      _facility(description: '미설치 (count=0) 공공데이터 API 기준').detailLocationLabel,
      '',
    );

    final aggregateElevator = _facility(
      name: '동매역 엘리베이터 설치 정보',
      description: '부산교통공사 편의시설 API 기준 엘리베이터 10대 설치 정보이며 실시간 운행 상태가 아닙니다.',
    );
    expect(aggregateElevator.detailLocationLabel, '');

    final countOnly = _facility(name: '엘리베이터 설치 정보', description: '3대 설치 운영');
    expect(countOnly.detailLocationLabel, '');
  });

  test('상세 위치 숨김 판정은 표시 언어와 무관하게 원천 설명으로 결정한다', () {
    for (final locale in const [
      Locale('ko'),
      Locale('en'),
      Locale('ja'),
      Locale('zh'),
    ]) {
      final l10n = lookupAppLocalizations(locale);
      final language = locale.languageCode;
      expect(
        _facility(description: '3대 설치 운영').detailLocationLabelOf(l10n),
        '',
        reason: '$language count-only description',
      );
      expect(
        _facility(
          description: '미설치 (count=0) 공공데이터 API 기준',
        ).detailLocationLabelOf(l10n),
        '',
        reason: '$language not-installed description',
      );
      expect(
        _facility(description: '아이센터측(B2)').detailLocationLabelOf(l10n),
        '아이센터측 (B2)',
        reason: '$language concrete location',
      );
    }
    expect(
      _facility(
        description: '3대 설치 운영',
      ).accessibilitySummaryValueOf(lookupAppLocalizations(const Locale('en'))),
      '3 installed',
    );
  });

  test('교통약자정보 값은 위치 설명·설치 대수·층·설치 순으로 정리한다', () {
    expect(
      _facility(description: '아이센터측(B2)').accessibilitySummaryValue,
      '아이센터측 (B2)',
    );
    expect(
      _facility(
        name: '동매역 엘리베이터 설치 정보',
        description: '부산교통공사 편의시설 API 기준 엘리베이터 10대 설치 정보이며 실시간 운행 상태가 아닙니다.',
      ).accessibilitySummaryValue,
      '10대 설치',
    );
    expect(_facility(floorFrom: 'B2').accessibilitySummaryValue, 'B2');
    expect(
      _facility(
        description: '미설치 (count=0) 공공데이터 API 기준',
      ).accessibilitySummaryValue,
      '설치',
    );
    expect(
      _facility(
        name: '엘리베이터 설치 정보',
        description: '실시간 운행 상태가 아닙니다',
      ).accessibilitySummaryValue,
      '설치',
    );
    expect(_facility().accessibilitySummaryValue, '설치');
  });

  test('같은 유형의 시설은 호기 숫자를 수로 비교해 정렬한다', () {
    StationFacilityInfo escalator(int unit) => _facility(
      id: 'facility-escalator-$unit',
      type: 'ESCALATOR',
      name: '강남역 ESCALATOR $unit',
      description: '$unit번 출구',
    );

    final sorted = [escalator(11), escalator(2), escalator(10), escalator(3)]
      ..sort(compareFacilityNaturalOrder);

    expect(sorted.map((facility) => facility.displayName).toList(), [
      '에스컬레이터 2호기',
      '에스컬레이터 3호기',
      '에스컬레이터 10호기',
      '에스컬레이터 11호기',
    ]);
  });

  test('같은 유형·호기에서 호기 유무·위치·id 순서로 비교한다', () {
    StationFacilityInfo custom({
      required String id,
      required String name,
      required String description,
    }) => _facility(id: id, name: name, description: description);

    final locationA = custom(id: 'a', name: '테스트 엘리베이터', description: '나 위치');
    final locationB = custom(id: 'b', name: '테스트 엘리베이터', description: '가 위치');
    expect(compareFacilityNaturalOrder(locationA, locationB), greaterThan(0));
    expect(compareFacilityNaturalOrder(locationB, locationA), lessThan(0));

    final idA = custom(id: 'a', name: '테스트 엘리베이터', description: '');
    final idB = custom(id: 'b', name: '테스트 엘리베이터', description: '');
    expect(compareFacilityNaturalOrder(idA, idB), lessThan(0));

    final withUnit = custom(id: 'c', name: 'ELEVATOR 1', description: '');
    final withoutUnit = custom(id: 'd', name: '테스트 엘리베이터', description: '');
    expect(compareFacilityNaturalOrder(withUnit, withoutUnit), lessThan(0));
    expect(compareNaturalText('A', 'A1'), lessThan(0));
    expect(compareNaturalText('A1', 'A'), greaterThan(0));
  });
}
