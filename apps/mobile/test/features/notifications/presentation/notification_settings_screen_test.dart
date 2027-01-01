import 'dart:async';

import 'package:easysubway_mobile/accessible_design.dart';
import 'package:easysubway_mobile/app/app_dependencies.dart';
import 'package:easysubway_mobile/core/database/catalog/catalog_database.dart';
import 'package:easysubway_mobile/core/ui/word_joiner_text.dart';
import 'package:easysubway_mobile/core/database/user/user_database.dart'
    as user_db;
import 'package:easysubway_mobile/features/mobility_profile/mobility_profile_policy.dart';
import 'package:easysubway_mobile/features/notifications/notification_settings.dart';
import 'package:easysubway_mobile/features/onboarding/onboarding_preferences.dart';
import 'package:easysubway_mobile/features/preferences/data/drift_notification_settings_repository.dart';
import 'package:easysubway_mobile/features/settings/presentation/app_settings_screen.dart';
import 'package:easysubway_mobile/mobile_error_reporter.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

class _InMemoryNotificationSettingsRepository
    implements NotificationSettingsRepository {
  NotificationSettings settings = const NotificationSettings(
    userId: 'test-user',
    favoriteStationFacilityAlerts: true,
    favoriteRouteFacilityAlerts: false,
    reportStatusAlerts: true,
    dataQualityAlerts: false,
    updatedAt: '2026-09-24T00:00:00',
  );
  final List<NotificationSettings> savedHistory = [];
  Object? nextLoadError;

  @override
  Future<NotificationSettings> getNotificationSettings() async {
    final error = nextLoadError;
    if (error != null) {
      nextLoadError = null;
      throw error;
    }
    return settings;
  }

  @override
  Future<NotificationSettings> saveNotificationSettings(
    NotificationSettings next,
  ) async {
    savedHistory.add(next);
    settings = next.copyWith(updatedAt: '2026-09-24T00:01:00');
    return settings;
  }
}

Widget _wrap(Widget child) {
  return MaterialApp(
    theme: ThemeData(
      useMaterial3: true,
      colorScheme: ColorScheme.fromSeed(
        seedColor: EasySubwayAccessibleColors.primary,
      ),
    ),
    home: child,
  );
}

void main() {
  testWidgets('알림 설정 화면은 상용 표준 구조(마스터 토글, 2개 그룹, 소제목)를 올바르게 렌더한다', (
    tester,
  ) async {
    final semanticsHandle = tester.ensureSemantics();
    final repository = _InMemoryNotificationSettingsRepository();

    try {
      await tester.pumpWidget(
        _wrap(NotificationSettingsScreen(repository: repository)),
      );
      await tester.pumpAndSettle();

      // 마스터 토글 (설명조 부제 없음)
      expect(find.text('푸시 알림 받기'), findsOneWidget);
      expect(find.text('앱의 주요 상태 및 소식 알림'), findsNothing);
      expect(
        find.byKey(const Key('notificationSwitch-masterPushAlerts')),
        findsOneWidget,
      );

      // 섹션 1: 이용 및 시설 알림
      expect(find.text('이용 및 시설 알림'), findsOneWidget);
      expect(find.text('운행 알림'), findsOneWidget);
      expect(
        find.text(keepWordsWhole('즐겨찾는 역·노선의 운행 중단·지연·시위')),
        findsOneWidget,
      );
      expect(
        find.byKey(const Key('notificationSwitch-serviceDisruptionAlerts')),
        findsOneWidget,
      );
      expect(find.text('역 시설 알림'), findsOneWidget);
      expect(
        find.text(keepWordsWhole('즐겨찾는 역의 승강기·리프트 고장·점검')),
        findsOneWidget,
      );
      expect(
        find.byKey(
          const Key('notificationSwitch-favoriteStationFacilityAlerts'),
        ),
        findsOneWidget,
      );
      expect(find.text('경로 시설 알림'), findsOneWidget);
      expect(
        find.text(keepWordsWhole('저장한 경로의 환승 편의시설 운행 상태')),
        findsOneWidget,
      );
      expect(
        find.byKey(const Key('notificationSwitch-favoriteRouteFacilityAlerts')),
        findsOneWidget,
      );

      // 섹션 2: 공지 및 서비스 안내
      expect(find.text('공지 및 서비스 안내'), findsOneWidget);
      expect(find.text('제보 진행 알림'), findsNothing);
      expect(find.text('내가 등록한 시설 제보의 검토 및 처리 결과'), findsNothing);
      expect(
        find.byKey(const Key('notificationSwitch-reportStatusAlerts')),
        findsNothing,
      );
      expect(find.text('최신 안내 알림'), findsOneWidget);
      expect(find.text('서비스 점검 및 지하철 운행 공지'), findsOneWidget);
      expect(
        find.byKey(const Key('notificationSwitch-dataQualityAlerts')),
        findsOneWidget,
      );

      // 자동 저장 설명 푸터·문구 없음
      expect(
        find.byKey(const Key('notificationSettingsSaveButton')),
        findsNothing,
      );
      expect(find.textContaining('자동으로 저장'), findsNothing);

      // 시맨틱 레이블 호환성 확인
      expect(find.bySemanticsLabel('푸시 알림 받기 켜짐'), findsOneWidget);
      expect(find.bySemanticsLabel('운행 알림 꺼짐'), findsOneWidget);
      expect(find.bySemanticsLabel('역 시설 알림 켜짐'), findsOneWidget);
      expect(find.bySemanticsLabel('경로 시설 알림 꺼짐'), findsOneWidget);
      expect(find.bySemanticsLabel('제보 진행 알림 켜짐'), findsNothing);
      expect(find.bySemanticsLabel('최신 안내 알림 꺼짐'), findsOneWidget);

      await expectLater(tester, meetsGuideline(androidTapTargetGuideline));
      await expectLater(tester, meetsGuideline(iOSTapTargetGuideline));
      await expectLater(tester, meetsGuideline(labeledTapTargetGuideline));
    } finally {
      semanticsHandle.dispose();
    }
  });

  testWidgets('마스터 토글을 끄면 하위 항목이 비활성화되며 저장 시 전체 해제 반영된다', (tester) async {
    final repository = _InMemoryNotificationSettingsRepository();

    await tester.pumpWidget(
      _wrap(NotificationSettingsScreen(repository: repository)),
    );
    await tester.pumpAndSettle();

    // 마스터 토글 끄기
    await tester.tap(
      find.byKey(const Key('notificationSwitch-masterPushAlerts')),
    );
    await tester.pumpAndSettle();

    expect(find.bySemanticsLabel('푸시 알림 받기 꺼짐'), findsOneWidget);

    // 하위 스위치들이 비활성화(disabled)되었는지 확인
    final serviceSwitch = tester.widget<Switch>(
      find.descendant(
        of: find.byKey(const Key('notificationSwitch-serviceDisruptionAlerts')),
        matching: find.byType(Switch),
      ),
    );
    expect(serviceSwitch.onChanged, isNull);

    final stationSwitch = tester.widget<Switch>(
      find.descendant(
        of: find.byKey(
          const Key('notificationSwitch-favoriteStationFacilityAlerts'),
        ),
        matching: find.byType(Switch),
      ),
    );
    expect(stationSwitch.onChanged, isNull);

    final routeSwitch = tester.widget<Switch>(
      find.descendant(
        of: find.byKey(
          const Key('notificationSwitch-favoriteRouteFacilityAlerts'),
        ),
        matching: find.byType(Switch),
      ),
    );
    expect(routeSwitch.onChanged, isNull);

    // 디바운스 후 자동 저장 반영
    await tester.pump(const Duration(milliseconds: 350));
    await tester.pumpAndSettle();

    expect(repository.savedHistory, isNotEmpty);
    expect(repository.savedHistory.last.serviceDisruptionAlerts, isFalse);
    expect(repository.savedHistory.last.favoriteStationFacilityAlerts, isFalse);
    expect(repository.savedHistory.last.favoriteRouteFacilityAlerts, isFalse);
    expect(repository.savedHistory.last.reportStatusAlerts, isTrue);
    expect(repository.savedHistory.last.dataQualityAlerts, isFalse);
    expect(find.textContaining('자동으로 저장'), findsNothing);

    // 마스터 토글을 다시 켜면 활성화 복원
    await tester.tap(
      find.byKey(const Key('notificationSwitch-masterPushAlerts')),
    );
    await tester.pumpAndSettle();

    expect(find.bySemanticsLabel('푸시 알림 받기 켜짐'), findsOneWidget);
    final restoredStationSwitch = tester.widget<Switch>(
      find.descendant(
        of: find.byKey(
          const Key('notificationSwitch-favoriteStationFacilityAlerts'),
        ),
        matching: find.byType(Switch),
      ),
    );
    expect(restoredStationSwitch.onChanged, isNotNull);
  });

  testWidgets('초기 조회 실패(도메인 예외·일반 예외) 시 오류 화면과 다시 시도가 동작한다', (tester) async {
    final semantics = tester.ensureSemantics();
    final reported = <FlutterErrorDetails>[];
    await runWithMobileErrorReporter(reported.add, () async {
      final repository = _InMemoryNotificationSettingsRepository()
        ..nextLoadError = const NotificationSettingsException(
          '일시적으로 불러오지 못했어요.',
        );

      await tester.pumpWidget(
        _wrap(NotificationSettingsScreen(repository: repository)),
      );
      await tester.pumpAndSettle();

      expect(find.text('일시적으로 불러오지 못했어요.'), findsOneWidget);
      expect(find.bySemanticsLabel('일시적으로 불러오지 못했어요.'), findsOneWidget);
      expect(
        find.byKey(const Key('notificationSettingsRetryButton')),
        findsOneWidget,
      );

      // 두 번째 시도는 일반 예외로 실패해 기본 오류 문구로 폴백한다.
      repository.nextLoadError = StateError('unexpected load error');
      await tester.tap(
        find.byKey(const Key('notificationSettingsRetryButton')),
      );
      await tester.pumpAndSettle();

      expect(find.text('알림 설정을 불러오지 못했어요.'), findsOneWidget);
      expect(reported, hasLength(1));

      // 세 번째 시도는 정상 복구된다.
      await tester.tap(
        find.byKey(const Key('notificationSettingsRetryButton')),
      );
      await tester.pumpAndSettle();

      expect(
        find.byKey(const Key('notificationSwitch-masterPushAlerts')),
        findsOneWidget,
      );
    });
    semantics.dispose();
  });

  testWidgets('개별 스위치 변경 시 300ms 디바운스 후 자동 저장된다', (tester) async {
    final repository = _InMemoryNotificationSettingsRepository();

    await tester.pumpWidget(
      _wrap(NotificationSettingsScreen(repository: repository)),
    );
    await tester.pumpAndSettle();

    await tester.tap(
      find.byKey(const Key('notificationSwitch-favoriteStationFacilityAlerts')),
    );
    await tester.pump();
    expect(repository.savedHistory, isEmpty);

    await tester.pump(const Duration(milliseconds: 350));
    await tester.pumpAndSettle();

    expect(repository.savedHistory, hasLength(1));
    expect(
      repository.savedHistory.single.favoriteStationFacilityAlerts,
      isFalse,
    );
  });

  testWidgets('알림 권한 대화상자 취소·예외·언마운트 중 예외를 안전하게 처리한다', (tester) async {
    final reported = <FlutterErrorDetails>[];
    await runWithMobileErrorReporter(reported.add, () async {
      final repository = _InMemoryNotificationSettingsRepository();
      var requestCalls = 0;
      Completer<NotificationPermissionStatus>? pendingRequest;
      final provider = _ScriptedNotificationPermissionProvider(
        onRequest: () {
          requestCalls++;
          if (requestCalls == 1) {
            return Future<NotificationPermissionStatus>.value(
              NotificationPermissionStatus.granted,
            );
          }
          if (requestCalls == 2) {
            return Future<NotificationPermissionStatus>.value(
              NotificationPermissionStatus.denied,
            );
          }
          if (requestCalls == 3) {
            return Future<NotificationPermissionStatus>.error(
              const NotificationSettingsException('권한을 확인하지 못했어요.'),
            );
          }
          if (requestCalls == 4) {
            return Future<NotificationPermissionStatus>.error(
              StateError('permission channel crashed'),
            );
          }
          pendingRequest = Completer<NotificationPermissionStatus>();
          return pendingRequest!.future;
        },
      );

      await tester.pumpWidget(
        _wrap(
          NotificationSettingsScreen(
            repository: repository,
            notificationPermissionProvider: provider,
          ),
        ),
      );
      await tester.pumpAndSettle();

      // '나중에'를 누르면 권한 요청을 호출하지 않는다.
      await tester.tap(find.byKey(const Key('notificationPermissionButton')));
      await tester.pumpAndSettle();
      await tester.tap(find.text('나중에'));
      await tester.pumpAndSettle();
      expect(requestCalls, 0);

      // 허용·거부·도메인 예외·일반 예외 응답에 따라 상태 메시지를 갱신한다.
      await tester.tap(find.byKey(const Key('notificationPermissionButton')));
      await tester.pumpAndSettle();
      await tester.tap(find.text('켜기'));
      await tester.pumpAndSettle();
      expect(find.text('알림이 켜졌어요.'), findsOneWidget);

      await tester.tap(find.byKey(const Key('notificationPermissionButton')));
      await tester.pumpAndSettle();
      await tester.tap(find.text('켜기'));
      await tester.pumpAndSettle();
      expect(find.text('휴대전화 설정에서 알림을 허용해 주세요.'), findsOneWidget);

      await tester.tap(find.byKey(const Key('notificationPermissionButton')));
      await tester.pumpAndSettle();
      await tester.tap(find.text('켜기'));
      await tester.pumpAndSettle();
      expect(find.text('권한을 확인하지 못했어요.'), findsOneWidget);

      await tester.tap(find.byKey(const Key('notificationPermissionButton')));
      await tester.pumpAndSettle();
      await tester.tap(find.text('켜기'));
      await tester.pumpAndSettle();
      expect(requestCalls, 4);
      expect(find.text('알림을 켤 수 있는지 확인하지 못했어요.'), findsOneWidget);
      expect(
        find.byKey(const Key('notificationRegistrationFailureNextAction')),
        findsOneWidget,
      );

      // 요청 진행 중 화면이 언마운트된 뒤 예외가 도착해도 안전하게 종료한다.
      await tester.tap(find.byKey(const Key('notificationPermissionButton')));
      await tester.pumpAndSettle();
      await tester.tap(find.text('켜기'));
      await tester.pump();
      expect(requestCalls, 5);

      await tester.pumpWidget(const MaterialApp(home: SizedBox.shrink()));
      pendingRequest!.completeError(StateError('unmounted failure'));
      await tester.pump();
      expect(reported, hasLength(2));
      expect(tester.takeException(), isNull);
    });
  });

  testWidgets(
    '운영 기본 빌드 구성(enablePushNotifications=false)은 로컬 운행 알림 설정 진입을 열고 원격 푸시 토글은 숨긴다',
    (tester) async {
      final catalogDatabase = CatalogDatabase.memory();
      final userDatabase = user_db.UserDatabase.memory();
      addTearDown(() async {
        await catalogDatabase.close();
        await userDatabase.close();
      });
      await catalogDatabase.seedBaselineIfEmpty();

      final dependencies = AppDependencies.resolve(
        catalogDatabase: catalogDatabase,
        userDatabase: userDatabase,
        apiBaseUri: () => null,
        enablePushNotifications: false,
      );
      addTearDown(() => dependencies.close(force: true));

      expect(
        dependencies.notificationRepository,
        isA<LocalOnlyNotificationSettingsRepository>(),
      );
      expect(dependencies.serviceDisruptionAlertDispatcher, isNotNull);
      expect(dependencies.notificationPermissionProvider, isNotNull);

      await tester.pumpWidget(
        _wrap(
          AppSettingsScreen(
            currentPreset: MobilityPreset.standard,
            viewPreferences: const OnboardingViewPreferences.defaults(),
            notificationRepository: dependencies.notificationRepository,
            notificationPermissionProvider:
                dependencies.notificationPermissionProvider,
            onViewPreferencesChanged: (_) async {},
            onOpenMobilityProfile: () async => null,
            onOpenSupportAccess: () {},
            onOpenInquiry: () {},
            onOpenServiceInfo: () {},
            onOpenMyReports: () {},
          ),
        ),
      );
      await tester.pumpAndSettle();

      await tester.scrollUntilVisible(
        find.byKey(const Key('notificationSettingsButton')),
        160,
      );
      await tester.pumpAndSettle();

      expect(
        find.byKey(const Key('settingsSection-notification')),
        findsOneWidget,
      );
      expect(
        find.byKey(const Key('notificationSettingsButton')),
        findsOneWidget,
      );

      await tester.tap(find.byKey(const Key('notificationSettingsButton')));
      await tester.pumpAndSettle();

      expect(
        find.byKey(const Key('notificationSwitch-serviceDisruptionAlerts')),
        findsOneWidget,
      );
      expect(
        find.byKey(const Key('notificationPermissionButton')),
        findsOneWidget,
      );
      expect(
        find.byKey(const Key('notificationSettingsLocalOnlyNotice')),
        findsOneWidget,
      );
      expect(
        find.byKey(const Key('notificationSwitch-masterPushAlerts')),
        findsNothing,
      );
      expect(tester.takeException(), isNull);
    },
  );

  testWidgets('로컬 전용 알림 저장소는 원격 푸시 스위치를 숨기고 운행 알림 토글 저장·복원과 기기 알림 안내를 표시한다', (
    tester,
  ) async {
    final userDatabase = user_db.UserDatabase.memory();
    addTearDown(userDatabase.close);
    final localRepository = DriftNotificationSettingsRepository(
      userDatabase: userDatabase,
    );
    var permissionRequested = 0;

    await tester.pumpWidget(
      _wrap(
        NotificationSettingsScreen(
          repository: localRepository,
          notificationPermissionProvider:
              _ScriptedNotificationPermissionProvider(
                onRequest: () async {
                  permissionRequested += 1;
                  return NotificationPermissionStatus.granted;
                },
              ),
        ),
      ),
    );
    await tester.pumpAndSettle();

    expect(
      find.byKey(const Key('notificationSwitch-serviceDisruptionAlerts')),
      findsOneWidget,
    );
    expect(find.text('운행 알림'), findsOneWidget);
    expect(find.text(keepWordsWhole('즐겨찾는 역·노선의 운행 중단·지연·시위')), findsOneWidget);
    expect(find.bySemanticsLabel('운행 알림 꺼짐'), findsOneWidget);
    expect(
      find.byKey(const Key('notificationSettingsLocalOnlyNotice')),
      findsOneWidget,
    );
    expect(find.text('기기 알림만 사용해요'), findsOneWidget);
    expect(
      find.byKey(const Key('notificationSwitch-masterPushAlerts')),
      findsNothing,
    );
    expect(
      find.byKey(const Key('notificationSwitch-favoriteStationFacilityAlerts')),
      findsNothing,
    );
    expect(
      find.byKey(const Key('notificationSwitch-favoriteRouteFacilityAlerts')),
      findsNothing,
    );
    expect(
      find.byKey(const Key('notificationSwitch-dataQualityAlerts')),
      findsNothing,
    );
    expect(
      find.byKey(const Key('notificationPermissionButton')),
      findsOneWidget,
    );

    // 운행 알림 토글 켜기 -> 권한 확인 대화상자 -> 허용 -> 디바운스 후 저장
    await tester.tap(
      find.byKey(const Key('notificationSwitch-serviceDisruptionAlerts')),
    );
    await tester.pumpAndSettle();
    expect(find.text('알림 받기'), findsOneWidget);
    expect(permissionRequested, 0);
    await tester.tap(find.text('켜기'));
    await tester.pumpAndSettle();
    expect(permissionRequested, 1);
    expect(find.bySemanticsLabel('운행 알림 켜짐'), findsOneWidget);
    await tester.pump(const Duration(milliseconds: 350));
    await tester.pumpAndSettle();

    expect(
      (await localRepository.getNotificationSettings()).serviceDisruptionAlerts,
      isTrue,
    );

    // 화면 재생성 시 저장된 운행 알림 상태를 그대로 복원한다
    await tester.pumpWidget(
      _wrap(
        NotificationSettingsScreen(
          key: const ValueKey('reopened'),
          repository: localRepository,
          notificationPermissionProvider:
              _ScriptedNotificationPermissionProvider(
                onRequest: () async {
                  permissionRequested += 1;
                  return NotificationPermissionStatus.granted;
                },
              ),
        ),
      ),
    );
    await tester.pumpAndSettle();
    expect(find.bySemanticsLabel('운행 알림 켜짐'), findsOneWidget);

    await tester.tap(find.byKey(const Key('notificationPermissionButton')));
    await tester.pumpAndSettle();
    await tester.tap(find.byType(FilledButton));
    await tester.pumpAndSettle();

    expect(permissionRequested, 2);
    expect(tester.takeException(), isNull);
  });

  testWidgets('운행 알림 스위치를 켜다 권한을 거부하면 스위치를 끈 상태로 안내 문구를 보여 준다', (tester) async {
    final userDatabase = user_db.UserDatabase.memory();
    addTearDown(userDatabase.close);
    final localRepository = DriftNotificationSettingsRepository(
      userDatabase: userDatabase,
    );
    var permissionRequested = 0;

    await tester.pumpWidget(
      _wrap(
        NotificationSettingsScreen(
          repository: localRepository,
          notificationPermissionProvider:
              _ScriptedNotificationPermissionProvider(
                onRequest: () async {
                  permissionRequested += 1;
                  return NotificationPermissionStatus.denied;
                },
              ),
        ),
      ),
    );
    await tester.pumpAndSettle();

    await tester.tap(
      find.byKey(const Key('notificationSwitch-serviceDisruptionAlerts')),
    );
    await tester.pumpAndSettle();
    await tester.tap(find.text('켜기'));
    await tester.pumpAndSettle();

    expect(permissionRequested, 1);
    expect(find.bySemanticsLabel('운행 알림 꺼짐'), findsOneWidget);
    expect(find.text('휴대전화 설정에서 알림을 허용해 주세요.'), findsOneWidget);
    await tester.pump(const Duration(milliseconds: 350));
    await tester.pumpAndSettle();
    expect(
      (await localRepository.getNotificationSettings()).serviceDisruptionAlerts,
      isFalse,
    );
  });

  testWidgets('운행 알림 스위치를 끌 때는 알림 권한을 요청하지 않는다', (tester) async {
    final userDatabase = user_db.UserDatabase.memory();
    addTearDown(userDatabase.close);
    final localRepository = DriftNotificationSettingsRepository(
      userDatabase: userDatabase,
    );
    final initial = await localRepository.getNotificationSettings();
    await localRepository.saveNotificationSettings(
      initial.copyWith(serviceDisruptionAlerts: true),
    );
    var permissionRequested = 0;

    await tester.pumpWidget(
      _wrap(
        NotificationSettingsScreen(
          repository: localRepository,
          notificationPermissionProvider:
              _ScriptedNotificationPermissionProvider(
                onRequest: () async {
                  permissionRequested += 1;
                  return NotificationPermissionStatus.denied;
                },
              ),
        ),
      ),
    );
    await tester.pumpAndSettle();
    expect(find.bySemanticsLabel('운행 알림 켜짐'), findsOneWidget);

    await tester.tap(
      find.byKey(const Key('notificationSwitch-serviceDisruptionAlerts')),
    );
    await tester.pumpAndSettle();
    await tester.pump(const Duration(milliseconds: 350));
    await tester.pumpAndSettle();

    expect(permissionRequested, 0);
    expect(find.bySemanticsLabel('운행 알림 꺼짐'), findsOneWidget);
    expect(
      (await localRepository.getNotificationSettings()).serviceDisruptionAlerts,
      isFalse,
    );
  });
}

class _ScriptedNotificationPermissionProvider
    implements NotificationPermissionProvider {
  _ScriptedNotificationPermissionProvider({required this.onRequest});

  final Future<NotificationPermissionStatus> Function() onRequest;

  @override
  Future<NotificationPermissionStatus> notificationPermissionStatus() async {
    return NotificationPermissionStatus.denied;
  }

  @override
  Future<NotificationPermissionStatus> requestNotificationPermission() {
    return onRequest();
  }
}
