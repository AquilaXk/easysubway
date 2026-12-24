import 'package:package_info_plus/package_info_plus.dart';

import '../l10n/l10n.dart';

/// 앱 패키지 버전과 빌드 번호. 빌드 해시·환경명처럼 내부 식별자는 담지 않는다.
final _koAppVersionL10n = lookupAppLocalizations(const Locale('ko'));

class AppVersionInfo {
  const AppVersionInfo({required this.version, required this.buildNumber});

  final String version;
  final String buildNumber;

  String get displayLabel => displayLabelOf(_koAppVersionL10n);

  String displayLabelOf(AppLocalizations l10n) {
    final normalizedVersion = version.trim();
    final normalizedBuild = buildNumber.trim();
    if (normalizedVersion.isEmpty && normalizedBuild.isEmpty) {
      return '';
    }
    if (normalizedVersion.isEmpty) {
      return l10n.appVersionBuildOnly(normalizedBuild);
    }
    if (normalizedBuild.isEmpty) {
      return l10n.appVersionVersionOnly(normalizedVersion);
    }
    return l10n.appVersionVersionAndBuild(normalizedVersion, normalizedBuild);
  }
}

typedef AppVersionLoader = Future<AppVersionInfo> Function();

Future<AppVersionInfo> loadAppVersionInfo() async {
  final info = await PackageInfo.fromPlatform();
  return AppVersionInfo(version: info.version, buildNumber: info.buildNumber);
}
