import 'dart:io';

import '../../core/network/api_client.dart';
import '../../mobile_error_reporter.dart';

enum RealtimeSnapshotStatus { loading, fresh, stale, unsupported, unavailable }

class RealtimeStationQuery {
  const RealtimeStationQuery({
    required this.stationId,
    required this.lineId,
    required this.stationQueryName,
    this.providerLineId,
  });

  final String stationId;
  final String lineId;
  final String stationQueryName;
  final String? providerLineId;

  @override
  bool operator ==(Object other) =>
      identical(this, other) ||
      other is RealtimeStationQuery &&
          runtimeType == other.runtimeType &&
          stationId == other.stationId &&
          lineId == other.lineId &&
          stationQueryName == other.stationQueryName &&
          providerLineId == other.providerLineId;

  @override
  int get hashCode =>
      Object.hash(stationId, lineId, stationQueryName, providerLineId);
}

class RealtimeTrainPositionQuery {
  const RealtimeTrainPositionQuery({
    required this.lineId,
    required this.lineName,
    this.providerLineId,
  });

  final String lineId;
  final String lineName;
  final String? providerLineId;

  @override
  bool operator ==(Object other) =>
      identical(this, other) ||
      other is RealtimeTrainPositionQuery &&
          runtimeType == other.runtimeType &&
          lineId == other.lineId &&
          lineName == other.lineName &&
          providerLineId == other.providerLineId;

  @override
  int get hashCode => Object.hash(lineId, lineName, providerLineId);
}

class RealtimeTrainPosition {
  const RealtimeTrainPosition({
    required this.lineId,
    required this.stationName,
    required this.trainNo,
    required this.trainStatus,
    required this.direction,
    required this.destination,
    this.providerReceivedAt = '',
  });

  factory RealtimeTrainPosition.fromJson(Map<String, Object?> json) {
    return RealtimeTrainPosition(
      lineId: _string(json, 'lineId'),
      stationName: _string(json, 'stationName'),
      trainNo: _string(json, 'trainNo'),
      trainStatus: _stringOrEmpty(json, 'trainStatus'),
      direction: _stringOrEmpty(json, 'direction'),
      destination: _stringOrEmpty(json, 'destination'),
      providerReceivedAt: _stringOrEmpty(json, 'providerReceivedAt'),
    );
  }

  final String lineId;
  final String stationName;
  final String trainNo;
  final String trainStatus;
  final String direction;
  final String destination;
  final String providerReceivedAt;
}

class RealtimeTrainPositionSnapshot {
  const RealtimeTrainPositionSnapshot({
    required this.status,
    this.fallbackCode = '',
    this.message = '',
    this.receivedAt = '',
    this.sourceNotice = '',
    this.trainPositions = const [],
  });

  const RealtimeTrainPositionSnapshot.loading()
    : status = RealtimeSnapshotStatus.loading,
      fallbackCode = '',
      message = '',
      receivedAt = '',
      sourceNotice = '',
      trainPositions = const [];

  const RealtimeTrainPositionSnapshot.unavailable()
    : status = RealtimeSnapshotStatus.unavailable,
      fallbackCode = 'PROVIDER_ERROR',
      message = '실시간 열차 위치를 불러오지 못했어요.',
      receivedAt = '',
      sourceNotice = '열차 위치는 GPS가 아니라 운행 정보 기준 위치입니다.',
      trainPositions = const [];

  const RealtimeTrainPositionSnapshot.unsupported({
    this.fallbackCode = 'UNSUPPORTED_REGION',
    this.message = '이 노선은 실시간 열차 위치를 지원하지 않습니다.',
  }) : status = RealtimeSnapshotStatus.unsupported,
       receivedAt = '',
       sourceNotice = '열차 위치는 GPS가 아니라 운행 정보 기준 위치입니다.',
       trainPositions = const [];

  factory RealtimeTrainPositionSnapshot.fromJson(Map<String, Object?> json) {
    final status = _statusFrom(_string(json, 'status'));
    final rawPositions = json['trainPositions'];
    final positions = <RealtimeTrainPosition>[];
    if (rawPositions is List<Object?>) {
      for (final item in rawPositions) {
        if (item is! Map<String, Object?>) {
          continue;
        }
        try {
          positions.add(RealtimeTrainPosition.fromJson(item));
        } on FormatException {
          // 필수 필드가 비어 있는 개별 항목은 추정으로 채우지 않고 건너뛴다.
        }
      }
    }
    return RealtimeTrainPositionSnapshot(
      status: status,
      fallbackCode: _stringOrEmpty(json, 'fallbackCode'),
      message: _stringOrEmpty(json, 'message'),
      receivedAt: _stringOrEmpty(json, 'receivedAt'),
      sourceNotice: _stringOrEmpty(json, 'sourceNotice'),
      trainPositions: List<RealtimeTrainPosition>.unmodifiable(positions),
    );
  }

  final RealtimeSnapshotStatus status;
  final String fallbackCode;
  final String message;
  final String receivedAt;
  final String sourceNotice;
  final List<RealtimeTrainPosition> trainPositions;
}

class RealtimeArrival {
  const RealtimeArrival({
    required this.lineId,
    required this.stationName,
    required this.destination,
    required this.direction,
    required this.trainNo,
    required this.message,
    this.etaSeconds,
    this.positionMessage = '',
    this.providerReceivedAt = '',
  });

  factory RealtimeArrival.fromJson(Map<String, Object?> json) {
    return RealtimeArrival(
      lineId: _string(json, 'lineId'),
      stationName: _string(json, 'stationName'),
      destination: _string(json, 'destination'),
      direction: _stringOrEmpty(json, 'direction'),
      trainNo: _stringOrEmpty(json, 'trainNo'),
      etaSeconds: _optionalInt(json, 'etaSeconds'),
      message: _stringOrEmpty(json, 'message'),
      positionMessage: _stringOrEmpty(json, 'positionMessage'),
      providerReceivedAt: _stringOrEmpty(json, 'providerReceivedAt'),
    );
  }

  final String lineId;
  final String stationName;
  final String destination;
  final String direction;
  final String trainNo;
  final int? etaSeconds;
  final String message;
  final String positionMessage;
  final String providerReceivedAt;
}

class RealtimeSnapshot {
  const RealtimeSnapshot({
    required this.status,
    this.fallbackCode = '',
    this.message = '',
    this.receivedAt = '',
    this.arrivals = const [],
  });

  const RealtimeSnapshot.loading()
    : status = RealtimeSnapshotStatus.loading,
      fallbackCode = '',
      message = '',
      receivedAt = '',
      arrivals = const [];

  const RealtimeSnapshot.unavailable()
    : status = RealtimeSnapshotStatus.unavailable,
      fallbackCode = 'PROVIDER_ERROR',
      message = '실시간 정보를 불러오지 못했어요. 역 정보와 경로 검색은 계속 제공합니다.',
      receivedAt = '',
      arrivals = const [];

  factory RealtimeSnapshot.fromJson(Map<String, Object?> json) {
    final status = _statusFrom(_string(json, 'status'));
    final rawArrivals = json['arrivals'];
    return RealtimeSnapshot(
      status: status,
      fallbackCode: _stringOrEmpty(json, 'fallbackCode'),
      message: _stringOrEmpty(json, 'message'),
      receivedAt: _stringOrEmpty(json, 'receivedAt'),
      arrivals: rawArrivals is List<Object?>
          ? rawArrivals
                .whereType<Map<String, Object?>>()
                .map(RealtimeArrival.fromJson)
                .toList(growable: false)
          : const [],
    );
  }

  final RealtimeSnapshotStatus status;
  final String fallbackCode;
  final String message;
  final String receivedAt;
  final List<RealtimeArrival> arrivals;

  String get summaryText {
    if (arrivals.isEmpty) {
      return message;
    }
    final arrival = arrivals.first;
    return '${arrival.stationName} ${arrival.message}';
  }
}

abstract class RealtimeRepository {
  Future<RealtimeSnapshot> arrivals(RealtimeStationQuery query);
}

abstract interface class RealtimeTrainPositionRepository {
  Future<RealtimeTrainPositionSnapshot> trainPositions(
    RealtimeTrainPositionQuery query,
  );
}

class RealtimeApiRepository
    implements RealtimeRepository, RealtimeTrainPositionRepository {
  RealtimeApiRepository({
    required this.baseUri,
    ApiClient? apiClient,
    HttpClient? httpClient,
  }) : _apiClient =
           apiClient ?? ApiClient(baseUri: baseUri, httpClient: httpClient);

  final Uri baseUri;
  final ApiClient _apiClient;

  @override
  Future<RealtimeSnapshot> arrivals(RealtimeStationQuery query) async {
    final path = Uri(
      path: '/api/v1/realtime/arrivals',
      queryParameters: {
        'stationId': query.stationId,
        'lineId': query.lineId,
        if (query.providerLineId != null)
          'providerLineId': query.providerLineId,
        'stationQueryName': query.stationQueryName,
      },
    ).toString();
    try {
      final response = await _apiClient.getJson(path);
      final data = response.requireSuccessData(
        errorFactory: () => const RealtimeException('실시간 정보를 불러오지 못했어요.'),
        expectedStatusCode: HttpStatus.ok,
      );
      if (data is! Map<String, Object?>) {
        throw const RealtimeException('실시간 정보를 불러오지 못했어요.');
      }
      return RealtimeSnapshot.fromJson(data);
    } on RealtimeException {
      rethrow;
    } catch (error, stackTrace) {
      reportMobileError(
        error,
        stackTrace,
        context: '실시간 도착 정보 조회 중 예외가 발생했습니다.',
      );
      throw const RealtimeException('실시간 정보를 불러오지 못했어요.');
    }
  }

  @override
  Future<RealtimeTrainPositionSnapshot> trainPositions(
    RealtimeTrainPositionQuery query,
  ) async {
    final path = Uri(
      path: '/api/v1/realtime/train-positions',
      queryParameters: {
        'lineId': query.lineId,
        if (query.providerLineId != null)
          'providerLineId': query.providerLineId,
        'lineName': query.lineName,
      },
    ).toString();
    try {
      final response = await _apiClient.getJson(path);
      final data = response.requireSuccessData(
        errorFactory: () => const RealtimeException('실시간 열차 위치를 불러오지 못했어요.'),
        expectedStatusCode: HttpStatus.ok,
      );
      if (data is! Map<String, Object?>) {
        throw const RealtimeException('실시간 열차 위치를 불러오지 못했어요.');
      }
      return RealtimeTrainPositionSnapshot.fromJson(data);
    } on RealtimeException {
      rethrow;
    } catch (error, stackTrace) {
      reportMobileError(
        error,
        stackTrace,
        context: '실시간 열차 위치 조회 중 예외가 발생했습니다.',
      );
      throw const RealtimeException('실시간 열차 위치를 불러오지 못했어요.');
    }
  }
}

class UnavailableRealtimeRepository
    implements RealtimeRepository, RealtimeTrainPositionRepository {
  const UnavailableRealtimeRepository();

  @override
  Future<RealtimeSnapshot> arrivals(RealtimeStationQuery query) async {
    return const RealtimeSnapshot(
      status: RealtimeSnapshotStatus.unavailable,
      fallbackCode: 'PROVIDER_ERROR',
      message: '실시간 정보는 네트워크 연결 후 표시됩니다. 역 정보와 경로 검색은 계속 제공합니다.',
    );
  }

  @override
  Future<RealtimeTrainPositionSnapshot> trainPositions(
    RealtimeTrainPositionQuery query,
  ) async {
    return const RealtimeTrainPositionSnapshot.unavailable();
  }
}

class RealtimeException implements Exception {
  const RealtimeException(this.message);

  final String message;

  @override
  String toString() => message;
}

RealtimeSnapshotStatus _statusFrom(String status) {
  return switch (status) {
    'FRESH' => RealtimeSnapshotStatus.fresh,
    'STALE' => RealtimeSnapshotStatus.stale,
    'UNSUPPORTED' => RealtimeSnapshotStatus.unsupported,
    'UNAVAILABLE' => RealtimeSnapshotStatus.unavailable,
    _ => RealtimeSnapshotStatus.unavailable,
  };
}

String _string(Map<String, Object?> json, String key) {
  final value = json[key];
  if (value is String && value.isNotEmpty) {
    return value;
  }
  throw const FormatException('Invalid realtime payload.');
}

String _stringOrEmpty(Map<String, Object?> json, String key) {
  final value = json[key];
  return value is String ? value : '';
}

int? _optionalInt(Map<String, Object?> json, String key) {
  final value = json[key];
  if (value is int) {
    return value;
  }
  if (value is num) {
    return value.toInt();
  }
  return null;
}
