import 'package:flutter/widgets.dart';

export 'dart:ui' show Locale;

import '../../generated/l10n/app_localizations.dart';

export '../../generated/l10n/app_localizations.dart';

/// 현재 로케일의 [AppLocalizations]를 반환한다.
///
/// 위젯 테스트나 격리 프리뷰처럼 `MaterialApp`에 l10n delegate를 넣지 않은
/// 호스트에서도 앱 기본 언어(한국어)로 안전하게 폴백한다.
AppLocalizations l10nOf(BuildContext context) {
  return Localizations.of<AppLocalizations>(context, AppLocalizations) ??
      lookupAppLocalizations(const Locale('ko'));
}

extension AppLocalizationsBuildContext on BuildContext {
  AppLocalizations get l10n => l10nOf(this);
}
