import 'dart:convert';

import 'package:easysubway_mobile/core/database/user/user_database.dart'
    as user_db;
import 'package:easysubway_mobile/features/favorites/domain/favorite_route.dart';
import 'package:easysubway_mobile/features/get_off_alarm/get_off_alarm_notifier.dart';
import 'package:easysubway_mobile/features/notifications/notification_settings.dart';
import 'package:easysubway_mobile/features/service_notice/application/service_disruption_alert_dispatcher.dart';
import 'package:easysubway_mobile/features/service_notice/application/service_disruption_alert_matcher.dart';
import 'package:easysubway_mobile/features/preferences/data/drift_notification_settings_repository.dart';
import 'package:easysubway_mobile/features/service_notice/data/notice_repository.dart';
import 'package:easysubway_mobile/features/service_notice/domain/service_notice.dart';
import 'package:easysubway_mobile/features/service_notice/presentation/notice_controller.dart';
import 'package:easysubway_mobile/features/stations/domain/station_line.dart';
import 'package:easysubway_mobile/features/stations/domain/station_models.dart';
import 'package:easysubway_mobile/features/stations/domain/station_repositories.dart';
import 'package:easysubway_mobile/mobile_error_reporter.dart';
import 'package:flutter/services.dart';
import 'package:flutter_local_notifications/flutter_local_notifications.dart';
import 'package:flutter_test/flutter_test.dart';

FavoriteStation _favoriteStation({
  String stationId = 'station-sangnoksu',
  String lineId = 'seoul-4',
  String nameKo = '상록수',
  String region = '수도권',
  List<StationSearchLine>? lines,
}) {
  return FavoriteStation(
    userId: 'local-user',
    stationId: stationId,
    lineId: lineId,
    nameKo: nameKo,
    nameEn: 'Sangnoksu',
    region: region,
    dataQualityLevel: 'HIGH',
    lastVerifiedAt: '2026-12-28',
    lines:
        lines ??
        const [
          StationSearchLine(
            id: 'seoul-4',
            name: '4호선',
            color: '#00A5DE',
            stationCode: '448',
          ),
        ],
    addedAt: '2026-12-28T00:00:00Z',
  );
}

FavoriteRoute _favoriteRoute({
  String originStationId = 'station-sangnoksu',
  String originStationName = '상록수',
  String destinationStationId = 'station-sadang',
  String destinationStationName = '사당',
  String lineId = '',
  String lineName = '',
}) {
  return FavoriteRoute(
    userId: 'local-user',
    favoriteRouteId: 'route-1',
    routeSearchId: 'route-1',
    originStationId: originStationId,
    originStationName: originStationName,
    destinationStationId: destinationStationId,
    destinationStationName: destinationStationName,
    mobilityType: 'STANDARD',
    status: 'RESEARCH_REQUIRED',
    lineId: lineId,
    lineName: lineName,
    score: 0,
    routeCreatedAt: '2026-12-28T00:00:00Z',
    addedAt: '2026-12-28T00:00:00Z',
  );
}

ServiceNotice _notice({
  required String id,
  required NoticeScope scope,
  String? scopeValue,
  String title = '4호선 운행 지연',
  String body = '열차 고장으로 상행선 운행이 지연되고 있습니다.',
  NoticeSeverity severity = NoticeSeverity.disruption,
}) {
  return ServiceNotice(
    id: id,
    scope: scope,
    scopeValue: scopeValue,
    title: title,
    body: body,
    severity: severity,
    publishedAt: DateTime.utc(2026, 12, 28, 1, 0),
  );
}

void main() {
  group('NotificationSettings 운행 알림 모델 및 마이그레이션', () {
    test('기존 저장 JSON에 serviceDisruptionAlerts가 없으면 기본값 false로 마이그레이션된다', () {
      final migrated = NotificationSettings.fromJson({
        'userId': 'local-user',
        'favoriteStationFacilityAlerts': true,
        'favoriteRouteFacilityAlerts': false,
        'reportStatusAlerts': true,
        'dataQualityAlerts': false,
        'updatedAt': '2026-12-01T00:00:00Z',
      });

      expect(migrated.serviceDisruptionAlerts, isFalse);
      expect(migrated.toJson()['serviceDisruptionAlerts'], isFalse);

      final malformed = NotificationSettings.fromJson({
        'userId': 'local-user',
        'favoriteStationFacilityAlerts': true,
        'favoriteRouteFacilityAlerts': false,
        'reportStatusAlerts': true,
        'dataQualityAlerts': false,
        'serviceDisruptionAlerts': 'yes',
        'updatedAt': '2026-12-01T00:00:00Z',
      });
      expect(malformed.serviceDisruptionAlerts, isFalse);

      final enabled = NotificationSettings.fromJson({
        'userId': 'local-user',
        'favoriteStationFacilityAlerts': false,
        'favoriteRouteFacilityAlerts': false,
        'reportStatusAlerts': false,
        'dataQualityAlerts': false,
        'serviceDisruptionAlerts': true,
        'updatedAt': '2026-12-28T00:00:00Z',
      });
      expect(enabled.serviceDisruptionAlerts, isTrue);
      expect(enabled.toJson()['serviceDisruptionAlerts'], isTrue);
    });
  });

  group('ServiceDisruptionAlertTargetIndex 대상 판정', () {
    test('LINE·REGION·ALL 범위와 즐겨찾기 역·노선 일치 여부를 정확히 판정한다', () {
      final index = ServiceDisruptionAlertTargetIndex.fromFavorites(
        favoriteStations: [
          _favoriteStation(
            stationId: 'station-sadang',
            lineId: 'seoul-4',
            nameKo: '사당',
            region: '수도권',
            lines: const [
              StationSearchLine(
                id: 'seoul-4',
                name: '4호선',
                color: '#00A5DE',
                stationCode: '433',
              ),
              StationSearchLine(
                id: 'seoul-shinbundang',
                name: '신분당선',
                color: '#D4003B',
                stationCode: 'D07',
              ),
            ],
          ),
        ],
        favoriteRoutes: const [],
      );

      // LINE: ID 및 노선명 일치
      expect(
        index.matches(
          _notice(id: 'n1', scope: NoticeScope.line, scopeValue: 'SEOUL-4'),
        ),
        isTrue,
      );
      expect(
        index.matches(
          _notice(id: 'n2', scope: NoticeScope.line, scopeValue: '4호선'),
        ),
        isTrue,
      );
      expect(
        index.matches(
          _notice(id: 'n3', scope: NoticeScope.line, scopeValue: 'seoul-2'),
        ),
        isFalse,
      );

      // REGION: 즐겨찾기 역 지역 일치 여부
      expect(
        index.matches(
          _notice(id: 'n4', scope: NoticeScope.region, scopeValue: '수도권'),
        ),
        isTrue,
      );
      expect(
        index.matches(
          _notice(id: 'n5', scope: NoticeScope.region, scopeValue: '부산'),
        ),
        isFalse,
      );

      // ALL: 역명·노선명 경계 매칭 및 오탐 방지
      expect(
        index.matches(
          _notice(
            id: 'n6',
            scope: NoticeScope.all,
            title: '사당역 시위로 무정차 통과',
            body: '열차 운행이 지연됩니다.',
          ),
        ),
        isTrue,
      );
      expect(
        index.matches(
          _notice(
            id: 'n7',
            scope: NoticeScope.all,
            title: '운행 지연 안내',
            body: '4호선에서 신호 장애가 발생했습니다.',
          ),
        ),
        isTrue,
      );
      expect(
        index.matches(
          _notice(
            id: 'n8',
            scope: NoticeScope.all,
            title: '사당~이수 구간 운행 중단',
            body: '복구 작업 중입니다.',
          ),
        ),
        isTrue,
      );
      // 오탐 차단: '신사당역', '사당동', '14호선', '분당선'(신분당선만 즐겨찾기)
      expect(
        index.matches(
          _notice(
            id: 'n9',
            scope: NoticeScope.all,
            title: '신사당역 인근 행사 안내',
            body: '사당동 버스 우회 및 14호선 임시 안내',
          ),
        ),
        isFalse,
      );
      expect(
        index.matches(
          _notice(
            id: 'n10',
            scope: NoticeScope.all,
            title: '분당선 운행 지연',
            body: '분당선 열차 지연',
          ),
        ),
        isFalse,
      );

      // INFO 심각도는 제외
      expect(
        index.matches(
          _notice(
            id: 'n11',
            scope: NoticeScope.line,
            scopeValue: 'seoul-4',
            severity: NoticeSeverity.info,
          ),
        ),
        isFalse,
      );
    });

    test('즐겨찾기가 비어 있으면 어떤 공지도 일치하지 않는다', () {
      final index = ServiceDisruptionAlertTargetIndex.fromFavorites(
        favoriteStations: const [],
        favoriteRoutes: const [],
      );
      expect(index.isEmpty, isTrue);
      expect(
        index.matches(_notice(id: 'n1', scope: NoticeScope.all, title: '전 구간')),
        isFalse,
      );
      expect(
        index.matches(
          _notice(id: 'n2', scope: NoticeScope.region, scopeValue: '수도권'),
        ),
        isFalse,
      );
    });

    test('즐겨찾기 경로의 출발·도착역과 조회된 노선으로 일치 판정한다', () {
      final index = ServiceDisruptionAlertTargetIndex.fromFavorites(
        favoriteStations: const [],
        favoriteRoutes: [
          _favoriteRoute(
            originStationId: 'station-sangnoksu',
            originStationName: '상록수',
            destinationStationId: 'station-sadang',
            destinationStationName: '사당',
          ),
        ],
        extraStationLinesByStationId: const {
          'station-sadang': [
            StationSearchLine(
              id: 'seoul-2',
              name: '2호선',
              color: '#00A84D',
              stationCode: '226',
            ),
          ],
        },
      );

      expect(
        index.matches(
          _notice(id: 'n1', scope: NoticeScope.line, scopeValue: 'seoul-2'),
        ),
        isTrue,
      );
      expect(
        index.matches(
          _notice(
            id: 'n2',
            scope: NoticeScope.all,
            title: '상록수역 시위로 지연',
            body: '열차가 서행합니다.',
          ),
        ),
        isTrue,
      );
      expect(
        index.matches(
          _notice(id: 'n3', scope: NoticeScope.line, scopeValue: 'seoul-9'),
        ),
        isFalse,
      );
    });
  });

  group('ServiceDisruptionAlertDispatcher 발송·중복 차단·설정 제어', () {
    test('설정이 꺼져 있으면 즐겨찾기 일치 이벤트라도 발송하지 않는다', () async {
      final userDb = user_db.UserDatabase.memory();
      addTearDown(userDb.close);
      final settingsRepo = DriftNotificationSettingsRepository(
        userDatabase: userDb,
      );
      final historyStore = DriftServiceDisruptionAlertHistoryStore(
        userDatabase: userDb,
      );
      final notifier = _RecordingAlertNotifier();
      var stationQueries = 0;

      final dispatcher = ServiceDisruptionAlertDispatcher(
        settingsRepository: settingsRepo,
        historyStore: historyStore,
        notifier: notifier,
        favoriteStationRepository: _StubFavoriteStationRepository(
          onList: () {
            stationQueries += 1;
            return [_favoriteStation()];
          },
        ),
      );

      final summary = await dispatcher.processNotices([
        _notice(id: 'dis-1', scope: NoticeScope.line, scopeValue: 'seoul-4'),
      ]);

      expect(summary.disabledBySetting, isTrue);
      expect(summary.sentCount, 0);
      expect(notifier.sentNotices, isEmpty);
      expect(stationQueries, 0);
    });

    test('설정이 켜져 있으면 즐겨찾기 일치 이벤트만 발송하고 중복 이벤트는 재발송하지 않는다', () async {
      final userDb = user_db.UserDatabase.memory();
      addTearDown(userDb.close);
      final settingsRepo = DriftNotificationSettingsRepository(
        userDatabase: userDb,
      );
      final defaults = await settingsRepo.getNotificationSettings();
      await settingsRepo.saveNotificationSettings(
        defaults.copyWith(serviceDisruptionAlerts: true),
      );

      final historyStore = DriftServiceDisruptionAlertHistoryStore(
        userDatabase: userDb,
      );
      final notifier = _RecordingAlertNotifier();
      final dispatcher = ServiceDisruptionAlertDispatcher(
        settingsRepository: settingsRepo,
        historyStore: historyStore,
        notifier: notifier,
        favoriteStationRepository: _StubFavoriteStationRepository(
          onList: () => [_favoriteStation()],
        ),
      );

      final matchingLine = _notice(
        id: 'dis-match-1',
        scope: NoticeScope.line,
        scopeValue: 'seoul-4',
        title: '4호선 상록수역 운행 중단',
      );
      final unmatchedLine = _notice(
        id: 'dis-other-line',
        scope: NoticeScope.line,
        scopeValue: 'seoul-2',
        title: '2호선 운행 지연',
      );
      final infoNotice = _notice(
        id: 'info-4',
        scope: NoticeScope.line,
        scopeValue: 'seoul-4',
        severity: NoticeSeverity.info,
        title: '4호선 엘리베이터 점검 안내',
      );

      final first = await dispatcher.processNotices([
        matchingLine,
        unmatchedLine,
        infoNotice,
      ]);

      expect(first.sentNoticeIds, ['dis-match-1']);
      expect(first.skippedUnmatchedCount, 1);
      expect(notifier.sentNotices.map((n) => n.id), ['dis-match-1']);

      // 같은 이벤트를 다시 받아도 재발송하지 않는다(DB 영속 이력 기준)
      final restartedDispatcher = ServiceDisruptionAlertDispatcher(
        settingsRepository: settingsRepo,
        historyStore: DriftServiceDisruptionAlertHistoryStore(
          userDatabase: userDb,
        ),
        notifier: notifier,
        favoriteStationRepository: _StubFavoriteStationRepository(
          onList: () => [_favoriteStation()],
        ),
      );
      final second = await restartedDispatcher.processNotices([matchingLine]);

      expect(second.sentCount, 0);
      expect(second.skippedAlreadySentCount, 1);
      expect(notifier.sentNotices, hasLength(1));
    });

    test('동시 processNotices 호출도 직렬화되어 동일 공지를 이중 발송하지 않는다', () async {
      final userDb = user_db.UserDatabase.memory();
      addTearDown(userDb.close);
      final settingsRepo = DriftNotificationSettingsRepository(
        userDatabase: userDb,
      );
      final defaults = await settingsRepo.getNotificationSettings();
      await settingsRepo.saveNotificationSettings(
        defaults.copyWith(serviceDisruptionAlerts: true),
      );

      final notifier = _RecordingAlertNotifier(
        delay: const Duration(milliseconds: 20),
      );
      final dispatcher = ServiceDisruptionAlertDispatcher(
        settingsRepository: settingsRepo,
        historyStore: DriftServiceDisruptionAlertHistoryStore(
          userDatabase: userDb,
        ),
        notifier: notifier,
        favoriteStationRepository: _StubFavoriteStationRepository(
          onList: () => [_favoriteStation()],
        ),
      );
      final event = _notice(
        id: 'dis-concurrent',
        scope: NoticeScope.line,
        scopeValue: 'seoul-4',
      );

      final results = await Future.wait([
        dispatcher.processNotices([event]),
        dispatcher.processNotices([event]),
      ]);

      expect(results[0].sentCount + results[1].sentCount, 1);
      expect(notifier.sentNotices, hasLength(1));
    });

    test('알림 권한 거부·발송 실패 시 이력에 기록하지 않고 복구 후 정상 발송한다', () async {
      final userDb = user_db.UserDatabase.memory();
      addTearDown(userDb.close);
      final settingsRepo = DriftNotificationSettingsRepository(
        userDatabase: userDb,
      );
      final defaults = await settingsRepo.getNotificationSettings();
      await settingsRepo.saveNotificationSettings(
        defaults.copyWith(serviceDisruptionAlerts: true),
      );

      final permissionProvider = _MutablePermissionProvider(
        NotificationPermissionStatus.denied,
      );
      final notifier = _RecordingAlertNotifier()..nextResult = false;
      final historyStore = DriftServiceDisruptionAlertHistoryStore(
        userDatabase: userDb,
      );
      final dispatcher = ServiceDisruptionAlertDispatcher(
        settingsRepository: settingsRepo,
        historyStore: historyStore,
        notifier: notifier,
        favoriteStationRepository: _StubFavoriteStationRepository(
          onList: () => [_favoriteStation()],
        ),
        permissionProvider: permissionProvider,
      );
      final event = _notice(
        id: 'dis-retry',
        scope: NoticeScope.line,
        scopeValue: 'seoul-4',
      );

      // 1) 권한 거부 -> 발송 차단, 이력 미기록
      final denied = await dispatcher.processNotices([event]);
      expect(denied.blockedByPermission, isTrue);
      expect(denied.sentCount, 0);
      expect(await historyStore.loadSentNoticeIds(), isEmpty);

      // 2) 권한 허용이지만 발송 실패 -> 이력 미기록
      permissionProvider.status = NotificationPermissionStatus.granted;
      final failed = await dispatcher.processNotices([event]);
      expect(failed.sentCount, 0);
      expect(await historyStore.loadSentNoticeIds(), isEmpty);

      // 3) 발송 성공 -> 수신 및 이력 기록
      notifier.nextResult = true;
      final delivered = await dispatcher.processNotices([event]);
      expect(delivered.sentNoticeIds, ['dis-retry']);
      expect(await historyStore.loadSentNoticeIds(), ['dis-retry']);
    });

    test('발송 이력 저장소는 최대 개수 초과 시 오래된 ID를 정리하고 손상·초과 payload를 거부한다', () async {
      final userDb = user_db.UserDatabase.memory();
      addTearDown(userDb.close);
      final store = DriftServiceDisruptionAlertHistoryStore(
        userDatabase: userDb,
        maxEntries: 3,
      );

      await store.saveSentNoticeIds(['n1', 'n2', 'n3', 'n4']);
      expect(await store.loadSentNoticeIds(), ['n2', 'n3', 'n4']);

      // 손상 JSON -> fail-closed 빈 목록
      await userDb.customStatement(
        'UPDATE app_preferences SET value = ? WHERE key = ?',
        ['{broken', DriftServiceDisruptionAlertHistoryStore.storageKey],
      );
      expect(await store.loadSentNoticeIds(), isEmpty);

      // 크기 상한 초과 payload -> fail-closed 빈 목록
      final oversized = jsonEncode(['x' * 40000]);
      await userDb.customStatement(
        'UPDATE app_preferences SET value = ? WHERE key = ?',
        [oversized, DriftServiceDisruptionAlertHistoryStore.storageKey],
      );
      expect(await store.loadSentNoticeIds(), isEmpty);
    });
  });

  group('LocalServiceDisruptionAlertNotifier 및 NoticeController 통합 발송', () {
    test('로컬 알림 발송 어댑터는 전용 ID 대역·채널로 테스트 발송 payload를 전달한다', () async {
      var initCalls = 0;
      int? receivedId;
      String? receivedTitle;
      String? receivedBody;
      NotificationDetails? receivedDetails;
      String? receivedPayload;

      final notifier = LocalServiceDisruptionAlertNotifier(
        FlutterLocalNotificationsPlugin(),
        isSupportedPlatform: true,
        initializePlugin: () async => initCalls += 1,
        showNotification: (id, title, body, details, payload) async {
          receivedId = id;
          receivedTitle = title;
          receivedBody = body;
          receivedDetails = details;
          receivedPayload = payload;
        },
      );

      final notice = _notice(
        id: 'notice-protest-4',
        scope: NoticeScope.line,
        scopeValue: 'seoul-4',
        title: '4호선 시위로 운행 지연',
        body: '사당~상록수 구간 열차가 지연 운행 중입니다.',
      );

      final ok = await notifier.showDisruptionAlert(notice);

      expect(ok, isTrue);
      expect(initCalls, 1);
      expect(
        receivedId,
        inInclusiveRange(
          LocalServiceDisruptionAlertNotifier.baseNotificationId,
          LocalServiceDisruptionAlertNotifier.baseNotificationId +
              LocalServiceDisruptionAlertNotifier.notificationCapacity -
              1,
        ),
      );
      // 하차 알림 ID 대역과 절대 겹치지 않는다.
      expect(
        receivedId!,
        greaterThanOrEqualTo(
          LocalGetOffAlarmNotifier.baseNotificationId +
              LocalGetOffAlarmNotifier.notificationCapacity,
        ),
      );
      expect(receivedTitle, '4호선 시위로 운행 지연');
      expect(receivedBody, '사당~상록수 구간 열차가 지연 운행 중입니다.');
      expect(receivedPayload, 'notice-protest-4');
      expect(
        receivedDetails?.android?.channelId,
        LocalServiceDisruptionAlertNotifier.channelId,
      );
      expect(receivedDetails?.android?.channelName, '운행 알림');
    });

    test('플랫폼 예외 발생 시 에러 보고 후 false를 반환한다', () async {
      final reported = <Object>[];
      await runWithMobileErrorReporter(
        (d) => reported.add(d.exception),
        () async {
          final notifier = LocalServiceDisruptionAlertNotifier(
            FlutterLocalNotificationsPlugin(),
            isSupportedPlatform: true,
            initializePlugin: () async {},
            showNotification: (_, _, _, _, _) async {
              throw PlatformException(code: 'NOTIFICATION_FAILED');
            },
          );

          final ok = await notifier.showDisruptionAlert(
            _notice(
              id: 'n-err',
              scope: NoticeScope.line,
              scopeValue: 'seoul-4',
            ),
          );
          expect(ok, isFalse);
        },
      );
      expect(reported, hasLength(1));
      expect(reported.single, isA<PlatformException>());
    });

    test('NoticeController.refresh는 새 운행 장애 공지 수신 시 발송 경로로 전달한다', () async {
      final userDb = user_db.UserDatabase.memory();
      addTearDown(userDb.close);
      final settingsRepo = DriftNotificationSettingsRepository(
        userDatabase: userDb,
      );
      final defaults = await settingsRepo.getNotificationSettings();
      await settingsRepo.saveNotificationSettings(
        defaults.copyWith(serviceDisruptionAlerts: true),
      );

      final deliveredPayloads = <String>[];
      final notifier = LocalServiceDisruptionAlertNotifier(
        FlutterLocalNotificationsPlugin(),
        isSupportedPlatform: true,
        initializePlugin: () async {},
        showNotification: (id, title, body, details, payload) async {
          deliveredPayloads.add('$payload:$title');
        },
      );
      final dispatcher = ServiceDisruptionAlertDispatcher(
        settingsRepository: settingsRepo,
        historyStore: DriftServiceDisruptionAlertHistoryStore(
          userDatabase: userDb,
        ),
        notifier: notifier,
        favoriteStationRepository: _StubFavoriteStationRepository(
          onList: () => [_favoriteStation()],
        ),
      );

      final notice = _notice(
        id: 'live-dis-1',
        scope: NoticeScope.line,
        scopeValue: 'seoul-4',
        title: '4호선 운행 중단',
      );
      final controller = NoticeController(
        repository: _StaticNoticeRepository([notice]),
        onActiveNoticesRefreshed: dispatcher.processNotices,
      );
      addTearDown(controller.dispose);

      await controller.refresh();
      await controller.refresh();

      expect(controller.topDisruption?.id, 'live-dis-1');
      expect(deliveredPayloads, ['live-dis-1:4호선 운행 중단']);
    });

    test('발송 콜백이 예외를 던져도 NoticeController 공지 목록 상태는 깨지지 않는다', () async {
      final notice = _notice(
        id: 'live-dis-2',
        scope: NoticeScope.all,
        title: '전 노선 지연',
      );
      final controller = NoticeController(
        repository: _StaticNoticeRepository([notice]),
        onActiveNoticesRefreshed: (_) async =>
            throw StateError('dispatch boom'),
      );
      addTearDown(controller.dispose);

      await controller.refresh();

      expect(controller.notices.single.id, 'live-dis-2');
      expect(controller.topDisruption?.id, 'live-dis-2');
    });
  });
}

class _RecordingAlertNotifier implements ServiceDisruptionAlertNotifier {
  _RecordingAlertNotifier({this.delay});

  final Duration? delay;
  final sentNotices = <ServiceNotice>[];
  bool nextResult = true;

  @override
  Future<bool> showDisruptionAlert(ServiceNotice notice) async {
    if (delay != null) {
      await Future<void>.delayed(delay!);
    }
    if (!nextResult) {
      return false;
    }
    sentNotices.add(notice);
    return true;
  }
}

class _StubFavoriteStationRepository implements FavoriteStationRepository {
  _StubFavoriteStationRepository({required this.onList});

  final List<FavoriteStation> Function() onList;

  @override
  Future<List<FavoriteStation>> listFavoriteStations() async => onList();

  @override
  Future<void> removeFavoriteStation(String stationId, {String? lineId}) =>
      throw UnimplementedError();

  @override
  Future<FavoriteStation> saveFavoriteStation(
    String stationId, {
    String? lineId,
  }) => throw UnimplementedError();
}

class _MutablePermissionProvider implements NotificationPermissionProvider {
  _MutablePermissionProvider(this.status);

  NotificationPermissionStatus status;

  @override
  Future<NotificationPermissionStatus> notificationPermissionStatus() async =>
      status;

  @override
  Future<NotificationPermissionStatus> requestNotificationPermission() async =>
      status;
}

class _StaticNoticeRepository implements NoticeRepository {
  _StaticNoticeRepository(this._notices);

  final List<ServiceNotice> _notices;

  @override
  Future<ActiveNoticesResult> activeNotices() async {
    return ActiveNoticesResult.fresh(
      _notices,
      asOf: DateTime.utc(2026, 12, 28),
    );
  }
}
