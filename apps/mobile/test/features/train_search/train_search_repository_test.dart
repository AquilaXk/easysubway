import 'dart:io';

import 'package:easysubway_mobile/core/network/api_client.dart';
import 'package:easysubway_mobile/features/train_search/data/train_search_repository.dart';
import 'package:easysubway_mobile/features/train_search/domain/train_search_models.dart';
import 'package:easysubway_mobile/features/train_search/domain/train_search_scope_policy.dart';
import 'package:easysubway_mobile/mobile_error_reporter.dart';
import 'package:flutter/foundation.dart';
import 'package:flutter_test/flutter_test.dart';

class _FakeApiClient extends ApiClient {
  _FakeApiClient(this.responses, {this.error})
    : super(baseUri: Uri.parse('https://example.test'));

  final List<ApiResponse> responses;
  final Object? error;
  final paths = <String>[];

  @override
  Future<ApiResponse> getJson(
    String path, {
    Map<String, String> headers = const {},
  }) async {
    paths.add(path);
    if (error case final Object error) throw error;
    return responses.removeAt(0);
  }
}

ApiResponse _response(int statusCode, Object? data) =>
    ApiResponse(statusCode: statusCode, jsonBody: data);

Map<String, Object?> _success(Object? data) => {'success': true, 'data': data};

Map<String, Object?> _error(String code) => {
  'success': false,
  'data': {'code': code},
  'message': '검색에 실패했습니다.',
};

Map<String, Object?> _journey({
  String trainType = 'KTX',
  String trainNumber = '101',
  String departureName = '서울',
  String arrivalName = '대전',
  Object adultFareWon = 23700,
  Object departureAt = '2026-07-20T09:00:00+09:00',
  Object arrivalAt = '2026-07-20T10:02:00+09:00',
  Object? durationMinutes = 62,
  bool includeDurationMinutes = true,
}) => {
  'trainNumber': trainNumber,
  'trainType': trainType,
  'departureStationId': 'NAT010000',
  'departureStationName': departureName,
  'departureAt': departureAt,
  'arrivalStationId': 'NAT011668',
  'arrivalStationName': arrivalName,
  'arrivalAt': arrivalAt,
  if (includeDurationMinutes) 'durationMinutes': durationMinutes,
  'adultFareWon': adultFareWon,
};

TrainSearchCriteria _criteria({DateTime? returnDate}) => TrainSearchCriteria(
  departure: const TrainStation(id: 'NAT010000', name: '서울'),
  arrival: const TrainStation(id: 'NAT011668', name: '대전'),
  departureDate: DateTime(2026, 7, 20),
  returnDate: returnDate,
  trainType: TrainSearchTrainType.ktx,
);

class _RetryingTransportApiClient extends ApiClient {
  _RetryingTransportApiClient({
    required this.responses,
    this.failuresBeforeSuccess = 1,
  }) : super(baseUri: Uri.parse('https://example.test'));

  final List<ApiResponse> responses;
  final int failuresBeforeSuccess;
  int calls = 0;

  @override
  Future<ApiResponse> getJson(
    String path, {
    Map<String, String> headers = const {},
  }) async {
    calls++;
    if (calls <= failuresBeforeSuccess) {
      throw ApiException(
        '인터넷 연결을 확인하지 못했어요.',
        path: path,
        cause: const SocketException('Connection reset by peer'),
      );
    }
    return responses.removeAt(0);
  }
}

void main() {
  test('역 검색 query와 열차종을 URI encode하고 strict station을 반환한다', () async {
    final api = _FakeApiClient([
      _response(
        200,
        _success([
          {'id': 'NAT010000', 'name': '서울'},
        ]),
      ),
    ]);

    final stations = await ApiTrainSearchRepository(
      api,
    ).stations(' 서울 ', type: TrainSearchTrainType.ktx);

    expect(stations, const [TrainStation(id: 'NAT010000', name: '서울')]);
    expect(
      api.paths.single,
      '/api/v1/trains/stations?query=%EC%84%9C%EC%9A%B8&trainType=KTX',
    );
  });

  test('ITX_CHEONGCHUN row는 버리고 대전 KTX를 유지한다', () async {
    final api = _FakeApiClient([
      _response(
        200,
        _success({
          'observedAt': '2026-07-19T12:00:00Z',
          'outbound': [
            _journey(trainType: 'ITX_CHEONGCHUN', trainNumber: '2001'),
            _journey(),
          ],
          'inbound': <Object?>[],
        }),
      ),
    ]);

    final result = await ApiTrainSearchRepository(api).search(_criteria());

    expect(result.outbound.map((journey) => journey.trainType.apiValue), [
      'KTX',
    ]);
    expect(result.outbound.single.arrivalStationName, '대전');
  });

  test('왕복 조건과 날짜를 정확히 보내고 inbound를 파싱한다', () async {
    final api = _FakeApiClient([
      _response(
        200,
        _success({
          'observedAt': '2026-07-19T12:00:00Z',
          'outbound': [_journey()],
          'inbound': [
            _journey(
              trainNumber: '102',
              departureName: '대전',
              arrivalName: '서울',
              departureAt: '2026-07-21T11:00:00+09:00',
              arrivalAt: '2026-07-21T12:02:00+09:00',
            ),
          ],
        }),
      ),
    ]);

    final result = await ApiTrainSearchRepository(
      api,
    ).search(_criteria(returnDate: DateTime(2026, 7, 21)));

    expect(result.inbound.single.trainNumber, '102');
    expect(
      api.paths.single,
      '/api/v1/trains/search?departureStationId=NAT010000&arrivalStationId=NAT011668&departureDate=2026-07-20&returnDate=2026-07-21&trainType=KTX',
    );
  });

  test('일부 열차종 실패 목록을 파싱한다', () async {
    final api = _FakeApiClient([
      _response(
        200,
        _success({
          'observedAt': '2026-07-19T12:00:00Z',
          'outbound': [_journey()],
          'inbound': <Object?>[],
          'unavailableTrainTypes': ['KTX_SANCHEON'],
        }),
      ),
    ]);

    final result = await ApiTrainSearchRepository(api).search(_criteria());

    expect(result.outbound.single.trainNumber, '101');
    expect(result.unavailableTrainTypes, [TrainSearchTrainType.ktxSancheon]);
  });

  test('원천/서버가 레거시 SRT를 내려줘도 표시 계층에서 KTX-산천으로 매핑한다', () async {
    final api = _FakeApiClient([
      _response(
        200,
        _success({
          'observedAt': '2026-07-19T12:00:00Z',
          'outbound': [
            _journey(
              trainNumber: '301',
              trainType: 'SRT',
              departureName: '수서',
              arrivalName: '동탄',
            ),
          ],
          'inbound': <Object?>[],
          'unavailableTrainTypes': ['SRT'],
        }),
      ),
    ]);

    final result = await ApiTrainSearchRepository(api).search(_criteria());

    expect(result.outbound.single.trainType, TrainSearchTrainType.ktxSancheon);
    expect(result.outbound.single.trainType.labelKo, 'KTX-산천');
    expect(result.unavailableTrainTypes, [TrainSearchTrainType.ktxSancheon]);
  });

  for (final row in <Map<String, Object?>>[
    _journey(adultFareWon: -1),
    _journey(departureAt: 'not-a-date'),
    _journey(arrivalAt: '2026-07-20T08:59:00+09:00'),
    _journey(durationMinutes: 0),
    _journey(durationMinutes: -10),
    _journey(durationMinutes: null),
    _journey(durationMinutes: '2:01'),
    _journey(includeDurationMinutes: false),
  ]) {
    test('잘못된 시간·소요시간·운임 row는 응답 전체를 거부한다', () async {
      final api = _FakeApiClient([
        _response(
          200,
          _success({
            'observedAt': '2026-07-19T12:00:00Z',
            'outbound': [row],
            'inbound': <Object?>[],
          }),
        ),
      ]);

      FlutterErrorDetails? reported;
      await runWithMobileErrorReporter(
        (details) => reported = details,
        () async {
          await expectLater(
            ApiTrainSearchRepository(api).search(_criteria()),
            throwsA(
              isA<TrainSearchException>().having(
                (error) => error.kind,
                'kind',
                TrainSearchFailureKind.invalidResponse,
              ),
            ),
          );
        },
      );
      expect(reported?.exception, isA<FormatException>());
    });
  }

  test('프로그래밍 Error는 도메인 실패로 숨기지 않는다', () async {
    final api = _FakeApiClient(const [], error: StateError('programming bug'));

    await expectLater(
      ApiTrainSearchRepository(api).search(_criteria()),
      throwsA(
        isA<StateError>().having(
          (error) => error.message,
          'message',
          'programming bug',
        ),
      ),
    );
  });

  for (final entry in <(int, String, TrainSearchFailureKind)>[
    (
      400,
      'TRAIN_SEARCH_UNSUPPORTED_TRAIN_TYPE',
      TrainSearchFailureKind.unsupportedTrainType,
    ),
    (
      422,
      'TRAIN_SEARCH_INVALID_ARGUMENT',
      TrainSearchFailureKind.invalidArgument,
    ),
    (429, 'TRAIN_SEARCH_RATE_LIMITED', TrainSearchFailureKind.rateLimited),
    (502, 'TRAIN_SEARCH_PROVIDER_ERROR', TrainSearchFailureKind.providerError),
    (502, 'TRAIN_SEARCH_NO_VALID_ROWS', TrainSearchFailureKind.noValidRows),
    (503, 'TRAIN_SEARCH_UNAVAILABLE', TrainSearchFailureKind.unavailable),
  ]) {
    test('HTTP ${entry.$1} ${entry.$2}를 ${entry.$3.name}로 분류한다', () async {
      final api = _FakeApiClient([_response(entry.$1, _error(entry.$2))]);

      await expectLater(
        ApiTrainSearchRepository(api).search(_criteria()),
        throwsA(
          isA<TrainSearchException>().having(
            (error) => error.kind,
            'kind',
            entry.$3,
          ),
        ),
      );
    });
  }

  test(
    '비JSON 502 응답은 invalidResponse가 아니라 retryable unavailable로 분류한다',
    () async {
      final api = _FakeApiClient([_response(502, null)]);

      await expectLater(
        ApiTrainSearchRepository(api).search(_criteria()),
        throwsA(
          isA<TrainSearchException>()
              .having(
                (error) => error.kind,
                'kind',
                TrainSearchFailureKind.unavailable,
              )
              .having(
                (error) => error.message,
                'message',
                '기차 검색을 일시적으로 사용할 수 없습니다.',
              ),
        ),
      );
    },
  );

  test('비JSON 429 응답은 rateLimited로 분류한다', () async {
    final api = _FakeApiClient([_response(429, null)]);

    await expectLater(
      ApiTrainSearchRepository(api).search(_criteria()),
      throwsA(
        isA<TrainSearchException>()
            .having(
              (error) => error.kind,
              'kind',
              TrainSearchFailureKind.rateLimited,
            )
            .having(
              (error) => error.message,
              'message',
              '요청이 많습니다. 잠시 후 다시 시도해 주세요.',
            ),
      ),
    );
  });

  test('잘못된 unavailableTrainTypes 항목은 응답 전체를 거부한다', () async {
    for (final invalid in <Object?>[
      <String>['UNKNOWN'],
      <Object?>['KTX', 123],
      'KTX',
    ]) {
      final api = _FakeApiClient([
        _response(
          200,
          _success({
            'observedAt': '2026-07-19T12:00:00Z',
            'outbound': [_journey()],
            'inbound': <Object?>[],
            'unavailableTrainTypes': invalid,
          }),
        ),
      ]);
      FlutterErrorDetails? reported;
      await runWithMobileErrorReporter(
        (details) => reported = details,
        () async {
          await expectLater(
            ApiTrainSearchRepository(api).search(_criteria()),
            throwsA(
              isA<TrainSearchException>().having(
                (error) => error.kind,
                'kind',
                TrainSearchFailureKind.invalidResponse,
              ),
            ),
          );
        },
      );
      expect(reported?.exception, isA<FormatException>(), reason: '$invalid');
    }
  });

  test('network 예외는 stale 결과 없이 network failure로 종료한다', () async {
    final api = _FakeApiClient(
      const [],
      error: const ApiException('연결 실패', path: '/api/v1/trains/search'),
    );

    await expectLater(
      ApiTrainSearchRepository(api).search(_criteria()),
      throwsA(
        isA<TrainSearchException>().having(
          (error) => error.kind,
          'kind',
          TrainSearchFailureKind.network,
        ),
      ),
    );
  });

  test('첫 조회의 소켓 전송 실패는 한 번 자동 재시도해 성공 결과를 돌려준다', () async {
    final api = _RetryingTransportApiClient(
      responses: [
        _response(
          200,
          _success({
            'observedAt': '2026-07-19T12:00:00Z',
            'outbound': [_journey()],
            'inbound': <Object?>[],
          }),
        ),
      ],
    );

    final result = await ApiTrainSearchRepository(api).search(_criteria());

    expect(result.outbound.single.trainNumber, '101');
    expect(api.calls, 2);
  });

  test('전송 실패가 재시도에서도 이어지면 network failure로 종료한다', () async {
    final api = _RetryingTransportApiClient(
      failuresBeforeSuccess: 2,
      responses: const [],
    );

    await expectLater(
      ApiTrainSearchRepository(api).search(_criteria()),
      throwsA(
        isA<TrainSearchException>().having(
          (error) => error.kind,
          'kind',
          TrainSearchFailureKind.network,
        ),
      ),
    );
    expect(api.calls, 2);
  });

  test('base URI가 없으면 명시적 unavailable repository로 종료한다', () async {
    await expectLater(
      const UnavailableTrainSearchRepository().search(_criteria()),
      throwsA(
        isA<TrainSearchException>().having(
          (error) => error.kind,
          'kind',
          TrainSearchFailureKind.unavailable,
        ),
      ),
    );
  });
}
