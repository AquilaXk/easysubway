import 'package:easysubway_mobile/core/l10n/l10n.dart';
import 'package:easysubway_mobile/features/stations/domain/station_models.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  final koL10n = lookupAppLocalizations(const Locale('ko'));
  final enL10n = lookupAppLocalizations(const Locale('en'));

  group('StationExitInfo', () {
    test('covers display name fallback and metadata label getters', () {
      const exit = StationExitInfo(
        id: 'exit-custom',
        stationId: 'st-1',
        exitNumber: '3',
        name: '북측 광장 출입구',
        description: '광장 방면',
        hasElevatorConnection: true,
        hasStairOnlyPath: StairOnlyPathStatus.absent,
        dataConfidence: 'HIGH',
        dataSourceType: 'OFFICIAL_API',
        fieldValidationStatus: 'VERIFIED',
        lastVerifiedAt: '2026-12-20T00:00:00Z',
        nearbyDoorHint: '3-2',
      );

      expect(exit.displayNameOf(enL10n), '북측 광장 출입구');
      expect(exit.confidenceLabel, isA<String>());
      expect(exit.dataSourceLabel, isA<String>());
      expect(exit.dataSourceLabelOf(enL10n), isA<String>());
      expect(exit.fieldValidationLabel, isA<String>());
      expect(exit.verificationStatusLabel, isA<String>());
    });
  });

  group('StationFacilityInfo', () {
    test('parses fromJson and detects NOT_INSTALLED payloads', () {
      final facility = StationFacilityInfo.fromJson(<String, Object?>{
        'id': 'fac-1',
        'stationId': 'st-1',
        'exitId': 'exit-1',
        'type': 'ELEVATOR',
        'name': '1번 출구 승강기',
        'floorFrom': 'B1',
        'floorTo': '1F',
        'latitude': 37.5,
        'longitude': 127.0,
        'description': '개찰구 밖',
        'status': 'NORMAL',
        'dataConfidence': 'HIGH',
        'dataSourceType': 'OFFICIAL_API',
        'lastUpdatedAt': '2026-12-20T00:00:00Z',
        'fieldValidationStatus': 'VERIFIED',
      });

      expect(facility.id, 'fac-1');
      expect(facility.latitude, 37.5);
      expect(facility.longitude, 127.0);
      expect(facility.fieldValidationStatus, 'VERIFIED');

      expect(
        StationFacilityInfo.isNotInstalledPayload(<String, Object?>{
          'installationStatus': 'not_installed',
          'status': 'NORMAL',
        }),
        isTrue,
      );
      expect(
        StationFacilityInfo.isNotInstalledPayload(<String, Object?>{
          'installationStatus': 'INSTALLED',
          'status': 'NOT_INSTALLED',
        }),
        isTrue,
      );
      expect(
        StationFacilityInfo.isNotInstalledPayload(<String, Object?>{
          'installationStatus': 'INSTALLED',
          'status': 'NORMAL',
        }),
        isFalse,
      );
    });

    test('resolves all facility types, statuses, and presentation labels', () {
      StationFacilityInfo build({
        String type = 'ELEVATOR',
        String status = 'NORMAL',
      }) {
        return StationFacilityInfo(
          id: 'fac-$type-$status',
          stationId: 'st-1',
          exitId: 'exit-1',
          type: type,
          name: '테스트 시설',
          floorFrom: 'B1',
          floorTo: '1F',
          description: '중앙 통로',
          status: status,
          dataConfidence: 'HIGH',
          dataSourceType: 'OFFICIAL_API',
          lastUpdatedAt: '2026-12-20T00:00:00Z',
          fieldValidationStatus: 'VERIFIED',
        );
      }

      for (final type in const [
        'ELEVATOR',
        'ESCALATOR',
        'WHEELCHAIR_LIFT',
        'RAMP',
        'ACCESSIBLE_TOILET',
        'TOILET',
        'NURSING_ROOM',
        'CUSTOMER_CENTER',
        'STATION_OFFICE',
        'OTHER_CUSTOM',
      ]) {
        final item = build(type: type);
        expect(item.typeLabel, isNotEmpty);
        expect(item.typeLabelOf(enL10n), isNotEmpty);
      }

      for (final status in const [
        'NORMAL',
        'BROKEN',
        'UNDER_CONSTRUCTION',
        'CONSTRUCTION',
        'CLOSED',
        'USER_REPORTED',
        'ADMIN_VERIFIED',
      ]) {
        final item = build(status: status);
        expect(item.statusLabel, isNotEmpty);
        expect(item.statusLabelOf(koL10n), isNotEmpty);
        expect(item.severityLabel, isNotEmpty);
        expect(item.severityLabelOf(enL10n), isNotEmpty);
        expect(item.nextActionLabel, isNotEmpty);
        expect(item.nextActionLabelOf(enL10n), isNotEmpty);
        expect(item.nextActionDescription, isNotEmpty);
        expect(item.nextActionDescriptionOf(enL10n), isNotEmpty);
      }

      for (final status in const [
        'NEEDS_REPORT',
        'NEEDS_CHECK',
        'UNDER_REVIEW',
        'UNKNOWN',
        'UNKNOWN_OTHER',
      ]) {
        final item = build(status: status);
        expect(item.statusLabel, isEmpty);
        expect(item.statusLabelOf(koL10n), isEmpty);
        expect(item.severityLabel, isEmpty);
        expect(item.severityLabelOf(enL10n), isEmpty);
        expect(item.nextActionLabel, isNotEmpty);
        expect(item.nextActionLabelOf(enL10n), isNotEmpty);
        expect(item.nextActionDescription, isNotEmpty);
        expect(item.nextActionDescriptionOf(enL10n), isNotEmpty);
      }

      final sample = build();
      expect(sample.confidenceLabel, isA<String>());
      expect(sample.dataSourceLabel, isA<String>());
      expect(sample.dataSourceLabelOf(enL10n), isA<String>());
      expect(sample.fieldValidationLabel, isA<String>());
      expect(sample.verificationStatusLabel, isA<String>());
    });
  });
}
