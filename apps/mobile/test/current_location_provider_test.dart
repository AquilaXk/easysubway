import 'package:easysubway_mobile/app/app_dependencies.dart';
import 'package:easysubway_mobile/core/database/catalog/catalog_database.dart';
import 'package:easysubway_mobile/core/database/user/user_database.dart';
import 'package:easysubway_mobile/core/l10n/app_locale_preference.dart';
import 'package:easysubway_mobile/core/l10n/drift_app_locale_preference_store.dart';
import 'package:easysubway_mobile/core/l10n/l10n.dart';
import 'package:easysubway_mobile/features/stations/data/current_location_provider.dart';
import 'package:easysubway_mobile/features/stations/domain/station_models.dart';
import 'package:easysubway_mobile/features/stations/domain/station_repositories.dart';
import 'package:easysubway_mobile/mobile_error_reporter.dart';
import 'package:flutter/foundation.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  test('현재 위치 제공자는 정확도와 측정 시각과 권한 정밀도를 함께 읽는다', () async {
    TestWidgetsFlutterBinding.ensureInitialized();
    const channel = MethodChannel('test/current-location-quality');
    final measuredAt = DateTime.utc(2026, 6, 21, 14);
    final messenger =
        TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger;
    messenger.setMockMethodCallHandler(channel, (call) async {
      return {
        'latitude': 37.3028,
        'longitude': 126.8665,
        'accuracyMeters': 35.5,
        'measuredAtMillis': measuredAt.millisecondsSinceEpoch,
        'provider': 'gps',
        'isMocked': false,
        'permissionPrecision': 'precise',
      };
    });
    addTearDown(() => messenger.setMockMethodCallHandler(channel, null));

    final provider = MethodChannelCurrentLocationProvider(channel: channel);

    final location = await provider.currentLocation();

    expect(location.accuracyMeters, 35.5);
    expect(location.measuredAt, measuredAt);
    expect(location.provider, 'gps');
    expect(location.isMocked, isFalse);
    expect(location.permissionPrecision, LocationPermissionPrecision.precise);
    expect(
      location.qualityStatus(now: measuredAt.add(const Duration(minutes: 1))),
      CurrentLocationQualityStatus.freshPrecise,
    );
  });

  test('현재 위치 제공자는 기존 좌표만 있는 응답을 자동 검색 불가 품질로 판정한다', () async {
    TestWidgetsFlutterBinding.ensureInitialized();
    const channel = MethodChannel('test/current-location-legacy');
    final messenger =
        TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger;
    messenger.setMockMethodCallHandler(channel, (call) async {
      return {'latitude': 37.3028, 'longitude': 126.8665};
    });
    addTearDown(() => messenger.setMockMethodCallHandler(channel, null));

    final provider = MethodChannelCurrentLocationProvider(channel: channel);

    final location = await provider.currentLocation();

    expect(location.accuracyMeters, isNull);
    expect(location.measuredAt, isNull);
    expect(
      location.qualityStatus(now: DateTime.utc(2026, 6, 21, 14)),
      CurrentLocationQualityStatus.unavailable,
    );
    expect(
      location.canUseForNearbySearch(now: DateTime.utc(2026, 6, 21, 14)),
      isFalse,
    );
  });

  test('현재 위치 제공자는 권한 요청 필요 여부를 네이티브 채널로 확인한다', () async {
    TestWidgetsFlutterBinding.ensureInitialized();
    const channel = MethodChannel('test/current-location');
    final messenger =
        TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger;
    final requestedMethods = <String>[];
    messenger.setMockMethodCallHandler(channel, (call) async {
      requestedMethods.add(call.method);
      return false;
    });
    addTearDown(() => messenger.setMockMethodCallHandler(channel, null));

    final provider = MethodChannelCurrentLocationProvider(channel: channel);

    expect(await provider.needsLocationPermissionRequest(), isFalse);
    expect(requestedMethods, ['needsLocationPermissionRequest']);
  });

  test('현재 위치 제공자는 GPS 꺼짐 오류를 쉬운 안내 문구로 바꾼다', () async {
    TestWidgetsFlutterBinding.ensureInitialized();
    const channel = MethodChannel('test/current-location-disabled');
    final messenger =
        TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger;
    messenger.setMockMethodCallHandler(channel, (call) async {
      throw PlatformException(code: 'locationDisabled');
    });
    addTearDown(() => messenger.setMockMethodCallHandler(channel, null));

    final provider = MethodChannelCurrentLocationProvider(
      channel: channel,
      l10nResolver: () async => lookupAppLocalizations(const Locale('ko')),
    );

    await expectLater(
      provider.currentLocation(),
      throwsA(
        isA<CurrentLocationException>().having(
          (error) => error.message,
          'message',
          '휴대전화의 위치 기능을 켜 주세요. 가까운 역을 찾는 데 필요합니다.',
        ),
      ),
    );
  });

  final ko = lookupAppLocalizations(const Locale('ko'));
  for (final locale in const [Locale('en'), Locale('ja'), Locale('zh')]) {
    test(
      '현재 위치 제공자는 ${locale.languageCode} 로케일에서 위치 오류를 한국어로 고정하지 않는다',
      () async {
        TestWidgetsFlutterBinding.ensureInitialized();
        final localized = lookupAppLocalizations(locale);
        final channel = MethodChannel(
          'test/current-location-locale-${locale.languageCode}',
        );
        final messenger =
            TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger;
        addTearDown(() => messenger.setMockMethodCallHandler(channel, null));
        final expectedByCode = <String, (CurrentLocationErrorCode, String)>{
          'permissionDenied': (
            CurrentLocationErrorCode.permissionDenied,
            localized.searchLocationUnavailable,
          ),
          'locationDisabled': (
            CurrentLocationErrorCode.locationDisabled,
            localized.searchLocationDisabled,
          ),
          'locationUnavailable': (
            CurrentLocationErrorCode.locationUnavailable,
            localized.searchLocationCheckFailed,
          ),
          'unknownCode': (
            CurrentLocationErrorCode.unknown,
            localized.searchLocationCheckFailed,
          ),
        };
        final provider = MethodChannelCurrentLocationProvider(
          channel: channel,
          l10nResolver: () async => localized,
        );

        for (final entry in expectedByCode.entries) {
          final (expectedCode, expectedMessage) = entry.value;
          messenger.setMockMethodCallHandler(channel, (call) async {
            throw PlatformException(code: entry.key);
          });
          await expectLater(
            provider.currentLocation(),
            throwsA(
              isA<CurrentLocationException>()
                  .having((error) => error.code, 'code', expectedCode)
                  .having((error) => error.message, 'message', expectedMessage),
            ),
          );
          expect(expectedMessage, isNot(ko.searchLocationDisabled));
          expect(expectedMessage, isNot(ko.searchLocationUnavailable));
          expect(expectedMessage, isNot(ko.searchLocationCheckFailed));
        }

        messenger.setMockMethodCallHandler(
          channel,
          (call) async => <String, Object?>{},
        );
        await expectLater(
          provider.currentLocation(),
          throwsA(
            isA<CurrentLocationException>()
                .having(
                  (error) => error.code,
                  'code',
                  CurrentLocationErrorCode.locationUnavailable,
                )
                .having(
                  (error) => error.message,
                  'message',
                  localized.searchLocationCheckFailed,
                ),
          ),
        );
      },
    );
  }

  test('현재 위치 제공자는 호출 시점마다 현재 앱 로케일을 다시 해석한다', () async {
    TestWidgetsFlutterBinding.ensureInitialized();
    const channel = MethodChannel('test/current-location-locale-switch');
    final messenger =
        TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger;
    messenger.setMockMethodCallHandler(channel, (call) async {
      throw PlatformException(code: 'locationDisabled');
    });
    addTearDown(() => messenger.setMockMethodCallHandler(channel, null));
    var locale = const Locale('en');
    final provider = MethodChannelCurrentLocationProvider(
      channel: channel,
      l10nResolver: () async => lookupAppLocalizations(locale),
    );

    await expectLater(
      provider.currentLocation(),
      throwsA(
        isA<CurrentLocationException>().having(
          (error) => error.message,
          'message',
          lookupAppLocalizations(const Locale('en')).searchLocationDisabled,
        ),
      ),
    );

    locale = const Locale('ja');
    await expectLater(
      provider.currentLocation(),
      throwsA(
        isA<CurrentLocationException>().having(
          (error) => error.message,
          'message',
          lookupAppLocalizations(const Locale('ja')).searchLocationDisabled,
        ),
      ),
    );
  });

  test('앱 의존성의 기본 현재 위치 제공자는 저장된 앱 언어로 오류를 만든다', () async {
    TestWidgetsFlutterBinding.ensureInitialized();
    final catalogDatabase = CatalogDatabase.memory();
    final userDatabase = UserDatabase.memory();
    addTearDown(catalogDatabase.close);
    addTearDown(userDatabase.close);
    await DriftAppLocalePreferenceStore(
      userDatabase: userDatabase,
    ).writeMode(AppLocaleMode.english);
    const channel = MethodChannel('com.easysubway.easysubway_mobile/location');
    final messenger =
        TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger;
    messenger.setMockMethodCallHandler(channel, (call) async {
      throw PlatformException(code: 'locationDisabled');
    });
    addTearDown(() => messenger.setMockMethodCallHandler(channel, null));
    final dependencies = AppDependencies.resolve(
      catalogDatabase: catalogDatabase,
      userDatabase: userDatabase,
      apiBaseUri: () => null,
      enablePushNotifications: false,
    );
    addTearDown(() => dependencies.close(force: true));

    await expectLater(
      dependencies.locationProvider.currentLocation(),
      throwsA(
        isA<CurrentLocationException>().having(
          (error) => error.message,
          'message',
          lookupAppLocalizations(const Locale('en')).searchLocationDisabled,
        ),
      ),
    );
  });

  test('현재 위치 제공자는 기본 로케일 해석 시 시스템 언어 오류 문구를 쓴다', () async {
    final binding = TestWidgetsFlutterBinding.ensureInitialized();
    binding.platformDispatcher.localesTestValue = const [Locale('ja')];
    addTearDown(binding.platformDispatcher.clearLocalesTestValue);
    const channel = MethodChannel('test/current-location-system-locale');
    final messenger =
        TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger;
    messenger.setMockMethodCallHandler(channel, (call) async {
      throw PlatformException(code: 'locationDisabled');
    });
    addTearDown(() => messenger.setMockMethodCallHandler(channel, null));
    final provider = MethodChannelCurrentLocationProvider(channel: channel);

    await expectLater(
      provider.currentLocation(),
      throwsA(
        isA<CurrentLocationException>().having(
          (error) => error.message,
          'message',
          lookupAppLocalizations(const Locale('ja')).searchLocationDisabled,
        ),
      ),
    );
  });

  test('현재 위치 제공자는 예상 밖 응답 오류를 보고하고 현재 로케일 문구로 실패한다', () async {
    TestWidgetsFlutterBinding.ensureInitialized();
    const channel = MethodChannel('test/current-location-unexpected-error');
    final messenger =
        TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger;
    messenger.setMockMethodCallHandler(channel, (call) async {
      return {
        'latitude': 37.3028,
        'longitude': 126.8665,
        'measuredAtMillis': double.infinity,
      };
    });
    addTearDown(() => messenger.setMockMethodCallHandler(channel, null));
    final localized = lookupAppLocalizations(const Locale('en'));
    final provider = MethodChannelCurrentLocationProvider(
      channel: channel,
      l10nResolver: () async => localized,
    );
    final reported = <FlutterErrorDetails>[];

    await runWithMobileErrorReporter(reported.add, () async {
      await expectLater(
        provider.currentLocation(),
        throwsA(
          isA<CurrentLocationException>().having(
            (error) => error.message,
            'message',
            localized.searchLocationCheckFailed,
          ),
        ),
      );
    });

    expect(reported, hasLength(1));
  });

  test('현재 위치 제공자는 위치 설정 열기를 네이티브 채널에 요청한다', () async {
    TestWidgetsFlutterBinding.ensureInitialized();
    const channel = MethodChannel('test/current-location-settings');
    final messenger =
        TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger;
    final requestedMethods = <String>[];
    messenger.setMockMethodCallHandler(channel, (call) async {
      requestedMethods.add(call.method);
      return true;
    });
    addTearDown(() => messenger.setMockMethodCallHandler(channel, null));

    final provider = MethodChannelCurrentLocationProvider(channel: channel);

    expect(await provider.openLocationSettings(), isTrue);
    expect(requestedMethods, ['openLocationSettings']);
  });
}
