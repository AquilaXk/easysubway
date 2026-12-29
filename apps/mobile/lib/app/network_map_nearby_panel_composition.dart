import 'package:flutter/material.dart';

import '../core/format/date_time_labels.dart';
import '../core/l10n/l10n.dart';
import '../core/ui/line_mark.dart';
import '../features/network_map/application/network_map_nearby_panel_state.dart';
import '../features/network_map/domain/nearby_adjacent_stations.dart';
import '../features/network_map/presentation/nearby_arrival_panel.dart';
import '../features/network_map/presentation/nearby_panel_control_row.dart';
import '../core/ui/nearby_station_line_bar.dart';
import '../features/network_map/presentation/network_map_nearby_panel_content.dart';
import '../features/network_map/presentation/nearby_timetable_panel.dart';
import '../features/realtime/realtime_repository.dart';
import '../features/stations/domain/station_line.dart';
import '../features/stations/domain/station_models.dart';
import '../features/stations/domain/station_repositories.dart';
import '../features/stations/presentation/service_pattern_badge.dart';
import '../features/stations/presentation/station_detail_body.dart';
import '../features/stations/presentation/station_line_badges.dart';

/// Network Map adjacent identity를 Station Detail app-composition 값으로 바꾼다.
StationDetailNeighbor? networkMapStationDetailNeighbor(
  NearbyAdjacentStationIdentity? identity, {
  String nameEn = '',
  String nameJa = '',
  String nameZhHans = '',
  String nameZhHant = '',
}) {
  if (identity == null) {
    return null;
  }
  return StationDetailNeighbor(
    stationId: identity.stationId,
    nameKo: identity.nameKo,
    nameEn: nameEn,
    nameJa: nameJa,
    nameZhHans: nameZhHans,
    nameZhHant: nameZhHant,
  );
}

StationDetailNeighbor? networkMapAdjacentNeighbor(
  NearbyAdjacentStationIdentity? identity,
  NearbyAdjacentStations adjacent, {
  required bool isPrevious,
}) {
  return networkMapStationDetailNeighbor(
    identity,
    nameEn: isPrevious ? adjacent.leftNameEn : adjacent.rightNameEn,
    nameJa: isPrevious ? adjacent.leftNameJa : adjacent.rightNameJa,
    nameZhHans: isPrevious ? adjacent.leftNameZhHans : adjacent.rightNameZhHans,
    nameZhHant: isPrevious ? adjacent.leftNameZhHant : adjacent.rightNameZhHant,
  );
}

StationSearchLine? networkMapNearbySelectedLine(
  StationSearchResult primary,
  String? selectedLineId,
) {
  if (primary.lines.isEmpty) {
    return null;
  }
  for (final line in primary.lines) {
    if (line.id == selectedLineId) {
      return line;
    }
  }
  return primary.lines.first;
}

/// 주변역 패널의 Stations·Realtime concrete widgets를 app layer에서 조합한다.
NetworkMapNearbyPanelSuccessContent buildNetworkMapNearbyPanelSuccessContent({
  required List<StationSearchResult> results,
  required RealtimeSnapshot realtime,
  AppLocalizations? l10n,
  required String? selectedLineId,
  required NetworkMapNearbyPanelDataSource dataSource,
  required StationTimetable? timetable,
  required NearbyAdjacentStations adjacentStations,
  Map<String, StationNameRecord> realtimeStationNamesByKo =
      const <String, StationNameRecord>{},
  bool timetableLoading = false,
  VoidCallback? onOpenStationDetail,
  ValueChanged<StationDetailNeighbor>? onSelectNeighbor,
  VoidCallback? onOpenTimetable,
  Widget dataSourceToggle = const SizedBox.shrink(),
  void Function(StationSearchResult station, StationSearchLine line)?
  onRefreshRealtime,
  DateTime? now,
}) {
  final primary = results.first;
  final selectedLine = networkMapNearbySelectedLine(primary, selectedLineId);
  final lineColor = _networkMapNearbySelectedLineColor(selectedLine);
  final selectNeighbor = onSelectNeighbor;
  final labels = l10n ?? lookupAppLocalizations(const Locale('ko'));
  final leftName = adjacentStations.leftDisplayNameOf(labels);
  final rightName = adjacentStations.rightDisplayNameOf(labels);
  final previous = networkMapAdjacentNeighbor(
    adjacentStations.previousNeighbor,
    adjacentStations,
    isPrevious: true,
  );
  final next = networkMapAdjacentNeighbor(
    adjacentStations.nextNeighbor,
    adjacentStations,
    isPrevious: false,
  );
  final isRealtime = dataSource == NetworkMapNearbyPanelDataSource.realtime;
  return (
    controlRow: NearbyPanelControlRow(
      toggle: dataSourceToggle,
      receivedAtLabel: isRealtime ? _receivedAtLabel(realtime, labels) : null,
      onRefresh: _refreshAction(
        isRealtime ? onRefreshRealtime : null,
        primary,
        selectedLine,
      ),
    ),
    stationBar: NearbyStationLineBar(
      leftName: leftName,
      rightName: rightName,
      stationName: primary.localizedNameOf(labels),
      badgeText: selectedLine?.badgeTextOf(labels) ?? '',
      lineColor: lineColor,
      badgeBuilder: selectedLine == null
          ? null
          : (diameter) => StationLineBadge(
              line: selectedLine,
              size: diameter,
              maxTextScale: lineMarkFixedChromeMaxTextScale,
            ),
      line: selectedLine,
      onStationNameTap: onOpenStationDetail,
      onLeftNameTap: selectNeighbor == null || previous == null
          ? null
          : () => selectNeighbor(previous),
      onRightNameTap: selectNeighbor == null || next == null
          ? null
          : () => selectNeighbor(next),
    ),
    dataPanel: isRealtime
        ? NearbyArrivalPanel(
            data: NearbyArrivalPanelData(
              status: switch (realtime.status) {
                RealtimeSnapshotStatus.loading =>
                  NearbyArrivalPanelStatus.loading,
                RealtimeSnapshotStatus.fresh => NearbyArrivalPanelStatus.fresh,
                RealtimeSnapshotStatus.stale => NearbyArrivalPanelStatus.stale,
                RealtimeSnapshotStatus.unsupported =>
                  NearbyArrivalPanelStatus.unsupported,
                RealtimeSnapshotStatus.unavailable =>
                  NearbyArrivalPanelStatus.unavailable,
              },
              arrivals: [
                for (final arrival in realtime.arrivals)
                  () {
                    final destRecord = resolveStationNameRecordByKoreanName(
                      arrival.destination,
                      realtimeStationNamesByKo,
                    );
                    return NearbyArrivalData(
                      direction: arrival.direction,
                      destination: arrival.destination,
                      destinationEn: destRecord?.nameEn ?? '',
                      destinationJa: destRecord?.nameJa ?? '',
                      destinationZhHans: destRecord?.nameZhHans ?? '',
                      destinationZhHant: destRecord?.nameZhHant ?? '',
                      etaSeconds: arrival.etaSeconds,
                      message: arrival.message,
                      positionMessage: arrival.positionMessage,
                    );
                  }(),
              ],
            ),
            leftName: leftName,
            rightName: rightName,
            leftRawName: adjacentStations.leftName,
            rightRawName: adjacentStations.rightName,
            onOpenDirection: onOpenTimetable,
            now: now,
          )
        : NearbyTimetablePanel(
            data: _networkMapNearbyTimetablePanelData(timetable, labels),
            loading: timetableLoading,
            leftName: leftName,
            rightName: rightName,
            leftRawName: adjacentStations.leftName,
            rightRawName: adjacentStations.rightName,
            expressBadgeBuilder: () => const ServicePatternBadge.express(),
            onOpenDirection: onOpenTimetable,
            now: now,
          ),
  );
}

/// 실시간 줄의 새로고침. 다시 받을 노선이 있을 때만 버튼을 둔다.
VoidCallback? _refreshAction(
  void Function(StationSearchResult station, StationSearchLine line)? refresh,
  StationSearchResult station,
  StationSearchLine? line,
) {
  if (refresh == null || line == null) {
    return null;
  }
  return () => refresh(station, line);
}

/// 실시간을 받은 시각. 받은 실시간이 없거나 시각을 해석할 수 없으면 null이라 줄에서 빠진다.
({String visible, String spoken})? _receivedAtLabel(
  RealtimeSnapshot realtime,
  AppLocalizations l10n,
) {
  if (realtime.status != RealtimeSnapshotStatus.fresh &&
      realtime.status != RealtimeSnapshotStatus.stale) {
    return null;
  }
  return formatRealtimeReceivedAtOf(l10n, realtime.receivedAt);
}

Color _networkMapNearbySelectedLineColor(StationSearchLine? line) {
  if (line == null) {
    return stationLineColor(stationLineFallbackBrandHex);
  }
  final raw = line.color.trim();
  if (raw.isEmpty) {
    return stationLineColor(
      fallbackLineColorHex(lineId: line.id, lineName: line.name),
    );
  }
  return stationLineColor(raw);
}

NearbyTimetablePanelData? _networkMapNearbyTimetablePanelData(
  StationTimetable? timetable,
  AppLocalizations l10n,
) {
  if (timetable == null) {
    return null;
  }
  return NearbyTimetablePanelData(
    directions: [
      for (final direction in timetable.directions)
        NearbyTimetableDirectionData(
          name: direction.name,
          nameEn: direction.nameEn,
          nameJa: direction.nameJa,
          nameZhHans: direction.nameZhHans,
          nameZhHant: direction.nameZhHant,
          departures: [
            for (final departure in direction.departures)
              NearbyTimetableDepartureData(
                directionName: departure.directionName,
                directionNameEn: departure.directionNameEn,
                directionNameJa: departure.directionNameJa,
                directionNameZhHans: departure.directionNameZhHans,
                directionNameZhHant: departure.directionNameZhHant,
                seconds: departure.seconds,
                timeLabel: departure.timeLabel,
                semanticLabel: departure.semanticLabelOf(l10n),
                isExpress: departure.isExpress,
                destination: departure.destination,
                destinationEn: departure.destinationEn,
                destinationJa: departure.destinationJa,
                destinationZhHans: departure.destinationZhHans,
                destinationZhHant: departure.destinationZhHant,
              ),
          ],
        ),
    ],
  );
}
