import 'package:easysubway_mobile/accessible_design.dart';
import 'package:easysubway_mobile/features/stations/domain/station_models.dart';
import 'package:easysubway_mobile/features/stations/presentation/station_facility_visuals.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  test('시설 유형별 아이콘 자산을 모두 매핑한다', () {
    const expected = {
      'ELEVATOR': 'assets/icons/elevator.svg',
      'ESCALATOR': 'assets/icons/escalator.svg',
      'ACCESSIBLE_TOILET': 'assets/icons/diabled_toilet.svg',
      'TOILET': 'assets/icons/toilet.svg',
      'NURSING_ROOM': 'assets/icons/nursing.svg',
      'LOST_ITEM': 'assets/icons/lost_item.svg',
      'LOST_AND_FOUND': 'assets/icons/lost_item.svg',
      'WHEELCHAIR_CHARGER': 'assets/icons/charge.svg',
      'CHARGER': 'assets/icons/charge.svg',
      'CHARGE': 'assets/icons/charge.svg',
      'WHEELCHAIR_LIFT': 'assets/icons/wheelchair_lift.svg',
      'RAMP': 'assets/icons/wheelchair_lift.svg',
      'CUSTOMER_CENTER': 'assets/icons/tabler/info-circle.svg',
      'STATION_OFFICE': 'assets/icons/tabler/info-circle.svg',
      'MEETING_POINT': 'assets/icons/meeting_point.svg',
      'MEETING_AREA': 'assets/icons/meeting_point.svg',
      'CULTURE_SPACE': 'assets/icons/culture_space.svg',
      'CULTURE_SPOT': 'assets/icons/culture_space.svg',
      'DOCUMENT_MACHINE': 'assets/icons/kiosk.svg',
      'MINWON_KIOSK': 'assets/icons/kiosk.svg',
      'UNKNOWN_TYPE': 'assets/icons/tabler/info-circle.svg',
    };
    for (final entry in expected.entries) {
      expect(facilitySvgAssetFor(entry.key), entry.value, reason: entry.key);
    }
  });

  test('상태별 카드 아이콘 색과 자산을 고른다', () {
    StationFacilityInfo facility(String status) => StationFacilityInfo(
      id: 'facility-$status',
      stationId: 'station-sangnoksu',
      exitId: '',
      type: 'ELEVATOR',
      name: '1번 출구 엘리베이터',
      floorFrom: 'B1',
      floorTo: '1F',
      description: '1번 출구 앞',
      status: status,
      dataConfidence: 'HIGH',
      lastUpdatedAt: '2026-12-23',
    );

    final blocked = resolveFacilityCardStyle(
      facility('BROKEN'),
      EasySubwayPalette.light,
    );
    expect(blocked.svgAsset, 'assets/icons/elevator.svg');
    expect(blocked.iconColor, EasySubwayPalette.light.danger);

    final caution = resolveFacilityCardStyle(
      facility('UNDER_CONSTRUCTION'),
      EasySubwayPalette.light,
    );
    expect(caution.iconColor, EasySubwayPalette.light.warn);

    final needsInfo = resolveFacilityCardStyle(
      facility('NEEDS_REPORT'),
      EasySubwayPalette.light,
    );
    expect(needsInfo.iconColor, EasySubwayPalette.light.secondaryText);

    final normal = resolveFacilityCardStyle(
      facility('NORMAL'),
      EasySubwayPalette.dark,
    );
    expect(normal.iconColor, EasySubwayPalette.dark.secondaryText);
  });

  test('같은 유형의 시설은 호기 숫자를 수로 비교해 정렬한다', () {
    StationFacilityInfo escalator(int unit) => StationFacilityInfo(
      id: 'facility-escalator-$unit',
      stationId: 'station-gangnam',
      exitId: '',
      type: 'ESCALATOR',
      name: '강남역 ESCALATOR $unit',
      floorFrom: '',
      floorTo: '',
      description: '$unit번 출구',
      status: 'UNKNOWN',
      dataConfidence: 'HIGH',
      lastUpdatedAt: '2026-12-23',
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
    }) => StationFacilityInfo(
      id: id,
      stationId: 'station-gangnam',
      exitId: '',
      type: 'ELEVATOR',
      name: name,
      floorFrom: '',
      floorTo: '',
      description: description,
      status: 'UNKNOWN',
      dataConfidence: 'HIGH',
      lastUpdatedAt: '2026-12-23',
    );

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
