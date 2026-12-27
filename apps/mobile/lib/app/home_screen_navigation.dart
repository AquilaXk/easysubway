part of 'home_screen.dart';

Future<String> Function(String stationId) journeyAlarmStationNameResolver(
  StationSearchRepository repository, {
  AppLocalizations? l10n,
}) {
  final labels = l10n ?? lookupAppLocalizations(const Locale('ko'));
  return (stationId) async {
    final station = await repository.getStationDetail(stationId);
    if (station.id != stationId) {
      throw StateError('station identity mismatch');
    }
    return station.localizedNameOf(labels);
  };
}

Future<Map<String, String>> Function(Set<String> stationIds)
journeyAlarmStationNamesResolver(
  StationSearchRepository repository, {
  AppLocalizations? l10n,
}) {
  final labels = l10n ?? lookupAppLocalizations(const Locale('ko'));
  final StationNameBatchRepository? batchRepository =
      repository is StationNameBatchRepository
      ? repository as StationNameBatchRepository
      : null;
  final StationLocalizedNameBatchRepository? localizedRepository =
      repository is StationLocalizedNameBatchRepository
      ? repository as StationLocalizedNameBatchRepository
      : null;
  return (stationIds) async {
    if (stationIds.isEmpty) {
      return const <String, String>{};
    }
    if (localizedRepository != null) {
      final records = await localizedRepository.findStationNameRecordsByIds(
        stationIds,
      );
      return <String, String>{
        for (final stationId in stationIds)
          if (records[stationId] != null)
            stationId: records[stationId]!.localizedNameOf(labels),
      };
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
      names[stationId] = station.localizedNameOf(labels);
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
                      transferGuideRepository:
                          _dependencies.transferGuideRepository,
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
    final userDataDeletionRepository = _dependencies.userDataDeletionRepository;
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
          builder: (_) => MyFacilityReportListScreen(
            repository: _dependencies.reportRepository,
          ),
        ),
      ),
    );
  }

  void _openNotificationInbox() {
    unawaited(
      Navigator.of(context).push(
        MaterialPageRoute<void>(
          builder: (_) => NotificationInboxScreen(
            favoriteFacilityRepository:
                _dependencies.favoriteFacilityRepository,
            reportRepository: _dependencies.reportRepository,
            notificationRepository: _dependencies.notificationRepository,
            notificationPermissionProvider:
                _dependencies.notificationPermissionProvider,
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
                  repository: _dependencies.repository,
                  reportRepository: _dependencies.reportRepository,
                  favoriteRepository: _dependencies.favoriteRepository,
                  favoriteFacilityRepository:
                      _dependencies.favoriteFacilityRepository,
                  bottomAdBuilder: _stationDetailBottomAdBuilder(
                    _dependencies.adRepository,
                  ),
                  realtimeRepository: _dependencies.realtimeRepository,
                  networkMapRepository: _dependencies.networkMapRepository,
                  timetableRepository: _dependencies.stationTimetableRepository,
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
    final l10n = context.l10n;
    final lookupFailureMessage = l10n.homeStationLookupFailed;
    final StationDetail detail;
    try {
      detail = await _dependencies.repository.getStationDetail(stationId);
    } on StationSearchException catch (error) {
      _showStationLookupFailure(error.messageOf(l10n));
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
          stationNameEn: detail.nameEn,
          stationNameJa: detail.nameJa,
          stationNameZhHans: detail.nameZhHans,
          stationNameZhHant: detail.nameZhHant,
          lines: detail.lines,
          repository: _dependencies.stationTimetableRepository,
        ),
      ),
    );
  }

  Future<void> openFacilityReport(FacilityReportTarget target) {
    return Navigator.of(context).push(
      MaterialPageRoute<void>(
        builder: (_) => FacilityReportScreen(
          repository: _dependencies.reportRepository,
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
          builder: (_) => TrainSearchScreen(
            repository: _dependencies.trainSearchRepository,
          ),
        ),
      ),
    );
  }
}
