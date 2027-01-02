import 'dart:convert';
import 'dart:io';

import 'package:easysubway_mobile/features/realtime/realtime_repository.dart';
import 'package:easysubway_mobile/mobile_error_reporter.dart';
import 'package:flutter/foundation.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  test('realtime API 저장소는 fresh 도착 정보를 파싱한다', () async {
    final server = await HttpServer.bind(InternetAddress.loopbackIPv4, 0);
    addTearDown(server.close);
    server.listen((request) async {
      expect(request.uri.path, '/api/v1/realtime/arrivals');
      request.response
        ..statusCode = HttpStatus.ok
        ..headers.contentType = ContentType.json
        ..write(
          jsonEncode({
            'success': true,
            'data': {
              'status': 'FRESH',
              'receivedAt': '2026-06-26T08:00:01Z',
              'arrivals': [
                {
                  'lineId': '4',
                  'stationName': '상록수',
                  'destination': '당고개',
                  'direction': '상행',
                  'trainNo': '4123',
                  'etaSeconds': 180,
                  'message': '3분 후',
                  'positionMessage': '전역 출발',
                  'providerReceivedAt': '2026-06-26T08:00:00Z',
                },
              ],
            },
          }),
        );
      await request.response.close();
    });
    final repository = RealtimeApiRepository(
      baseUri: Uri.parse('http://${server.address.host}:${server.port}'),
    );

    final snapshot = await repository.arrivals(
      const RealtimeStationQuery(
        stationId: 'station-sangnoksu',
        lineId: '4',
        stationQueryName: '상록수',
      ),
    );

    expect(snapshot.status, RealtimeSnapshotStatus.fresh);
    expect(snapshot.arrivals.single.etaSeconds, 180);
    expect(snapshot.summaryText, '상록수 3분 후');
  });

  test('realtime API 저장소는 unsupported 응답을 안전한 상태로 파싱한다', () async {
    final server = await HttpServer.bind(InternetAddress.loopbackIPv4, 0);
    addTearDown(server.close);
    server.listen((request) async {
      request.response
        ..statusCode = HttpStatus.ok
        ..headers.contentType = ContentType.json
        ..write(
          jsonEncode({
            'success': true,
            'data': {
              'status': 'UNSUPPORTED',
              'fallbackCode': 'UNSUPPORTED_REGION',
              'message': '이 역·노선은 실시간 도착 정보를 지원하지 않습니다. 시간표를 확인해 주세요.',
              'arrivals': <Object?>[],
            },
          }),
        );
      await request.response.close();
    });
    final repository = RealtimeApiRepository(
      baseUri: Uri.parse('http://${server.address.host}:${server.port}'),
    );

    final snapshot = await repository.arrivals(
      const RealtimeStationQuery(
        stationId: 'station-outside',
        lineId: 'other',
        stationQueryName: '외부역',
      ),
    );

    expect(snapshot.status, RealtimeSnapshotStatus.unsupported);
    expect(snapshot.message, '이 역·노선은 실시간 도착 정보를 지원하지 않습니다. 시간표를 확인해 주세요.');
  });

  test('realtime API 저장소는 비어 있는 선택 도착 표시 필드를 허용한다', () async {
    final server = await HttpServer.bind(InternetAddress.loopbackIPv4, 0);
    addTearDown(server.close);
    server.listen((request) async {
      request.response
        ..statusCode = HttpStatus.ok
        ..headers.contentType = ContentType.json
        ..write(
          jsonEncode({
            'success': true,
            'data': {
              'status': 'FRESH',
              'receivedAt': '2026-06-26T08:00:01Z',
              'arrivals': [
                {
                  'lineId': '4',
                  'stationName': '상록수',
                  'destination': '오이도',
                  'direction': '',
                  'trainNo': '',
                  'etaSeconds': null,
                  'message': '',
                },
              ],
            },
          }),
        );
      await request.response.close();
    });
    final repository = RealtimeApiRepository(
      baseUri: Uri.parse('http://${server.address.host}:${server.port}'),
    );

    final snapshot = await repository.arrivals(
      const RealtimeStationQuery(
        stationId: 'station-sangnoksu',
        lineId: '4',
        stationQueryName: '상록수',
      ),
    );

    expect(snapshot.status, RealtimeSnapshotStatus.fresh);
    expect(snapshot.arrivals.single.direction, '');
    expect(snapshot.arrivals.single.trainNo, '');
    expect(snapshot.arrivals.single.message, '');
  });

  test('RealtimeStationQuery는 동일 필드에 대해 동등성과 해시코드가 일치한다', () {
    const q1 = RealtimeStationQuery(
      stationId: 'station-sangnoksu',
      lineId: '4',
      stationQueryName: '상록수',
      providerLineId: 'LINE-4',
    );
    const q2 = RealtimeStationQuery(
      stationId: 'station-sangnoksu',
      lineId: '4',
      stationQueryName: '상록수',
      providerLineId: 'LINE-4',
    );
    const q3 = RealtimeStationQuery(
      stationId: 'station-sadang',
      lineId: '2',
      stationQueryName: '사당',
    );

    const qDiffLine = RealtimeStationQuery(
      stationId: 'station-sangnoksu',
      lineId: 'line-other',
      stationQueryName: '상록수',
      providerLineId: 'LINE-4',
    );
    const qDiffName = RealtimeStationQuery(
      stationId: 'station-sangnoksu',
      lineId: '4',
      stationQueryName: '다른역',
      providerLineId: 'LINE-4',
    );
    const qDiffProvider = RealtimeStationQuery(
      stationId: 'station-sangnoksu',
      lineId: '4',
      stationQueryName: '상록수',
      providerLineId: 'OTHER',
    );

    expect(q1, equals(q2));
    expect(q1.hashCode, equals(q2.hashCode));
    expect(q1 == q3, isFalse);
    expect(q1 == qDiffLine, isFalse);
    expect(q1 == qDiffName, isFalse);
    expect(q1 == qDiffProvider, isFalse);
  });

  test('realtime API 저장소는 fresh 열차 위치 응답을 파싱하고 누락 항목은 버린다', () async {
    final server = await HttpServer.bind(InternetAddress.loopbackIPv4, 0);
    addTearDown(server.close);
    server.listen((request) async {
      expect(request.uri.path, '/api/v1/realtime/train-positions');
      expect(request.uri.queryParameters['lineId'], 'seoul-4');
      expect(request.uri.queryParameters['providerLineId'], '1004');
      expect(request.uri.queryParameters['lineName'], '4호선');
      request.response
        ..statusCode = HttpStatus.ok
        ..headers.contentType = ContentType.json
        ..write(
          jsonEncode({
            'success': true,
            'data': {
              'status': 'FRESH',
              'receivedAt': '2026-12-20T09:00:01Z',
              'sourceNotice': '열차 위치는 GPS가 아니라 운행 정보 기준 위치입니다.',
              'trainPositions': [
                {
                  'lineId': '1004',
                  'stationName': '상록수',
                  'trainNo': '4123',
                  'trainStatus': '1',
                  'direction': '0',
                  'destination': '당고개',
                  'providerReceivedAt': '2026-12-20T09:00:00Z',
                },
                {
                  'lineId': '1004',
                  'stationName': '상록수',
                  'trainNo': '',
                  'trainStatus': '1',
                  'direction': '0',
                  'destination': '당고개',
                },
                {
                  'lineId': '1004',
                  'stationName': '상록수',
                  'trainNo': '4124',
                  'trainStatus': '',
                  'direction': '0',
                  'destination': '당고개',
                },
                {
                  'lineId': '1004',
                  'stationName': '상록수',
                  'trainNo': '4125',
                  'trainStatus': '1',
                  'direction': '',
                  'destination': '당고개',
                },
                {
                  'lineId': '1004',
                  'stationName': '상록수',
                  'trainNo': '4126',
                  'trainStatus': '   ',
                  'direction': '0',
                  'destination': '당고개',
                },
                {
                  'lineId': '1004',
                  'stationName': '상록수',
                  'trainNo': '4127',
                  'trainStatus': '1',
                  'direction': '  ',
                  'destination': '당고개',
                },
              ],
            },
          }),
        );
      await request.response.close();
    });
    final repository = RealtimeApiRepository(
      baseUri: Uri.parse('http://${server.address.host}:${server.port}'),
    );

    final snapshot = await repository.trainPositions(
      const RealtimeTrainPositionQuery(
        lineId: 'seoul-4',
        providerLineId: '1004',
        lineName: '4호선',
      ),
    );

    expect(snapshot.status, RealtimeSnapshotStatus.fresh);
    expect(snapshot.sourceNotice, contains('운행 정보 기준'));
    expect(snapshot.trainPositions, hasLength(1));
    expect(snapshot.trainPositions.single.trainNo, '4123');
    expect(snapshot.trainPositions.single.stationName, '상록수');
    expect(snapshot.trainPositions.single.trainStatus, '1');
    expect(snapshot.trainPositions.single.destination, '당고개');
  });

  test('realtime API 저장소는 소켓 전송 예외를 네트워크 실패로 표시한다', () async {
    final server = await HttpServer.bind(InternetAddress.loopbackIPv4, 0);
    final port = server.port;
    await server.close();

    final repository = RealtimeApiRepository(
      baseUri: Uri.parse(
        'http://${InternetAddress.loopbackIPv4.address}:$port',
      ),
    );

    await expectLater(
      repository.arrivals(
        const RealtimeStationQuery(
          stationId: 'station-gangnam',
          lineId: 'seoul-2',
          stationQueryName: '강남',
        ),
      ),
      throwsA(
        isA<RealtimeException>().having(
          (error) => error.isNetworkFailure,
          'isNetworkFailure',
          isTrue,
        ),
      ),
    );
  });

  test('realtime API 저장소는 전송 계층이 아닌 API 예외를 보고하고 제공자 오류로 닫는다', () async {
    final server = await HttpServer.bind(InternetAddress.loopbackIPv4, 0);
    addTearDown(server.close);
    server.listen((request) async {
      request.response
        ..statusCode = HttpStatus.found
        ..headers.set(HttpHeaders.locationHeader, '/redirected');
      await request.response.close();
    });
    final repository = RealtimeApiRepository(
      baseUri: Uri.parse('http://${server.address.host}:${server.port}'),
    );
    final reported = <FlutterErrorDetails>[];
    RealtimeException? caught;
    await runWithMobileErrorReporter(reported.add, () async {
      try {
        await repository.arrivals(
          const RealtimeStationQuery(
            stationId: 'station-gangnam',
            lineId: 'seoul-2',
            stationQueryName: '강남',
          ),
        );
      } on RealtimeException catch (error) {
        caught = error;
      }
    });

    expect(caught, isNotNull);
    expect(caught!.message, '실시간 정보를 불러오지 못했어요.');
    expect(caught!.isNetworkFailure, isFalse);
    expect(reported, hasLength(1));
    expect(
      reported.single.context.toString(),
      contains('실시간 도착 정보 조회 중 예외가 발생했습니다.'),
    );
  });

  test('RealtimeTrainPositionQuery 동등성과 Unavailable 저장소 동작', () async {
    const q1 = RealtimeTrainPositionQuery(
      lineId: 'seoul-4',
      providerLineId: '1004',
      lineName: '4호선',
    );
    const q2 = RealtimeTrainPositionQuery(
      lineId: 'seoul-4',
      providerLineId: '1004',
      lineName: '4호선',
    );
    const q3 = RealtimeTrainPositionQuery(
      lineId: 'seoul-2',
      providerLineId: '1002',
      lineName: '2호선',
    );
    const qDiffName = RealtimeTrainPositionQuery(
      lineId: 'seoul-4',
      providerLineId: '1004',
      lineName: '다른호선',
    );
    const qDiffProvider = RealtimeTrainPositionQuery(
      lineId: 'seoul-4',
      providerLineId: '9999',
      lineName: '4호선',
    );

    expect(q1, equals(q2));
    expect(q1.hashCode, equals(q2.hashCode));
    expect(q1 == q3, isFalse);
    expect(q1 == qDiffName, isFalse);
    expect(q1 == qDiffProvider, isFalse);

    const loadingCtor = RealtimeTrainPositionSnapshot.loading;
    final loading = loadingCtor();
    expect(loading.status, RealtimeSnapshotStatus.loading);
    expect(loading.trainPositions, isEmpty);

    const unsupportedCtor = RealtimeTrainPositionSnapshot.unsupported;
    final unsupported = unsupportedCtor();
    expect(unsupported.status, RealtimeSnapshotStatus.unsupported);
    expect(unsupported.fallbackCode, 'UNSUPPORTED_REGION');
    expect(unsupported.message, isNotEmpty);

    const unavailable = UnavailableRealtimeRepository();
    final snapshot = await unavailable.trainPositions(q1);
    expect(snapshot.status, RealtimeSnapshotStatus.unavailable);
    expect(snapshot.trainPositions, isEmpty);
  });

  test('realtime API 저장소는 열차 위치 응답 파싱 예외를 RealtimeException으로 감싼다', () async {
    final server = await HttpServer.bind(InternetAddress.loopbackIPv4, 0);
    addTearDown(server.close);
    server.listen((request) async {
      request.response
        ..statusCode = HttpStatus.ok
        ..headers.contentType = ContentType.json
        ..write('not-valid-json');
      await request.response.close();
    });
    final repository = RealtimeApiRepository(
      baseUri: Uri.parse('http://${server.address.host}:${server.port}'),
    );

    await expectLater(
      repository.trainPositions(
        const RealtimeTrainPositionQuery(
          lineId: 'seoul-4',
          providerLineId: '1004',
          lineName: '4호선',
        ),
      ),
      throwsA(isA<RealtimeException>()),
    );
  });

  test('realtime API 저장소는 열차 칸별 혼잡도를 파싱하고 잘못된 칸은 버린다', () async {
    final server = await HttpServer.bind(InternetAddress.loopbackIPv4, 0);
    addTearDown(server.close);
    server.listen((request) async {
      expect(request.uri.path, '/api/v1/realtime/train-congestion');
      expect(request.uri.queryParameters['lineId'], 'seoul-4');
      expect(request.uri.queryParameters['trainNo'], '4123');
      request.response
        ..statusCode = HttpStatus.ok
        ..headers.contentType = ContentType.json
        ..write(
          jsonEncode({
            'success': true,
            'data': {
              'status': 'FRESH',
              'receivedAt': '2026-12-22T13:00:00Z',
              'providerId': 'seoul-metro-congestion',
              'lineId': 'seoul-4',
              'trainNo': '4123',
              'cars': [
                {'carNumber': 2, 'grade': '보통', 'ratePercent': 50},
                {'carNumber': 1, 'grade': '여유', 'ratePercent': 35.5},
                {'carNumber': 3, 'grade': '알수없음', 'ratePercent': 70},
                {'carNumber': 4, 'grade': '주의', 'ratePercent': -1},
              ],
            },
          }),
        );
      await request.response.close();
    });
    final repository = RealtimeApiRepository(
      baseUri: Uri.parse('http://${server.address.host}:${server.port}'),
    );

    final snapshot = await repository.trainCongestion(
      const RealtimeTrainCongestionQuery(lineId: 'seoul-4', trainNo: '4123'),
    );

    expect(snapshot.status, RealtimeSnapshotStatus.fresh);
    expect(snapshot.hasCars, isTrue);
    expect(snapshot.cars.map((car) => car.carNumber), orderedEquals([1, 2]));
    expect(snapshot.cars.first.grade, RealtimeTrainCongestionGrade.relaxed);
    expect(snapshot.cars.first.rateLabel, '35.5%');
    expect(snapshot.cars.last.rateLabel, '50%');
  });

  test('RealtimeTrainCongestionQuery 동등성과 Unavailable 저장소 동작', () async {
    const q1 = RealtimeTrainCongestionQuery(lineId: 'seoul-4', trainNo: '4123');
    const q2 = RealtimeTrainCongestionQuery(lineId: 'seoul-4', trainNo: '4123');
    const q3 = RealtimeTrainCongestionQuery(lineId: 'seoul-4', trainNo: '4124');
    expect(q1, equals(q2));
    expect(q1.hashCode, equals(q2.hashCode));
    expect(q1 == q3, isFalse);

    const unavailable = UnavailableRealtimeRepository();
    final snapshot = await unavailable.trainCongestion(q1);
    expect(snapshot.status, RealtimeSnapshotStatus.unavailable);
    expect(snapshot.hasCars, isFalse);
  });

  test('realtime API 저장소는 칸별 혼잡도 파싱 예외를 RealtimeException으로 감싼다', () async {
    final server = await HttpServer.bind(InternetAddress.loopbackIPv4, 0);
    addTearDown(server.close);
    server.listen((request) async {
      request.response
        ..statusCode = HttpStatus.ok
        ..headers.contentType = ContentType.json
        ..write('not-valid-json');
      await request.response.close();
    });
    final repository = RealtimeApiRepository(
      baseUri: Uri.parse('http://${server.address.host}:${server.port}'),
    );

    await expectLater(
      repository.trainCongestion(
        const RealtimeTrainCongestionQuery(lineId: 'seoul-4', trainNo: '4123'),
      ),
      throwsA(isA<RealtimeException>()),
    );
  });

  test(
    'realtime API 저장소는 칸별 혼잡도 문자열 혼잡률을 허용하고 오류 응답을 RealtimeException으로 닫는다',
    () async {
      var returnError = false;
      final server = await HttpServer.bind(InternetAddress.loopbackIPv4, 0);
      addTearDown(server.close);
      server.listen((request) async {
        request.response
          ..statusCode = HttpStatus.ok
          ..headers.contentType = ContentType.json
          ..write(
            jsonEncode(
              returnError
                  ? {
                      'success': false,
                      'message': '칸별 혼잡도를 불러오지 못했어요.',
                      'code': 'REALTIME_UNAVAILABLE',
                      'correlationId': 'test',
                    }
                  : {
                      'success': true,
                      'data': {
                        'status': 'FRESH',
                        'cars': [
                          {
                            'carNumber': 1,
                            'grade': '여유',
                            'ratePercent': '35.5',
                          },
                        ],
                      },
                    },
            ),
          );
        await request.response.close();
      });
      final repository = RealtimeApiRepository(
        baseUri: Uri.parse('http://${server.address.host}:${server.port}'),
      );
      const query = RealtimeTrainCongestionQuery(
        lineId: 'seoul-4',
        trainNo: '4123',
      );

      final snapshot = await repository.trainCongestion(query);
      expect(snapshot.cars.single.ratePercent, 35.5);

      returnError = true;
      await expectLater(
        repository.trainCongestion(query),
        throwsA(isA<RealtimeException>()),
      );
    },
  );

  test(
    'trainPositions와 trainCongestion은 소켓 전송 예외를 네트워크 실패로 분류하고 오류 보고를 생략한다',
    () async {
      final server = await HttpServer.bind(InternetAddress.loopbackIPv4, 0);
      final port = server.port;
      await server.close();

      final repository = RealtimeApiRepository(
        baseUri: Uri.parse(
          'http://${InternetAddress.loopbackIPv4.address}:$port',
        ),
      );
      final reported = <FlutterErrorDetails>[];
      await runWithMobileErrorReporter(reported.add, () async {
        await expectLater(
          repository.trainPositions(
            const RealtimeTrainPositionQuery(
              lineId: 'seoul-4',
              providerLineId: '1004',
              lineName: '4호선',
            ),
          ),
          throwsA(
            isA<RealtimeException>().having(
              (error) => error.isNetworkFailure,
              'isNetworkFailure',
              isTrue,
            ),
          ),
        );
        await expectLater(
          repository.trainCongestion(
            const RealtimeTrainCongestionQuery(
              lineId: 'seoul-4',
              trainNo: '4123',
            ),
          ),
          throwsA(
            isA<RealtimeException>().having(
              (error) => error.isNetworkFailure,
              'isNetworkFailure',
              isTrue,
            ),
          ),
        );
      });

      expect(reported, isEmpty);
    },
  );

  test(
    'trainPositions와 trainCongestion은 비전송 API 예외를 보고하고 isNetworkFailure=false로 닫는다',
    () async {
      final server = await HttpServer.bind(InternetAddress.loopbackIPv4, 0);
      addTearDown(server.close);
      server.listen((request) async {
        request.response
          ..statusCode = HttpStatus.found
          ..headers.set(HttpHeaders.locationHeader, '/redirected');
        await request.response.close();
      });

      final repository = RealtimeApiRepository(
        baseUri: Uri.parse('http://${server.address.host}:${server.port}'),
      );
      final reported = <FlutterErrorDetails>[];
      await runWithMobileErrorReporter(reported.add, () async {
        await expectLater(
          repository.trainPositions(
            const RealtimeTrainPositionQuery(
              lineId: 'seoul-4',
              providerLineId: '1004',
              lineName: '4호선',
            ),
          ),
          throwsA(
            isA<RealtimeException>()
                .having(
                  (error) => error.isNetworkFailure,
                  'isNetworkFailure',
                  isFalse,
                )
                .having(
                  (error) => error.message,
                  'message',
                  '실시간 열차 위치를 불러오지 못했어요.',
                ),
          ),
        );
        await expectLater(
          repository.trainCongestion(
            const RealtimeTrainCongestionQuery(
              lineId: 'seoul-4',
              trainNo: '4123',
            ),
          ),
          throwsA(
            isA<RealtimeException>()
                .having(
                  (error) => error.isNetworkFailure,
                  'isNetworkFailure',
                  isFalse,
                )
                .having(
                  (error) => error.message,
                  'message',
                  '칸별 혼잡도를 불러오지 못했어요.',
                ),
          ),
        );
      });

      expect(reported, hasLength(2));
      expect(
        const RealtimeTrainPositionSnapshot.unavailable().isNetworkFailure,
        isFalse,
      );
      expect(
        const RealtimeTrainPositionSnapshot.unavailable(
          isNetworkFailure: true,
        ).isNetworkFailure,
        isTrue,
      );
      expect(
        const RealtimeTrainCongestionSnapshot(
          status: RealtimeSnapshotStatus.unavailable,
        ).isNetworkFailure,
        isFalse,
      );
    },
  );
}
