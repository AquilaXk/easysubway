import 'dart:async';
import 'dart:io';

import '../../core/l10n/l10n.dart';
import '../../core/database/user/user_database.dart';
import '../../core/database/user/user_database_opener.dart';
import '../../mobile_error_reporter.dart';

final _koUserDataDeletionL10n = lookupAppLocalizations(const Locale('ko'));

/// 기존 호출부·테스트 계약을 위해 남긴 한국어 기본값.
/// 화면 표시는 [UserDataDeletionException.messageOf]로 현재 로케일 문구를 쓴다.
const userDataDeletionErrorMessage = '정보 삭제를 완료하지 못했어요. 잠시 후 다시 시도해 주세요.';

abstract class UserDataDeletionRepository {
  Future<UserDataDeletionResult> deleteCurrentUserData();
}

/// 서버 계정을 두지 않는 앱 정책에 맞춰 기기 로컬 사용자 데이터만 삭제한다.
class UserDataDeletionLocalRepository implements UserDataDeletionRepository {
  UserDataDeletionLocalRepository({
    required this.userDatabase,
    this.databaseDirectory,
    this.clearReceiptTokens,
  });

  final UserDatabase userDatabase;

  /// 사용자 DB 디렉터리. 마이그레이션 실패로 보관된 원본 DB가 여기에 남는다.
  ///
  /// 보관본에는 즐겨찾기·검색 이력·신고 초안·접수증이 원본 그대로 들어 있어
  /// 행 삭제만으로는 기기에서 지워지지 않는다(#2546).
  final Directory? databaseDirectory;
  final Future<void> Function()? clearReceiptTokens;

  @override
  Future<UserDataDeletionResult> deleteCurrentUserData() async {
    try {
      await clearReceiptTokens?.call();
      late final int deletedFavoriteStationCount;
      late final int deletedFavoriteFacilityCount;
      late final int deletedFavoriteRouteCount;
      late final int deletedAppPreferenceCount;
      late final int deletedReportReceiptCount;
      late final int deletedReportDraftCount;
      await userDatabase.transaction(() async {
        deletedFavoriteStationCount = await userDatabase
            .delete(userDatabase.favoriteStations)
            .go();
        deletedFavoriteFacilityCount = await userDatabase
            .delete(userDatabase.favoriteFacilities)
            .go();
        deletedFavoriteRouteCount = await userDatabase
            .delete(userDatabase.favoriteRoutes)
            .go();
        await userDatabase.delete(userDatabase.searchHistory).go();
        await userDatabase.delete(userDatabase.routeSearchHistory).go();
        deletedAppPreferenceCount = await userDatabase
            .delete(userDatabase.appPreferences)
            .go();
        deletedReportReceiptCount = await userDatabase
            .delete(userDatabase.reportReceipts)
            .go();
        deletedReportDraftCount = await userDatabase
            .delete(userDatabase.reportDrafts)
            .go();
      });
      await _deletePreservedDatabases();

      return UserDataDeletionResult(
        userId: 'local-user',
        deletedFavoriteStationCount: deletedFavoriteStationCount,
        deletedFavoriteFacilityCount: deletedFavoriteFacilityCount,
        deletedFavoriteRouteCount: deletedFavoriteRouteCount,
        anonymizedRouteFeedbackCount: 0,
        notificationSettingsDeleted: deletedAppPreferenceCount > 0,
        deletedRegisteredDeviceCount: 0,
        deletedPushNotificationCount: 0,
        mobilityProfileDeleted: false,
        anonymizedReportCount:
            deletedReportReceiptCount + deletedReportDraftCount,
      );
    } catch (error, stackTrace) {
      reportMobileError(
        error,
        stackTrace,
        context: '로컬 사용자 정보 삭제 처리 중 예외가 발생했습니다.',
      );
      throw UserDataDeletionException(
        _koUserDataDeletionL10n.userDataDeletionFailed,
      );
    }
  }

  Future<void> _deletePreservedDatabases() async {
    final directory = databaseDirectory;
    if (directory == null) {
      return;
    }
    await UserDatabaseOpener.deletePreservedDatabases(directory);
  }
}

class UserDataDeletionResult {
  const UserDataDeletionResult({
    required this.userId,
    required this.deletedFavoriteStationCount,
    required this.deletedFavoriteFacilityCount,
    required this.deletedFavoriteRouteCount,
    required this.anonymizedRouteFeedbackCount,
    required this.notificationSettingsDeleted,
    required this.deletedRegisteredDeviceCount,
    required this.deletedPushNotificationCount,
    required this.mobilityProfileDeleted,
    required this.anonymizedReportCount,
  });

  final String userId;
  final int deletedFavoriteStationCount;
  final int deletedFavoriteFacilityCount;
  final int deletedFavoriteRouteCount;
  final int anonymizedRouteFeedbackCount;
  final bool notificationSettingsDeleted;
  final int deletedRegisteredDeviceCount;
  final int deletedPushNotificationCount;
  final bool mobilityProfileDeleted;
  final int anonymizedReportCount;
}

class UserDataDeletionException implements Exception {
  const UserDataDeletionException(this.message);

  final String message;

  String messageOf(AppLocalizations l10n) =>
      message == userDataDeletionErrorMessage
      ? l10n.userDataDeletionFailed
      : message;

  @override
  String toString() => message;
}
