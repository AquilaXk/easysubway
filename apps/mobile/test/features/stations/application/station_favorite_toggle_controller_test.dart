import 'package:easysubway_mobile/core/l10n/l10n.dart';
import 'package:easysubway_mobile/features/stations/application/station_favorite_toggle_controller.dart';
import 'package:easysubway_mobile/features/stations/domain/station_models.dart';
import 'package:easysubway_mobile/features/stations/domain/station_repositories.dart';
import 'package:easysubway_mobile/mobile_error_reporter.dart';
import 'package:flutter/widgets.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  final ko = lookupAppLocalizations(const Locale('ko'));
  final en = lookupAppLocalizations(const Locale('en'));

  test(
    'load maps FavoriteStationException to the injected locale message',
    () async {
      final controller = StationFavoriteToggleController(
        repository: _ThrowingFavoriteRepository(
          listError: FavoriteStationException(ko.stationFavoriteCheckFailed),
        ),
        stationId: 'station-sangnoksu',
      );
      addTearDown(controller.dispose);
      controller.l10n = en;

      await controller.load();

      expect(controller.state.status, StationFavoriteToggleStatus.failure);
      expect(controller.state.message, en.stationFavoriteCheckFailed);
      expect(controller.state.isFavorite, isFalse);
    },
  );

  test(
    'load reports an unexpected error and falls back to check failure copy',
    () async {
      final reported = <FlutterErrorDetails>[];
      final controller = StationFavoriteToggleController(
        repository: _ThrowingFavoriteRepository(
          listError: StateError('offline'),
        ),
        stationId: 'station-sangnoksu',
      );
      addTearDown(controller.dispose);

      await runWithMobileErrorReporter(reported.add, controller.load);

      expect(reported, hasLength(1));
      expect(reported.single.exception, isA<StateError>());
      expect(controller.state.status, StationFavoriteToggleStatus.failure);
      expect(controller.state.message, ko.stationFavoriteCheckFailed);
      expect(controller.state.isFavorite, isFalse);
    },
  );

  test('save maps FavoriteStationException to a failure state', () async {
    final controller = StationFavoriteToggleController(
      repository: _ThrowingFavoriteRepository(
        saveError: const FavoriteStationException('custom save failure'),
      ),
      stationId: 'station-sangnoksu',
    );
    addTearDown(controller.dispose);

    await controller.save();

    expect(controller.state.status, StationFavoriteToggleStatus.failure);
    expect(controller.state.message, 'custom save failure');
    expect(controller.state.isFavorite, isFalse);
  });

  test(
    'save reports an unexpected error and keeps the previous favorite state',
    () async {
      final reported = <FlutterErrorDetails>[];
      final controller = StationFavoriteToggleController(
        repository: _ThrowingFavoriteRepository(
          saveError: StateError('unexpected save'),
        ),
        stationId: 'station-sangnoksu',
        initiallyFavorite: true,
      );
      addTearDown(controller.dispose);

      await runWithMobileErrorReporter(reported.add, controller.save);

      expect(reported, hasLength(1));
      expect(reported.single.exception, isA<StateError>());
      expect(controller.state.status, StationFavoriteToggleStatus.failure);
      expect(controller.state.message, ko.stationFavoriteChangeFailed);
      expect(controller.state.isFavorite, isTrue);
    },
  );

  test('remove maps FavoriteStationException to a failure state', () async {
    final controller = StationFavoriteToggleController(
      repository: _ThrowingFavoriteRepository(
        removeError: const FavoriteStationException('custom remove failure'),
      ),
      stationId: 'station-sangnoksu',
      initiallyFavorite: true,
    );
    addTearDown(controller.dispose);

    await controller.remove();

    expect(controller.state.status, StationFavoriteToggleStatus.failure);
    expect(controller.state.message, 'custom remove failure');
    expect(controller.state.isFavorite, isTrue);
  });

  test(
    'remove reports an unexpected error and keeps the previous favorite state',
    () async {
      final reported = <FlutterErrorDetails>[];
      final controller = StationFavoriteToggleController(
        repository: _ThrowingFavoriteRepository(
          removeError: StateError('unexpected remove'),
        ),
        stationId: 'station-sangnoksu',
        initiallyFavorite: true,
      );
      addTearDown(controller.dispose);

      await runWithMobileErrorReporter(reported.add, controller.remove);

      expect(reported, hasLength(1));
      expect(reported.single.exception, isA<StateError>());
      expect(controller.state.status, StationFavoriteToggleStatus.failure);
      expect(controller.state.message, ko.stationFavoriteChangeFailed);
      expect(controller.state.isFavorite, isTrue);
    },
  );
}

class _ThrowingFavoriteRepository implements FavoriteStationRepository {
  _ThrowingFavoriteRepository({
    this.listError,
    this.saveError,
    this.removeError,
  });

  final Object? listError;
  final Object? saveError;
  final Object? removeError;

  @override
  Future<List<FavoriteStation>> listFavoriteStations() async {
    final error = listError;
    if (error != null) {
      throw error;
    }
    return const [];
  }

  @override
  Future<FavoriteStation> saveFavoriteStation(
    String stationId, {
    String? lineId,
  }) async {
    final error = saveError;
    if (error != null) {
      throw error;
    }
    throw StateError('unexpected save call');
  }

  @override
  Future<void> removeFavoriteStation(String stationId, {String? lineId}) async {
    final error = removeError;
    if (error != null) {
      throw error;
    }
    throw StateError('unexpected remove call');
  }
}
