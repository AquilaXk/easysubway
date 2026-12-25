import 'package:flutter/material.dart';

import '../../../accessible_design.dart';
import '../../../core/l10n/l10n.dart';
import 'nearby_direction_columns.dart';
import 'nearby_direction_title.dart';

enum NearbyArrivalPanelStatus {
  loading,
  fresh,
  stale,
  unsupported,
  unavailable,
}

class NearbyArrivalData {
  const NearbyArrivalData({
    required this.direction,
    required this.destination,
    required this.etaSeconds,
    required this.message,
    this.positionMessage = '',
  });

  final String direction;
  final String destination;
  final int? etaSeconds;
  final String message;
  final String positionMessage;
}

class NearbyArrivalPanelData {
  const NearbyArrivalPanelData({
    required this.status,
    this.arrivals = const [],
  });

  final NearbyArrivalPanelStatus status;
  final List<NearbyArrivalData> arrivals;
}

/// 주변역 패널의 실시간 도착 정보. 열차 정보가 없어도 인접역에서 "○○ 방면"
/// 제목을 유도해 방면 카드 두 개를 유지한다. 응답을 기다리는 중에는 빈 카드에 대시를,
/// 받았는데 열차가 없으면 실시간 정보 없음을 쓴다.
class NearbyArrivalPanel extends StatelessWidget {
  const NearbyArrivalPanel({
    required this.data,
    required this.leftName,
    required this.rightName,
    this.leftRawName,
    this.rightRawName,
    this.onOpenDirection,
    this.now,
    super.key,
  });

  final NearbyArrivalPanelData data;
  final String? leftName;
  final String? rightName;

  /// 원천 방면 문자열과 대조할 한국어 역명. 없으면 표시 이름으로 대조한다.
  final String? leftRawName;
  final String? rightRawName;
  final VoidCallback? onOpenDirection;
  final DateTime? now;

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    final emptyMessage = data.status == NearbyArrivalPanelStatus.unsupported
        ? [l10n.realtimeTitleTimetableBased, l10n.nearbyUnavailableLiveHint]
        : [l10n.nearbyUnavailableLive, l10n.nearbyUnavailableLiveHint];
    final arrivals = [
      for (final arrival in data.arrivals)
        if (_formatArrivalEta(arrival, now: now, l10n: l10n).isNotEmpty)
          arrival,
    ];
    final hasData =
        (data.status == NearbyArrivalPanelStatus.fresh ||
            data.status == NearbyArrivalPanelStatus.stale) &&
        arrivals.isNotEmpty;
    final dataGroups = <List<NearbyArrivalData>>[];
    if (hasData) {
      final groups = <String, List<NearbyArrivalData>>{};
      for (final arrival in arrivals) {
        final dir = _resolveNearbyArrivalDirection(
          arrival,
          l10n: l10n,
          leftName: leftName,
          rightName: rightName,
          leftRawName: leftRawName,
          rightRawName: rightRawName,
        );
        groups.putIfAbsent(dir, () => []).add(arrival);
      }
      dataGroups.addAll(groups.values);
    }
    final slots = resolveNearbyColumnSlots(
      dataTitles: [
        for (final group in dataGroups)
          _resolveNearbyArrivalDirection(
            group.first,
            l10n: l10n,
            leftName: leftName,
            rightName: rightName,
            leftRawName: leftRawName,
            rightRawName: rightRawName,
          ),
      ],
      leftName: leftName,
      rightName: rightName,
      l10n: l10n,
    );
    final loading = data.status == NearbyArrivalPanelStatus.loading;
    final isStale = data.status == NearbyArrivalPanelStatus.stale;
    if (slots.isEmpty) {
      final unavailable = NearbyDataUnavailable(
        lines: emptyMessage,
        loading: loading,
      );
      if (!isStale) {
        return unavailable;
      }
      return Column(
        mainAxisSize: MainAxisSize.min,
        children: [
          _NearbyStaleNotice(label: l10n.realtimeTitleRecentArrivals),
          const SizedBox(height: 6),
          unavailable,
        ],
      );
    }

    final columns = [
      for (final slot in slots)
        switch (slot.dataIndex) {
          null => NearbyPanelColumn(
            title: slot.title,
            emptyMessage: emptyMessage,
            loading: loading,
            loadingLabel: l10n.nearbyLoadingLabel,
          ),
          final index => _arrivalColumn(
            slot.title,
            dataGroups[index],
            l10n,
            isStale: isStale,
          ),
        },
    ];

    return Column(
      key: hasData ? null : const Key('networkMapNearbyArrivalSkeleton'),
      mainAxisSize: MainAxisSize.min,
      children: [
        if (isStale) ...[
          _NearbyStaleNotice(label: l10n.realtimeTitleRecentArrivals),
          const SizedBox(height: 6),
        ],
        NearbyPanelColumns(columns: columns, onOpenDirection: onOpenDirection),
      ],
    );
  }

  NearbyPanelColumn _arrivalColumn(
    String title,
    List<NearbyArrivalData> arrivals,
    AppLocalizations l10n, {
    required bool isStale,
  }) {
    final visible = arrivals.take(2).toList(growable: false);
    final rows = [
      for (final arrival in visible)
        (
          destination: _destinationOf(arrival, l10n),
          eta: _formatArrivalEta(arrival, now: now, l10n: l10n),
        ),
    ];
    return NearbyPanelColumn(
      title: title,
      rows: [
        for (final row in rows)
          NearbyArrivalRow(
            destination: nearbyDestinationName(row.destination),
            eta: row.eta,
            isUrgent: !isStale,
            isStale: isStale,
          ),
      ],
      rowsLabel: [
        for (final row in rows)
          [
            _destinationSpoken(row.destination, l10n),
            row.eta,
          ].where((part) => part.isNotEmpty).join(' '),
      ].join(', '),
    );
  }
}

class _NearbyStaleNotice extends StatelessWidget {
  const _NearbyStaleNotice({required this.label});

  final String label;

  @override
  Widget build(BuildContext context) {
    return Text(
      label,
      key: const Key('nearbyArrivalStaleNotice'),
      style: TextStyle(
        color: EasySubwayPalette.of(context).warn,
        fontSize: 12,
        fontWeight: EasySubwayFontWeight.emphasis,
      ),
    );
  }
}

String _destinationOf(NearbyArrivalData arrival, AppLocalizations l10n) {
  final destination = arrival.destination.trim();
  if (destination.isNotEmpty) {
    return switch (destination) {
      '상행' => l10n.realtimeDirectionUpbound,
      '하행' => l10n.realtimeDirectionDownbound,
      _ => destination,
    };
  }
  return _fallbackDestination(arrival.direction, l10n);
}

/// 스크린리더는 `약수행`처럼 행선지임을 읽는다.
String _destinationSpoken(String destination, AppLocalizations l10n) {
  if (destination.isEmpty ||
      nearbyDirectionWords.contains(destination) ||
      destination == l10n.realtimeDirectionUpbound ||
      destination == l10n.realtimeDirectionDownbound ||
      destination.endsWith('행')) {
    return destination;
  }
  return l10n.realtimeDirectionBound(destination);
}

String _formatArrivalEta(
  NearbyArrivalData arrival, {
  DateTime? now,
  required AppLocalizations l10n,
}) {
  final eta = arrival.etaSeconds;
  final pos = arrival.positionMessage.trim();
  final msg = arrival.message.trim();

  if (eta != null && eta > 0) {
    if (eta < 60) {
      return l10n.realtimeArrivingSoon;
    }
    if (eta <= 3600) {
      final minutes = (eta / 60).round();
      return minutes <= 0
          ? l10n.realtimeArrivingSoon
          : l10n.journeyMinutesLabel(minutes);
    }
    final hours = eta ~/ 3600;
    final minutes = (eta % 3600) ~/ 60;
    return minutes == 0
        ? l10n.realtimeDurationHours(hours)
        : l10n.realtimeDurationHoursMinutes(hours, minutes);
  }

  if (msg == '곧 도착' && pos.isNotEmpty) {
    return pos;
  }
  if (pos.isNotEmpty && msg.isEmpty) {
    return pos;
  }
  if (msg == '곧 도착' ||
      msg.contains('당역') ||
      (!msg.contains('전역') && (msg.contains('도착') || msg.contains('진입')))) {
    return l10n.realtimeArrivingSoon;
  }
  if (msg.contains('전역')) {
    return msg.isNotEmpty
        ? msg
        : (pos.isNotEmpty ? pos : l10n.realtimeAtPreviousStationArriving);
  }
  if (pos.isNotEmpty) {
    return pos;
  }
  return msg;
}

String _fallbackDestination(String direction, AppLocalizations l10n) {
  final clean = direction.replaceAll('방면', '').trim();
  if (clean.isEmpty) return '';
  if (clean == '상행') return l10n.realtimeDirectionUpbound;
  if (clean == '하행') return l10n.realtimeDirectionDownbound;
  return clean.endsWith('행') ? clean.substring(0, clean.length - 1) : clean;
}

String _resolveNearbyArrivalDirection(
  NearbyArrivalData arrival, {
  required AppLocalizations l10n,
  String? leftName,
  String? rightName,
  String? leftRawName,
  String? rightRawName,
}) {
  final left = leftName?.trim();
  final right = rightName?.trim();
  final rawLeft = (leftRawName ?? leftName)?.trim();
  final rawRight = (rightRawName ?? rightName)?.trim();
  final rawDir = arrival.direction.trim();
  final dest = arrival.destination.trim();

  final isDown = rawDir.contains('하행') || rawDir.contains('외선');
  final isUp = rawDir.contains('상행') || rawDir.contains('내선');

  final cleanRaw =
      (!rawDir.contains('상행') && !rawDir.contains('하행') && rawDir.endsWith('행'))
      ? rawDir.substring(0, rawDir.length - 1)
      : rawDir;
  final cleanDest = dest.endsWith('행')
      ? dest.substring(0, dest.length - 1)
      : dest;

  if (isDown && !isUp) {
    if (right != null && right.isNotEmpty) {
      return l10n.realtimeDirectionToward(right);
    }
    final cleaned = cleanRaw.replaceAll('방면', '').trim();
    return l10n.realtimeDirectionToward(
      cleaned == '하행'
          ? l10n.realtimeDirectionDownbound
          : cleaned == '외선'
          ? l10n.realtimeDirectionUpOuter
          : cleaned,
    );
  }

  if (isUp && !isDown) {
    if (left != null && left.isNotEmpty) {
      return l10n.realtimeDirectionToward(left);
    }
    final cleaned = cleanRaw.replaceAll('방면', '').trim();
    return l10n.realtimeDirectionToward(
      cleaned == '상행'
          ? l10n.realtimeDirectionUpbound
          : cleaned == '내선'
          ? l10n.realtimeDirectionUpInner
          : cleaned,
    );
  }

  if (rawLeft != null &&
      rawLeft.isNotEmpty &&
      (rawDir.contains(rawLeft) || dest.contains(rawLeft))) {
    return l10n.realtimeDirectionToward(
      left != null && left.isNotEmpty ? left : rawLeft,
    );
  }
  if (rawRight != null &&
      rawRight.isNotEmpty &&
      (rawDir.contains(rawRight) || dest.contains(rawRight))) {
    return l10n.realtimeDirectionToward(
      right != null && right.isNotEmpty ? right : rawRight,
    );
  }
  if (cleanRaw.isNotEmpty) {
    final cleaned = cleanRaw.replaceAll('방면', '').trim();
    return l10n.realtimeDirectionToward(cleaned);
  }
  if (cleanDest.isNotEmpty) {
    final cleaned = cleanDest.replaceAll('방면', '').trim();
    return l10n.realtimeDirectionToward(cleaned);
  }
  return '';
}
