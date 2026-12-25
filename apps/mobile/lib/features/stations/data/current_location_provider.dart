import 'package:flutter/services.dart';
import 'package:flutter/widgets.dart';

import '../../../core/l10n/app_localization_foundation.dart';
import '../../../core/l10n/l10n.dart';

import '../../../mobile_error_reporter.dart';
import '../domain/station_models.dart';
import '../domain/station_repositories.dart';

typedef CurrentLocationL10nResolver = Future<AppLocalizations> Function();

Future<AppLocalizations> _resolveSystemLocaleL10n() async {
  final locale = AppLocalePolicy.resolveSystemLocales(
    WidgetsBinding.instance.platformDispatcher.locales,
  ).locale;
  return lookupAppLocalizations(locale);
}

class MethodChannelCurrentLocationProvider implements CurrentLocationProvider {
  MethodChannelCurrentLocationProvider({
    MethodChannel? channel,
    CurrentLocationL10nResolver? l10nResolver,
  }) : _channel =
           channel ??
           const MethodChannel('com.easysubway.easysubway_mobile/location'),
       _l10nResolver = l10nResolver ?? _resolveSystemLocaleL10n;

  final MethodChannel _channel;
  final CurrentLocationL10nResolver _l10nResolver;

  @override
  Future<bool> needsLocationPermissionRequest() async {
    try {
      return await _channel.invokeMethod<bool>(
            'needsLocationPermissionRequest',
          ) ??
          true;
    } catch (error, stackTrace) {
      reportMobileError(
        error,
        stackTrace,
        context: '현재 위치 권한 상태 확인 중 예외가 발생했습니다.',
      );
      return true;
    }
  }

  @override
  Future<CurrentLocation> currentLocation() async {
    Future<AppLocalizations>? l10nFuture;
    Future<AppLocalizations> currentL10n() => l10nFuture ??= _l10nResolver();
    try {
      // 위치 권한과 센서 접근은 Android/iOS 네이티브 채널에 맡기고 화면은 같은 실패 문구를 사용한다.
      final response = await _channel.invokeMapMethod<String, Object?>(
        'currentLocation',
      );
      final latitude = _coordinateFrom(response, 'latitude');
      final longitude = _coordinateFrom(response, 'longitude');
      if (latitude == null || longitude == null) {
        throw CurrentLocationException(
          (await currentL10n()).searchLocationCheckFailed,
          code: CurrentLocationErrorCode.locationUnavailable,
        );
      }
      return CurrentLocation(
        latitude: latitude,
        longitude: longitude,
        accuracyMeters: _doubleFrom(response, 'accuracyMeters'),
        measuredAt: _dateTimeFromMillis(response, 'measuredAtMillis'),
        provider: _stringFrom(response, 'provider') ?? 'unknown',
        isMocked: _boolFrom(response, 'isMocked') ?? false,
        permissionPrecision: _permissionPrecisionFrom(
          _stringFrom(response, 'permissionPrecision'),
        ),
      );
    } on CurrentLocationException {
      rethrow;
    } on PlatformException catch (error) {
      final l10n = await currentL10n();
      final code = _locationErrorCode(error.code);
      throw CurrentLocationException(
        _locationErrorMessage(code, l10n),
        code: code,
      );
    } catch (error, stackTrace) {
      reportMobileError(error, stackTrace, context: '현재 위치 조회 중 예외가 발생했습니다.');
      final l10n = await currentL10n();
      throw CurrentLocationException(
        l10n.searchLocationCheckFailed,
        code: CurrentLocationErrorCode.unknown,
      );
    }
  }

  @override
  Future<bool> openLocationSettings() async {
    try {
      return await _channel.invokeMethod<bool>('openLocationSettings') ?? false;
    } catch (error, stackTrace) {
      reportMobileError(
        error,
        stackTrace,
        context: '위치 설정 화면 이동 중 예외가 발생했습니다.',
      );
      return false;
    }
  }

  double? _coordinateFrom(Map<String, Object?>? response, String key) {
    final value = response?[key];
    if (value is num) {
      return value.toDouble();
    }
    if (value is String) {
      return double.tryParse(value);
    }
    return null;
  }

  double? _doubleFrom(Map<String, Object?>? response, String key) {
    final value = response?[key];
    if (value is num) {
      return value.toDouble();
    }
    if (value is String) {
      return double.tryParse(value);
    }
    return null;
  }

  DateTime? _dateTimeFromMillis(Map<String, Object?>? response, String key) {
    final value = response?[key];
    final millis = switch (value) {
      int() => value,
      double() => value.round(),
      String() => int.tryParse(value),
      _ => null,
    };
    if (millis == null) {
      return null;
    }
    return DateTime.fromMillisecondsSinceEpoch(millis, isUtc: true);
  }

  String? _stringFrom(Map<String, Object?>? response, String key) {
    final value = response?[key];
    if (value is String && value.trim().isNotEmpty) {
      return value;
    }
    return null;
  }

  bool? _boolFrom(Map<String, Object?>? response, String key) {
    final value = response?[key];
    if (value is bool) {
      return value;
    }
    return null;
  }

  LocationPermissionPrecision _permissionPrecisionFrom(String? value) {
    return switch (value) {
      'precise' => LocationPermissionPrecision.precise,
      'approximate' => LocationPermissionPrecision.approximate,
      _ => LocationPermissionPrecision.unknown,
    };
  }

  CurrentLocationErrorCode _locationErrorCode(String code) {
    return switch (code) {
      'permissionDenied' => CurrentLocationErrorCode.permissionDenied,
      'locationDisabled' => CurrentLocationErrorCode.locationDisabled,
      'locationUnavailable' => CurrentLocationErrorCode.locationUnavailable,
      _ => CurrentLocationErrorCode.unknown,
    };
  }

  String _locationErrorMessage(
    CurrentLocationErrorCode code,
    AppLocalizations l10n,
  ) {
    return switch (code) {
      CurrentLocationErrorCode.permissionDenied =>
        l10n.searchLocationUnavailable,
      CurrentLocationErrorCode.locationDisabled => l10n.searchLocationDisabled,
      CurrentLocationErrorCode.locationUnavailable ||
      CurrentLocationErrorCode.unknown => l10n.searchLocationCheckFailed,
    };
  }
}
