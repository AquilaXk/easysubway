import 'package:flutter/widgets.dart';

import '../database/user/user_database.dart';
import 'app_locale_preference.dart';
import 'app_localization_foundation.dart';
import 'drift_app_locale_preference_store.dart';
import 'l10n.dart';

/// 저장된 앱 언어 선택과 시스템 로케일로 현재 표시 언어를 해석한다.
Future<AppLocalizations> resolveAppL10nForUserDatabase(
  UserDatabase userDatabase,
) async {
  var mode = AppLocaleMode.system;
  try {
    mode = await DriftAppLocalePreferenceStore(
      userDatabase: userDatabase,
    ).readMode();
  } on Object {
    mode = AppLocaleMode.system;
  }
  final locale =
      mode.explicitLocale?.locale ??
      AppLocalePolicy.resolveSystemLocales(
        WidgetsBinding.instance.platformDispatcher.locales,
      ).locale;
  return lookupAppLocalizations(locale);
}
