import 'dart:convert';
import 'dart:io';

import 'package:easysubway_mobile/auth_headers.dart';
import 'package:easysubway_mobile/core/network/api_client.dart';
import 'package:easysubway_mobile/features/notifications/notification_settings.dart';
import 'package:easysubway_mobile/mobile_error_reporter.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  test('기기 등록 API 저장소는 인증 헤더와 함께 플랫폼과 토큰을 보낸다', () async {
    late String requestedMethod;
    late Uri requestedUri;
    late String? authorizationHeader;
    late Map<String, Object?> requestBody;
    final server = await HttpServer.bind(InternetAddress.loopbackIPv4, 0);
    addTearDown(server.close);

    server.listen((request) async {
      requestedMethod = request.method;
      requestedUri = request.uri;
      authorizationHeader = request.headers.value(
        HttpHeaders.authorizationHeader,
      );
      requestBody =
          jsonDecode(await utf8.decodeStream(request)) as Map<String, Object?>;
      request.response
        ..statusCode = HttpStatus.ok
        ..headers.contentType = ContentType.json
        ..write(
          jsonEncode({
            'success': true,
            'data': {
              'userId': 'anonymous-user-1',
              'platform': 'ANDROID',
              'deviceToken': 'android-device-token-1',
              'registeredAt': '2026-06-15T09:00:00',
            },
          }),
        );
      await request.response.close();
    });

    final repository = DeviceRegistrationApiRepository(
      baseUri: Uri.parse('http://${server.address.host}:${server.port}'),
      authProvider: const BasicAuthorizationHeaderProvider(
        username: 'anonymous-user-1',
        password: 'user-test-password',
      ),
    );

    final registeredDevice = await repository.registerDevice(
      const DeviceRegistrationRequest(
        platform: DevicePlatform.android,
        deviceToken: ' android-device-token-1 ',
      ),
    );

    expect(requestedMethod, 'POST');
    expect(requestedUri.path, '/api/v1/devices');
    expect(
      authorizationHeader,
      'Basic ${base64Encode(utf8.encode('anonymous-user-1:user-test-password'))}',
    );
    expect(requestBody, {
      'platform': 'ANDROID',
      'deviceToken': 'android-device-token-1',
    });
    expect(registeredDevice.userId, 'anonymous-user-1');
    expect(registeredDevice.platform, DevicePlatform.android);
    expect(registeredDevice.deviceToken, 'android-device-token-1');
    expect(registeredDevice.registeredAt, '2026-06-15T09:00:00');
  });

  test('기기 등록 API 저장소는 인증 실패 시 인증을 지우고 한 번 재시도한다', () async {
    final authorizationHeaders = <String?>[];
    var requestCount = 0;
    final server = await HttpServer.bind(InternetAddress.loopbackIPv4, 0);
    addTearDown(server.close);

    server.listen((request) async {
      requestCount++;
      authorizationHeaders.add(
        request.headers.value(HttpHeaders.authorizationHeader),
      );
      await utf8.decodeStream(request);
      request.response.headers.contentType = ContentType.json;

      if (requestCount == 1) {
        request.response
          ..statusCode = HttpStatus.unauthorized
          ..write(jsonEncode({'success': false}));
        await request.response.close();
        return;
      }

      request.response
        ..statusCode = HttpStatus.ok
        ..write(
          jsonEncode({
            'success': true,
            'data': {
              'userId': 'anonymous-user-1',
              'platform': 'IOS',
              'deviceToken': 'ios-device-token-1',
              'registeredAt': '2026-06-15T09:05:00',
            },
          }),
        );
      await request.response.close();
    });

    final authProvider = RetryAuthorizationHeaderProvider();
    final repository = DeviceRegistrationApiRepository(
      baseUri: Uri.parse('http://${server.address.host}:${server.port}'),
      authProvider: authProvider,
    );

    final registeredDevice = await repository.registerDevice(
      const DeviceRegistrationRequest(
        platform: DevicePlatform.ios,
        deviceToken: 'ios-device-token-1',
      ),
    );

    expect(registeredDevice.platform, DevicePlatform.ios);
    expect(authorizationHeaders, ['Basic stale-token', 'Basic fresh-token']);
    expect(authProvider.authorizationCount, 2);
    expect(authProvider.invalidateCount, 1);
  });

  test('기기 등록 API 저장소는 실패 응답을 쉬운 안내로 바꾼다', () async {
    final server = await HttpServer.bind(InternetAddress.loopbackIPv4, 0);
    addTearDown(server.close);

    server.listen((request) async {
      await utf8.decodeStream(request);
      request.response
        ..statusCode = HttpStatus.badRequest
        ..headers.contentType = ContentType.json
        ..write(jsonEncode({'success': false}));
      await request.response.close();
    });

    final repository = DeviceRegistrationApiRepository(
      baseUri: Uri.parse('http://${server.address.host}:${server.port}'),
      authProvider: const NoAuthorizationHeaderProvider(),
    );

    await expectLater(
      repository.registerDevice(
        const DeviceRegistrationRequest(
          platform: DevicePlatform.android,
          deviceToken: 'android-device-token-1',
        ),
      ),
      throwsA(
        isA<NotificationSettingsException>().having(
          (error) => error.message,
          'message',
          '알림을 켜지 못했어요.',
        ),
      ),
    );
  });

  test('알림 설정 API 저장소는 인증 헤더와 함께 현재 설정을 요청한다', () async {
    late String? authorizationHeader;
    late Uri requestedUri;
    final server = await HttpServer.bind(InternetAddress.loopbackIPv4, 0);
    addTearDown(server.close);

    server.listen((request) async {
      requestedUri = request.uri;
      authorizationHeader = request.headers.value(
        HttpHeaders.authorizationHeader,
      );
      request.response
        ..statusCode = HttpStatus.ok
        ..headers.contentType = ContentType.json
        ..write(
          jsonEncode({
            'success': true,
            'data': {
              'userId': 'anonymous-user-1',
              'favoriteStationFacilityAlerts': true,
              'favoriteRouteFacilityAlerts': false,
              'reportStatusAlerts': true,
              'dataQualityAlerts': false,
              'updatedAt': '2026-06-14T09:00:00',
            },
          }),
        );
      await request.response.close();
    });

    final repository = NotificationSettingsApiRepository(
      baseUri: Uri.parse('http://${server.address.host}:${server.port}'),
      authProvider: const BasicAuthorizationHeaderProvider(
        username: 'anonymous-user-1',
        password: 'user-test-password',
      ),
    );

    final settings = await repository.getNotificationSettings();

    expect(requestedUri.path, '/api/v1/me/notification-settings');
    expect(
      authorizationHeader,
      'Basic ${base64Encode(utf8.encode('anonymous-user-1:user-test-password'))}',
    );
    expect(settings.userId, 'anonymous-user-1');
    expect(settings.favoriteStationFacilityAlerts, isTrue);
    expect(settings.favoriteRouteFacilityAlerts, isFalse);
    expect(settings.reportStatusAlerts, isTrue);
    expect(settings.dataQualityAlerts, isFalse);
  });

  test('알림 설정 API 저장소는 바꾼 설정을 저장한다', () async {
    late String requestedMethod;
    late Uri requestedUri;
    late Map<String, Object?> requestBody;
    final server = await HttpServer.bind(InternetAddress.loopbackIPv4, 0);
    addTearDown(server.close);

    server.listen((request) async {
      requestedMethod = request.method;
      requestedUri = request.uri;
      requestBody =
          jsonDecode(await utf8.decodeStream(request)) as Map<String, Object?>;
      request.response
        ..statusCode = HttpStatus.ok
        ..headers.contentType = ContentType.json
        ..write(
          jsonEncode({
            'success': true,
            'data': {
              'userId': 'anonymous-user-1',
              'favoriteStationFacilityAlerts': false,
              'favoriteRouteFacilityAlerts': true,
              'reportStatusAlerts': true,
              'dataQualityAlerts': true,
              'updatedAt': '2026-06-14T09:05:00',
            },
          }),
        );
      await request.response.close();
    });

    final repository = NotificationSettingsApiRepository(
      baseUri: Uri.parse('http://${server.address.host}:${server.port}'),
      authProvider: const NoAuthorizationHeaderProvider(),
    );

    final savedSettings = await repository.saveNotificationSettings(
      const NotificationSettings(
        userId: 'anonymous-user-1',
        favoriteStationFacilityAlerts: false,
        favoriteRouteFacilityAlerts: true,
        reportStatusAlerts: true,
        dataQualityAlerts: true,
        updatedAt: '2026-06-14T09:00:00',
      ),
    );

    expect(requestedMethod, 'PUT');
    expect(requestedUri.path, '/api/v1/me/notification-settings');
    expect(requestBody, {
      'userId': 'anonymous-user-1',
      'favoriteStationFacilityAlerts': false,
      'favoriteRouteFacilityAlerts': true,
      'reportStatusAlerts': true,
      'dataQualityAlerts': true,
      'serviceDisruptionAlerts': false,
    });
    expect(savedSettings.favoriteRouteFacilityAlerts, isTrue);
    expect(savedSettings.dataQualityAlerts, isTrue);
    expect(savedSettings.updatedAt, '2026-06-14T09:05:00');
  });

  test('알림 설정 API 저장소는 인증 실패 시 인증을 지우고 한 번 재시도한다', () async {
    final authorizationHeaders = <String?>[];
    var requestCount = 0;
    final server = await HttpServer.bind(InternetAddress.loopbackIPv4, 0);
    addTearDown(server.close);

    server.listen((request) async {
      requestCount++;
      authorizationHeaders.add(
        request.headers.value(HttpHeaders.authorizationHeader),
      );
      request.response.headers.contentType = ContentType.json;

      if (requestCount == 1) {
        request.response
          ..statusCode = HttpStatus.unauthorized
          ..write(jsonEncode({'success': false}));
        await request.response.close();
        return;
      }

      request.response
        ..statusCode = HttpStatus.ok
        ..write(
          jsonEncode({
            'success': true,
            'data': {
              'userId': 'anonymous-user-1',
              'favoriteStationFacilityAlerts': true,
              'favoriteRouteFacilityAlerts': true,
              'reportStatusAlerts': false,
              'dataQualityAlerts': false,
              'updatedAt': '2026-06-14T09:10:00',
            },
          }),
        );
      await request.response.close();
    });

    final authProvider = RetryAuthorizationHeaderProvider();
    final repository = NotificationSettingsApiRepository(
      baseUri: Uri.parse('http://${server.address.host}:${server.port}'),
      authProvider: authProvider,
    );

    final settings = await repository.getNotificationSettings();

    expect(settings.favoriteRouteFacilityAlerts, isTrue);
    expect(authorizationHeaders, ['Basic stale-token', 'Basic fresh-token']);
    expect(authProvider.authorizationCount, 2);
    expect(authProvider.invalidateCount, 1);
  });

  test('알림 설정 컨트롤러는 조회와 저장 상태를 구분한다', () async {
    final repository = FakeNotificationSettingsRepository();
    final controller = NotificationSettingsController(repository: repository);

    await controller.load();

    expect(controller.state.status, NotificationSettingsStatus.ready);
    expect(controller.state.settings?.favoriteStationFacilityAlerts, isTrue);

    controller.updateFavoriteStationFacilityAlerts(false);
    controller.updateFavoriteRouteFacilityAlerts(true);
    await controller.save();

    expect(repository.savedSettings, hasLength(1));
    expect(
      repository.savedSettings.single.favoriteStationFacilityAlerts,
      isFalse,
    );
    expect(repository.savedSettings.single.favoriteRouteFacilityAlerts, isTrue);
    expect(controller.state.message, isEmpty);
  });

  test(
    '알림 설정 컨트롤러는 마스터 푸시 알림 토글을 끄면 모든 하위 알림을 끄고 저장하되 제보 진행 알림 값은 보존한다',
    () async {
      final repository = FakeNotificationSettingsRepository();
      final controller = NotificationSettingsController(repository: repository);

      await controller.load();
      expect(
        controller.isMasterPushAlertsEnabled(controller.state.settings!),
        isTrue,
      );

      controller.updateMasterPushAlerts(false);
      expect(
        controller.isMasterPushAlertsEnabled(controller.state.settings!),
        isFalse,
      );
      expect(controller.state.settings?.favoriteStationFacilityAlerts, isFalse);
      expect(controller.state.settings?.favoriteRouteFacilityAlerts, isFalse);
      expect(controller.state.settings?.reportStatusAlerts, isTrue);
      expect(controller.state.settings?.dataQualityAlerts, isFalse);
      expect(controller.state.settings?.serviceDisruptionAlerts, isFalse);

      await controller.save();
      expect(
        repository.savedSettings.single.favoriteStationFacilityAlerts,
        isFalse,
      );
      expect(
        repository.savedSettings.single.favoriteRouteFacilityAlerts,
        isFalse,
      );
      expect(repository.savedSettings.single.reportStatusAlerts, isTrue);
      expect(repository.savedSettings.single.dataQualityAlerts, isFalse);
      expect(repository.savedSettings.single.serviceDisruptionAlerts, isFalse);
    },
  );

  test(
    '알림 설정 컨트롤러는 기존 사용자의 reportStatusAlerts가 false일 때도 마스터 토글 조작 시 그 값을 보존한다',
    () async {
      final repository = FakeNotificationSettingsRepository();
      repository.settings = repository.settings.copyWith(
        reportStatusAlerts: false,
      );
      final controller = NotificationSettingsController(repository: repository);

      await controller.load();
      controller.updateMasterPushAlerts(false);
      expect(controller.state.settings?.reportStatusAlerts, isFalse);

      controller.updateMasterPushAlerts(true);
      expect(controller.state.settings?.reportStatusAlerts, isFalse);

      await controller.save();
      expect(repository.savedSettings.single.reportStatusAlerts, isFalse);
    },
  );

  test('알림 설정 컨트롤러는 마스터 푸시 알림 토글을 다시 켜면 이전 알림을 복원한다', () async {
    final repository = FakeNotificationSettingsRepository();
    final controller = NotificationSettingsController(repository: repository);

    await controller.load();
    controller.updateServiceDisruptionAlerts(true);
    controller.updateFavoriteStationFacilityAlerts(false);
    controller.updateFavoriteRouteFacilityAlerts(true);
    controller.updateDataQualityAlerts(false);
    controller.updateMasterPushAlerts(false);
    expect(
      controller.isMasterPushAlertsEnabled(controller.state.settings!),
      isFalse,
    );
    expect(controller.state.settings?.serviceDisruptionAlerts, isFalse);
    expect(controller.state.settings?.favoriteStationFacilityAlerts, isFalse);
    expect(controller.state.settings?.favoriteRouteFacilityAlerts, isFalse);
    expect(controller.state.settings?.dataQualityAlerts, isFalse);

    controller.updateMasterPushAlerts(true);
    expect(
      controller.isMasterPushAlertsEnabled(controller.state.settings!),
      isTrue,
    );
    expect(controller.state.settings?.serviceDisruptionAlerts, isTrue);
    expect(controller.state.settings?.favoriteStationFacilityAlerts, isFalse);
    expect(controller.state.settings?.favoriteRouteFacilityAlerts, isTrue);
    expect(controller.state.settings?.dataQualityAlerts, isFalse);

    final emptyRepo = FakeNotificationSettingsRepository();
    emptyRepo.settings = emptyRepo.settings.copyWith(
      serviceDisruptionAlerts: false,
      favoriteStationFacilityAlerts: false,
      favoriteRouteFacilityAlerts: false,
      dataQualityAlerts: false,
    );
    final emptyController = NotificationSettingsController(
      repository: emptyRepo,
    );
    await emptyController.load();
    emptyController.updateMasterPushAlerts(false);
    expect(
      emptyController.state.settings?.favoriteStationFacilityAlerts,
      isFalse,
    );

    emptyController.updateMasterPushAlerts(true);
    expect(emptyController.state.settings?.serviceDisruptionAlerts, isTrue);
    expect(
      emptyController.state.settings?.favoriteStationFacilityAlerts,
      isTrue,
    );
    expect(emptyController.state.settings?.favoriteRouteFacilityAlerts, isTrue);
    expect(emptyController.state.settings?.dataQualityAlerts, isTrue);
  });

  test('알림 설정 컨트롤러는 개별 옵션 상태별 마스터 토글 판단 및 제보 알림 업데이트를 처리한다', () async {
    final repository = FakeNotificationSettingsRepository();
    final controller = NotificationSettingsController(repository: repository);
    await controller.load();

    // 1. 역 알림 false, 경로 알림 true
    final s1 = controller.state.settings!.copyWith(
      favoriteStationFacilityAlerts: false,
      favoriteRouteFacilityAlerts: true,
      dataQualityAlerts: false,
    );
    expect(controller.isMasterPushAlertsEnabled(s1), isTrue);

    // 2. 역/경로 false, 공지 true
    final s2 = controller.state.settings!.copyWith(
      favoriteStationFacilityAlerts: false,
      favoriteRouteFacilityAlerts: false,
      dataQualityAlerts: true,
    );
    expect(controller.isMasterPushAlertsEnabled(s2), isTrue);

    // 3. 모두 false
    final s3 = controller.state.settings!.copyWith(
      serviceDisruptionAlerts: false,
      favoriteStationFacilityAlerts: false,
      favoriteRouteFacilityAlerts: false,
      dataQualityAlerts: false,
    );
    expect(controller.isMasterPushAlertsEnabled(s3), isFalse);

    // 3-1. 운행 알림만 true
    final s4 = s3.copyWith(serviceDisruptionAlerts: true);
    expect(controller.isMasterPushAlertsEnabled(s4), isTrue);

    controller.updateReportStatusAlerts(false);
    expect(controller.state.settings?.reportStatusAlerts, isFalse);

    // 4. 이전 설정 없는 상태에서 마스터 켜기 (기본값 all true 폴백)
    final freshController = NotificationSettingsController(
      repository: repository,
    );
    await freshController.load();
    freshController.updateMasterPushAlerts(true);
    expect(
      freshController.state.settings?.favoriteStationFacilityAlerts,
      isTrue,
    );
    expect(freshController.state.settings?.favoriteRouteFacilityAlerts, isTrue);
    expect(freshController.state.settings?.dataQualityAlerts, isTrue);
  });

  test('알림 설정 컨트롤러는 디바운스 대기 중 dispose 시 저장을 플러시하고 예외를 보고한다', () async {
    final reportedErrors = <Object>[];
    await runWithMobileErrorReporter(
      (details) => reportedErrors.add(details.exception),
      () async {
        final repository = FakeNotificationSettingsRepository()
          ..saveError = StateError('flush save error');
        final controller = NotificationSettingsController(
          repository: repository,
        );
        await controller.load();

        controller.updateFavoriteRouteFacilityAlerts(true);
        controller.dispose();
        await Future<void>.delayed(Duration.zero);

        expect(reportedErrors, hasLength(1));
        expect(reportedErrors.single, isA<StateError>());
      },
    );
  });

  test(
    '알림 설정·기기 등록 API 저장소는 maxResponseBytes 초과 응답을 거부하고 close()로 자체 클라이언트만 닫는다',
    () async {
      final reportedErrors = <Object>[];
      await runWithMobileErrorReporter(
        (details) {
          reportedErrors.add(details.exception);
        },
        () async {
          final server = await HttpServer.bind(InternetAddress.loopbackIPv4, 0);
          addTearDown(server.close);
          server.listen((request) async {
            await request.drain<void>();
            request.response
              ..statusCode = HttpStatus.ok
              ..headers.contentType = ContentType.json
              ..write(
                jsonEncode({
                  'success': true,
                  'data': {
                    'userId': 'anonymous-user-1',
                    'platform': 'ANDROID',
                    'deviceToken': 'token-${'x' * 256}',
                    'registeredAt': '2026-06-15T09:00:00',
                    'favoriteStationFacilityAlerts': true,
                    'favoriteRouteFacilityAlerts': true,
                    'reportStatusAlerts': true,
                    'dataQualityAlerts': true,
                    'updatedAt': '2026-06-15T09:00:00',
                  },
                }),
              );
            await request.response.close();
          });

          final baseUri = Uri.parse(
            'http://${server.address.host}:${server.port}',
          );
          final settingsRepo = NotificationSettingsApiRepository(
            baseUri: baseUri,
            authProvider: const NoAuthorizationHeaderProvider(),
            maxResponseBytes: 32,
          );
          await expectLater(
            settingsRepo.getNotificationSettings(),
            throwsA(isA<NotificationSettingsException>()),
          );
          settingsRepo.close(force: true);
          await expectLater(
            settingsRepo.getNotificationSettings(),
            throwsA(isA<NotificationSettingsException>()),
          );

          final deviceRepo = DeviceRegistrationApiRepository(
            baseUri: baseUri,
            authProvider: const NoAuthorizationHeaderProvider(),
            maxResponseBytes: 32,
          );
          await expectLater(
            deviceRepo.registerDevice(
              const DeviceRegistrationRequest(
                platform: DevicePlatform.android,
                deviceToken: 'android-device-token-1',
              ),
            ),
            throwsA(isA<NotificationSettingsException>()),
          );
          deviceRepo.close(force: true);

          final sharedApiClient = ApiClient(baseUri: baseUri);
          addTearDown(() => sharedApiClient.close(force: true));
          final injectedSettingsRepo = NotificationSettingsApiRepository(
            baseUri: baseUri,
            authProvider: const NoAuthorizationHeaderProvider(),
            apiClient: sharedApiClient,
          );
          injectedSettingsRepo.close(force: true);
          final loaded = await injectedSettingsRepo.getNotificationSettings();
          expect(loaded.userId, 'anonymous-user-1');
        },
      );
      expect(reportedErrors, isNotEmpty);
    },
  );
}

class RetryAuthorizationHeaderProvider implements AuthorizationHeaderProvider {
  var authorizationCount = 0;
  var invalidateCount = 0;
  var _invalidated = false;

  @override
  Future<String?> authorizationHeader() async {
    authorizationCount++;
    return _invalidated ? 'Basic fresh-token' : 'Basic stale-token';
  }

  @override
  Future<void> invalidateAuthorization() async {
    invalidateCount++;
    _invalidated = true;
  }
}

class FakeNotificationSettingsRepository
    implements NotificationSettingsRepository {
  NotificationSettings settings = const NotificationSettings(
    userId: 'anonymous-user-1',
    favoriteStationFacilityAlerts: true,
    favoriteRouteFacilityAlerts: false,
    reportStatusAlerts: true,
    dataQualityAlerts: false,
    updatedAt: '2026-06-14T09:00:00',
  );
  final savedSettings = <NotificationSettings>[];
  Object? saveError;

  @override
  Future<NotificationSettings> getNotificationSettings() async {
    return settings;
  }

  @override
  Future<NotificationSettings> saveNotificationSettings(
    NotificationSettings settings,
  ) async {
    final error = saveError;
    if (error != null) {
      throw error;
    }
    savedSettings.add(settings);
    this.settings = settings.copyWith(updatedAt: '2026-06-14T09:05:00');
    return this.settings;
  }
}
