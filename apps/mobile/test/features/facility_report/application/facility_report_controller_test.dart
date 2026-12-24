import 'package:easysubway_mobile/features/facility_report/application/facility_report_controller.dart';
import 'package:easysubway_mobile/features/facility_report/application/facility_report_state.dart';
import 'package:easysubway_mobile/features/facility_report/domain/facility_report_exception.dart';
import 'package:easysubway_mobile/features/facility_report/domain/facility_report_repository.dart';
import 'package:easysubway_mobile/features/facility_report/domain/facility_report_request.dart';
import 'package:easysubway_mobile/features/facility_report/domain/facility_report_result.dart';
import 'package:easysubway_mobile/features/facility_report/domain/facility_report_target.dart';
import 'package:easysubway_mobile/features/facility_report/domain/facility_report_type.dart';
import 'package:flutter_test/flutter_test.dart';

const _target = FacilityReportTarget(
  stationId: 'station-sangnoksu',
  stationName: '상록수',
  facilityId: 'facility-sangnoksu-elevator-1',
  facilityName: '1번 출구 엘리베이터',
  facilityType: 'ELEVATOR',
  facilityTypeLabel: '엘리베이터',
  facilityStatus: 'NORMAL',
  facilityStatusLabel: '정상',
);

class _RecordingFacilityReportRepository implements FacilityReportRepository {
  final submitted = <FacilityReportRequest>[];

  @override
  Future<FacilityReportResult> createReport(
    FacilityReportRequest request,
  ) async {
    submitted.add(request);
    return FacilityReportResult(
      id: 'report-1',
      stationId: request.stationId,
      facilityId: request.facilityId,
      reportType: request.reportType,
      description: request.description,
      status: 'SUBMITTED',
      createdAt: '2026-12-17T12:00:00Z',
    );
  }

  @override
  Future<FacilityReportResult> getReport(String reportId) {
    throw UnimplementedError();
  }

  @override
  Future<List<FacilityReportResult>> listMyReports() async => const [];
}

void main() {
  test('설명이 비어 있거나 공백만 있으면 제출하지 않고 입력 안내를 남긴다', () async {
    for (final description in ['', '   ', '\n\t']) {
      final repository = _RecordingFacilityReportRepository();
      final controller = FacilityReportController(repository: repository);
      addTearDown(controller.dispose);

      await controller.submit(
        target: _target,
        selectedType: FacilityReportTypeOption.broken,
        description: description,
      );

      expect(repository.submitted, isEmpty);
      expect(controller.state.status, FacilityReportViewStatus.failure);
      expect(
        controller.state.message,
        facilityReportDescriptionRequiredMessage,
      );
    }
  });

  test('설명이 있으면 앞뒤 공백을 정리해 제출한다', () async {
    final repository = _RecordingFacilityReportRepository();
    final controller = FacilityReportController(repository: repository);
    addTearDown(controller.dispose);

    await controller.submit(
      target: _target,
      selectedType: FacilityReportTypeOption.broken,
      description: '  문이 열리지 않습니다.  ',
    );

    expect(repository.submitted, hasLength(1));
    expect(repository.submitted.single.description, '문이 열리지 않습니다.');
    expect(controller.state.status, FacilityReportViewStatus.success);
  });
}
