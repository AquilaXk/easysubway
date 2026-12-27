import 'dart:async';

import 'package:easysubway_mobile/features/journey/data/journey_method_channel_integrity_attestor.dart';
import 'package:flutter/foundation.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  test('requestHash와 cloud project를 기존 Play Integrity channel에 전달한다', () async {
    const channel = MethodChannel(
      'com.easysubway.easysubway_mobile/play_integrity',
    );
    TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
        .setMockMethodCallHandler(channel, (call) async {
          expect(call.method, 'requestToken');
          expect(call.arguments, {
            'requestHash': 'hash',
            'cloudProjectNumber': '1',
          });
          return 'token';
        });
    final attestor = JourneyMethodChannelIntegrityAttestor(
      channel: channel,
      cloudProjectNumber: '1',
    );
    expect(await attestor.attest('hash'), 'token');
  });

  test('cloud project 또는 token이 없으면 fail closed한다', () async {
    const channel = MethodChannel(
      'com.easysubway.easysubway_mobile/play_integrity',
    );
    var calls = 0;
    TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
        .setMockMethodCallHandler(channel, (call) async {
          calls++;
          return calls == 1 ? null : '';
        });

    await expectLater(
      JourneyMethodChannelIntegrityAttestor(
        channel: channel,
        cloudProjectNumber: '',
      ).attest('hash'),
      throwsStateError,
    );
    expect(calls, 0);
    for (var index = 0; index < 2; index++) {
      await expectLater(
        JourneyMethodChannelIntegrityAttestor(
          channel: channel,
          cloudProjectNumber: '1',
        ).attest('hash'),
        throwsStateError,
      );
    }
    expect(calls, 2);
  });

  test(
    'MethodChannel timeout 및 PlatformException 시 재시도 후 fail closed한다',
    () async {
      const channel = MethodChannel(
        'com.easysubway.easysubway_mobile/play_integrity',
      );
      var calls = 0;
      TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
          .setMockMethodCallHandler(channel, (call) async {
            calls++;
            if (calls == 1) {
              return Completer<String>().future;
            }
            return 'recovered-token';
          });

      final retried = await JourneyMethodChannelIntegrityAttestor(
        channel: channel,
        cloudProjectNumber: '1',
        timeout: const Duration(milliseconds: 20),
        maxAttempts: 2,
      ).attest('hash');
      expect(retried, 'recovered-token');
      expect(calls, 2);

      calls = 0;
      TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
          .setMockMethodCallHandler(channel, (call) async {
            calls++;
            return Completer<String>().future;
          });
      await expectLater(
        JourneyMethodChannelIntegrityAttestor(
          channel: channel,
          cloudProjectNumber: '1',
          timeout: const Duration(milliseconds: 15),
          maxAttempts: 1,
        ).attest('hash'),
        throwsStateError,
      );
      expect(calls, 1);

      calls = 0;
      TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
          .setMockMethodCallHandler(channel, (call) async {
            calls++;
            throw PlatformException(
              code: 'integrityUnavailable',
              message: 'secret-internal-platform-detail',
            );
          });
      await expectLater(
        JourneyMethodChannelIntegrityAttestor(
          channel: channel,
          cloudProjectNumber: '1',
          maxAttempts: 2,
        ).attest('hash'),
        throwsA(
          isA<StateError>().having(
            (error) => error.message,
            'message',
            isNot(contains('secret-internal-platform-detail')),
          ),
        ),
      );
      expect(calls, 2);

      calls = 0;
      TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
          .setMockMethodCallHandler(channel, (call) async {
            calls++;
            throw MissingPluginException('missing');
          });
      await expectLater(
        JourneyMethodChannelIntegrityAttestor(
          channel: channel,
          cloudProjectNumber: '1',
          maxAttempts: 2,
        ).attest('hash'),
        throwsStateError,
      );
      expect(calls, 1);
    },
  );

  test(
    'iOS에서는 app_attest 채널을 호출하고 미등록·오류 시 타입화된 fail-closed 오류를 던진다',
    () async {
      const iosChannel = MethodChannel(
        'com.easysubway.easysubway_mobile/app_attest',
      );
      final messenger =
          TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger;
      addTearDown(() => messenger.setMockMethodCallHandler(iosChannel, null));

      messenger.setMockMethodCallHandler(iosChannel, (call) async {
        expect(call.method, 'requestAssertion');
        expect(call.arguments, {'requestHash': 'ios-hash'});
        return 'ios-assertion-token';
      });

      final attestor = JourneyMethodChannelIntegrityAttestor(
        iosAppAttestChannel: iosChannel,
        platform: TargetPlatform.iOS,
      );
      expect(await attestor.attest('ios-hash'), 'ios-assertion-token');

      // 채널 미등록 시 raw MissingPluginException 대신 타입화된 오류를 던진다.
      messenger.setMockMethodCallHandler(iosChannel, null);
      await expectLater(
        attestor.attest('ios-hash'),
        throwsA(
          isA<JourneyIntegrityAttestationException>()
              .having(
                (error) => error.platform,
                'platform',
                JourneyIntegrityPlatform.iosAppAttest,
              )
              .having(
                (error) => error.code,
                'code',
                JourneyIntegrityFailureCode.channelUnavailable,
              ),
        ),
      );
    },
  );

  test(
    'Android와 미지원 플랫폼 분기를 defaultTargetPlatform과 명시 override로 구분한다',
    () async {
      const androidChannel = MethodChannel(
        'com.easysubway.easysubway_mobile/play_integrity',
      );
      final messenger =
          TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger;
      addTearDown(
        () => messenger.setMockMethodCallHandler(androidChannel, null),
      );

      messenger.setMockMethodCallHandler(androidChannel, (call) async {
        return 'android-token';
      });

      final explicitAndroid = JourneyMethodChannelIntegrityAttestor(
        platform: TargetPlatform.android,
        cloudProjectNumber: '99',
      );
      expect(await explicitAndroid.attest('hash'), 'android-token');

      debugDefaultTargetPlatformOverride = TargetPlatform.android;
      try {
        final defaultAndroid = JourneyMethodChannelIntegrityAttestor(
          cloudProjectNumber: '99',
        );
        expect(await defaultAndroid.attest('hash'), 'android-token');
      } finally {
        debugDefaultTargetPlatformOverride = null;
      }

      debugDefaultTargetPlatformOverride = TargetPlatform.iOS;
      try {
        final defaultIos = JourneyMethodChannelIntegrityAttestor();
        await expectLater(
          defaultIos.attest('hash'),
          throwsA(
            isA<JourneyIntegrityAttestationException>()
                .having(
                  (error) => error.platform,
                  'platform',
                  JourneyIntegrityPlatform.iosAppAttest,
                )
                .having(
                  (error) => error.code,
                  'code',
                  JourneyIntegrityFailureCode.channelUnavailable,
                ),
          ),
        );
      } finally {
        debugDefaultTargetPlatformOverride = null;
      }

      for (final unsupported in const [
        TargetPlatform.macOS,
        TargetPlatform.linux,
        TargetPlatform.windows,
        TargetPlatform.fuchsia,
      ]) {
        await expectLater(
          JourneyMethodChannelIntegrityAttestor(
            platform: unsupported,
            cloudProjectNumber: '99',
          ).attest('hash'),
          throwsA(
            isA<JourneyIntegrityAttestationException>()
                .having(
                  (error) => error.platform,
                  'platform',
                  JourneyIntegrityPlatform.unsupported,
                )
                .having(
                  (error) => error.code,
                  'code',
                  JourneyIntegrityFailureCode.unsupportedPlatform,
                ),
          ),
        );
      }

      debugDefaultTargetPlatformOverride = TargetPlatform.linux;
      try {
        await expectLater(
          JourneyMethodChannelIntegrityAttestor(
            cloudProjectNumber: '99',
          ).attest('hash'),
          throwsA(
            isA<JourneyIntegrityAttestationException>().having(
              (error) => error.code,
              'code',
              JourneyIntegrityFailureCode.unsupportedPlatform,
            ),
          ),
        );
      } finally {
        debugDefaultTargetPlatformOverride = null;
      }
    },
  );
}
