import 'dart:async';
import 'dart:io';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import '../../accessible_design.dart';
import '../../app/app_components.dart';
import '../../auth_headers.dart';
import '../../core/l10n/l10n.dart';
import '../../core/network/api_client.dart';
import '../../core/ui/app_svg_icon.dart';
import '../../core/ui/subway_tile_group.dart';
import '../../core/ui/word_joiner_text.dart';
import '../../design_tokens.dart';
import '../get_off_alarm/get_off_alarm_port.dart'
    show NotificationPermissionProvider, NotificationPermissionStatus;
import '../../mobile_error_reporter.dart';

export '../get_off_alarm/get_off_alarm_port.dart'
    show NotificationPermissionProvider, NotificationPermissionStatus;

part 'notification_settings_controller.dart';
part 'notification_settings_screen.dart';

const _notificationSettingsTimeout = Duration(seconds: 8);
final _koNotificationL10n = lookupAppLocalizations(const Locale('ko'));

String _notificationSettingsLoadErrorMessage([AppLocalizations? l10n]) =>
    (l10n ?? _koNotificationL10n).notificationLoadFailed;

String _notificationSettingsSaveErrorMessage([AppLocalizations? l10n]) =>
    (l10n ?? _koNotificationL10n).notificationSaveFailed;

String _deviceRegistrationErrorMessage([AppLocalizations? l10n]) =>
    (l10n ?? _koNotificationL10n).notificationDeviceRegistrationFailed;

String _notificationPermissionErrorMessage([AppLocalizations? l10n]) =>
    (l10n ?? _koNotificationL10n).notificationPermissionCheckFailed;
const _notificationSettingsContentPadding = EdgeInsets.only(
  top: EasySubwaySpacing.lg,
  bottom: EasySubwaySpacing.xl,
);
const _notificationSettingsFailurePadding = EdgeInsets.fromLTRB(20, 32, 20, 32);

abstract class NotificationSettingsRepository {
  Future<NotificationSettings> getNotificationSettings();

  Future<NotificationSettings> saveNotificationSettings(
    NotificationSettings settings,
  );
}

/// 서버 계정·원격 푸시 발송 없이 기기 로컬에만 저장하는 알림 설정 저장소 표식.
/// 소비처가 없는 원격 푸시 토글 대신 기기 알림 안내를 표시하는 데 사용한다.
abstract interface class LocalOnlyNotificationSettingsRepository
    implements NotificationSettingsRepository {}

abstract class DeviceRegistrationRepository {
  Future<RegisteredDevice> registerDevice(DeviceRegistrationRequest request);
}

class MethodChannelNotificationPermissionProvider
    implements NotificationPermissionProvider {
  MethodChannelNotificationPermissionProvider({MethodChannel? channel})
    : _channel =
          channel ??
          const MethodChannel('com.easysubway.easysubway_mobile/notifications');

  final MethodChannel _channel;

  @override
  Future<NotificationPermissionStatus> requestNotificationPermission() async {
    return _readStatus('requestNotificationPermission');
  }

  @override
  Future<NotificationPermissionStatus> notificationPermissionStatus() async {
    return _readStatus('notificationPermissionStatus');
  }

  Future<NotificationPermissionStatus> _readStatus(String method) async {
    try {
      final granted = await _channel.invokeMethod<bool>(method) ?? false;
      return granted
          ? NotificationPermissionStatus.granted
          : NotificationPermissionStatus.denied;
    } on PlatformException catch (error, stackTrace) {
      reportMobileError(error, stackTrace, context: '알림 권한 확인 중 예외가 발생했습니다.');
      throw NotificationSettingsException(
        _notificationPermissionErrorMessage(),
      );
    }
  }
}

class NotificationSettingsApiRepository
    implements NotificationSettingsRepository {
  NotificationSettingsApiRepository({
    required this.baseUri,
    required this.authProvider,
    ApiClient? apiClient,
    HttpClient? httpClient,
    int maxResponseBytes = defaultMaxApiResponseBytes,
  }) : _apiClient =
           apiClient ??
           ApiClient(
             baseUri: baseUri,
             httpClient: httpClient,
             timeout: _notificationSettingsTimeout,
             maxResponseBytes: maxResponseBytes,
           ),
       _ownsApiClient = apiClient == null;

  final Uri baseUri;
  final AuthorizationHeaderProvider authProvider;
  final ApiClient _apiClient;
  final bool _ownsApiClient;

  void close({bool force = false}) {
    if (_ownsApiClient) {
      _apiClient.close(force: force);
    }
  }

  @override
  Future<NotificationSettings> getNotificationSettings() async {
    final data = await _requestData(
      'GET',
      '/api/v1/me/notification-settings',
      errorMessage: _notificationSettingsLoadErrorMessage(),
    );
    if (data is! Map<String, Object?>) {
      throw NotificationSettingsException(
        _notificationSettingsLoadErrorMessage(),
      );
    }

    try {
      return NotificationSettings.fromJson(data);
    } catch (error, stackTrace) {
      reportMobileError(
        error,
        stackTrace,
        context: '알림 설정 조회 응답 처리 중 예외가 발생했습니다.',
      );
      throw NotificationSettingsException(
        _notificationSettingsLoadErrorMessage(),
      );
    }
  }

  @override
  Future<NotificationSettings> saveNotificationSettings(
    NotificationSettings settings,
  ) async {
    final data = await _requestData(
      'PUT',
      '/api/v1/me/notification-settings',
      errorMessage: _notificationSettingsSaveErrorMessage(),
      body: settings.toRequestJson(),
    );
    if (data is! Map<String, Object?>) {
      throw NotificationSettingsException(
        _notificationSettingsSaveErrorMessage(),
      );
    }

    try {
      return NotificationSettings.fromJson(data);
    } catch (error, stackTrace) {
      reportMobileError(
        error,
        stackTrace,
        context: '알림 설정 저장 응답 처리 중 예외가 발생했습니다.',
      );
      throw NotificationSettingsException(
        _notificationSettingsSaveErrorMessage(),
      );
    }
  }

  Future<Object?> _requestData(
    String method,
    String path, {
    required String errorMessage,
    Map<String, Object?>? body,
  }) async {
    for (var attempt = 0; attempt < 2; attempt++) {
      try {
        final authorizationHeader = await authProvider
            .authorizationHeader()
            .timeout(_notificationSettingsTimeout);
        final headers = <String, String>{
          HttpHeaders.authorizationHeader: ?authorizationHeader,
        };
        final response = method == 'PUT'
            ? await _apiClient.putJson(path, body: body, headers: headers)
            : await _apiClient.getJson(path, headers: headers);

        if (response.statusCode == HttpStatus.unauthorized &&
            authorizationHeader != null &&
            attempt == 0) {
          // 인증이 만료된 경우 저장소를 비우고 한 번만 다시 시도한다.
          await authProvider.invalidateAuthorization().timeout(
            _notificationSettingsTimeout,
          );
          continue;
        }

        if (!response.isSuccess) {
          throw NotificationSettingsException(errorMessage);
        }

        final decoded = response.jsonBody;
        if (decoded is! Map<String, Object?> || decoded['success'] != true) {
          throw NotificationSettingsException(errorMessage);
        }
        return decoded['data'];
      } on NotificationSettingsException {
        rethrow;
      } catch (error, stackTrace) {
        reportMobileError(
          error,
          stackTrace,
          context: '알림 설정 API 요청 처리 중 예외가 발생했습니다.',
        );
        throw NotificationSettingsException(errorMessage);
      }
    }
    throw NotificationSettingsException(errorMessage);
  }
}

class DeviceRegistrationApiRepository implements DeviceRegistrationRepository {
  DeviceRegistrationApiRepository({
    required this.baseUri,
    required this.authProvider,
    ApiClient? apiClient,
    HttpClient? httpClient,
    int maxResponseBytes = defaultMaxApiResponseBytes,
  }) : _apiClient =
           apiClient ??
           ApiClient(
             baseUri: baseUri,
             httpClient: httpClient,
             timeout: _notificationSettingsTimeout,
             maxResponseBytes: maxResponseBytes,
           ),
       _ownsApiClient = apiClient == null;

  final Uri baseUri;
  final AuthorizationHeaderProvider authProvider;
  final ApiClient _apiClient;
  final bool _ownsApiClient;

  void close({bool force = false}) {
    if (_ownsApiClient) {
      _apiClient.close(force: force);
    }
  }

  @override
  Future<RegisteredDevice> registerDevice(
    DeviceRegistrationRequest registrationRequest,
  ) async {
    try {
      return await _postDeviceWithAuthorizationRetry(registrationRequest);
    } on NotificationSettingsException {
      rethrow;
    } catch (error, stackTrace) {
      reportMobileError(
        error,
        stackTrace,
        context: '알림 등록 응답 처리 중 예외가 발생했습니다.',
      );
      throw NotificationSettingsException(_deviceRegistrationErrorMessage());
    }
  }

  Future<RegisteredDevice> _postDeviceWithAuthorizationRetry(
    DeviceRegistrationRequest registrationRequest,
  ) async {
    for (var attempt = 0; attempt < 2; attempt++) {
      final authorizationHeader = await authProvider
          .authorizationHeader()
          .timeout(_notificationSettingsTimeout);
      final headers = <String, String>{
        HttpHeaders.authorizationHeader: ?authorizationHeader,
      };
      final response = await _apiClient.postJson(
        '/api/v1/devices',
        body: registrationRequest.toJson(),
        headers: headers,
      );

      if (response.statusCode == HttpStatus.unauthorized &&
          authorizationHeader != null &&
          attempt == 0) {
        // 기기 등록 인증이 만료된 경우 한 번만 다시 시도한다.
        await authProvider.invalidateAuthorization().timeout(
          _notificationSettingsTimeout,
        );
        continue;
      }

      if (!response.isSuccess) {
        throw NotificationSettingsException(_deviceRegistrationErrorMessage());
      }

      return _registeredDeviceFromJson(response.jsonBody);
    }
    throw NotificationSettingsException(_deviceRegistrationErrorMessage());
  }

  RegisteredDevice _registeredDeviceFromJson(Object? decoded) {
    try {
      if (decoded is! Map<String, Object?> || decoded['success'] != true) {
        throw NotificationSettingsException(_deviceRegistrationErrorMessage());
      }

      final data = decoded['data'];
      if (data is! Map<String, Object?>) {
        throw NotificationSettingsException(_deviceRegistrationErrorMessage());
      }

      return RegisteredDevice.fromJson(data);
    } on NotificationSettingsException {
      rethrow;
    } catch (error, stackTrace) {
      reportMobileError(
        error,
        stackTrace,
        context: '알림 등록 응답 파싱 중 예외가 발생했습니다.',
      );
      throw NotificationSettingsException(_deviceRegistrationErrorMessage());
    }
  }
}

class NotificationSettingsException implements Exception {
  const NotificationSettingsException(this.message);

  final String message;

  String messageOf(AppLocalizations l10n) {
    final ko = _koNotificationL10n;
    if (message == ko.notificationLoadFailed) {
      return l10n.notificationLoadFailed;
    }
    if (message == ko.notificationSaveFailed) {
      return l10n.notificationSaveFailed;
    }
    if (message == ko.notificationDeviceRegistrationFailed) {
      return l10n.notificationDeviceRegistrationFailed;
    }
    if (message == ko.notificationPermissionCheckFailed) {
      return l10n.notificationPermissionCheckFailed;
    }
    return message;
  }

  @override
  String toString() => message;
}

enum DevicePlatform {
  android('ANDROID'),
  ios('IOS');

  const DevicePlatform(this.apiValue);

  factory DevicePlatform.fromJson(String value) {
    return switch (value) {
      'ANDROID' => DevicePlatform.android,
      'IOS' => DevicePlatform.ios,
      _ => throw NotificationSettingsException(
        _deviceRegistrationErrorMessage(),
      ),
    };
  }

  final String apiValue;
}

class DeviceRegistrationRequest {
  const DeviceRegistrationRequest({
    required this.platform,
    required this.deviceToken,
  });

  final DevicePlatform platform;
  final String deviceToken;

  Map<String, Object?> toJson() {
    return {'platform': platform.apiValue, 'deviceToken': deviceToken.trim()};
  }
}

class RegisteredDevice {
  const RegisteredDevice({
    required this.userId,
    required this.platform,
    required this.deviceToken,
    required this.registeredAt,
  });

  factory RegisteredDevice.fromJson(Map<String, Object?> json) {
    return RegisteredDevice(
      userId: _requiredString(json, 'userId'),
      platform: DevicePlatform.fromJson(_requiredString(json, 'platform')),
      deviceToken: _requiredString(json, 'deviceToken'),
      registeredAt: _requiredString(json, 'registeredAt'),
    );
  }

  final String userId;
  final DevicePlatform platform;
  final String deviceToken;
  final String registeredAt;
}

class NotificationSettings {
  const NotificationSettings({
    required this.userId,
    required this.favoriteStationFacilityAlerts,
    required this.favoriteRouteFacilityAlerts,
    required this.reportStatusAlerts,
    required this.dataQualityAlerts,
    this.serviceDisruptionAlerts = false,
    required this.updatedAt,
  });

  factory NotificationSettings.fromJson(Map<String, Object?> json) {
    return NotificationSettings(
      userId: _requiredString(json, 'userId'),
      favoriteStationFacilityAlerts: _requiredBool(
        json,
        'favoriteStationFacilityAlerts',
      ),
      favoriteRouteFacilityAlerts: _requiredBool(
        json,
        'favoriteRouteFacilityAlerts',
      ),
      reportStatusAlerts: json['reportStatusAlerts'] is bool
          ? json['reportStatusAlerts']! as bool
          : true,
      dataQualityAlerts: _requiredBool(json, 'dataQualityAlerts'),
      // 기존 저장본(필드 부재)은 명시적 동의 전까지 꺼짐(false)으로 마이그레이션한다.
      serviceDisruptionAlerts: json['serviceDisruptionAlerts'] is bool
          ? json['serviceDisruptionAlerts']! as bool
          : false,
      updatedAt: _requiredString(json, 'updatedAt'),
    );
  }

  final String userId;
  final bool favoriteStationFacilityAlerts;
  final bool favoriteRouteFacilityAlerts;
  final bool reportStatusAlerts;
  final bool dataQualityAlerts;
  final bool serviceDisruptionAlerts;
  final String updatedAt;

  Map<String, Object?> toRequestJson() => toJson();

  Map<String, Object?> toJson() {
    return {
      'userId': userId,
      'favoriteStationFacilityAlerts': favoriteStationFacilityAlerts,
      'favoriteRouteFacilityAlerts': favoriteRouteFacilityAlerts,
      'reportStatusAlerts': reportStatusAlerts,
      'dataQualityAlerts': dataQualityAlerts,
      'serviceDisruptionAlerts': serviceDisruptionAlerts,
    };
  }

  NotificationSettings copyWith({
    String? userId,
    bool? favoriteStationFacilityAlerts,
    bool? favoriteRouteFacilityAlerts,
    bool? reportStatusAlerts,
    bool? dataQualityAlerts,
    bool? serviceDisruptionAlerts,
    String? updatedAt,
  }) {
    return NotificationSettings(
      userId: userId ?? this.userId,
      favoriteStationFacilityAlerts:
          favoriteStationFacilityAlerts ?? this.favoriteStationFacilityAlerts,
      favoriteRouteFacilityAlerts:
          favoriteRouteFacilityAlerts ?? this.favoriteRouteFacilityAlerts,
      reportStatusAlerts: reportStatusAlerts ?? this.reportStatusAlerts,
      dataQualityAlerts: dataQualityAlerts ?? this.dataQualityAlerts,
      serviceDisruptionAlerts:
          serviceDisruptionAlerts ?? this.serviceDisruptionAlerts,
      updatedAt: updatedAt ?? this.updatedAt,
    );
  }
}

enum NotificationSettingsStatus { loading, ready, saving, failure }

class NotificationSettingsState {
  const NotificationSettingsState({
    required this.status,
    this.settings,
    this.message = '',
  });

  const NotificationSettingsState.loading()
    : status = NotificationSettingsStatus.loading,
      settings = null,
      message = '';

  final NotificationSettingsStatus status;
  final NotificationSettings? settings;
  final String message;

  bool get isSaving => status == NotificationSettingsStatus.saving;
}

String _requiredString(Map<String, Object?> json, String key) {
  final value = json[key];
  if (value is String && value.trim().isNotEmpty) {
    return value;
  }
  throw FormatException('Missing required notification setting field: $key');
}

bool _requiredBool(Map<String, Object?> json, String key) {
  final value = json[key];
  if (value is bool) {
    return value;
  }
  throw FormatException('Missing required notification setting boolean: $key');
}
