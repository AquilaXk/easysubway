import 'dart:io';

import 'package:easysubway_mobile/core/database/user/user_database.dart'
    as user_db;
import 'package:easysubway_mobile/core/l10n/l10n.dart';
import 'package:easysubway_mobile/features/account/user_data_deletion.dart';
import 'package:easysubway_mobile/mobile_error_reporter.dart';
import 'package:flutter/foundation.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:path/path.dart' as p;

void main() {
  test('로컬 사용자 데이터 삭제 저장소는 user DB 개인 데이터를 비운다', () async {
    final userDatabase = user_db.UserDatabase.memory();
    addTearDown(userDatabase.close);
    final now = DateTime.utc(2026, 6, 19, 9);
    await userDatabase
        .into(userDatabase.favoriteStations)
        .insert(
          user_db.FavoriteStationsCompanion.insert(
            stationId: 'station-sangnoksu',
            addedAt: now,
          ),
        );
    await userDatabase
        .into(userDatabase.favoriteFacilities)
        .insert(
          user_db.FavoriteFacilitiesCompanion.insert(
            facilityId: 'facility-sangnoksu-elevator-1',
            stationId: 'station-sangnoksu',
            addedAt: now,
          ),
        );
    await userDatabase
        .into(userDatabase.favoriteRoutes)
        .insert(
          user_db.FavoriteRoutesCompanion.insert(
            routeId: 'local-station-sangnoksu-station-sadang::SENIOR',
            originStationId: 'station-sangnoksu',
            destinationStationId: 'station-sadang',
            mobilityProfile: 'SENIOR',
            addedAt: now,
          ),
        );
    await userDatabase
        .into(userDatabase.searchHistory)
        .insert(
          user_db.SearchHistoryCompanion.insert(query: '상록수', searchedAt: now),
        );
    await userDatabase
        .into(userDatabase.appPreferences)
        .insert(
          user_db.AppPreferencesCompanion.insert(
            key: 'notification_settings',
            value: '{}',
            updatedAt: now,
          ),
        );
    await userDatabase
        .into(userDatabase.reportReceipts)
        .insert(
          user_db.ReportReceiptsCompanion.insert(
            receiptId: 'receipt-1',
            status: 'SUBMITTED',
            createdAt: now,
          ),
        );
    await userDatabase
        .into(userDatabase.reportDrafts)
        .insert(
          user_db.ReportDraftsCompanion.insert(
            draftId: 'draft-1',
            payloadJson: '{}',
            updatedAt: now,
          ),
        );
    final repository = UserDataDeletionLocalRepository(
      userDatabase: userDatabase,
    );

    final result = await repository.deleteCurrentUserData();

    expect(result.userId, 'local-user');
    expect(result.deletedFavoriteStationCount, 1);
    expect(result.deletedFavoriteFacilityCount, 1);
    expect(result.deletedFavoriteRouteCount, 1);
    expect(result.notificationSettingsDeleted, isTrue);
    expect(result.anonymizedReportCount, 2);
    expect(
      await userDatabase.select(userDatabase.favoriteStations).get(),
      isEmpty,
    );
    expect(
      await userDatabase.select(userDatabase.favoriteFacilities).get(),
      isEmpty,
    );
    expect(
      await userDatabase.select(userDatabase.favoriteRoutes).get(),
      isEmpty,
    );
    expect(
      await userDatabase.select(userDatabase.searchHistory).get(),
      isEmpty,
    );
    expect(
      await userDatabase.select(userDatabase.appPreferences).get(),
      isEmpty,
    );
    expect(
      await userDatabase.select(userDatabase.reportReceipts).get(),
      isEmpty,
    );
    expect(await userDatabase.select(userDatabase.reportDrafts).get(), isEmpty);
  });

  test('로컬 삭제 저장소는 route_search_history, 보관 DB, 접수증 토큰 콜백을 함께 지운다', () async {
    final tempDir = await Directory.systemTemp.createTemp('user-del-test-');
    addTearDown(() => tempDir.delete(recursive: true));
    final preserved = File(p.join(tempDir.path, 'user.sqlite.bak-1234'));
    await preserved.writeAsString('old');

    final userDatabase = user_db.UserDatabase.memory();
    addTearDown(userDatabase.close);
    await userDatabase
        .into(userDatabase.routeSearchHistory)
        .insert(
          user_db.RouteSearchHistoryCompanion.insert(
            originStationId: 'station-sadang',
            originStationName: '사당',
            destinationStationId: 'station-gangnam',
            destinationStationName: '강남',
            region: '수도권',
            searchedAt: DateTime.utc(2026, 8, 1),
          ),
        );
    var tokenClearCalls = 0;
    final repository = UserDataDeletionLocalRepository(
      userDatabase: userDatabase,
      databaseDirectory: tempDir,
      clearReceiptTokens: () async {
        tokenClearCalls += 1;
      },
    );

    await repository.deleteCurrentUserData();

    expect(tokenClearCalls, 1);
    expect(
      await userDatabase.select(userDatabase.routeSearchHistory).get(),
      isEmpty,
    );
  });

  test('로컬 삭제 저장소는 예외 발생 시 UserDataDeletionException으로 감싼다', () async {
    final userDatabase = user_db.UserDatabase.memory();
    addTearDown(userDatabase.close);
    final reported = <FlutterErrorDetails>[];
    final repository = UserDataDeletionLocalRepository(
      userDatabase: userDatabase,
      clearReceiptTokens: () async => throw StateError('storage locked'),
    );

    await runWithMobileErrorReporter(reported.add, () async {
      await expectLater(
        repository.deleteCurrentUserData(),
        throwsA(
          isA<UserDataDeletionException>().having(
            (error) => error.toString(),
            'toString',
            userDataDeletionErrorMessage,
          ),
        ),
      );
    });
    expect(reported, hasLength(1));

    final en = lookupAppLocalizations(const Locale('en'));
    expect(
      const UserDataDeletionException(
        userDataDeletionErrorMessage,
      ).messageOf(en),
      en.userDataDeletionFailed,
    );
    expect(const UserDataDeletionException('custom').messageOf(en), 'custom');
  });
}
