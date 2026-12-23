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
      'CUSTOMER_CENTER': 'assets/icons/tabler/headset.svg',
      'STATION_OFFICE': 'assets/icons/tabler/headset.svg',
      'UNKNOWN_TYPE': 'assets/icons/tabler/info-circle.svg',
    };
    for (final entry in expected.entries) {
      expect(facilitySvgAssetFor(entry.key), entry.value, reason: entry.key);
    }
  });

  test('상태별 카드 스타일 색과 자산을 고른다', () {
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
    expect(blocked.iconBgColor, EasySubwayPalette.light.surfaceSubtle);

    final caution = resolveFacilityCardStyle(
      facility('UNDER_CONSTRUCTION'),
      EasySubwayPalette.light,
    );
    expect(caution.iconColor, EasySubwayPalette.light.warn);

    final normal = resolveFacilityCardStyle(
      facility('NORMAL'),
      EasySubwayPalette.dark,
    );
    expect(normal.iconColor, EasySubwayPalette.dark.primary);
    expect(normal.iconBgColor, EasySubwayPalette.dark.surfaceBrandChrome);
    expect(normal.iconBorderColor, EasySubwayPalette.dark.line);
  });
}
