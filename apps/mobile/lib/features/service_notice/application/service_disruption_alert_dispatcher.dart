import 'dart:async';
import 'dart:convert';
import 'dart:io';

import 'package:drift/drift.dart';
import 'package:flutter/services.dart';
import 'package:flutter_local_notifications/flutter_local_notifications.dart';

import '../../../core/database/user/user_database.dart' as user_db;
import '../../../core/l10n/l10n.dart';
import '../../../mobile_error_reporter.dart';
import '../../favorites/domain/favorite_route.dart';
import '../../notifications/notification_settings.dart';
import '../../stations/domain/station_line.dart';
import '../../stations/domain/station_repositories.dart';
import '../domain/service_notice.dart';
import 'service_disruption_alert_matcher.dart';

typedef ServiceDisruptionAlertL10nResolver =
    Future<AppLocalizations> Function();
typedef StationLinesBatchLookup =
    Future<Map<String, List<StationSearchLine>>> Function(
      Set<String> stationIds,
    );

final _koServiceAlertL10n = lookupAppLocalizations(const Locale('ko'));

/// 운행 중단·지연·시위 로컬 알림 발송 어댑터.
abstract class ServiceDisruptionAlertNotifier {
  /// [notice]를 OS 로컬 알림으로 게시한다. 실제 게시 요청에 성공하면 true.
  Future<bool> showDisruptionAlert(ServiceNotice notice);
}

/// 이미 발송한 운행 알림 공지 ID 이력 저장소(중복 재발송 방지).
abstract class ServiceDisruptionAlertHistoryStore {
  Future<List<String>> loadSentNoticeIds();

  Future<void> saveSentNoticeIds(List<String> noticeIds);
}

/// `app_preferences` JSON 배열로 발송 이력을 보관한다(신규 테이블·마이그레이션 없음).
class DriftServiceDisruptionAlertHistoryStore
    implements ServiceDisruptionAlertHistoryStore {
  DriftServiceDisruptionAlertHistoryStore({
    required this.userDatabase,
    this.maxEntries = defaultMaxEntries,
  });

  final user_db.UserDatabase userDatabase;
  final int maxEntries;

  static const String storageKey = 'service_disruption_alert_sent_ids';
  static const int defaultMaxEntries = 200;
  static const int maxPayloadBytes = 32768;

  @override
  Future<List<String>> loadSentNoticeIds() async {
    final row = await userDatabase
        .customSelect(
          'SELECT value FROM app_preferences WHERE key = ?',
          variables: [Variable.withString(storageKey)],
          readsFrom: {userDatabase.appPreferences},
        )
        .getSingleOrNull();
    if (row == null) {
      return const [];
    }
    final raw = row.read<String>('value');
    if (utf8.encode(raw).length > maxPayloadBytes) {
      return const [];
    }
    final Object? decoded;
    try {
      decoded = jsonDecode(raw);
    } on FormatException {
      return const [];
    }
    if (decoded is! List) {
      return const [];
    }
    final result = <String>[];
    for (final entry in decoded) {
      if (entry is String && entry.isNotEmpty) {
        result.add(entry);
        if (result.length >= maxEntries) {
          break;
        }
      }
    }
    return result;
  }

  @override
  Future<void> saveSentNoticeIds(List<String> noticeIds) async {
    final trimmed = noticeIds.length > maxEntries
        ? noticeIds.sublist(noticeIds.length - maxEntries)
        : noticeIds;
    await userDatabase
        .into(userDatabase.appPreferences)
        .insertOnConflictUpdate(
          user_db.AppPreferencesCompanion.insert(
            key: storageKey,
            value: jsonEncode(trimmed),
            updatedAt: DateTime.now().toUtc(),
          ),
        );
  }
}

/// `flutter_local_notifications` 기반 운행 중단·지연·시위 로컬 알림 발송 구현.
///
/// 하차 알림(`LocalGetOffAlarmNotifier`, ID `47660..47723`)과 겹치지 않는 전용 ID
/// 대역(`[48000, 48256)`)과 채널(`service_disruption_alert`)을 사용한다.
class LocalServiceDisruptionAlertNotifier
    implements ServiceDisruptionAlertNotifier {
  LocalServiceDisruptionAlertNotifier(
    FlutterLocalNotificationsPlugin plugin, {
    bool? isSupportedPlatform,
    Future<void> Function()? initializePlugin,
    Future<void> Function(
      int id,
      String title,
      String body,
      NotificationDetails details,
      String payload,
    )?
    showNotification,
    ServiceDisruptionAlertL10nResolver? l10nResolver,
  }) : _isSupportedPlatform =
           isSupportedPlatform ?? (Platform.isAndroid || Platform.isIOS),
       _plugin = plugin,
       _initializePlugin =
           initializePlugin ??
           (() async {
             await plugin.initialize(
               settings: const InitializationSettings(
                 android: AndroidInitializationSettings('@mipmap/ic_launcher'),
                 iOS: DarwinInitializationSettings(
                   requestAlertPermission: false,
                   requestBadgePermission: false,
                   requestSoundPermission: false,
                 ),
               ),
             );
           }),
       _showNotificationOverride = showNotification,
       _l10nResolver = l10nResolver ?? _defaultL10nResolver;

  static const int baseNotificationId = 48000;
  static const int notificationCapacity = 256;
  static const String channelId = 'service_disruption_alert';

  final bool _isSupportedPlatform;
  final FlutterLocalNotificationsPlugin _plugin;
  final Future<void> Function() _initializePlugin;
  final Future<void> Function(
    int id,
    String title,
    String body,
    NotificationDetails details,
    String payload,
  )?
  _showNotificationOverride;
  final ServiceDisruptionAlertL10nResolver _l10nResolver;

  Future<void>? _initialization;

  static Future<AppLocalizations> _defaultL10nResolver() async =>
      _koServiceAlertL10n;

  /// 공지 ID를 전용 대역 `[48000, 48256)` 내 결정적 알림 ID로 매핑한다(FNV-1a 32-bit).
  static int notificationIdFor(String noticeId) {
    var hash = 0x811C9DC5;
    for (final unit in utf8.encode(noticeId)) {
      hash ^= unit;
      hash = (hash * 0x01000193) & 0xFFFFFFFF;
    }
    return baseNotificationId + (hash % notificationCapacity);
  }

  NotificationDetails notificationDetailsFor(AppLocalizations l10n) {
    return NotificationDetails(
      android: AndroidNotificationDetails(
        channelId,
        l10n.serviceDisruptionAlertChannelName,
        channelDescription: l10n.serviceDisruptionAlertChannelDescription,
        importance: Importance.high,
        priority: Priority.high,
        category: AndroidNotificationCategory.status,
      ),
      iOS: const DarwinNotificationDetails(),
    );
  }

  Future<void> _ensureInitialized() => _initialization ??= _initializePlugin();

  @override
  Future<bool> showDisruptionAlert(ServiceNotice notice) async {
    if (!_isSupportedPlatform) {
      return false;
    }
    try {
      await _ensureInitialized();
      AppLocalizations l10n;
      try {
        l10n = await _l10nResolver();
      } on Object {
        l10n = _koServiceAlertL10n;
      }
      final id = notificationIdFor(notice.id);
      final details = notificationDetailsFor(l10n);
      final override = _showNotificationOverride;
      if (override != null) {
        await override(id, notice.title, notice.body, details, notice.id);
      } else {
        await _plugin.show(
          id: id,
          title: notice.title,
          body: notice.body,
          notificationDetails: details,
          payload: notice.id,
        );
      }
      return true;
    } on PlatformException catch (error, stackTrace) {
      reportMobileError(
        error,
        stackTrace,
        context: '운행 알림 로컬 발송 중 플랫폼 예외가 발생했습니다.',
      );
      return false;
    } on MissingPluginException catch (error, stackTrace) {
      reportMobileError(
        error,
        stackTrace,
        context: '운행 알림 로컬 플러그인 채널을 찾을 수 없습니다.',
      );
      return false;
    } catch (error, stackTrace) {
      reportMobileError(
        error,
        stackTrace,
        context: '운행 알림 로컬 발송 중 예외가 발생했습니다.',
      );
      return false;
    }
  }
}

/// 운행 알림 발송 판정 요약.
class ServiceDisruptionDispatchSummary {
  const ServiceDisruptionDispatchSummary({
    required this.sentNoticeIds,
    this.disabledBySetting = false,
    this.blockedByPermission = false,
    this.skippedAlreadySentCount = 0,
    this.skippedUnmatchedCount = 0,
  });

  const ServiceDisruptionDispatchSummary.disabled()
    : sentNoticeIds = const [],
      disabledBySetting = true,
      blockedByPermission = false,
      skippedAlreadySentCount = 0,
      skippedUnmatchedCount = 0;

  final List<String> sentNoticeIds;
  final bool disabledBySetting;
  final bool blockedByPermission;
  final int skippedAlreadySentCount;
  final int skippedUnmatchedCount;

  int get sentCount => sentNoticeIds.length;
}

/// 활성 운행 공지 목록을 받아 설정·즐겨찾기·중복 이력을 검증하고 로컬 알림을 발송한다.
class ServiceDisruptionAlertDispatcher {
  ServiceDisruptionAlertDispatcher({
    required this.settingsRepository,
    required this.historyStore,
    required this.notifier,
    this.favoriteStationRepository,
    this.favoriteRouteRepository,
    this.stationLinesLookup,
    this.permissionProvider,
  });

  final NotificationSettingsRepository settingsRepository;
  final ServiceDisruptionAlertHistoryStore historyStore;
  final ServiceDisruptionAlertNotifier notifier;
  final FavoriteStationRepository? favoriteStationRepository;
  final FavoriteRouteRepository? favoriteRouteRepository;
  final StationLinesBatchLookup? stationLinesLookup;
  final NotificationPermissionProvider? permissionProvider;

  Future<ServiceDisruptionDispatchSummary>? _pendingRun;

  /// 활성 공지 중 미발송·즐겨찾기 일치 운행 장애를 로컬 알림으로 발송한다.
  /// 동시 호출은 직렬화해 같은 공지가 중복 발송되지 않게 막는다.
  Future<ServiceDisruptionDispatchSummary> processNotices(
    List<ServiceNotice> notices,
  ) {
    final previous = _pendingRun;
    final current = (previous == null)
        ? _run(notices)
        : previous.then((_) => _run(notices), onError: (_) => _run(notices));
    _pendingRun = current;
    return current.whenComplete(() {
      if (identical(_pendingRun, current)) {
        _pendingRun = null;
      }
    });
  }

  Future<ServiceDisruptionDispatchSummary> _run(
    List<ServiceNotice> notices,
  ) async {
    final settings = await settingsRepository.getNotificationSettings();
    if (!settings.serviceDisruptionAlerts) {
      return const ServiceDisruptionDispatchSummary.disabled();
    }

    final disruptions = [
      for (final notice in notices)
        if (notice.isDisruption) notice,
    ];
    if (disruptions.isEmpty) {
      return const ServiceDisruptionDispatchSummary(sentNoticeIds: []);
    }

    final storedSentIds = List<String>.of(
      await historyStore.loadSentNoticeIds(),
    );
    final sentIdSet = Set<String>.of(storedSentIds);
    final unseenDisruptions = <ServiceNotice>[];
    var skippedAlreadySent = 0;
    for (final notice in disruptions) {
      if (sentIdSet.contains(notice.id)) {
        skippedAlreadySent += 1;
      } else {
        unseenDisruptions.add(notice);
      }
    }
    if (unseenDisruptions.isEmpty) {
      return ServiceDisruptionDispatchSummary(
        sentNoticeIds: const [],
        skippedAlreadySentCount: skippedAlreadySent,
      );
    }

    final favoriteStations =
        await favoriteStationRepository?.listFavoriteStations() ?? const [];
    final favoriteRoutes =
        await favoriteRouteRepository?.listFavoriteRoutes() ?? const [];
    if (favoriteStations.isEmpty && favoriteRoutes.isEmpty) {
      return ServiceDisruptionDispatchSummary(
        sentNoticeIds: const [],
        skippedAlreadySentCount: skippedAlreadySent,
        skippedUnmatchedCount: unseenDisruptions.length,
      );
    }

    var extraLines = const <String, List<StationSearchLine>>{};
    final lookup = stationLinesLookup;
    if (lookup != null && favoriteRoutes.isNotEmpty) {
      final routeStationIds = <String>{};
      for (final route in favoriteRoutes) {
        if (route.lineId.trim().isEmpty && route.lineName.trim().isEmpty) {
          if (route.originStationId.trim().isNotEmpty) {
            routeStationIds.add(route.originStationId.trim());
          }
          if (route.destinationStationId.trim().isNotEmpty) {
            routeStationIds.add(route.destinationStationId.trim());
          }
        }
      }
      if (routeStationIds.isNotEmpty) {
        extraLines = await lookup(routeStationIds);
      }
    }

    final targetIndex = ServiceDisruptionAlertTargetIndex.fromFavorites(
      favoriteStations: favoriteStations,
      favoriteRoutes: favoriteRoutes,
      extraStationLinesByStationId: extraLines,
    );
    final matched = <ServiceNotice>[];
    var skippedUnmatched = 0;
    for (final notice in unseenDisruptions) {
      if (targetIndex.matches(notice)) {
        matched.add(notice);
      } else {
        skippedUnmatched += 1;
      }
    }
    if (matched.isEmpty) {
      return ServiceDisruptionDispatchSummary(
        sentNoticeIds: const [],
        skippedAlreadySentCount: skippedAlreadySent,
        skippedUnmatchedCount: skippedUnmatched,
      );
    }

    final provider = permissionProvider;
    if (provider != null) {
      final status = await provider.notificationPermissionStatus();
      if (status != NotificationPermissionStatus.granted) {
        return ServiceDisruptionDispatchSummary(
          sentNoticeIds: const [],
          blockedByPermission: true,
          skippedAlreadySentCount: skippedAlreadySent,
          skippedUnmatchedCount: skippedUnmatched,
        );
      }
    }

    final sentNoticeIds = <String>[];
    for (final notice in matched) {
      if (sentIdSet.contains(notice.id)) {
        skippedAlreadySent += 1;
        continue;
      }
      final delivered = await notifier.showDisruptionAlert(notice);
      if (delivered) {
        sentIdSet.add(notice.id);
        storedSentIds.add(notice.id);
        sentNoticeIds.add(notice.id);
      }
    }
    if (sentNoticeIds.isNotEmpty) {
      await historyStore.saveSentNoticeIds(storedSentIds);
    }

    return ServiceDisruptionDispatchSummary(
      sentNoticeIds: List.unmodifiable(sentNoticeIds),
      skippedAlreadySentCount: skippedAlreadySent,
      skippedUnmatchedCount: skippedUnmatched,
    );
  }
}
