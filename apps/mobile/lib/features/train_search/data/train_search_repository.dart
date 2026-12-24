import 'dart:async';
import 'dart:io';

import '../../../core/l10n/l10n.dart';
import '../../../core/network/api_client.dart';
import '../../../mobile_error_reporter.dart';
import '../domain/train_search_models.dart';
import '../domain/train_search_scope_policy.dart';

final _koTrainSearchL10n = lookupAppLocalizations(const Locale('ko'));

class ApiTrainSearchRepository implements TrainSearchRepository {
  const ApiTrainSearchRepository(this._apiClient);

  final ApiClient _apiClient;

  @override
  Future<List<TrainStation>> stations(
    String query, {
    TrainSearchTrainType? type,
  }) async {
    final normalizedQuery = query.trim();
    if (normalizedQuery.runes.length < 2) {
      throw TrainSearchException(
        TrainSearchFailureKind.invalidArgument,
        _koTrainSearchL10n.trainSearchErrorStationQueryTooShort,
        messageKey: TrainSearchErrorMessage.stationQueryTooShort,
      );
    }
    final parameters = <String, String>{'query': normalizedQuery};
    if (type != null) parameters['trainType'] = type.apiValue;

    try {
      final response = await _getWithTransportRetry(
        Uri(
          path: '/api/v1/trains/stations',
          queryParameters: parameters,
        ).toString(),
      );
      final data = _requireSuccessData(response);
      if (data is! List<Object?>) throw const FormatException();
      return List.unmodifiable(data.map(_parseStation));
    } on ApiException {
      throw TrainSearchException(
        TrainSearchFailureKind.network,
        _koTrainSearchL10n.trainSearchErrorNetwork,
        messageKey: TrainSearchErrorMessage.network,
      );
    } on TrainSearchException {
      rethrow;
    } on Exception catch (error, stackTrace) {
      reportMobileError(
        error,
        stackTrace,
        context: '기차역 검색 응답 처리 중 예외가 발생했습니다.',
      );
      throw TrainSearchException(
        TrainSearchFailureKind.invalidResponse,
        _koTrainSearchL10n.trainSearchErrorStationsInvalidResponse,
        messageKey: TrainSearchErrorMessage.stationsInvalidResponse,
      );
    }
  }

  @override
  Future<TrainSearchResult> search(TrainSearchCriteria criteria) async {
    _validateCriteria(criteria);
    final parameters = <String, String>{
      'departureStationId': criteria.departure.id,
      'arrivalStationId': criteria.arrival.id,
      'departureDate': _formatDate(criteria.departureDate),
    };
    if (criteria.returnDate case final DateTime returnDate) {
      parameters['returnDate'] = _formatDate(returnDate);
    }
    if (criteria.trainType case final TrainSearchTrainType trainType) {
      parameters['trainType'] = trainType.apiValue;
    }

    try {
      final response = await _getWithTransportRetry(
        Uri(
          path: '/api/v1/trains/search',
          queryParameters: parameters,
        ).toString(),
      );
      final data = _requireSuccessData(response);
      return _parseResult(data);
    } on ApiException {
      throw TrainSearchException(
        TrainSearchFailureKind.network,
        _koTrainSearchL10n.trainSearchErrorNetwork,
        messageKey: TrainSearchErrorMessage.network,
      );
    } on TrainSearchException {
      rethrow;
    } on Exception catch (error, stackTrace) {
      reportMobileError(
        error,
        stackTrace,
        context: '기차 시간표 응답 처리 중 예외가 발생했습니다.',
      );
      throw TrainSearchException(
        TrainSearchFailureKind.invalidResponse,
        _koTrainSearchL10n.trainSearchErrorTimetableInvalidResponse,
        messageKey: TrainSearchErrorMessage.timetableInvalidResponse,
      );
    }
  }

  /// 첫 요청이 소켓·타임아웃으로 끊기면 한 번만 다시 요청한다. 조회는 읽기
  /// 전용이라 중복 요청 부작용이 없고, 직후 재시도에서 성공하는 일시적 전송
  /// 실패를 사용자 오류 화면으로 노출하지 않는다.
  Future<ApiResponse> _getWithTransportRetry(String path) async {
    for (var attempt = 0; ; attempt++) {
      try {
        return await _apiClient.getJson(path);
      } on ApiException catch (error) {
        if (attempt == 0 && _isRetryableTransportFailure(error)) {
          continue;
        }
        rethrow;
      }
    }
  }

  bool _isRetryableTransportFailure(ApiException error) {
    final cause = error.cause;
    return cause is SocketException ||
        cause is TimeoutException ||
        cause is HttpException;
  }

  Object? _requireSuccessData(ApiResponse response) {
    if (!response.isOk) throw _responseFailure(response);
    final body = response.jsonBody;
    if (body is! Map<String, Object?> ||
        !_hasOnlyKeys(body, const {'success', 'data'}) ||
        body['success'] != true) {
      throw const FormatException();
    }
    return body['data'];
  }

  TrainSearchException _responseFailure(ApiResponse response) {
    final body = response.jsonBody;
    final data = body is Map<String, Object?> ? body['data'] : null;
    final code = data is Map<String, Object?> ? data['code'] : null;
    if (code == null) {
      if (response.statusCode == 429) {
        return TrainSearchException(
          TrainSearchFailureKind.rateLimited,
          _koTrainSearchL10n.trainSearchErrorRateLimited,
          messageKey: TrainSearchErrorMessage.rateLimited,
        );
      }
      if (response.statusCode >= 500) {
        return TrainSearchException(
          TrainSearchFailureKind.unavailable,
          _koTrainSearchL10n.trainSearchErrorUnavailable,
          messageKey: TrainSearchErrorMessage.unavailable,
        );
      }
    }
    return switch (code) {
      'TRAIN_SEARCH_UNSUPPORTED_TRAIN_TYPE' => TrainSearchException(
        TrainSearchFailureKind.unsupportedTrainType,
        _koTrainSearchL10n.trainSearchErrorUnsupportedTrainType,
        messageKey: TrainSearchErrorMessage.unsupportedTrainType,
      ),
      'TRAIN_SEARCH_INVALID_ARGUMENT' => TrainSearchException(
        TrainSearchFailureKind.invalidArgument,
        _koTrainSearchL10n.trainSearchErrorInvalidArgument,
        messageKey: TrainSearchErrorMessage.invalidArgument,
      ),
      'TRAIN_SEARCH_RATE_LIMITED' => TrainSearchException(
        TrainSearchFailureKind.rateLimited,
        _koTrainSearchL10n.trainSearchErrorRateLimited,
        messageKey: TrainSearchErrorMessage.rateLimited,
      ),
      'TRAIN_SEARCH_PROVIDER_ERROR' => TrainSearchException(
        TrainSearchFailureKind.providerError,
        _koTrainSearchL10n.trainSearchErrorProviderError,
        messageKey: TrainSearchErrorMessage.providerError,
      ),
      'TRAIN_SEARCH_NO_VALID_ROWS' => TrainSearchException(
        TrainSearchFailureKind.noValidRows,
        _koTrainSearchL10n.trainSearchErrorNoValidRows,
        messageKey: TrainSearchErrorMessage.noValidRows,
      ),
      'TRAIN_SEARCH_UNAVAILABLE' => TrainSearchException(
        TrainSearchFailureKind.unavailable,
        _koTrainSearchL10n.trainSearchErrorUnavailable,
        messageKey: TrainSearchErrorMessage.unavailable,
      ),
      _ => TrainSearchException(
        TrainSearchFailureKind.invalidResponse,
        _koTrainSearchL10n.trainSearchErrorInvalidResponse,
        messageKey: TrainSearchErrorMessage.invalidResponse,
      ),
    };
  }

  TrainStation _parseStation(Object? value) {
    if (value is! Map<String, Object?> ||
        !_hasOnlyKeys(value, const {'id', 'name'})) {
      throw const FormatException();
    }
    return TrainStation(
      id: _requiredString(value, 'id'),
      name: _requiredString(value, 'name'),
    );
  }

  TrainSearchResult _parseResult(Object? value) {
    if (value is! Map<String, Object?> ||
        !_hasRequiredAndOptionalKeys(
          value,
          const {'observedAt', 'outbound', 'inbound'},
          const {'unavailableTrainTypes'},
        )) {
      throw const FormatException();
    }
    final observedAt = _parseDateTime(value['observedAt']);
    final outbound = _parseJourneys(value['outbound']);
    final inbound = _parseJourneys(value['inbound']);
    final unavailableTrainTypes = value.containsKey('unavailableTrainTypes')
        ? _parseUnavailableTrainTypes(value['unavailableTrainTypes'])
        : const <TrainSearchTrainType>[];
    return TrainSearchResult(
      observedAt: observedAt,
      outbound: outbound,
      inbound: inbound,
      unavailableTrainTypes: unavailableTrainTypes,
    );
  }

  List<TrainSearchTrainType> _parseUnavailableTrainTypes(Object? value) {
    if (value is! List<Object?>) throw const FormatException();
    final types = <TrainSearchTrainType>{};
    for (final row in value) {
      if (row is! String) throw const FormatException();
      final trainType = TrainSearchTrainType.parseProviderValue(row);
      if (trainType == null) throw const FormatException();
      types.add(trainType);
    }
    return List.unmodifiable(types);
  }

  List<TrainJourney> _parseJourneys(Object? value) {
    if (value is! List<Object?>) throw const FormatException();
    final journeys = <TrainJourney>[];
    for (final row in value) {
      if (row is! Map<String, Object?>) throw const FormatException();
      final rawTrainType = _requiredString(row, 'trainType');
      final trainType = TrainSearchTrainType.parseProviderValue(rawTrainType);
      if (trainType == null) continue;
      journeys.add(_parseJourney(row, trainType));
    }
    return List.unmodifiable(journeys);
  }

  TrainJourney _parseJourney(
    Map<String, Object?> value,
    TrainSearchTrainType trainType,
  ) {
    if (!_hasOnlyKeys(value, const {
      'trainNumber',
      'trainType',
      'departureStationId',
      'departureStationName',
      'departureAt',
      'arrivalStationId',
      'arrivalStationName',
      'arrivalAt',
      'durationMinutes',
      'adultFareWon',
    })) {
      throw const FormatException();
    }
    final departureAt = _parseDateTime(value['departureAt']);
    final arrivalAt = _parseDateTime(value['arrivalAt']);
    final durationMinutes = value['durationMinutes'];
    final adultFareWon = value['adultFareWon'];
    if (!arrivalAt.isAfter(departureAt) ||
        durationMinutes is! int ||
        durationMinutes < 1 ||
        adultFareWon is! int ||
        adultFareWon < 0) {
      throw const FormatException();
    }
    return TrainJourney(
      trainNumber: _requiredString(value, 'trainNumber'),
      trainType: trainType,
      departureStationId: _requiredString(value, 'departureStationId'),
      departureStationName: _requiredString(value, 'departureStationName'),
      departureAt: departureAt,
      arrivalStationId: _requiredString(value, 'arrivalStationId'),
      arrivalStationName: _requiredString(value, 'arrivalStationName'),
      arrivalAt: arrivalAt,
      durationMinutes: durationMinutes,
      adultFareWon: adultFareWon,
    );
  }

  String _requiredString(Map<String, Object?> value, String key) {
    final field = value[key];
    if (field is! String || field.trim().isEmpty) {
      throw const FormatException();
    }
    return field.trim();
  }

  DateTime _parseDateTime(Object? value) {
    if (value is! String || !RegExp(r'(Z|[+-]\d\d:\d\d)$').hasMatch(value)) {
      throw const FormatException();
    }
    return DateTime.parse(value);
  }

  void _validateCriteria(TrainSearchCriteria criteria) {
    final departureDate = DateTime(
      criteria.departureDate.year,
      criteria.departureDate.month,
      criteria.departureDate.day,
    );
    final returnDate = criteria.returnDate;
    if (criteria.departure.id.trim().isEmpty ||
        criteria.arrival.id.trim().isEmpty ||
        criteria.departure.id == criteria.arrival.id ||
        (returnDate != null &&
            DateTime(
              returnDate.year,
              returnDate.month,
              returnDate.day,
            ).isBefore(departureDate))) {
      throw TrainSearchException(
        TrainSearchFailureKind.invalidArgument,
        _koTrainSearchL10n.trainSearchErrorInvalidArgument,
        messageKey: TrainSearchErrorMessage.invalidArgument,
      );
    }
  }

  String _formatDate(DateTime value) =>
      '${value.year.toString().padLeft(4, '0')}-'
      '${value.month.toString().padLeft(2, '0')}-'
      '${value.day.toString().padLeft(2, '0')}';

  bool _hasOnlyKeys(Map<String, Object?> value, Set<String> keys) =>
      value.length == keys.length && value.keys.every(keys.contains);

  bool _hasRequiredAndOptionalKeys(
    Map<String, Object?> value,
    Set<String> requiredKeys,
    Set<String> optionalKeys,
  ) =>
      requiredKeys.every(value.containsKey) &&
      value.keys.every(
        (key) => requiredKeys.contains(key) || optionalKeys.contains(key),
      );
}

class UnavailableTrainSearchRepository implements TrainSearchRepository {
  const UnavailableTrainSearchRepository();

  Never _unavailable() => throw TrainSearchException(
    TrainSearchFailureKind.unavailable,
    _koTrainSearchL10n.trainSearchErrorUnavailable,
    messageKey: TrainSearchErrorMessage.unavailable,
  );

  @override
  Future<TrainSearchResult> search(TrainSearchCriteria criteria) async =>
      _unavailable();

  @override
  Future<List<TrainStation>> stations(
    String query, {
    TrainSearchTrainType? type,
  }) async => _unavailable();
}
