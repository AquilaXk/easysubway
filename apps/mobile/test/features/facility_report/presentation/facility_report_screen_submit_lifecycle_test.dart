import 'package:easysubway_mobile/features/facility_report/domain/facility_report_location.dart';
import 'package:easysubway_mobile/features/facility_report/domain/facility_report_photo.dart';
import 'package:easysubway_mobile/features/facility_report/domain/facility_report_repository.dart';
import 'package:easysubway_mobile/features/facility_report/domain/facility_report_request.dart';
import 'package:easysubway_mobile/features/facility_report/domain/facility_report_result.dart';
import 'package:easysubway_mobile/features/facility_report/domain/facility_report_target.dart';
import 'package:easysubway_mobile/features/facility_report/presentation/facility_report_screen.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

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
      status: 'RECEIVED',
      createdAt: '2026-12-06T12:00:00Z',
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
  testWidgets('설명이 비어 있거나 공백만 있으면 제출하지 않고 입력 안내를 보여준다', (tester) async {
    final repository = _RecordingFacilityReportRepository();

    await tester.pumpWidget(
      MaterialApp(
        home: FacilityReportScreen(
          repository: repository,
          target: const FacilityReportTarget(
            stationId: 'station-sangnoksu',
            stationName: '상록수',
            facilityId: 'facility-sangnoksu-elevator-1',
            facilityName: '1번 출구 엘리베이터',
            facilityTypeLabel: '엘리베이터',
            facilityStatusLabel: '정상',
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();

    await tester.tap(find.byKey(const Key('facilityReportSubmitButton')));
    await tester.pumpAndSettle();

    expect(repository.submitted, isEmpty);
    expect(find.text('제보 내용을 입력해 주세요.'), findsOneWidget);

    final descriptionInput = find.byKey(
      const Key('facilityReportDescriptionInput'),
    );
    await tester.enterText(descriptionInput, '   ');
    await tester.tap(find.byKey(const Key('facilityReportSubmitButton')));
    await tester.pumpAndSettle();

    expect(repository.submitted, isEmpty);
    expect(find.text('제보 내용을 입력해 주세요.'), findsOneWidget);

    await tester.enterText(descriptionInput, '  문이 열리지 않습니다.  ');
    await tester.pump();
    expect(find.text('제보 내용을 입력해 주세요.'), findsNothing);
    await tester.tap(find.byKey(const Key('facilityReportSubmitButton')));
    await tester.pumpAndSettle();

    expect(repository.submitted, hasLength(1));
    expect(repository.submitted.single.description, '문이 열리지 않습니다.');
  });

  testWidgets('업로드 확인 대화상자 대기 중 화면이 unmount된 뒤 확인이 완료되어도 예외 없이 제출을 중단한다', (
    tester,
  ) async {
    final repository = _RecordingFacilityReportRepository();
    final showScreen = ValueNotifier<bool>(true);
    addTearDown(showScreen.dispose);

    await tester.pumpWidget(
      MaterialApp(
        home: ValueListenableBuilder<bool>(
          valueListenable: showScreen,
          builder: (context, visible, _) {
            if (!visible) {
              return const SizedBox.shrink();
            }
            return FacilityReportScreen(
              repository: repository,
              target: const FacilityReportTarget(
                stationId: 'station-sangnoksu',
                stationName: '상록수',
                facilityId: 'facility-sangnoksu-elevator-1',
                facilityName: '1번 출구 엘리베이터',
                facilityTypeLabel: '엘리베이터',
                facilityStatusLabel: '정상',
              ),
              needsLocationPermissionRequest: () async => false,
              locationLoader: () async {
                throw const FacilityReportLocationException('위치를 확인하지 못했어요.');
              },
              initialPhotoAttachment: const FacilityReportPhotoAttachment(
                fileName: 'elevator.jpg',
                contentType: 'image/jpeg',
                dataBase64: '/9j/2Q==',
              ),
            );
          },
        ),
      ),
    );

    final descriptionInput = find.byKey(
      const Key('facilityReportDescriptionInput'),
    );
    await tester.ensureVisible(descriptionInput);
    await tester.enterText(descriptionInput, '출입문이 열리지 않습니다.');
    await tester.pump();

    final attachLocationButton = find.byKey(
      const Key('facilityReportAttachLocationButton'),
    );
    await tester.ensureVisible(attachLocationButton);
    await tester.tap(attachLocationButton);
    await tester.pumpAndSettle();

    final submitButton = find.byKey(const Key('facilityReportSubmitButton'));
    await tester.ensureVisible(submitButton);
    await tester.tap(submitButton);
    await tester.pumpAndSettle();

    final uploadConfirmButton = find.byKey(
      const Key('facilityReportUploadConfirmButton'),
    );
    expect(uploadConfirmButton, findsOneWidget);

    // 대화상자가 열려 있는 동안 하위 FacilityReportScreen이 unmount된다.
    showScreen.value = false;
    await tester.pump();

    await tester.tap(uploadConfirmButton);
    await tester.pumpAndSettle();

    expect(tester.takeException(), isNull);
    expect(repository.submitted, isEmpty);
  });
}
