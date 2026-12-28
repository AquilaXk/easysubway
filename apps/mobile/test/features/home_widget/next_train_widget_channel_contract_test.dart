// home_widget(0.10.0) · workmanager_platform_interface(0.10.5) 채널 와이어 계약 회귀 테스트.
//
// 플러그인 업그레이드 시 메서드명·인자 키·EventChannel·Pigeon 인코딩이 어긋나면
// 호스트 단위 테스트가 가짜 콜백만으로는 놓치므로 실제 플러그인 호출 경로를 목 채널로 검증한다.
import 'package:easysubway_mobile/features/home_widget/next_train_widget_runtime.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:home_widget/home_widget.dart';
import 'package:workmanager_android/workmanager_android.dart';
import 'package:workmanager_platform_interface/workmanager_platform_interface.dart';

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  const homeWidgetMethodChannel = MethodChannel('home_widget');
  const homeWidgetEventChannel = MethodChannel('home_widget/updates');
  const standardCodec = StandardMethodCodec();

  group('home_widget MethodChannel & EventChannel wire contract', () {
    test(
      'saveWidgetData·getWidgetData·updateWidget는 String 키/값과 qualifiedAndroidName 규격을 지킨다',
      () async {
        final messenger =
            TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger;
        final calls = <MethodCall>[];
        final backing = <String, Object?>{
          'widget_5_station_id': 'station-sadang',
        };

        messenger.setMockMethodCallHandler(homeWidgetMethodChannel, (
          call,
        ) async {
          calls.add(call);
          final args = call.arguments as Map<Object?, Object?>?;
          switch (call.method) {
            case 'saveWidgetData':
              backing[args!['id']! as String] = args['data'];
              return true;
            case 'getWidgetData':
              return backing[args!['id']! as String] ?? args['defaultValue'];
            case 'updateWidget':
              return true;
            default:
              return null;
          }
        });
        addTearDown(
          () =>
              messenger.setMockMethodCallHandler(homeWidgetMethodChannel, null),
        );

        expect(
          await HomeWidget.getWidgetData<String>('widget_5_station_id'),
          'station-sadang',
        );
        expect(
          await HomeWidget.saveWidgetData<String>(
            'widget_5_status',
            'available',
          ),
          isTrue,
        );
        await HomeWidget.updateWidget(
          qualifiedAndroidName: nextTrainWidgetProviderName,
        );

        expect(calls.map((c) => c.method).toList(), [
          'getWidgetData',
          'saveWidgetData',
          'updateWidget',
        ]);
        expect(calls[1].arguments, {
          'id': 'widget_5_status',
          'data': 'available',
        });
        expect(
          (calls[2].arguments as Map<Object?, Object?>)['qualifiedAndroidName'],
          nextTrainWidgetProviderName,
        );
        expect(backing['widget_5_status'], 'available');
      },
    );

    test(
      'getInstalledWidgets는 HomeWidgetPlugin.kt shortClassName 포맷을 역직렬화한다',
      () async {
        final messenger =
            TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger;
        messenger.setMockMethodCallHandler(homeWidgetMethodChannel, (
          call,
        ) async {
          expect(call.method, 'getInstalledWidgets');
          return <Map<String, Object?>>[
            {
              'widgetId': 12,
              'androidClassName': '.NextTrainWidgetProvider',
              'label': 'EasySubway',
            },
            {
              'widgetId': 99,
              'androidClassName': '.OtherProvider',
              'label': 'Other',
            },
          ];
        });
        addTearDown(
          () =>
              messenger.setMockMethodCallHandler(homeWidgetMethodChannel, null),
        );

        final widgets = await HomeWidget.getInstalledWidgets();
        final matchedIds = widgets
            .where(
              (widget) =>
                  widget.androidClassName?.endsWith(
                    'NextTrainWidgetProvider',
                  ) ??
                  false,
            )
            .map((widget) => widget.androidWidgetId)
            .whereType<int>()
            .toList(growable: false);

        expect(matchedIds, [12]);
      },
    );

    test(
      'initiallyLaunchedFromHomeWidget·Configure·finishHomeWidgetConfigure 채널명을 유지한다',
      () async {
        final messenger =
            TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger;
        final methods = <String>[];
        messenger.setMockMethodCallHandler(homeWidgetMethodChannel, (
          call,
        ) async {
          methods.add(call.method);
          return switch (call.method) {
            'initiallyLaunchedFromHomeWidget' =>
              'easysubway://station/detail?stationId=station-sadang&lineId=seoul-4',
            'initiallyLaunchedFromHomeWidgetConfigure' => '17',
            'finishHomeWidgetConfigure' => null,
            _ => null,
          };
        });
        addTearDown(
          () =>
              messenger.setMockMethodCallHandler(homeWidgetMethodChannel, null),
        );

        final initialUri = await HomeWidget.initiallyLaunchedFromHomeWidget();
        final configId =
            await HomeWidget.initiallyLaunchedFromHomeWidgetConfigure();
        await HomeWidget.finishHomeWidgetConfigure();

        expect(
          initialUri.toString(),
          'easysubway://station/detail?stationId=station-sadang&lineId=seoul-4',
        );
        expect(configId, '17');
        expect(methods, [
          'initiallyLaunchedFromHomeWidget',
          'initiallyLaunchedFromHomeWidgetConfigure',
          'finishHomeWidgetConfigure',
        ]);
      },
    );

    test(
      'widgetClicked EventChannel은 유효 URI·null·비문자열 페이로드를 안전하게 변환한다',
      () async {
        final messenger =
            TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger;
        messenger.setMockMethodCallHandler(homeWidgetEventChannel, (
          call,
        ) async {
          return null;
        });
        addTearDown(
          () =>
              messenger.setMockMethodCallHandler(homeWidgetEventChannel, null),
        );

        final received = <Uri?>[];
        final sub = HomeWidget.widgetClicked.listen(received.add);
        addTearDown(sub.cancel);

        for (final payload in <Object?>[
          'easysubway://journey?origin=station-a&dest=station-b',
          null,
          true,
          ':::bad uri:::',
        ]) {
          await messenger.handlePlatformMessage(
            homeWidgetEventChannel.name,
            standardCodec.encodeSuccessEnvelope(payload),
            (_) {},
          );
        }
        await pumpEventQueue();

        expect(received, hasLength(4));
        expect(
          received[0].toString(),
          'easysubway://journey?origin=station-a&dest=station-b',
        );
        expect(received[1], isNull);
        expect(received[2], Uri());
        expect(received[3], Uri());
      },
    );
  });

  group('WorkmanagerHostApi Pigeon wire contract', () {
    test('registerPeriodicTask와 cancelByUniqueName은 정확한 채널명·제약을 전송한다', () async {
      final messenger =
          TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger;
      const registerChannel =
          'dev.flutter.pigeon.workmanager_platform_interface.WorkmanagerHostApi.registerPeriodicTask';
      const cancelChannel =
          'dev.flutter.pigeon.workmanager_platform_interface.WorkmanagerHostApi.cancelByUniqueName';
      PeriodicTaskRequest? capturedRequest;
      String? cancelledUniqueName;

      messenger.setMockMessageHandler(registerChannel, (
        ByteData? message,
      ) async {
        final decoded =
            WorkmanagerHostApi.pigeonChannelCodec.decodeMessage(message)!
                as List<Object?>;
        capturedRequest = decoded.single as PeriodicTaskRequest;
        return WorkmanagerHostApi.pigeonChannelCodec.encodeMessage(<Object?>[
          null,
        ]);
      });
      messenger.setMockMessageHandler(cancelChannel, (ByteData? message) async {
        final decoded =
            WorkmanagerHostApi.pigeonChannelCodec.decodeMessage(message)!
                as List<Object?>;
        cancelledUniqueName = decoded.single as String;
        return WorkmanagerHostApi.pigeonChannelCodec.encodeMessage(<Object?>[
          null,
        ]);
      });
      addTearDown(() {
        messenger.setMockMessageHandler(registerChannel, null);
        messenger.setMockMessageHandler(cancelChannel, null);
      });

      final plugin = WorkmanagerAndroid();
      await plugin.registerPeriodicTask(
        nextTrainWidgetRefreshUniqueName,
        nextTrainWidgetRefreshTask,
        frequency: const Duration(minutes: 30),
        existingWorkPolicy: ExistingPeriodicWorkPolicy.update,
        constraints: Constraints(networkType: NetworkType.notRequired),
      );
      await plugin.cancelByUniqueName(nextTrainWidgetRefreshUniqueName);

      expect(capturedRequest, isNotNull);
      expect(capturedRequest!.uniqueName, nextTrainWidgetRefreshUniqueName);
      expect(capturedRequest!.taskName, nextTrainWidgetRefreshTask);
      expect(capturedRequest!.frequencySeconds, 1800);
      expect(
        capturedRequest!.existingWorkPolicy,
        ExistingPeriodicWorkPolicy.update,
      );
      expect(
        capturedRequest!.constraints?.networkType,
        NetworkType.notRequired,
      );
      expect(cancelledUniqueName, nextTrainWidgetRefreshUniqueName);
    });
  });
}
