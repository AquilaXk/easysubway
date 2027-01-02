import 'package:drift/drift.dart';

import '../../core/database/catalog/canonical_station_id.dart';
import '../../core/database/catalog/catalog_database.dart';
import '../../core/database/catalog/catalog_database_handle.dart';
import '../../core/database/user/user_database.dart';
import '../../core/l10n/l10n.dart';
import '../../core/l10n/station_name_l10n.dart';
import '../stations/domain/station_repositories.dart';

enum NextTrainWidgetStatus { available, timetableUnavailable }

final _koNextTrainWidgetL10n = lookupAppLocalizations(const Locale('ko'));

class WidgetStationSelection {
  const WidgetStationSelection({
    required this.stationId,
    required this.lineId,
    required this.stationName,
    this.stationNameEn = '',
    this.stationNameJa = '',
    this.stationNameZhHans = '',
    this.stationNameZhHant = '',
    required this.lineName,
    this.lineNameEn = '',
    this.lineNameJa = '',
    this.lineNameZhHans = '',
  });
  final String stationId;
  final String lineId;
  final String stationName;
  final String stationNameEn;
  final String stationNameJa;
  final String stationNameZhHans;
  final String stationNameZhHant;
  final String lineName;
  final String lineNameEn;
  final String lineNameJa;
  final String lineNameZhHans;

  String stationDisplayNameOf(AppLocalizations l10n) => localizedStationName(
    l10n,
    stationName,
    nameEn: stationNameEn,
    nameJa: stationNameJa,
    nameZhHans: stationNameZhHans,
    nameZhHant: stationNameZhHant,
  );

  String lineDisplayNameOf(AppLocalizations l10n) => localizedLineName(
    l10n,
    lineName,
    lineId: lineId,
    nameEn: lineNameEn,
    nameJa: lineNameJa,
    nameZhHans: lineNameZhHans,
  );
}

class NextTrainDirection {
  const NextTrainDirection({required this.name, required this.departureAt});
  final String name;
  final DateTime departureAt;
  String get departureLabel {
    final seoul = departureAt.toUtc().add(const Duration(hours: 9));
    return '${seoul.hour.toString().padLeft(2, '0')}:${seoul.minute.toString().padLeft(2, '0')}';
  }
}

class NextTrainWidgetData {
  const NextTrainWidgetData({
    required this.selection,
    required this.status,
    required this.directions,
    required this.statusLabel,
    required this.updatedAt,
  });
  factory NextTrainWidgetData.unavailable(
    WidgetStationSelection selection,
    DateTime updatedAt, [
    AppLocalizations? l10n,
  ]) => NextTrainWidgetData(
    selection: selection,
    status: NextTrainWidgetStatus.timetableUnavailable,
    directions: const [],
    statusLabel:
        (l10n ?? _koNextTrainWidgetL10n).nextTrainWidgetStatusUnavailable,
    updatedAt: updatedAt,
  );
  final WidgetStationSelection selection;
  final NextTrainWidgetStatus status;
  final List<NextTrainDirection> directions;
  final String statusLabel;
  final DateTime updatedAt;
}

class NextTrainWidgetRepository {
  const NextTrainWidgetRepository({
    CatalogDatabase? catalogDatabase,
    CatalogDatabaseHandle? catalogDatabaseHandle,
    required this.userDatabase,
    required this.timetableRepository,
  }) : assert(catalogDatabase != null || catalogDatabaseHandle != null),
       _catalogDatabase = catalogDatabase,
       _catalogDatabaseHandle = catalogDatabaseHandle;

  final CatalogDatabase? _catalogDatabase;
  final CatalogDatabaseHandle? _catalogDatabaseHandle;
  CatalogDatabase get catalogDatabase =>
      _catalogDatabaseHandle?.database ?? _catalogDatabase!;
  final UserDatabase userDatabase;
  final StationTimetableRepository timetableRepository;

  Future<List<WidgetStationSelection>> availableSelections() async {
    final favorites = await userDatabase
        .customSelect('SELECT station_id FROM favorite_stations')
        .get();
    if (favorites.isEmpty) return const [];
    final rows = await withCatalogDatabase(
      handle: _catalogDatabaseHandle,
      database: _catalogDatabase,
      action: (db) async {
        final stationIds = await db.findCanonicalStationIds(
          favorites.map((favorite) => favorite.read<String>('station_id')),
        );
        if (stationIds.isEmpty) return const <QueryRow>[];
        final placeholders = List.filled(stationIds.length, '?').join(',');
        return db.customSelect('''
          SELECT DISTINCT
            s.id AS station_id,
            sl.line_id,
            s.name_ko AS station_name,
            s.name_en AS station_name_en,
            s.name_ja AS station_name_ja,
            s.name_zh_hans AS station_name_zh_hans,
            s.name_zh_hant AS station_name_zh_hant,
            l.name_ko AS line_name,
            l.name_en AS line_name_en,
            l.name_ja AS line_name_ja,
            l.name_zh_hans AS line_name_zh_hans
          FROM stations s JOIN station_lines sl ON sl.station_id = s.id JOIN lines l ON l.id = sl.line_id
          WHERE s.id IN ($placeholders) ORDER BY s.name_ko, l.name_ko
        ''', variables: stationIds.map(Variable.withString).toList()).get();
      },
    );
    if (rows.isEmpty) return const [];
    return List.unmodifiable(
      rows.map(
        (row) => WidgetStationSelection(
          stationId: row.read<String>('station_id'),
          lineId: row.read<String>('line_id'),
          stationName: row.read<String>('station_name'),
          stationNameEn: row.read<String?>('station_name_en') ?? '',
          stationNameJa: row.read<String?>('station_name_ja') ?? '',
          stationNameZhHans: row.read<String?>('station_name_zh_hans') ?? '',
          stationNameZhHant: row.read<String?>('station_name_zh_hant') ?? '',
          lineName: row.read<String>('line_name'),
          lineNameEn: row.read<String?>('line_name_en') ?? '',
          lineNameJa: row.read<String?>('line_name_ja') ?? '',
          lineNameZhHans: row.read<String?>('line_name_zh_hans') ?? '',
        ),
      ),
    );
  }

  Future<NextTrainWidgetData> load(
    WidgetStationSelection selection,
    DateTime now, {
    AppLocalizations? l10n,
  }) async {
    final labels = l10n ?? _koNextTrainWidgetL10n;
    try {
      final resolved = await withCatalogDatabase(
        handle: _catalogDatabaseHandle,
        database: _catalogDatabase,
        action: (db) async {
          final canonicalStationId = await db.findCanonicalStationId(
            selection.stationId,
          );
          if (canonicalStationId == null) {
            return null;
          }
          final stationLineRow = await db
              .customSelect(
                '''
                SELECT
                  s.name_ko AS station_name,
                  s.name_en AS station_name_en,
                  s.name_ja AS station_name_ja,
                  s.name_zh_hans AS station_name_zh_hans,
                  s.name_zh_hant AS station_name_zh_hant,
                  l.name_ko AS line_name,
                  l.name_en AS line_name_en,
                  l.name_ja AS line_name_ja,
                  l.name_zh_hans AS line_name_zh_hans
                FROM station_lines sl
                JOIN stations s ON s.id = sl.station_id
                JOIN lines l ON l.id = sl.line_id
                WHERE sl.station_id = ? AND sl.line_id = ?
                LIMIT 1
                ''',
                variables: [
                  Variable.withString(canonicalStationId),
                  Variable.withString(selection.lineId),
                ],
              )
              .getSingleOrNull();
          if (stationLineRow == null) {
            return null;
          }
          return (canonicalStationId: canonicalStationId, row: stationLineRow);
        },
      );
      if (resolved == null) {
        return NextTrainWidgetData.unavailable(selection, now, labels);
      }
      final canonicalStationId = resolved.canonicalStationId;
      final stationLineRow = resolved.row;
      final catalogSelection = WidgetStationSelection(
        stationId: canonicalStationId,
        lineId: selection.lineId,
        stationName: stationLineRow.read<String>('station_name'),
        stationNameEn: stationLineRow.read<String?>('station_name_en') ?? '',
        stationNameJa: stationLineRow.read<String?>('station_name_ja') ?? '',
        stationNameZhHans:
            stationLineRow.read<String?>('station_name_zh_hans') ?? '',
        stationNameZhHant:
            stationLineRow.read<String?>('station_name_zh_hant') ?? '',
        lineName: stationLineRow.read<String>('line_name'),
        lineNameEn: stationLineRow.read<String?>('line_name_en') ?? '',
        lineNameJa: stationLineRow.read<String?>('line_name_ja') ?? '',
        lineNameZhHans: stationLineRow.read<String?>('line_name_zh_hans') ?? '',
      );
      final localizedStationName = catalogSelection.stationDisplayNameOf(
        labels,
      );
      final localizedLineName = catalogSelection.lineDisplayNameOf(labels);
      final canonicalSelection =
          canonicalStationId == selection.stationId &&
              localizedStationName == selection.stationName &&
              localizedLineName == selection.lineName
          ? selection
          : WidgetStationSelection(
              stationId: canonicalStationId,
              lineId: selection.lineId,
              stationName: localizedStationName,
              stationNameEn: catalogSelection.stationNameEn,
              stationNameJa: catalogSelection.stationNameJa,
              stationNameZhHans: catalogSelection.stationNameZhHans,
              stationNameZhHant: catalogSelection.stationNameZhHant,
              lineName: localizedLineName,
              lineNameEn: catalogSelection.lineNameEn,
              lineNameJa: catalogSelection.lineNameJa,
              lineNameZhHans: catalogSelection.lineNameZhHans,
            );
      final timetable = await timetableRepository.loadNextStationTimetable(
        stationId: canonicalSelection.stationId,
        lineId: canonicalSelection.lineId,
        asOf: now,
      );
      final directions = <NextTrainDirection>[];
      for (final direction in timetable.directions) {
        DateTime? nextDepartureAt;
        for (final departure in direction.departures) {
          final candidate = departure.departureAt;
          if (candidate != null && !candidate.isBefore(now)) {
            nextDepartureAt = candidate;
            break;
          }
        }
        if (nextDepartureAt == null) continue;
        directions.add(
          NextTrainDirection(
            name: direction.localizedNameOf(labels),
            departureAt: nextDepartureAt,
          ),
        );
      }
      directions.sort((a, b) => a.departureAt.compareTo(b.departureAt));
      if (directions.isEmpty) {
        return NextTrainWidgetData.unavailable(canonicalSelection, now, labels);
      }
      return NextTrainWidgetData(
        selection: canonicalSelection,
        status: NextTrainWidgetStatus.available,
        directions: List.unmodifiable(directions),
        statusLabel: labels.realtimeTitleTimetableBased,
        updatedAt: now,
      );
    } catch (_) {
      return NextTrainWidgetData.unavailable(selection, now, labels);
    }
  }
}
