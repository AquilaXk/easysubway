import 'package:package_info_plus/package_info_plus.dart';

/// 앱 패키지 버전과 빌드 번호. 빌드 해시·환경명처럼 내부 식별자는 담지 않는다.
class AppVersionInfo {
  const AppVersionInfo({required this.version, required this.buildNumber});

  final String version;
  final String buildNumber;

  String get displayLabel {
    final normalizedVersion = version.trim();
    final normalizedBuild = buildNumber.trim();
    if (normalizedVersion.isEmpty && normalizedBuild.isEmpty) {
      return '';
    }
    if (normalizedVersion.isEmpty) {
      return '빌드 $normalizedBuild';
    }
    if (normalizedBuild.isEmpty) {
      return '앱 버전 $normalizedVersion';
    }
    return '앱 버전 $normalizedVersion · 빌드 $normalizedBuild';
  }
}

typedef AppVersionLoader = Future<AppVersionInfo> Function();

Future<AppVersionInfo> loadAppVersionInfo() async {
  final info = await PackageInfo.fromPlatform();
  return AppVersionInfo(version: info.version, buildNumber: info.buildNumber);
}
