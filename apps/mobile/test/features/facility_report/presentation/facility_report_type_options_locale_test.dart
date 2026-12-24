import 'package:easysubway_mobile/core/l10n/l10n.dart';
import 'package:easysubway_mobile/features/facility_report/domain/facility_report_repository.dart';
import 'package:easysubway_mobile/features/facility_report/domain/facility_report_request.dart';
import 'package:easysubway_mobile/features/facility_report/domain/facility_report_result.dart';
import 'package:easysubway_mobile/features/facility_report/domain/facility_report_target.dart';
import 'package:easysubway_mobile/features/facility_report/domain/facility_report_type.dart';
import 'package:easysubway_mobile/features/facility_report/presentation/facility_report_screen.dart';
import 'package:easysubway_mobile/features/stations/domain/station_line.dart';
import 'package:easysubway_mobile/features/stations/domain/station_models.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

class _UnusedFacilityReportRepository implements FacilityReportRepository {
  @override
  Future<FacilityReportResult> createReport(
    FacilityReportRequest request,
  ) async {
    throw UnimplementedError();
  }

  @override
  Future<FacilityReportResult> getReport(String reportId) {
    throw UnimplementedError();
  }

  @override
  Future<List<FacilityReportResult>> listMyReports() async => const [];
}

const _station = StationDetail(
  id: 'station-sadang',
  nameKo: '사당',
  nameEn: 'Sadang',
  nameJa: 'サダン',
  nameZhHans: '舍堂',
  nameZhHant: '舍堂',
  region: '수도권',
  dataQualityLevel: 'LEVEL_1',
  lastVerifiedAt: '2026-12-17',
  latitude: 37.476,
  longitude: 126.981,
  lines: [
    StationSearchLine(
      id: 'seoul-4',
      name: '수도권 4호선',
      color: '#00A5DE',
      stationCode: '433',
    ),
  ],
);

FacilityReportTarget _localizedElevatorTarget(
  Locale locale, {
  required String status,
}) {
  final l10n = lookupAppLocalizations(locale);
  return FacilityReportTarget.fromStationFacility(
    station: _station,
    facility: StationFacilityInfo(
      id: 'facility-sadang-elevator-1',
      stationId: _station.id,
      exitId: 'exit-1',
      type: 'ELEVATOR',
      name: '1번 출구 엘리베이터',
      floorFrom: '',
      floorTo: '',
      description: '',
      status: status,
      dataConfidence: 'HIGH',
      lastUpdatedAt: '2026-12-17',
    ),
    l10n: l10n,
  );
}

Future<void> _pumpReportScreen(
  WidgetTester tester,
  FacilityReportTarget target,
  Locale locale,
) async {
  tester.view.physicalSize = const Size(800, 2400);
  tester.view.devicePixelRatio = 1.0;
  addTearDown(tester.view.reset);
  await tester.pumpWidget(
    MaterialApp(
      locale: locale,
      supportedLocales: const [
        Locale('ko'),
        Locale('en'),
        Locale('ja'),
        Locale('zh'),
      ],
      localizationsDelegates: AppLocalizations.localizationsDelegates,
      home: FacilityReportScreen(
        key: ValueKey('facilityReport-${locale.languageCode}'),
        repository: _UnusedFacilityReportRepository(),
        target: target,
      ),
    ),
  );
  await tester.pumpAndSettle();
}

String _keyOf(FacilityReportTypeOption option) => option.reportType;

void main() {
  for (final locale in const [Locale('en'), Locale('ja'), Locale('zh')]) {
    final language = locale.languageCode;

    testWidgets('$language 라벨의 정상 엘리베이터에는 전용 유형을 보이고 다시 정상은 숨긴다', (
      tester,
    ) async {
      final target = _localizedElevatorTarget(locale, status: 'NORMAL');
      expect(target.facilityTypeLabel, isNot('엘리베이터'));
      expect(target.facilityStatusLabel, isNot('정상'));

      await _pumpReportScreen(tester, target, locale);

      expect(
        find.byKey(
          Key(
            'facilityReportType-${_keyOf(FacilityReportTypeOption.elevatorUnavailable)}',
          ),
        ),
        findsOneWidget,
      );
      expect(
        find.byKey(
          Key(
            'facilityReportType-${_keyOf(FacilityReportTypeOption.recovered)}',
          ),
        ),
        findsNothing,
      );
      expect(
        find.byKey(
          Key('facilityReportType-${_keyOf(FacilityReportTypeOption.broken)}'),
        ),
        findsOneWidget,
      );
    });

    testWidgets('$language 라벨의 고장 엘리베이터에는 고장을 숨기고 다시 정상을 보인다', (tester) async {
      final target = _localizedElevatorTarget(locale, status: 'BROKEN');
      expect(target.facilityTypeLabel, isNot('엘리베이터'));
      expect(target.facilityStatusLabel, isNot('고장'));

      await _pumpReportScreen(tester, target, locale);

      expect(
        find.byKey(
          Key(
            'facilityReportType-${_keyOf(FacilityReportTypeOption.elevatorUnavailable)}',
          ),
        ),
        findsOneWidget,
      );
      expect(
        find.byKey(
          Key('facilityReportType-${_keyOf(FacilityReportTypeOption.broken)}'),
        ),
        findsNothing,
      );
      expect(
        find.byKey(
          Key(
            'facilityReportType-${_keyOf(FacilityReportTypeOption.recovered)}',
          ),
        ),
        findsOneWidget,
      );
    });
  }
}
