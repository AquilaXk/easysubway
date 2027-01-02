import 'dart:async';
import 'dart:io';

import '../../core/l10n/l10n.dart';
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
    this.isExpress = false,
  });

  factory RealtimeTrainPosition.fromJson(Map<String, Object?> json) {
    return RealtimeTrainPosition(
      lineId: _string(json, 'lineId'),
      stationName: _string(json, 'stationName'),
      trainNo: _string(json, 'trainNo'),
      trainStatus: _string(json, 'trainStatus'),
      direction: _string(json, 'direction'),
      destination: _stringOrEmpty(json, 'destination'),
      providerReceivedAt: _stringOrEmpty(json, 'providerReceivedAt'),
      isExpress: _optionalExpressFlag(json),
    );
  }

  final String lineId;
  final String stationName;
  final String trainNo;
  final String trainStatus;
  final String direction;
  final String destination;
  final String providerReceivedAt;
  final bool isExpress;
}

class RealtimeTrainPositionSnapshot {
  const RealtimeTrainPositionSnapshot({
    required this.status,
    this.fallbackCode = '',
    this.message = '',
    this.receivedAt = '',
    this.sourceNotice = '',
    this.trainPositions = const [],
    this.isNetworkFailure = false,
  });

  const RealtimeTrainPositionSnapshot.loading()
    : status = RealtimeSnapshotStatus.loading,
      fallbackCode = '',
      message = '',
      receivedAt = '',
      sourceNotice = '',
      trainPositions = const [],
      isNetworkFailure = false;

  const RealtimeTrainPositionSnapshot.unavailable({
    this.isNetworkFailure = false,
  }) : status = RealtimeSnapshotStatus.unavailable,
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
       trainPositions = const [],
       isNetworkFailure = false;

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

  /// 소켓·타임아웃 같은 전송 계층 실패인지 구분한다.
  final bool isNetworkFailure;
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

class RealtimeTrainCongestionQuery {
  const RealtimeTrainCongestionQuery({
    required this.lineId,
    required this.trainNo,
  });

  final String lineId;
  final String trainNo;

  @override
  bool operator ==(Object other) =>
      identical(this, other) ||
      other is RealtimeTrainCongestionQuery &&
          runtimeType == other.runtimeType &&
          lineId == other.lineId &&
          trainNo == other.trainNo;

  @override
  int get hashCode => Object.hash(lineId, trainNo);
}

enum RealtimeTrainCongestionGrade {
  relaxed,
  normal,
  caution,
  crowded;

  String get label => labelOf(lookupAppLocalizations(const Locale('ko')));

  String labelOf(AppLocalizations l10n) => switch (this) {
    RealtimeTrainCongestionGrade.relaxed => l10n.realtimeCongestionRelaxed,
    RealtimeTrainCongestionGrade.normal => l10n.realtimeCongestionNormal,
    RealtimeTrainCongestionGrade.caution => l10n.realtimeCongestionCaution,
    RealtimeTrainCongestionGrade.crowded => l10n.realtimeCongestionCrowded,
  };

  static RealtimeTrainCongestionGrade? fromLabel(String value) {
    return switch (value.trim()) {
      '여유' => RealtimeTrainCongestionGrade.relaxed,
      '보통' => RealtimeTrainCongestionGrade.normal,
      '주의' => RealtimeTrainCongestionGrade.caution,
      '혼잡' => RealtimeTrainCongestionGrade.crowded,
      _ => null,
    };
  }
}

class RealtimeTrainCarCongestion {
  const RealtimeTrainCarCongestion({
    required this.carNumber,
    required this.grade,
    required this.ratePercent,
  });

  factory RealtimeTrainCarCongestion.fromJson(Map<String, Object?> json) {
    final carNumber = _optionalInt(json, 'carNumber');
    final grade = RealtimeTrainCongestionGrade.fromLabel(
      _stringOrEmpty(json, 'grade'),
    );
    final ratePercent = _optionalDouble(json, 'ratePercent');
    if (carNumber == null ||
        carNumber < 1 ||
        carNumber > 10 ||
        grade == null ||
        ratePercent == null ||
        !ratePercent.isFinite ||
        ratePercent < 0) {
      throw const FormatException('Invalid train congestion car payload.');
    }
    return RealtimeTrainCarCongestion(
      carNumber: carNumber,
      grade: grade,
      ratePercent: ratePercent,
    );
  }

  final int carNumber;
  final RealtimeTrainCongestionGrade grade;
  final double ratePercent;

  String get rateLabel {
    final rounded = ratePercent.roundToDouble();
    if ((ratePercent - rounded).abs() < 0.05) {
      return '${rounded.toInt()}%';
    }
    return '${ratePercent.toStringAsFixed(1)}%';
  }
}

class RealtimeTrainCongestionSnapshot {
  const RealtimeTrainCongestionSnapshot({
    required this.status,
    this.fallbackCode = '',
    this.message = '',
    this.receivedAt = '',
    this.providerId = '',
    this.lineId = '',
    this.trainNo = '',
    this.direction = '',
    this.currentStationName = '',
    this.nextStationName = '',
    this.dataUpdatedAt = '',
    this.cars = const [],
    this.isNetworkFailure = false,
  });

  factory RealtimeTrainCongestionSnapshot.fromJson(Map<String, Object?> json) {
    final rawCars = json['cars'];
    final cars = <RealtimeTrainCarCongestion>[];
    if (rawCars is List<Object?>) {
      for (final item in rawCars) {
        if (item is! Map<String, Object?>) {
          continue;
        }
        try {
          cars.add(RealtimeTrainCarCongestion.fromJson(item));
        } on FormatException {
          // 형식이 깨진 칸은 추정으로 채우지 않고 그 칸만 버린다.
        }
      }
    }
    cars.sort((a, b) => a.carNumber.compareTo(b.carNumber));
    return RealtimeTrainCongestionSnapshot(
      status: _statusFrom(_string(json, 'status')),
      fallbackCode: _stringOrEmpty(json, 'fallbackCode'),
      message: _stringOrEmpty(json, 'message'),
      receivedAt: _stringOrEmpty(json, 'receivedAt'),
      providerId: _stringOrEmpty(json, 'providerId'),
      lineId: _stringOrEmpty(json, 'lineId'),
      trainNo: _stringOrEmpty(json, 'trainNo'),
      direction: _stringOrEmpty(json, 'direction'),
      currentStationName: _stringOrEmpty(json, 'currentStationName'),
      nextStationName: _stringOrEmpty(json, 'nextStationName'),
      dataUpdatedAt: _stringOrEmpty(json, 'dataUpdatedAt'),
      cars: List<RealtimeTrainCarCongestion>.unmodifiable(cars),
    );
  }

  final RealtimeSnapshotStatus status;
  final String fallbackCode;
  final String message;
  final String receivedAt;
  final String providerId;
  final String lineId;
  final String trainNo;
  final String direction;
  final String currentStationName;
  final String nextStationName;
  final String dataUpdatedAt;
  final List<RealtimeTrainCarCongestion> cars;

  /// 소켓·타임아웃 같은 전송 계층 실패인지 구분한다.
  final bool isNetworkFailure;

  bool get hasCars => status == RealtimeSnapshotStatus.fresh && cars.isNotEmpty;
}

class RealtimeSnapshot {
  const RealtimeSnapshot({
    required this.status,
    this.fallbackCode = '',
    this.message = '',
    this.receivedAt = '',
    this.arrivals = const [],
    this.isNetworkFailure = false,
  });

  const RealtimeSnapshot.loading()
    : status = RealtimeSnapshotStatus.loading,
      fallbackCode = '',
      message = '',
      receivedAt = '',
      arrivals = const [],
      isNetworkFailure = false;

  const RealtimeSnapshot.unavailable()
    : status = RealtimeSnapshotStatus.unavailable,
      fallbackCode = 'PROVIDER_ERROR',
      message = '실시간 정보를 불러오지 못했어요. 역 정보와 경로 검색은 계속 제공합니다.',
      receivedAt = '',
      arrivals = const [],
      isNetworkFailure = false;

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

  /// 소켓·타임아웃 같은 전송 계층 실패인지 구분한다. 서버가 정상 응답으로
  /// 돌려준 UNAVAILABLE(운행 종료·제공자 오류)은 false다.
  final bool isNetworkFailure;

  /// 새로고침 실패 등으로 직전 스냅샷을 유지할 때 `fresh`를 `stale`로 내려
  /// 오래된 정보를 실시간처럼 보이지 않게 한다.
  RealtimeSnapshot asStale() => status == RealtimeSnapshotStatus.fresh
      ? RealtimeSnapshot(
          status: RealtimeSnapshotStatus.stale,
          fallbackCode: fallbackCode,
          message: message,
          receivedAt: receivedAt,
          arrivals: arrivals,
        )
      : this;

  String get summaryText {
    if (arrivals.isEmpty) {
      return message;
    }
    final arrival = arrivals.first;
    return '${arrival.stationName} ${arrival.message}';
  }

  String messageOf(AppLocalizations l10n) {
    final trimmed = message.trim();
    if (trimmed.isEmpty) {
      return trimmed;
    }
    if (trimmed == const RealtimeSnapshot.unavailable().message) {
      return l10n.realtimeSummaryWithMessage(l10n.realtimeInfoUnavailable);
    }
    if (trimmed == '실시간 정보는 네트워크 연결 후 표시됩니다. 역 정보와 경로 검색은 계속 제공합니다.') {
      return l10n.realtimeSummaryWithMessage(l10n.realtimeInfoNetworkRequired);
    }
    if (trimmed == '실시간 정보를 불러오지 못했어요.') {
      return l10n.realtimeInfoUnavailable;
    }
    return trimmed;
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

abstract interface class RealtimeTrainCongestionRepository {
  Future<RealtimeTrainCongestionSnapshot> trainCongestion(
    RealtimeTrainCongestionQuery query,
  );
}

class RealtimeApiRepository
    implements
        RealtimeRepository,
        RealtimeTrainPositionRepository,
        RealtimeTrainCongestionRepository {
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
    } on ApiException catch (error, stackTrace) {
      _rethrowRealtimeApiError(
        error,
        stackTrace,
        reportContext: '실시간 도착 정보 조회 중 예외가 발생했습니다.',
        fallbackMessage: '실시간 정보를 불러오지 못했어요.',
      );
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
    } on ApiException catch (error, stackTrace) {
      _rethrowRealtimeApiError(
        error,
        stackTrace,
        reportContext: '실시간 열차 위치 조회 중 예외가 발생했습니다.',
        fallbackMessage: '실시간 열차 위치를 불러오지 못했어요.',
      );
    } catch (error, stackTrace) {
      reportMobileError(
        error,
        stackTrace,
        context: '실시간 열차 위치 조회 중 예외가 발생했습니다.',
      );
      throw const RealtimeException('실시간 열차 위치를 불러오지 못했어요.');
    }
  }

  @override
  Future<RealtimeTrainCongestionSnapshot> trainCongestion(
    RealtimeTrainCongestionQuery query,
  ) async {
    final path = Uri(
      path: '/api/v1/realtime/train-congestion',
      queryParameters: {'lineId': query.lineId, 'trainNo': query.trainNo},
    ).toString();
    try {
      final response = await _apiClient.getJson(path);
      final data = response.requireSuccessData(
        errorFactory: () => const RealtimeException('칸별 혼잡도를 불러오지 못했어요.'),
        expectedStatusCode: HttpStatus.ok,
      );
      if (data is! Map<String, Object?>) {
        throw const RealtimeException('칸별 혼잡도를 불러오지 못했어요.');
      }
      return RealtimeTrainCongestionSnapshot.fromJson(data);
    } on RealtimeException {
      rethrow;
    } on ApiException catch (error, stackTrace) {
      _rethrowRealtimeApiError(
        error,
        stackTrace,
        reportContext: '열차 칸별 혼잡도 조회 중 예외가 발생했습니다.',
        fallbackMessage: '칸별 혼잡도를 불러오지 못했어요.',
      );
    } catch (error, stackTrace) {
      reportMobileError(
        error,
        stackTrace,
        context: '열차 칸별 혼잡도 조회 중 예외가 발생했습니다.',
      );
      throw const RealtimeException('칸별 혼잡도를 불러오지 못했어요.');
    }
  }

  Never _rethrowRealtimeApiError(
    ApiException error,
    StackTrace stackTrace, {
    required String reportContext,
    required String fallbackMessage,
  }) {
    if (_isRealtimeTransportFailure(error)) {
      throw RealtimeException(error.message, isNetworkFailure: true);
    }
    reportMobileError(error, stackTrace, context: reportContext);
    throw RealtimeException(fallbackMessage);
  }
}

class UnavailableRealtimeRepository
    implements
        RealtimeRepository,
        RealtimeTrainPositionRepository,
        RealtimeTrainCongestionRepository {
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

  @override
  Future<RealtimeTrainCongestionSnapshot> trainCongestion(
    RealtimeTrainCongestionQuery query,
  ) async {
    return const RealtimeTrainCongestionSnapshot(
      status: RealtimeSnapshotStatus.unavailable,
      fallbackCode: 'PROVIDER_ERROR',
    );
  }
}

class RealtimeException implements Exception {
  const RealtimeException(this.message, {this.isNetworkFailure = false});

  final String message;

  /// 실제 소켓·타임아웃 전송 실패일 때만 true다.
  final bool isNetworkFailure;

  String messageOf(AppLocalizations l10n) {
    final apError = ApiException(message).messageOf(l10n);
    if (apError != message) {
      return apError;
    }
    if (message == '실시간 정보를 불러오지 못했어요.') {
      return l10n.realtimeInfoUnavailable;
    }
    if (message == '실시간 열차 위치를 불러오지 못했어요.') {
      return l10n.realtimeTrainPositionUnavailable;
    }
    if (message == '칸별 혼잡도를 불러오지 못했어요.') {
      return l10n.realtimeCarCongestionUnavailable;
    }
    return message;
  }

  @override
  String toString() => message;
}

bool _isRealtimeTransportFailure(ApiException error) {
  final cause = error.cause;
  return cause is SocketException || cause is TimeoutException;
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
  if (value is String && value.trim().isNotEmpty) {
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

double? _optionalDouble(Map<String, Object?> json, String key) {
  final value = json[key];
  if (value is num) {
    return value.toDouble();
  }
  if (value is String) {
    return double.tryParse(value.trim());
  }
  return null;
}

bool _optionalExpressFlag(Map<String, Object?> json) {
  final explicit = json['express'] ?? json['isExpress'];
  if (explicit is bool) {
    return explicit;
  }
  final directAt = json['directAt'];
  if (directAt is String) {
    final trimmed = directAt.trim();
    // TOPIS directAt: 1=급행, 7=특급, 0=일반. 미확인 값은 false(Fail-Closed).
    return trimmed == '1' || trimmed == '7';
  }
  return false;
}
