part of 'home_screen.dart';

Future<String> Function(String stationId) journeyAlarmStationNameResolver(
  StationSearchRepository repository,
) {
  return (stationId) async {
    final station = await repository.getStationDetail(stationId);
    if (station.id != stationId) {
      throw StateError('station identity mismatch');
    }
    return station.nameKo;
  };
}

Future<Map<String, String>> Function(Set<String> stationIds)
journeyAlarmStationNamesResolver(StationSearchRepository repository) {
  final StationNameBatchRepository? batchRepository =
      repository is StationNameBatchRepository
      ? repository as StationNameBatchRepository
      : null;
  return (stationIds) async {
    if (stationIds.isEmpty) {
      return const <String, String>{};
    }
    if (batchRepository != null) {
      final names = await batchRepository.findStationNamesByIds(stationIds);
      return <String, String>{
        for (final stationId in stationIds) stationId: ?names[stationId],
      };
    }
    final names = <String, String>{};
    for (final stationId in stationIds) {
      final station = await repository.getStationDetail(stationId);
      if (station.id != stationId) {
        throw StateError('station identity mismatch');
      }
      names[stationId] = station.nameKo;
    }
    return names;
  };
}

extension _HomeScreenNavigation on _HomeScreenState {
  void _openInquiry() {
    unawaited(
      Navigator.of(context).push(
        MaterialPageRoute<void>(
          builder: (_) => InquiryScreen(
            accessInfo: widget.supportAccessInfo,
            launcher: widget.supportAccessLauncher,
          ),
        ),
      ),
    );
  }

  void _openServiceInfo() {
    unawaited(
      Navigator.of(context).push(
        MaterialPageRoute<void>(
          builder: (serviceInfoContext) => ServiceInfoScreen(
            accessInfo: widget.supportAccessInfo,
            bundledDataPackStale: widget.bundledDataPackStale,
            onOpenDataSourceAttribution: () {
              unawaited(
                Navigator.of(serviceInfoContext).push(
                  MaterialPageRoute<void>(
                    builder: (_) => DataSourceAttributionScreen(
                      transferGuideRepository: widget.transferGuideRepository,
                    ),
                  ),
                ),
              );
            },
          ),
        ),
      ),
    );
  }

  void _openSupportAccess() {
    final userDataDeletionRepository = widget.userDataDeletionRepository;
    unawaited(
      Navigator.of(context).push(
        MaterialPageRoute<void>(
          builder: (_) => SupportAccessScreen(
            accessInfo: widget.supportAccessInfo,
            launcher: widget.supportAccessLauncher,
            userDataDeletionAccessItem: userDataDeletionRepository == null
                ? null
                : UserDataDeletionAccessItem(
                    repository: userDataDeletionRepository,
                    onDeleted: widget.onUserDataDeleted,
                  ),
            onOpenInquiry: _openInquiry,
            onOpenServiceInfo: _openServiceInfo,
          ),
        ),
      ),
    );
  }

  void _openMyReports() {
    unawaited(
      Navigator.of(context).push(
        MaterialPageRoute<void>(
          builder: (_) =>
              MyFacilityReportListScreen(repository: widget.reportRepository),
        ),
      ),
    );
  }

  void _openNotificationInbox() {
    unawaited(
      Navigator.of(context).push(
        MaterialPageRoute<void>(
          builder: (_) => NotificationInboxScreen(
            favoriteFacilityRepository: widget.favoriteFacilityRepository,
            reportRepository: widget.reportRepository,
            notificationRepository: widget.notificationRepository,
            notificationPermissionProvider:
                widget.notificationPermissionProvider,
            onOpenReport: (FacilityReportResult report) {
              unawaited(
                Navigator.of(context).push(
                  MaterialPageRoute<void>(
                    builder: (_) =>
                        MyFacilityReportDetailScreen(report: report),
                  ),
                ),
              );
            },
            onOpenFacility: (facility) {
              unawaited(
                showStationDetailSheet<void>(
                  context: context,
                  repository: widget.repository,
                  reportRepository: widget.reportRepository,
                  favoriteRepository: widget.favoriteRepository,
                  bottomAdBuilder: _stationDetailBottomAdBuilder(
                    widget.adRepository,
                  ),
                  realtimeRepository: widget.realtimeRepository,
                  networkMapRepository: widget.networkMapRepository,
                  timetableRepository: widget.timetableRepository,
                  stationId: facility.stationId,
                  facilityReportDraftTargetStore:
                      widget.facilityReportDraftTargetStore,
                  routeDraftController: _routeDraftController,
                  onOpenFacilityReport: openFacilityReport,
                ),
              );
            },
          ),
        ),
      ),
    );
  }

  // 경로 상세의 `시간표` 칩. 역 상세의 `전체 시간표`와 같은 화면을 연다.
  void _showStationLookupFailure(String message) {
    if (!mounted) return;
    final messenger = ScaffoldMessenger.of(context);
    messenger.hideCurrentSnackBar();
    messenger.showSnackBar(SnackBar(content: Text(message)));
  }

  Future<void> _openStationTimetable(String stationId) async {
    final lookupFailureMessage = context.l10n.homeStationLookupFailed;
    final StationDetail detail;
    try {
      detail = await widget.repository.getStationDetail(stationId);
    } on StationSearchException catch (error) {
      _showStationLookupFailure(error.message);
      return;
    } catch (error, stackTrace) {
      reportMobileError(
        error,
        stackTrace,
        context: '경로 상세 시간표 역 조회 중 예외가 발생했습니다.',
      );
      _showStationLookupFailure(lookupFailureMessage);
      return;
    }
    if (!mounted) return;
    if (detail.id != stationId) {
      _showStationLookupFailure(lookupFailureMessage);
      return;
    }
    await Navigator.of(context).push<void>(
      MaterialPageRoute<void>(
        builder: (_) => StationTimetableScreen(
          stationId: detail.id,
          stationName: detail.nameKo,
          lines: detail.lines,
          repository: widget.timetableRepository,
        ),
      ),
    );
  }

  Future<void> openFacilityReport(FacilityReportTarget target) {
    return Navigator.of(context).push(
      MaterialPageRoute<void>(
        builder: (_) => FacilityReportScreen(
          repository: widget.reportRepository,
          draftTargetStore: widget.facilityReportDraftTargetStore,
          target: target,
        ),
      ),
    );
  }

  void _openServiceNotices() {
    final noticeController = _noticeController;
    if (noticeController == null) {
      return;
    }
    unawaited(
      Navigator.of(context).push(
        MaterialPageRoute<void>(
          builder: (_) => ServiceNoticeListScreen(controller: noticeController),
        ),
      ),
    );
  }

  void _openTrainSearch() {
    unawaited(
      Navigator.of(context).push(
        MaterialPageRoute<void>(
          builder: (_) =>
              TrainSearchScreen(repository: widget.trainSearchRepository),
        ),
      ),
    );
  }
}
