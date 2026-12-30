import 'dart:io';

import '../../../core/network/api_client.dart';
import '../../../mobile_error_reporter.dart';
import '../domain/station_models.dart';
import '../domain/station_repositories.dart';

const _stationFacilityStatusErrorMessage = '역 정보를 불러오지 못했어요.';

class LazyDefaultStationFacilityStatusRepository
    implements StationFacilityStatusRepository {
  LazyDefaultStationFacilityStatusRepository(
    this._baseUri,
    this._createApiClient,
  );

  final Uri? Function() _baseUri;
  final ApiClient Function(Uri baseUri) _createApiClient;
  StationFacilityStatusRepository? _delegate;

  StationFacilityStatusRepository _resolveDelegate() {
    final cachedDelegate = _delegate;
    if (cachedDelegate != null) return cachedDelegate;
    final resolvedBaseUri = _baseUri();
    return _delegate = resolvedBaseUri == null
        ? const _UnavailableStationFacilityStatusRepository()
        : StationFacilityStatusApiRepository(
            baseUri: resolvedBaseUri,
            apiClient: _createApiClient(resolvedBaseUri),
          );
  }

  @override
  Future<List<StationFacilityStatusInfo>> listStationFacilityStatuses(
    String stationId,
  ) => _resolveDelegate().listStationFacilityStatuses(stationId);
}

class _UnavailableStationFacilityStatusRepository
    implements StationFacilityStatusRepository {
  const _UnavailableStationFacilityStatusRepository();

  @override
  Future<List<StationFacilityStatusInfo>> listStationFacilityStatuses(
    String stationId,
  ) async {
    throw const StationFacilityStatusException('역 정보를 불러오지 못했어요.');
  }
}

class StationFacilityStatusApiRepository
    implements StationFacilityStatusRepository {
  StationFacilityStatusApiRepository({
    required this.baseUri,
    ApiClient? apiClient,
    HttpClient? httpClient,
  }) : _apiClient =
           apiClient ?? ApiClient(baseUri: baseUri, httpClient: httpClient);

  final Uri baseUri;
  final ApiClient _apiClient;

  @override
  Future<List<StationFacilityStatusInfo>> listStationFacilityStatuses(
    String stationId,
  ) async {
    final path =
        '/api/v1/stations/${Uri.encodeComponent(stationId)}/facility-statuses';
    try {
      final response = await _apiClient.getJson(path);
      if (response.statusCode != HttpStatus.ok) {
        throw const StationFacilityStatusException(
          _stationFacilityStatusErrorMessage,
        );
      }
      final decoded = response.jsonBody;
      if (decoded is! Map<String, Object?> || decoded['success'] != true) {
        throw const StationFacilityStatusException(
          _stationFacilityStatusErrorMessage,
        );
      }
      final data = decoded['data'];
      if (data is! Map<String, Object?>) {
        throw const StationFacilityStatusException(
          _stationFacilityStatusErrorMessage,
        );
      }
      final facilities = data['facilities'];
      if (facilities is! List<Object?>) {
        throw const StationFacilityStatusException(
          _stationFacilityStatusErrorMessage,
        );
      }
      return facilities
          .map((item) {
            if (item is! Map<String, Object?>) {
              throw const FormatException('Invalid facility status payload');
            }
            return StationFacilityStatusInfo.fromJson(item);
          })
          .toList(growable: false);
    } on StationFacilityStatusException {
      rethrow;
    } catch (error, stackTrace) {
      reportMobileError(
        error,
        stackTrace,
        context: '역 시설 상태 응답 처리 중 예외가 발생했습니다.',
      );
      throw const StationFacilityStatusException(
        _stationFacilityStatusErrorMessage,
      );
    }
  }
}
