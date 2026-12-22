import 'package:drift/drift.dart';

import '../../../core/database/user/user_database.dart' as user_db;
import '../../../core/l10n/app_locale_preference.dart';

const appLocalePreferenceKey = 'app.locale.mode';

/// 언어 선택 모드를 user DB의 `app_preferences`에 key/value로 보관한다.
class DriftAppLocalePreferenceStore implements AppLocalePreferenceStore {
  DriftAppLocalePreferenceStore({required this.userDatabase});

  final user_db.UserDatabase userDatabase;

  @override
  Future<AppLocaleMode> readMode() async {
    final row = await userDatabase
        .customSelect(
          'SELECT value FROM app_preferences WHERE key = ?',
          variables: [Variable.withString(appLocalePreferenceKey)],
          readsFrom: {userDatabase.appPreferences},
        )
        .getSingleOrNull();
    return AppLocaleMode.fromStorageValue(row?.read<String>('value'));
  }

  @override
  Future<void> writeMode(AppLocaleMode mode) async {
    await userDatabase
        .into(userDatabase.appPreferences)
        .insertOnConflictUpdate(
          user_db.AppPreferencesCompanion.insert(
            key: appLocalePreferenceKey,
            value: mode.storageValue,
            updatedAt: DateTime.now().toUtc(),
          ),
        );
  }
}
