import 'package:flutter/material.dart';

import '../../../accessible_design.dart';
import '../../../core/l10n/l10n.dart';
import '../../../core/l10n/station_name_l10n.dart';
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
    this.destinationEn = '',
    this.destinationJa = '',
    this.destinationZhHans = '',
    this.destinationZhHant = '',
    required this.etaSeconds,
    required this.message,
    this.positionMessage = '',
  });

  final String direction;
  final String destination;
  final String destinationEn;
  final String destinationJa;
  final String destinationZhHans;
  final String destinationZhHant;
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
        ? [l10n.realtimeTitleTimetableBased]
        : [l10n.nearbyUnavailableLive];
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
        fontSize: EasySubwayTypography.caption,
        fontWeight: EasySubwayFontWeight.emphasis,
      ),
    );
  }
}

String? _localizedNearbyDirectionWord(String token, AppLocalizations l10n) {
  final isKorean = l10n.localeName == 'ko';
  return switch (token) {
    '상행' => l10n.realtimeDirectionUpbound,
    '하행' => l10n.realtimeDirectionDownbound,
    '내선' => l10n.realtimeDirectionUpInner,
    '외선' => l10n.realtimeDirectionUpOuter,
    '내선순환' => isKorean ? token : l10n.realtimeDirectionUpInner,
    '외선순환' => isKorean ? token : l10n.realtimeDirectionUpOuter,
    _ => null,
  };
}

bool _isLocalizedNearbyDirectionWord(String value, AppLocalizations l10n) {
  return nearbyDirectionWords.contains(value) ||
      value == '내선' ||
      value == '외선' ||
      value == '내선순환' ||
      value == '외선순환' ||
      value == l10n.realtimeDirectionUpbound ||
      value == l10n.realtimeDirectionDownbound ||
      value == l10n.realtimeDirectionUpInner ||
      value == l10n.realtimeDirectionUpOuter;
}

String _destinationOf(NearbyArrivalData arrival, AppLocalizations l10n) {
  final destination = arrival.destination.trim();
  if (destination.isNotEmpty) {
    final localizedWord = _localizedNearbyDirectionWord(destination, l10n);
    if (localizedWord != null) {
      return localizedWord;
    }
    final base = destination.endsWith('행') && destination.length > 1
        ? destination.substring(0, destination.length - 1)
        : destination;
    final localized = localizedStationName(
      l10n,
      base,
      nameEn: arrival.destinationEn,
      nameJa: arrival.destinationJa,
      nameZhHans: arrival.destinationZhHans,
      nameZhHant: arrival.destinationZhHant,
    );
    return l10n.localeName == 'ko' ? destination : localized;
  }
  return _fallbackDestination(arrival.direction, l10n);
}

/// 스크린리더는 `약수행`처럼 행선지임을 읽는다.
String _destinationSpoken(String destination, AppLocalizations l10n) {
  if (destination.isEmpty ||
      _isLocalizedNearbyDirectionWord(destination, l10n)) {
    return destination;
  }
  final base = destination.endsWith('행')
      ? destination.substring(0, destination.length - 1)
      : destination;
  if (base.isEmpty) {
    return destination;
  }
  return l10n.realtimeDirectionBound(base);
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
  final localized = _localizedNearbyDirectionWord(clean, l10n);
  if (localized != null) return localized;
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
  final cleanDest =
      (!dest.contains('상행') && !dest.contains('하행') && dest.endsWith('행'))
      ? dest.substring(0, dest.length - 1)
      : dest;

  String towardCleaned(String value) {
    final cleaned = value.replaceAll('방면', '').trim();
    if (cleaned.isEmpty) return '';
    return l10n.realtimeDirectionToward(
      _localizedNearbyDirectionWord(cleaned, l10n) ?? cleaned,
    );
  }

  if (isDown && !isUp) {
    if (right != null && right.isNotEmpty) {
      return l10n.realtimeDirectionToward(right);
    }
    return towardCleaned(cleanRaw);
  }

  if (isUp && !isDown) {
    if (left != null && left.isNotEmpty) {
      return l10n.realtimeDirectionToward(left);
    }
    return towardCleaned(cleanRaw);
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
  final rawTitle = towardCleaned(cleanRaw);
  if (rawTitle.isNotEmpty) {
    return rawTitle;
  }
  final localizedDest = cleanDest.isEmpty
      ? ''
      : localizedStationName(
          l10n,
          cleanDest,
          nameEn: arrival.destinationEn,
          nameJa: arrival.destinationJa,
          nameZhHans: arrival.destinationZhHans,
          nameZhHant: arrival.destinationZhHant,
        );
  return towardCleaned(localizedDest);
}
