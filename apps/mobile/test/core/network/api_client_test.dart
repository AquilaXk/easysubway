import 'dart:async';
import 'dart:convert';
import 'dart:io';
import 'dart:math' as math;

import 'package:easysubway_mobile/core/network/api_client.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  test('ApiClient는 GET 요청에 공통 header와 custom header를 적용한다', () async {
    late String requestedMethod;
    late Uri requestedUri;
    late String? acceptHeader;
    late String? receiptTokenHeader;
    final server = await HttpServer.bind(InternetAddress.loopbackIPv4, 0);
    addTearDown(server.close);

    server.listen((request) async {
      requestedMethod = request.method;
      requestedUri = request.uri;
      acceptHeader = request.headers.value(HttpHeaders.acceptHeader);
      receiptTokenHeader = request.headers.value(
        'X-Easysubway-Report-Receipt-Token',
      );
      request.response
        ..statusCode = HttpStatus.ok
        ..headers.contentType = ContentType.json
        ..write(
          jsonEncode({
            'success': true,
            'data': {'id': 'report-1', 'status': 'ACCEPTED'},
          }),
        );
      await request.response.close();
    });

    final client = ApiClient(
      baseUri: Uri.parse('http://${server.address.host}:${server.port}'),
    );

    final response = await client.getJson(
      '/api/v1/reports/report-1',
      headers: const {'X-Easysubway-Report-Receipt-Token': 'receipt-token-1'},
    );

    expect(requestedMethod, 'GET');
    expect(requestedUri.path, '/api/v1/reports/report-1');
    expect(acceptHeader, ContentType.json.mimeType);
    expect(receiptTokenHeader, 'receipt-token-1');
    expect(response.statusCode, HttpStatus.ok);
    expect(response.jsonBody, {
      'success': true,
      'data': {'id': 'report-1', 'status': 'ACCEPTED'},
    });
  });

  test('ApiClient는 POST 요청에 JSON body와 공통 header를 적용한다', () async {
    late String requestedMethod;
    late Uri requestedUri;
    late String? acceptHeader;
    late ContentType? contentType;
    late Map<String, Object?> requestBody;
    final server = await HttpServer.bind(InternetAddress.loopbackIPv4, 0);
    addTearDown(server.close);

    server.listen((request) async {
      requestedMethod = request.method;
      requestedUri = request.uri;
      acceptHeader = request.headers.value(HttpHeaders.acceptHeader);
      contentType = request.headers.contentType;
      requestBody =
          jsonDecode(await utf8.decodeStream(request)) as Map<String, Object?>;
      request.response
        ..statusCode = HttpStatus.created
        ..headers.contentType = ContentType.json
        ..write(
          jsonEncode({
            'success': true,
            'data': {'id': 'report-1'},
          }),
        );
      await request.response.close();
    });

    final client = ApiClient(
      baseUri: Uri.parse('http://${server.address.host}:${server.port}'),
    );

    final response = await client.postJson(
      '/api/v1/reports',
      body: const {
        'stationId': 'station-sangnoksu',
        'description': '문이 열리지 않습니다.',
      },
    );

    expect(requestedMethod, 'POST');
    expect(requestedUri.path, '/api/v1/reports');
    expect(acceptHeader, ContentType.json.mimeType);
    expect(contentType?.mimeType, ContentType.json.mimeType);
    expect(requestBody['stationId'], 'station-sangnoksu');
    expect(requestBody['description'], '문이 열리지 않습니다.');
    expect(response.statusCode, HttpStatus.created);
    expect(response.jsonBody, {
      'success': true,
      'data': {'id': 'report-1'},
    });
  });

  test('ApiClient는 성공한 204 빈 body를 JSON decode하지 않는다', () async {
    final server = await HttpServer.bind(InternetAddress.loopbackIPv4, 0);
    addTearDown(server.close);
    server.listen((request) async {
      request.response.statusCode = HttpStatus.noContent;
      await request.response.close();
    });
    final client = ApiClient(
      baseUri: Uri.parse('http://${server.address.host}:${server.port}'),
    );

    final response = await client.postJson(
      '/api/ads/events',
      body: const {
        'placement': 'route-result-bottom',
        'creativeId': 'creative-1',
        'eventType': 'IMPRESSION',
      },
    );

    expect(response.statusCode, HttpStatus.noContent);
    expect(response.jsonBody, isNull);
    expect(response.isSuccess, isTrue);
  });

  test('ApiClient는 PUT 요청에 JSON body와 공통 header를 적용한다', () async {
    late String requestedMethod;
    late Uri requestedUri;
    late String? acceptHeader;
    late String? authorizationHeader;
    late ContentType? contentType;
    late Map<String, Object?> requestBody;
    final server = await HttpServer.bind(InternetAddress.loopbackIPv4, 0);
    addTearDown(server.close);

    server.listen((request) async {
      requestedMethod = request.method;
      requestedUri = request.uri;
      acceptHeader = request.headers.value(HttpHeaders.acceptHeader);
      authorizationHeader = request.headers.value(
        HttpHeaders.authorizationHeader,
      );
      contentType = request.headers.contentType;
      requestBody =
          jsonDecode(await utf8.decodeStream(request)) as Map<String, Object?>;
      request.response
        ..statusCode = HttpStatus.ok
        ..headers.contentType = ContentType.json
        ..write(
          jsonEncode({
            'success': true,
            'data': {'stationId': 'station-sangnoksu'},
          }),
        );
      await request.response.close();
    });

    final client = ApiClient(
      baseUri: Uri.parse('http://${server.address.host}:${server.port}'),
    );

    final response = await client.putJson(
      '/api/v1/me/favorites/stations/station-sangnoksu',
      body: const {'source': 'station-detail'},
      headers: const {HttpHeaders.authorizationHeader: 'Basic token-1'},
    );

    expect(requestedMethod, 'PUT');
    expect(
      requestedUri.path,
      '/api/v1/me/favorites/stations/station-sangnoksu',
    );
    expect(acceptHeader, ContentType.json.mimeType);
    expect(authorizationHeader, 'Basic token-1');
    expect(contentType?.mimeType, ContentType.json.mimeType);
    expect(requestBody, {'source': 'station-detail'});
    expect(response.statusCode, HttpStatus.ok);
    expect(response.jsonBody, {
      'success': true,
      'data': {'stationId': 'station-sangnoksu'},
    });
  });

  test('ApiClient는 PUT bytes 요청에 body와 upload header를 적용한다', () async {
    late String requestedMethod;
    late Uri requestedUri;
    late String? checksumHeader;
    late ContentType? contentType;
    late int? contentLength;
    late List<int> requestBody;
    final server = await HttpServer.bind(InternetAddress.loopbackIPv4, 0);
    addTearDown(server.close);

    server.listen((request) async {
      requestedMethod = request.method;
      requestedUri = request.uri;
      checksumHeader = request.headers.value('x-amz-checksum-sha256');
      contentType = request.headers.contentType;
      contentLength = request.headers.contentLength;
      requestBody = await request.fold<List<int>>(
        <int>[],
        (bytes, chunk) => bytes..addAll(chunk),
      );
      request.response.statusCode = HttpStatus.created;
      await request.response.close();
    });

    final client = ApiClient(
      baseUri: Uri.parse('http://${server.address.host}:${server.port}'),
    );

    final response = await client.putBytes(
      Uri.parse('http://${server.address.host}:${server.port}/uploads/photo'),
      body: const [1, 2, 3, 4],
      contentType: ContentType('image', 'jpeg'),
      headers: const {'x-amz-checksum-sha256': 'checksum-1'},
    );

    expect(requestedMethod, 'PUT');
    expect(requestedUri.path, '/uploads/photo');
    expect(checksumHeader, 'checksum-1');
    expect(contentType?.mimeType, 'image/jpeg');
    expect(contentLength, 4);
    expect(requestBody, [1, 2, 3, 4]);
    expect(response.statusCode, HttpStatus.created);
    expect(response.isSuccess, isTrue);
  });

  test('ApiClient는 DELETE 요청에 공통 timeout과 JSON decode 경계를 적용한다', () async {
    late String requestedMethod;
    late Uri requestedUri;
    late String? acceptHeader;
    late String? authorizationHeader;
    final server = await HttpServer.bind(InternetAddress.loopbackIPv4, 0);
    addTearDown(server.close);

    server.listen((request) async {
      requestedMethod = request.method;
      requestedUri = request.uri;
      acceptHeader = request.headers.value(HttpHeaders.acceptHeader);
      authorizationHeader = request.headers.value(
        HttpHeaders.authorizationHeader,
      );
      request.response
        ..statusCode = HttpStatus.ok
        ..headers.contentType = ContentType.json
        ..write(
          jsonEncode({
            'success': true,
            'data': {'userId': 'anonymous-user-1'},
          }),
        );
      await request.response.close();
    });

    final client = ApiClient(
      baseUri: Uri.parse('http://${server.address.host}:${server.port}'),
    );

    final response = await client.deleteJson(
      '/api/v1/me',
      headers: const {HttpHeaders.authorizationHeader: 'Bearer secret-token'},
    );

    expect(requestedMethod, 'DELETE');
    expect(requestedUri.path, '/api/v1/me');
    expect(acceptHeader, ContentType.json.mimeType);
    expect(authorizationHeader, 'Bearer secret-token');
    expect(response.statusCode, HttpStatus.ok);
    expect(response.jsonBody, {
      'success': true,
      'data': {'userId': 'anonymous-user-1'},
    });
  });

  test('ApiResponse는 success/data envelope만 추출한다', () {
    final response = const ApiResponse(
      statusCode: HttpStatus.ok,
      jsonBody: {
        'success': true,
        'data': {'id': 'route-1'},
      },
    );

    expect(
      response.requireSuccessData(
        expectedStatusCode: HttpStatus.ok,
        errorFactory: () => const FormatException('invalid envelope'),
      ),
      {'id': 'route-1'},
    );
    expect(
      () =>
          const ApiResponse(
            statusCode: HttpStatus.created,
            jsonBody: {'success': true, 'data': null},
          ).requireSuccessData(
            expectedStatusCode: HttpStatus.ok,
            errorFactory: () => const FormatException('invalid envelope'),
          ),
      throwsFormatException,
    );
    expect(
      () =>
          const ApiResponse(
            statusCode: HttpStatus.ok,
            jsonBody: {'success': false},
          ).requireSuccessData(
            expectedStatusCode: HttpStatus.ok,
            errorFactory: () => const FormatException('invalid envelope'),
          ),
      throwsFormatException,
    );
  });

  test('ApiClient 예외는 인증 토큰을 노출하지 않는다', () async {
    final server = await HttpServer.bind(InternetAddress.loopbackIPv4, 0);
    addTearDown(server.close);

    server.listen((request) async {
      request.response
        ..statusCode = HttpStatus.ok
        ..headers.contentType = ContentType.json
        ..write('not-json');
      await request.response.close();
    });

    final client = ApiClient(
      baseUri: Uri.parse('http://${server.address.host}:${server.port}'),
    );

    await expectLater(
      client.deleteJson(
        '/api/v1/me',
        headers: const {
          HttpHeaders.authorizationHeader: 'Bearer sensitive-access-token',
        },
      ),
      throwsA(
        isA<ApiException>()
            .having(
              (error) => error.toString(),
              'error text',
              isNot(contains('sensitive-access-token')),
            )
            .having(
              (error) => error.toString(),
              'error text',
              isNot(contains('Bearer')),
            ),
      ),
    );
  });

  test('ApiClient 예외 문구는 사용자에게 개발 용어를 보이지 않는다', () async {
    final server = await HttpServer.bind(InternetAddress.loopbackIPv4, 0);
    addTearDown(server.close);

    server.listen((request) async {
      request.response
        ..statusCode = HttpStatus.ok
        ..headers.contentType = ContentType.json
        ..write('not-json');
      await request.response.close();
    });

    final client = ApiClient(
      baseUri: Uri.parse('http://${server.address.host}:${server.port}'),
    );

    await expectLater(
      client.getJson('/stations'),
      throwsA(
        isA<ApiException>()
            .having((error) => error.message, 'message', isNot(contains('API')))
            .having(
              (error) => error.message,
              'message',
              isNot(contains('JSON')),
            ),
      ),
    );
  });

  test('maxResponseBytes 초과 응답이나 잘못된 UTF-8 바이트는 ApiException으로 거부한다', () async {
    final server = await HttpServer.bind(InternetAddress.loopbackIPv4, 0);
    addTearDown(server.close);
    server.listen((request) async {
      if (request.uri.path == '/oversized') {
        request.response
          ..statusCode = HttpStatus.ok
          ..headers.contentType = ContentType.json
          ..add(utf8.encode(jsonEncode({'payload': 'x' * 64})));
      } else {
        request.response
          ..statusCode = HttpStatus.ok
          ..add([0xff, 0xfe]);
      }
      await request.response.close();
    });

    final client = ApiClient(
      baseUri: Uri.parse('http://${server.address.host}:${server.port}'),
      maxResponseBytes: 16,
    );
    addTearDown(() => client.close(force: true));

    await expectLater(
      client.getJson('/oversized'),
      throwsA(isA<ApiException>()),
    );
    await expectLater(
      client.getJson('/invalid-utf8'),
      throwsA(isA<ApiException>()),
    );
  });

  test('응답 본문 수신이 timeout을 넘기면 구독을 취소하고 ApiException을 던진다', () async {
    final server = await HttpServer.bind(InternetAddress.loopbackIPv4, 0);
    final releaseBody = Completer<void>();
    addTearDown(() async {
      if (!releaseBody.isCompleted) releaseBody.complete();
      await server.close(force: true);
    });
    server.listen((request) async {
      request.response
        ..bufferOutput = false
        ..statusCode = HttpStatus.ok
        ..headers.contentType = ContentType.json
        ..add([123]);
      await request.response.flush();
      await releaseBody.future;
      await request.response.close();
    });

    final client = ApiClient(
      baseUri: Uri.parse('http://${server.address.host}:${server.port}'),
      timeout: const Duration(milliseconds: 50),
    );
    addTearDown(() => client.close(force: true));

    await expectLater(
      client.getJson('/slow-body'),
      throwsA(
        isA<ApiException>().having(
          (error) => error.cause,
          'cause',
          isA<TimeoutException>(),
        ),
      ),
    );
  });

  test('close는 자체 생성 HttpClient만 닫고 주입된 HttpClient는 유지한다', () async {
    final server = await HttpServer.bind(InternetAddress.loopbackIPv4, 0);
    addTearDown(server.close);
    server.listen((request) async {
      request.response
        ..statusCode = HttpStatus.ok
        ..headers.contentType = ContentType.json
        ..write('{"ok":true}');
      await request.response.close();
    });
    final baseUri = Uri.parse('http://${server.address.host}:${server.port}');

    final ownedClient = ApiClient(baseUri: baseUri);
    ownedClient.close(force: true);
    await expectLater(
      ownedClient.getJson('/stations'),
      throwsA(isA<ApiException>()),
    );

    final externalHttpClient = HttpClient();
    addTearDown(() => externalHttpClient.close(force: true));
    final injectedClient = ApiClient(
      baseUri: baseUri,
      httpClient: externalHttpClient,
    );
    injectedClient.close(force: true);

    final response = await injectedClient.getJson('/stations');
    expect(response.isOk, isTrue);
    expect(response.jsonBody, {'ok': true});
  });

  test('ApiClient는 프로덕션 비-HTTPS와 비-루프백 HTTP를 거부한다', () {
    expect(
      () => ApiClient(
        baseUri: Uri.parse('http://127.0.0.1:8080'),
        isReleaseMode: true,
      ),
      throwsA(isA<ApiException>()),
    );
    expect(
      () => ApiClient(
        baseUri: Uri.parse('http://api.easysubway.example'),
        isReleaseMode: false,
      ),
      throwsA(isA<ApiException>()),
    );
    expect(
      () => ApiClient(
        baseUri: Uri.parse('https://api.easysubway.example'),
        isReleaseMode: true,
      ).close(),
      returnsNormally,
    );
  });

  test('ApiClient는 상대 경로 해석 시 동일 출처 이탈과 스킴 다운그레이드를 차단한다', () async {
    final client = ApiClient(
      baseUri: Uri.parse('https://api.easysubway.example:8443/v1'),
    );
    addTearDown(client.close);

    for (final escapedPath in [
      'https://evil.example/steal',
      '//evil.example/steal',
      'http://api.easysubway.example:8443/v1/downgrade',
      'https://api.easysubway.example:9443/v1/port-escape',
    ]) {
      await expectLater(
        client.getJson(escapedPath),
        throwsA(isA<ApiException>()),
        reason: 'should reject cross-origin target $escapedPath',
      );
    }

    await expectLater(
      client.putBytes(
        Uri.parse('http://uploads.easysubway.example/photo'),
        body: const [1, 2, 3],
        contentType: ContentType.binary,
      ),
      throwsA(isA<ApiException>()),
    );

    await expectLater(
      client.getJson('http://[::1'),
      throwsA(isA<ApiException>()),
    );
    expect(
      () => ApiClient(baseUri: Uri.parse('/relative-no-host')),
      throwsA(isA<ApiException>()),
    );
    expect(
      () => ApiClient(
        baseUri: Uri.parse('https://user:pass@api.easysubway.example'),
      ),
      throwsA(isA<ApiException>()),
    );
  });

  test('ApiClient는 3xx 리다이렉트를 따라가지 않고 Fail-Closed로 거부한다', () async {
    var redirectedTargetHits = 0;
    final server = await HttpServer.bind(InternetAddress.loopbackIPv4, 0);
    addTearDown(server.close);

    server.listen((request) async {
      if (request.uri.path == '/redirect') {
        request.response
          ..statusCode = HttpStatus.found
          ..headers.set(HttpHeaders.locationHeader, '/target');
        await request.response.close();
        return;
      }
      if (request.uri.path == '/upload-redirect') {
        request.response
          ..statusCode = HttpStatus.temporaryRedirect
          ..headers.set(HttpHeaders.locationHeader, '/target');
        await request.response.close();
        return;
      }
      redirectedTargetHits += 1;
      request.response
        ..statusCode = HttpStatus.ok
        ..headers.contentType = ContentType.json
        ..write('{"ok":true}');
      await request.response.close();
    });

    final client = ApiClient(
      baseUri: Uri.parse('http://${server.address.host}:${server.port}'),
    );
    addTearDown(() => client.close(force: true));

    await expectLater(
      client.getJson('/redirect'),
      throwsA(isA<ApiException>()),
    );
    await expectLater(
      client.putBytes(
        Uri.parse(
          'http://${server.address.host}:${server.port}/upload-redirect',
        ),
        body: const [1, 2],
        contentType: ContentType.binary,
      ),
      throwsA(isA<ApiException>()),
    );
    expect(redirectedTargetHits, 0);
  });

  test(
    'ApiClient _readResponseBody는 상한 초과 후 추가 청크·onDone이 도착해도 이중 완료 예외를 내지 않는다',
    () async {
      final server = await HttpServer.bind(InternetAddress.loopbackIPv4, 0);
      addTearDown(server.close);
      server.listen((request) async {
        request.response.statusCode = HttpStatus.ok;
        request.response.headers.contentType = ContentType.json;
        request.response.add(utf8.encode('{"a":"${'x' * 64}'));
        await request.response.flush();
        request.response.add(utf8.encode('${'y' * 64}"}'));
        await request.response.close();
      });

      final client = ApiClient(
        baseUri: Uri.parse('http://${server.address.host}:${server.port}'),
        maxResponseBytes: 16,
      );
      addTearDown(() => client.close(force: true));

      await expectLater(
        client.getJson('/oversized-multi-chunk'),
        throwsA(isA<ApiException>()),
      );

      final clientWithFake = ApiClient(
        baseUri: Uri.parse('https://api.easysubway.example'),
        httpClient: _PostCancelEventHttpClient(),
        maxResponseBytes: 8,
      );
      await expectLater(
        clientWithFake.getJson('/deterministic-double-complete'),
        throwsA(
          isA<ApiException>().having(
            (e) => e.message,
            'message',
            '받은 정보가 너무 커서 처리하지 못했어요.',
          ),
        ),
      );
    },
  );

  test(
    'GET 요청은 503·429 일시 오류와 Retry-After(초·HTTP-Date·상한·무효)를 준수하며 최대 2회 재시도한다',
    () async {
      final sleeps = <Duration>[];
      var attempt = 0;
      final server = await HttpServer.bind(InternetAddress.loopbackIPv4, 0);
      addTearDown(server.close);
      server.listen((request) async {
        attempt++;
        if (request.uri.path == '/retry-backoff') {
          if (attempt <= 2) {
            request.response
              ..statusCode = HttpStatus.serviceUnavailable
              ..headers.contentType = ContentType.json
              ..write('{"error":"busy"}');
            await request.response.close();
            return;
          }
          request.response
            ..statusCode = HttpStatus.ok
            ..headers.contentType = ContentType.json
            ..write('{"ok":true}');
          await request.response.close();
          return;
        }
        if (request.uri.path == '/retry-after-seconds') {
          if (attempt == 1) {
            request.response
              ..statusCode = HttpStatus.tooManyRequests
              ..headers.set(HttpHeaders.retryAfterHeader, '2');
            await request.response.close();
            return;
          }
          if (attempt == 2) {
            request.response
              ..statusCode = HttpStatus.tooManyRequests
              ..headers.set(HttpHeaders.retryAfterHeader, '999');
            await request.response.close();
            return;
          }
          request.response
            ..statusCode = HttpStatus.ok
            ..headers.contentType = ContentType.json
            ..write('{"ok":true}');
          await request.response.close();
          return;
        }
        if (request.uri.path == '/retry-after-date') {
          if (attempt == 1) {
            request.response
              ..statusCode = HttpStatus.serviceUnavailable
              ..headers.set(
                HttpHeaders.retryAfterHeader,
                HttpDate.format(DateTime.utc(2026, 7, 10, 10, 0, 3)),
              );
            await request.response.close();
            return;
          }
          if (attempt == 2) {
            request.response
              ..statusCode = HttpStatus.badGateway
              ..headers.set(HttpHeaders.retryAfterHeader, 'not-a-date');
            await request.response.close();
            return;
          }
          request.response
            ..statusCode = HttpStatus.ok
            ..headers.contentType = ContentType.json
            ..write('{"ok":true}');
          await request.response.close();
          return;
        }
        if (request.uri.path == '/retry-after-none') {
          request.response.statusCode = HttpStatus.gatewayTimeout;
          await request.response.close();
          return;
        }
        request.response
          ..statusCode = HttpStatus.gatewayTimeout
          ..headers.set(HttpHeaders.retryAfterHeader, '0');
        await request.response.close();
      });

      final client = ApiClient(
        baseUri: Uri.parse('http://${server.address.host}:${server.port}'),
        retrySleep: (delay) async => sleeps.add(delay),
        jitterRandom: math.Random(42),
        now: () => DateTime.utc(2026, 7, 10, 10, 0, 0),
      );
      addTearDown(() => client.close(force: true));

      final backoffResp = await client.getJson('/retry-backoff');
      expect(backoffResp.isOk, isTrue);
      expect(attempt, 3);
      expect(sleeps, hasLength(2));
      expect(sleeps[0].inMilliseconds, inInclusiveRange(250, 313));
      expect(sleeps[1].inMilliseconds, inInclusiveRange(750, 938));

      attempt = 0;
      sleeps.clear();
      final secondsResp = await client.getJson('/retry-after-seconds');
      expect(secondsResp.isOk, isTrue);
      expect(sleeps, [const Duration(seconds: 2), const Duration(seconds: 5)]);

      attempt = 0;
      sleeps.clear();
      final dateResp = await client.getJson('/retry-after-date');
      expect(dateResp.isOk, isTrue);
      expect(sleeps[0], const Duration(seconds: 3));
      expect(sleeps[1].inMilliseconds, inInclusiveRange(750, 938));

      // 재시도 상한 소진 시 마지막 504 응답을 반환한다.
      attempt = 0;
      sleeps.clear();
      final exhausted = await client.getJson('/always-504');
      expect(exhausted.statusCode, HttpStatus.gatewayTimeout);
      expect(attempt, 3);
      expect(sleeps, [Duration.zero, Duration.zero]);

      // 기본 지연 표 길이보다 많은 재시도(3회)를 허용하면 마지막 기본 지연(750ms+jitter)으로 고정된다.
      attempt = 0;
      sleeps.clear();
      final extendedClient = ApiClient(
        baseUri: Uri.parse('http://${server.address.host}:${server.port}'),
        maxGetRetries: 3,
        retrySleep: (delay) async => sleeps.add(delay),
        jitterRandom: math.Random(1),
      );
      addTearDown(() => extendedClient.close(force: true));
      final extendedResp = await extendedClient.getJson('/retry-after-none');
      expect(extendedResp.statusCode, HttpStatus.gatewayTimeout);
      expect(sleeps, hasLength(3));
      expect(sleeps[2].inMilliseconds, inInclusiveRange(750, 938));
    },
  );

  test(
    'GET 요청은 일시 전송 오류(SocketException·HttpException·TimeoutException)에서 재시도하고 POST/PUT/DELETE는 절대 재시도하지 않는다',
    () async {
      final sleeps = <Duration>[];
      var getHits = 0;
      var nonGetHits = 0;
      final fakeClient = _RetryScenarioHttpClient(
        onRequest: (method, uri) {
          if (method == 'GET') {
            getHits++;
            if (uri.path == '/socket-recover' && getHits == 1) {
              throw const SocketException('tunnel drop');
            }
            if (uri.path == '/http-recover' && getHits == 1) {
              throw const HttpException('connection reset');
            }
            if (uri.path == '/http-fail') {
              throw const HttpException('persistent reset');
            }
            if (uri.path == '/socket-fail') {
              throw const SocketException('offline');
            }
            return _OkJsonHttpClientRequest('{"ok":true}');
          }
          nonGetHits++;
          if (uri.path == '/post-503') {
            return _StatusHttpClientRequest(HttpStatus.serviceUnavailable);
          }
          throw const SocketException('non-get drop');
        },
      );
      final client = ApiClient(
        baseUri: Uri.parse('https://api.easysubway.example'),
        httpClient: fakeClient,
        retrySleep: (delay) async => sleeps.add(delay),
        jitterRandom: math.Random(7),
      );

      final socketRecovered = await client.getJson('/socket-recover');
      expect(socketRecovered.isOk, isTrue);
      expect(getHits, 2);

      getHits = 0;
      final httpRecovered = await client.getJson('/http-recover');
      expect(httpRecovered.isOk, isTrue);
      expect(getHits, 2);

      getHits = 0;
      await expectLater(
        client.getJson('/http-fail'),
        throwsA(isA<ApiException>()),
      );
      expect(getHits, 3);

      getHits = 0;
      await expectLater(
        client.getJson('/socket-fail'),
        throwsA(isA<ApiException>()),
      );
      expect(getHits, 3);

      // 비-GET(POST/PUT/DELETE)는 503·전송 오류에도 정확히 1회만 호출한다.
      nonGetHits = 0;
      final post503 = await client.postJson('/post-503', body: const {'a': 1});
      expect(post503.statusCode, HttpStatus.serviceUnavailable);
      expect(nonGetHits, 1);

      nonGetHits = 0;
      await expectLater(
        client.putJson('/put-drop', body: const {'a': 1}),
        throwsA(isA<ApiException>()),
      );
      expect(nonGetHits, 1);

      nonGetHits = 0;
      await expectLater(
        client.deleteJson('/delete-drop'),
        throwsA(isA<ApiException>()),
      );
      expect(nonGetHits, 1);
    },
  );
}

class _RetryScenarioHttpClient implements HttpClient {
  _RetryScenarioHttpClient({required this.onRequest});

  final HttpClientRequest Function(String method, Uri uri) onRequest;

  @override
  Future<HttpClientRequest> getUrl(Uri url) async => onRequest('GET', url);

  @override
  Future<HttpClientRequest> postUrl(Uri url) async => onRequest('POST', url);

  @override
  Future<HttpClientRequest> putUrl(Uri url) async => onRequest('PUT', url);

  @override
  Future<HttpClientRequest> deleteUrl(Uri url) async =>
      onRequest('DELETE', url);

  @override
  dynamic noSuchMethod(Invocation invocation) => super.noSuchMethod(invocation);
}

class _OkJsonHttpClientRequest implements HttpClientRequest {
  _OkJsonHttpClientRequest(this._body);

  final String _body;
  final _FakeApiHeaders _headers = _FakeApiHeaders();

  @override
  bool followRedirects = true;

  @override
  HttpHeaders get headers => _headers;

  @override
  void write(Object? object) {}

  @override
  Future<HttpClientResponse> close() async => _StaticHttpClientResponse(
    statusCode: HttpStatus.ok,
    bodyBytes: utf8.encode(_body),
  );

  @override
  dynamic noSuchMethod(Invocation invocation) => super.noSuchMethod(invocation);
}

class _StatusHttpClientRequest implements HttpClientRequest {
  _StatusHttpClientRequest(this._statusCode);

  final int _statusCode;
  final _FakeApiHeaders _headers = _FakeApiHeaders();

  @override
  bool followRedirects = true;

  @override
  HttpHeaders get headers => _headers;

  @override
  void write(Object? object) {}

  @override
  Future<HttpClientResponse> close() async => _StaticHttpClientResponse(
    statusCode: _statusCode,
    bodyBytes: const <int>[],
  );

  @override
  dynamic noSuchMethod(Invocation invocation) => super.noSuchMethod(invocation);
}

class _StaticHttpClientResponse extends Stream<List<int>>
    implements HttpClientResponse {
  _StaticHttpClientResponse({
    required this.statusCode,
    required this.bodyBytes,
  });

  @override
  final int statusCode;
  final List<int> bodyBytes;
  final _FakeApiHeaders _headers = _FakeApiHeaders();

  @override
  HttpHeaders get headers => _headers;

  @override
  StreamSubscription<List<int>> listen(
    void Function(List<int> event)? onData, {
    Function? onError,
    void Function()? onDone,
    bool? cancelOnError,
  }) {
    return Stream<List<int>>.fromIterable([
      if (bodyBytes.isNotEmpty) bodyBytes,
    ]).listen(
      onData,
      onError: onError,
      onDone: onDone,
      cancelOnError: cancelOnError,
    );
  }

  @override
  dynamic noSuchMethod(Invocation invocation) => super.noSuchMethod(invocation);
}

class _PostCancelEventHttpClient implements HttpClient {
  @override
  Future<HttpClientRequest> getUrl(Uri url) async =>
      _PostCancelEventHttpClientRequest();

  @override
  dynamic noSuchMethod(Invocation invocation) => super.noSuchMethod(invocation);
}

class _PostCancelEventHttpClientRequest implements HttpClientRequest {
  final _FakeApiHeaders _headers = _FakeApiHeaders();

  @override
  bool followRedirects = true;

  @override
  HttpHeaders get headers => _headers;

  @override
  Future<HttpClientResponse> close() async =>
      _PostCancelEventHttpClientResponse();

  @override
  dynamic noSuchMethod(Invocation invocation) => super.noSuchMethod(invocation);
}

class _FakeApiHeaders implements HttpHeaders {
  @override
  ContentType? contentType;

  @override
  void set(String name, Object value, {bool preserveHeaderCase = false}) {}

  @override
  String? value(String name) => null;

  @override
  dynamic noSuchMethod(Invocation invocation) => super.noSuchMethod(invocation);
}

class _PostCancelEventHttpClientResponse extends Stream<List<int>>
    implements HttpClientResponse {
  final _FakeApiHeaders _headers = _FakeApiHeaders();

  @override
  int get statusCode => HttpStatus.ok;

  @override
  HttpHeaders get headers => _headers;

  @override
  StreamSubscription<List<int>> listen(
    void Function(List<int> event)? onData, {
    Function? onError,
    void Function()? onDone,
    bool? cancelOnError,
  }) {
    final subscription = _NoopStreamSubscription();
    scheduleMicrotask(() {
      onData?.call(utf8.encode('1234567890'));
      // cancel() 호출 뒤에도 스트림이 추가 청크·오류·완료 이벤트를 보내는 경합을 결정적으로 재현한다.
      onData?.call(utf8.encode('extra-after-limit'));
      if (onError != null) {
        onError(const SocketException('late error'), StackTrace.empty);
      }
      onDone?.call();
    });
    return subscription;
  }

  @override
  dynamic noSuchMethod(Invocation invocation) => super.noSuchMethod(invocation);
}

class _NoopStreamSubscription implements StreamSubscription<List<int>> {
  @override
  Future<void> cancel() async {}

  @override
  dynamic noSuchMethod(Invocation invocation) => super.noSuchMethod(invocation);
}
