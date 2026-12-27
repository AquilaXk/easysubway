import 'dart:async';

import 'package:flutter/foundation.dart';
import 'package:flutter/services.dart';

import '../application/journey_search_controller.dart';

/// Platform attestation channel used to obtain a Journey V3 integrity token.
enum JourneyIntegrityPlatform {
  androidPlayIntegrity,
  iosAppAttest,
  unsupported,
}

/// Fail-closed reason codes for Journey V3 integrity attestation failures.
enum JourneyIntegrityFailureCode {
  notConfigured,
  channelUnavailable,
  timeout,
  platformError,
  emptyToken,
  unsupportedPlatform,
}

/// Typed fail-closed error thrown when device integrity attestation fails.
///
/// Extends [StateError] so callers and tests expecting [StateError] remain
/// compatible while platform-aware handlers can inspect [platform] and [code].
final class JourneyIntegrityAttestationException extends StateError {
  JourneyIntegrityAttestationException({
    required this.platform,
    required this.code,
    required String message,
    this.platformErrorCode,
  }) : super(message);

  final JourneyIntegrityPlatform platform;
  final JourneyIntegrityFailureCode code;
  final String? platformErrorCode;
}

class JourneyMethodChannelIntegrityAttestor
    implements JourneyV3IntegrityAttestor {
  JourneyMethodChannelIntegrityAttestor({
    MethodChannel? channel,
    MethodChannel? iosAppAttestChannel,
    TargetPlatform? platform,
    this.cloudProjectNumber = const String.fromEnvironment(
      'EASYSUBWAY_PLAY_INTEGRITY_CLOUD_PROJECT_NUMBER',
    ),
    this.timeout = const Duration(seconds: 8),
    this.maxAttempts = 2,
  }) : assert(maxAttempts >= 1),
       _explicitAndroidChannel = channel != null,
       _playIntegrityChannel =
           channel ??
           const MethodChannel(
             'com.easysubway.easysubway_mobile/play_integrity',
           ),
       _iosAppAttestChannel =
           iosAppAttestChannel ??
           const MethodChannel('com.easysubway.easysubway_mobile/app_attest'),
       _platformOverride = platform;

  final bool _explicitAndroidChannel;
  final MethodChannel _playIntegrityChannel;
  final MethodChannel _iosAppAttestChannel;
  final TargetPlatform? _platformOverride;
  final String cloudProjectNumber;
  final Duration timeout;
  final int maxAttempts;

  JourneyIntegrityPlatform _resolvePlatform() {
    final target = _platformOverride;
    if (target != null) {
      return switch (target) {
        TargetPlatform.android => JourneyIntegrityPlatform.androidPlayIntegrity,
        TargetPlatform.iOS => JourneyIntegrityPlatform.iosAppAttest,
        TargetPlatform.fuchsia ||
        TargetPlatform.linux ||
        TargetPlatform.macOS ||
        TargetPlatform.windows => JourneyIntegrityPlatform.unsupported,
      };
    }
    if (_explicitAndroidChannel) {
      return JourneyIntegrityPlatform.androidPlayIntegrity;
    }
    return switch (defaultTargetPlatform) {
      TargetPlatform.android => JourneyIntegrityPlatform.androidPlayIntegrity,
      TargetPlatform.iOS => JourneyIntegrityPlatform.iosAppAttest,
      TargetPlatform.fuchsia ||
      TargetPlatform.linux ||
      TargetPlatform.macOS ||
      TargetPlatform.windows => JourneyIntegrityPlatform.unsupported,
    };
  }

  @override
  Future<String> attest(String requestHash) {
    return switch (_resolvePlatform()) {
      JourneyIntegrityPlatform.androidPlayIntegrity => _attestAndroid(
        requestHash,
      ),
      JourneyIntegrityPlatform.iosAppAttest => _attestIos(requestHash),
      JourneyIntegrityPlatform.unsupported => Future<String>.error(
        JourneyIntegrityAttestationException(
          platform: JourneyIntegrityPlatform.unsupported,
          code: JourneyIntegrityFailureCode.unsupportedPlatform,
          message:
              'Journey integrity attestation is unsupported on this platform.',
        ),
      ),
    };
  }

  Future<String> _attestAndroid(String requestHash) async {
    if (cloudProjectNumber.trim().isEmpty) {
      throw JourneyIntegrityAttestationException(
        platform: JourneyIntegrityPlatform.androidPlayIntegrity,
        code: JourneyIntegrityFailureCode.notConfigured,
        message: 'Play Integrity cloud project is not configured.',
      );
    }
    return _invokeWithRetry(
      platform: JourneyIntegrityPlatform.androidPlayIntegrity,
      providerLabel: 'Play Integrity',
      channel: _playIntegrityChannel,
      method: 'requestToken',
      arguments: <String, Object?>{
        'requestHash': requestHash,
        'cloudProjectNumber': cloudProjectNumber,
      },
    );
  }

  Future<String> _attestIos(String requestHash) {
    return _invokeWithRetry(
      platform: JourneyIntegrityPlatform.iosAppAttest,
      providerLabel: 'App Attest',
      channel: _iosAppAttestChannel,
      method: 'requestAssertion',
      arguments: <String, Object?>{'requestHash': requestHash},
    );
  }

  Future<String> _invokeWithRetry({
    required JourneyIntegrityPlatform platform,
    required String providerLabel,
    required MethodChannel channel,
    required String method,
    required Map<String, Object?> arguments,
  }) async {
    for (var attempt = 1; ; attempt++) {
      try {
        final token = await channel
            .invokeMethod<String>(method, arguments)
            .timeout(timeout);
        if (token == null || token.isEmpty) {
          throw JourneyIntegrityAttestationException(
            platform: platform,
            code: JourneyIntegrityFailureCode.emptyToken,
            message: '$providerLabel token is unavailable.',
          );
        }
        return token;
      } on TimeoutException {
        if (attempt < maxAttempts) {
          continue;
        }
        throw JourneyIntegrityAttestationException(
          platform: platform,
          code: JourneyIntegrityFailureCode.timeout,
          message: '$providerLabel token request timed out.',
        );
      } on MissingPluginException {
        throw JourneyIntegrityAttestationException(
          platform: platform,
          code: JourneyIntegrityFailureCode.channelUnavailable,
          message: '$providerLabel channel is unavailable.',
        );
      } on PlatformException catch (error) {
        if (attempt < maxAttempts) {
          continue;
        }
        throw JourneyIntegrityAttestationException(
          platform: platform,
          code: JourneyIntegrityFailureCode.platformError,
          platformErrorCode: error.code,
          message: '$providerLabel token request failed (${error.code}).',
        );
      }
    }
  }
}
