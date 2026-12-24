import 'package:flutter/foundation.dart';

import '../../../core/l10n/l10n.dart';
import '../../../mobile_error_reporter.dart';
import '../domain/facility_report_exception.dart';
import '../domain/facility_report_photo.dart';
import '../domain/facility_report_repository.dart';
import '../domain/facility_report_request.dart';
import '../domain/facility_report_target.dart';
import '../domain/facility_report_type.dart';
import 'facility_report_state.dart';

class FacilityReportController extends ChangeNotifier {
  FacilityReportController({required this.repository});

  final FacilityReportRepository repository;
  AppLocalizations? l10n;

  FacilityReportState _state = const FacilityReportState.idle();
  bool _disposed = false;

  FacilityReportState get state => _state;

  Future<void> submit({
    required FacilityReportTarget target,
    required FacilityReportTypeOption selectedType,
    required String description,
    FacilityReportPhotoAttachment? photoAttachment,
  }) async {
    if (_disposed || _state.status == FacilityReportViewStatus.loading) {
      return;
    }

    final labels = l10n ?? lookupAppLocalizations(const Locale('ko'));
    final normalizedDescription = description.trim();
    if (normalizedDescription.isEmpty) {
      _emitState(
        FacilityReportState(
          status: FacilityReportViewStatus.failure,
          message: labels.facilityReportDescriptionRequired,
        ),
      );
      return;
    }

    _emitState(
      FacilityReportState(
        status: FacilityReportViewStatus.loading,
        message: labels.facilityReportSending,
      ),
    );

    try {
      final result = await repository.createReport(
        FacilityReportRequest(
          stationId: target.stationId,
          facilityId: target.facilityId,
          reportType: selectedType.reportType,
          description: normalizedDescription,
          photoFileName: photoAttachment?.fileName,
          photoContentType: photoAttachment?.contentType,
          photoDataBase64: photoAttachment?.dataBase64,
        ),
      );
      _emitState(
        FacilityReportState(
          status: FacilityReportViewStatus.success,
          message: labels.facilityReportSent,
          result: result,
        ),
      );
    } on FacilityReportException catch (error) {
      _emitState(
        FacilityReportState(
          status: FacilityReportViewStatus.failure,
          message: error.messageOf(labels),
        ),
      );
    } catch (error, stackTrace) {
      reportMobileError(
        error,
        stackTrace,
        context: '시설 제보 화면 제출 처리 중 예외가 발생했습니다.',
      );
      _emitState(
        FacilityReportState(
          status: FacilityReportViewStatus.failure,
          message: labels.facilityReportSubmitFailure,
        ),
      );
    }
  }

  Future<void> refreshCurrentReport() async {
    final currentResult = _state.result;
    if (_disposed ||
        _state.status == FacilityReportViewStatus.loading ||
        currentResult == null) {
      return;
    }

    final labels = l10n ?? lookupAppLocalizations(const Locale('ko'));
    _emitState(
      FacilityReportState(
        status: FacilityReportViewStatus.loading,
        message: labels.facilityReportCheckingStatus,
        result: currentResult,
      ),
    );

    try {
      final result = await repository.getReport(currentResult.id);
      _emitState(
        FacilityReportState(
          status: FacilityReportViewStatus.success,
          message: labels.facilityReportStatusChecked,
          result: result,
        ),
      );
    } on FacilityReportException catch (error) {
      // 상태 확인이 실패해도 사용자가 제보 번호를 잃지 않도록 직전 결과는 유지한다.
      _emitState(
        FacilityReportState(
          status: FacilityReportViewStatus.failure,
          message: error.messageOf(labels),
          result: currentResult,
        ),
      );
    } catch (error, stackTrace) {
      reportMobileError(
        error,
        stackTrace,
        context: '시설 제보 진행 상황 새로고침 중 예외가 발생했습니다.',
      );
      // 알 수 없는 오류도 같은 화면에서 살펴볼 수 있게 접수 결과를 보존한다.
      _emitState(
        FacilityReportState(
          status: FacilityReportViewStatus.failure,
          message: labels.facilityReportStatusFailure,
          result: currentResult,
        ),
      );
    }
  }

  void _emitState(FacilityReportState nextState) {
    if (_disposed) {
      return;
    }
    _state = nextState;
    notifyListeners();
  }

  @override
  void dispose() {
    _disposed = true;
    super.dispose();
  }
}
