import 'dart:convert';

import 'package:easysubway_mobile/core/database/user/user_database.dart'
    as user_db;
import 'package:easysubway_mobile/features/preferences/data/drift_notification_settings_repository.dart';
import 'package:easysubway_mobile/features/search_history/data/drift_search_history_repository.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  test('로컬 알림 설정은 user DB app_preferences에 저장되고 운행 알림 기본값은 false다', () async {
    final userDatabase = user_db.UserDatabase.memory();
    addTearDown(userDatabase.close);
    final repository = DriftNotificationSettingsRepository(
      userDatabase: userDatabase,
    );

    final defaultSettings = await repository.getNotificationSettings();
    expect(defaultSettings.userId, 'local-user');
    expect(defaultSettings.serviceDisruptionAlerts, isFalse);

    final savedSettings = await repository.saveNotificationSettings(
      defaultSettings.copyWith(
        favoriteStationFacilityAlerts: true,
        favoriteRouteFacilityAlerts: true,
        serviceDisruptionAlerts: true,
      ),
    );

    expect(savedSettings.favoriteStationFacilityAlerts, isTrue);
    expect(savedSettings.serviceDisruptionAlerts, isTrue);
    final reloaded = await repository.getNotificationSettings();
    expect(reloaded.favoriteRouteFacilityAlerts, isTrue);
    expect(reloaded.serviceDisruptionAlerts, isTrue);
  });

  test(
    '기존 app_preferences JSON에 serviceDisruptionAlerts가 없어도 안전하게 복원한다',
    () async {
      final userDatabase = user_db.UserDatabase.memory();
      addTearDown(userDatabase.close);
      await userDatabase
          .into(userDatabase.appPreferences)
          .insert(
            user_db.AppPreferencesCompanion.insert(
              key: 'notification_settings',
              value: jsonEncode({
                'userId': 'local-user',
                'favoriteStationFacilityAlerts': true,
                'favoriteRouteFacilityAlerts': false,
                'reportStatusAlerts': false,
                'dataQualityAlerts': true,
                'updatedAt': '2026-06-19T09:00:00.000Z',
              }),
              updatedAt: DateTime.utc(2026, 6, 19, 9),
            ),
          );
      final repository = DriftNotificationSettingsRepository(
        userDatabase: userDatabase,
      );

      final migrated = await repository.getNotificationSettings();
      expect(migrated.favoriteStationFacilityAlerts, isTrue);
      expect(migrated.dataQualityAlerts, isTrue);
      expect(migrated.serviceDisruptionAlerts, isFalse);
    },
  );

  test('최근 검색은 중복 검색어를 최신순으로 보관하고 최대 개수를 지킨다', () async {
    final userDatabase = user_db.UserDatabase.memory();
    addTearDown(userDatabase.close);
    final repository = DriftSearchHistoryRepository(
      userDatabase: userDatabase,
      maxEntries: 2,
    );

    await repository.recordSearch(' 상록수 ', region: '수도권');
    await repository.recordSearch('사당', region: '수도권');
    await repository.recordSearch('상록수', region: '수도권');

    expect(await repository.listRecentQueries(), ['상록수', '사당']);
  });

  test(
    'app_preferences에 손상되거나 불완전한 notification_settings JSON이 있어도 기본값으로 복구한다',
    () async {
      final userDatabase = user_db.UserDatabase.memory();
      addTearDown(userDatabase.close);
      final repository = DriftNotificationSettingsRepository(
        userDatabase: userDatabase,
      );

      for (final rawValue in const [
        '{not-json',
        '[]',
        '{"userId":"local-user"}',
      ]) {
        await userDatabase
            .into(userDatabase.appPreferences)
            .insertOnConflictUpdate(
              user_db.AppPreferencesCompanion.insert(
                key: 'notification_settings',
                value: rawValue,
                updatedAt: DateTime.utc(2026, 6, 19, 9),
              ),
            );

        final loaded = await repository.getNotificationSettings();
        expect(loaded.userId, 'local-user');
        expect(loaded.favoriteStationFacilityAlerts, isFalse);
        expect(loaded.favoriteRouteFacilityAlerts, isFalse);
        expect(loaded.reportStatusAlerts, isFalse);
        expect(loaded.dataQualityAlerts, isFalse);
        expect(loaded.serviceDisruptionAlerts, isFalse);
      }
    },
  );
}
