import 'dart:async';
import 'dart:convert';
import 'dart:io';

import 'package:crypto/crypto.dart';
import 'package:easysubway_mobile/core/database/user/user_database.dart'
    as user_db;
import 'package:easysubway_mobile/core/datapack/bundled_data_pack_freshness.dart';
import 'package:easysubway_mobile/core/datapack/canonical_json.dart';
import 'package:easysubway_mobile/core/datapack/data_pack_client.dart';
import 'package:easysubway_mobile/core/datapack/data_pack_manifest.dart';
import 'package:easysubway_mobile/core/datapack/data_pack_update_state.dart';
import 'package:flutter_test/flutter_test.dart';

Map<String, Object?> _minimalFixturePackJson({String id = 'nationwide'}) {
  return {
    'id': id,
    'version': '1',
    'url': 'catalog/$id-v1.sqlite.gz',
    'sha256': 'a' * 64,
    'sqliteSha256': 'b' * 64,
    'artifactKind': 'fixture',
    'schemaVersion': '1',
    'requiredTables': ['catalog_metadata'],
  };
}

Map<String, Object?> _signedV2ClientManifest({
  required int releaseSequence,
  required List<Map<String, Object?>> packs,
  String publishedAt = '2026-07-01T00:00:00.000Z',
  String expiresAt = '2026-08-01T00:00:00.000Z',
  String? softExpiresAt,
  Map<String, Object?>? activePack,
}) {
  final body = <String, Object?>{
    'manifestVersion': 2,
    'channel': 'production',
    'releaseSequence': releaseSequence,
    'publishedAt': publishedAt,
    'expiresAt': expiresAt,
    'softExpiresAt': ?softExpiresAt,
    'keyId': 'fixture-key-1',
    'ttlSeconds': 60,
    'activePack': ?activePack,
    'packs': packs,
  };
  final canonical = canonicalDataPackJson(body);
  return {
    ...body,
    'signature': {
      'algorithm': 'sha256-manifest-v2',
      'value': sha256.convert(utf8.encode(canonical)).toString(),
    },
  };
}

void main() {
  test('manifest 요청은 Cache-Control: no-cache 헤더를 포함한다', () async {
    final capturedCacheControl = <String?>[];

    final server = await HttpServer.bind(InternetAddress.loopbackIPv4, 0);
    addTearDown(server.close);
    server.listen((request) async {
      if (request.uri.path == '/manifest.json') {
        capturedCacheControl.add(
          request.headers.value(HttpHeaders.cacheControlHeader),
        );
        request.response
          ..statusCode = HttpStatus.ok
          ..headers.contentType = ContentType.json
          ..write(
            jsonEncode({
              'ttlSeconds': 60,
              'packs': [_minimalFixturePackJson()],
            }),
          );
        await request.response.close();
        return;
      }
      request.response.statusCode = HttpStatus.notFound;
      await request.response.close();
    });

    final userDatabase = user_db.UserDatabase.memory();
    addTearDown(userDatabase.close);
    final stateRepository = DataPackUpdateStateRepository(
      userDatabase: userDatabase,
      now: () => DateTime.utc(2026, 7, 6, 10),
    );
    final client = DataPackClient(
      manifestUri: Uri.parse(
        'http://${server.address.host}:${server.port}/manifest.json',
      ),
      stateRepository: stateRepository,
      now: () => DateTime.utc(2026, 7, 6, 10),
    );

    await client.fetchManifestIfNeeded();

    expect(capturedCacheControl, hasLength(1));
    expect(capturedCacheControl.single, 'no-cache');
  });

  // 이슈 #2528: jsonEncode의 JsonUnsupportedObjectError는 Error라서 fetchManifest의
  // `on FormatException` 핸들러를 우회하고 app_bootstrap의 광역 catch까지 새어 나갔다.
  // 정준화가 FormatException으로 정규화하면 여기서 DataPackClientException이 된다.
  test('유한하지 않은 숫자가 든 매니페스트는 DataPackClientException으로 분류된다', () async {
    const body =
        '{"manifestVersion":2,"ttlSeconds":60,"packs":[],"keyId":"production-v1",'
        '"overflow":1e400,'
        '"signature":{"algorithm":"sha256-manifest-v2","value":"deadbeef"}}';

    final server = await HttpServer.bind(InternetAddress.loopbackIPv4, 0);
    addTearDown(server.close);
    server.listen((request) async {
      request.response
        ..statusCode = HttpStatus.ok
        ..headers.contentType = ContentType.json
        ..write(body);
      await request.response.close();
    });

    final userDatabase = user_db.UserDatabase.memory();
    addTearDown(userDatabase.close);
    final client = DataPackClient(
      manifestUri: Uri.parse(
        'http://${server.address.host}:${server.port}/manifest.json',
      ),
      stateRepository: DataPackUpdateStateRepository(
        userDatabase: userDatabase,
        now: () => DateTime.utc(2026, 7, 6, 10),
      ),
      now: () => DateTime.utc(2026, 7, 6, 10),
    );

    await expectLater(
      client.fetchManifestIfNeeded(),
      throwsA(isA<DataPackClientException>()),
    );
  });

  test(
    '매니페스트 크기가 maxResponseBytes를 넘거나 UTF-8이 잘못되면 예외를 던지고 304/500 응답을 정리한다',
    () async {
      final userDatabase = user_db.UserDatabase.memory();
      addTearDown(userDatabase.close);
      var currentTime = DateTime.utc(2026, 7, 6, 10);
      final stateRepository = DataPackUpdateStateRepository(
        userDatabase: userDatabase,
        now: () => currentTime,
      );
      var mode = 'oversized';
      var serverHits = 0;
      final server = await HttpServer.bind(InternetAddress.loopbackIPv4, 0);
      addTearDown(server.close);
      server.listen((request) async {
        serverHits += 1;
        switch (mode) {
          case 'oversized':
            request.response
              ..statusCode = HttpStatus.ok
              ..add(utf8.encode('{"payload":"${'a' * 64}"}'));
          case 'invalid-utf8':
            request.response
              ..statusCode = HttpStatus.ok
              ..add([0xff, 0xfe]);
          case 'not-modified':
            request.response
              ..statusCode = HttpStatus.notModified
              ..write('ignored body');
          case 'server-error':
            request.response
              ..statusCode = HttpStatus.internalServerError
              ..write('server error body');
        }
        await request.response.close();
      });

      final manifestUri = Uri.parse(
        'http://${server.address.host}:${server.port}/manifest.json',
      );
      final boundedClient = DataPackClient(
        manifestUri: manifestUri,
        stateRepository: stateRepository,
        now: () => currentTime,
        maxResponseBytes: 16,
      );

      await expectLater(
        boundedClient.fetchManifestIfNeeded(),
        throwsA(isA<DataPackClientException>()),
      );

      mode = 'invalid-utf8';
      await expectLater(
        boundedClient.fetchManifestIfNeeded(),
        throwsA(isA<DataPackClientException>()),
      );

      mode = 'not-modified';
      await stateRepository.saveManifestCache(
        etag: '"e1"',
        checkedAt: currentTime.subtract(const Duration(hours: 2)),
        ttl: const Duration(minutes: 5),
      );
      final notModifiedResult = await boundedClient.fetchManifestIfNeeded();
      expect(notModifiedResult.manifest, isNull);

      currentTime = currentTime.add(const Duration(minutes: 10));
      mode = 'server-error';
      await expectLater(
        boundedClient.fetchManifestIfNeeded(),
        throwsA(isA<DataPackClientException>()),
      );
      expect(serverHits, 4);

      boundedClient.close(force: true);
      await expectLater(
        boundedClient.fetchManifestIfNeeded(),
        throwsA(isA<StateError>()),
      );

      final externalHttpClient = HttpClient();
      addTearDown(() => externalHttpClient.close(force: true));
      final injectedClient = DataPackClient(
        manifestUri: manifestUri,
        stateRepository: stateRepository,
        httpClient: externalHttpClient,
        now: () => currentTime,
      );
      injectedClient.close(force: true);
      mode = 'not-modified';
      final injectedResult = await injectedClient.fetchManifestIfNeeded();
      expect(injectedResult.manifest, isNull);
      expect(serverHits, 5);
    },
  );

  test('DataPackClient는 3xx 리다이렉트와 안전하지 않은 HTTP manifestUri를 거부한다', () async {
    final userDatabase = user_db.UserDatabase.memory();
    addTearDown(userDatabase.close);
    final stateRepository = DataPackUpdateStateRepository(
      userDatabase: userDatabase,
      now: () => DateTime.utc(2026, 7, 6, 10),
    );

    expect(
      () => DataPackClient(
        manifestUri: Uri.parse('http://cdn.easysubway.example/manifest.json'),
        stateRepository: stateRepository,
      ),
      throwsArgumentError,
    );
    expect(
      () => DataPackClient(
        manifestUri: Uri.parse('http://127.0.0.1:8080/manifest.json'),
        stateRepository: stateRepository,
        isReleaseMode: true,
      ),
      throwsArgumentError,
    );

    var targetHits = 0;
    final server = await HttpServer.bind(InternetAddress.loopbackIPv4, 0);
    addTearDown(server.close);
    server.listen((request) async {
      if (request.uri.path == '/manifest.json') {
        request.response
          ..statusCode = HttpStatus.movedPermanently
          ..headers.set(HttpHeaders.locationHeader, '/target.json');
        await request.response.close();
        return;
      }
      targetHits += 1;
      request.response
        ..statusCode = HttpStatus.ok
        ..headers.contentType = ContentType.json
        ..write(jsonEncode({'ttlSeconds': 60, 'packs': <Object?>[]}));
      await request.response.close();
    });

    final client = DataPackClient(
      manifestUri: Uri.parse(
        'http://${server.address.host}:${server.port}/manifest.json',
      ),
      stateRepository: stateRepository,
      now: () => DateTime.utc(2026, 7, 6, 10),
    );
    addTearDown(() => client.close(force: true));

    await expectLater(
      client.fetchManifestIfNeeded(),
      throwsA(isA<DataPackClientException>()),
    );
    expect(targetHits, 0);
  });

  test('DataPackClient는 304/비-200 응답 본문 drain이 멈추면 timeout으로 실패한다', () async {
    final userDatabase = user_db.UserDatabase.memory();
    addTearDown(userDatabase.close);
    final now = DateTime.utc(2026, 7, 6, 10);
    final stateRepository = DataPackUpdateStateRepository(
      userDatabase: userDatabase,
      now: () => now,
    );
    await stateRepository.saveManifestCache(
      etag: '"e1"',
      checkedAt: now.subtract(const Duration(hours: 2)),
      ttl: const Duration(minutes: 5),
    );

    final openResponses = <HttpResponse>[];
    final server = await HttpServer.bind(InternetAddress.loopbackIPv4, 0);
    addTearDown(() async {
      for (final response in openResponses) {
        try {
          await response.close();
        } catch (_) {}
      }
      await server.close(force: true);
    });
    server.listen((request) async {
      request.response.statusCode = HttpStatus.internalServerError;
      request.response.headers.chunkedTransferEncoding = true;
      request.response.write('partial-stalled-body');
      await request.response.flush();
      openResponses.add(request.response);
    });

    final client = DataPackClient(
      manifestUri: Uri.parse(
        'http://${server.address.host}:${server.port}/manifest.json',
      ),
      stateRepository: stateRepository,
      timeout: const Duration(milliseconds: 100),
      now: () => now,
    );
    addTearDown(() => client.close(force: true));

    await expectLater(
      client.fetchManifestIfNeeded(),
      throwsA(isA<TimeoutException>()),
    );

    final stalledController = StreamController<List<int>>();
    addTearDown(stalledController.close);
    final stalled304Client = DataPackClient(
      manifestUri: Uri.parse('https://cdn.easysubway.example/manifest.json'),
      stateRepository: stateRepository,
      httpClient: _StalledDrainHttpClient(
        statusCode: HttpStatus.notModified,
        stream: stalledController.stream,
      ),
      timeout: const Duration(milliseconds: 100),
      now: () => now,
    );

    await expectLater(
      stalled304Client.fetchManifestIfNeeded(),
      throwsA(isA<TimeoutException>()),
    );
    expect(stalledController.hasListener, isFalse);

    final errorController = StreamController<List<int>>();
    addTearDown(errorController.close);
    final errored304Client = DataPackClient(
      manifestUri: Uri.parse('https://cdn.easysubway.example/manifest.json'),
      stateRepository: stateRepository,
      httpClient: _StalledDrainHttpClient(
        statusCode: HttpStatus.notModified,
        stream: errorController.stream,
      ),
      timeout: const Duration(seconds: 2),
      now: () => now,
    );
    final pendingError = expectLater(
      errored304Client.fetchManifestIfNeeded(),
      throwsA(isA<SocketException>()),
    );
    errorController.addError(const SocketException('stream broken'));
    await pendingError;
  });

  test(
    '304 Not Modified verifies ETag, refetches unconditionally on mismatch, and rejects 304 without sent ETag',
    () async {
      final userDatabase = user_db.UserDatabase.memory();
      addTearDown(userDatabase.close);
      var currentTime = DateTime.utc(2026, 7, 10, 10);
      final stateRepository = DataPackUpdateStateRepository(
        userDatabase: userDatabase,
        now: () => currentTime,
      );

      final seenIfNoneMatch = <String?>[];
      var mode = 'matching-304';
      final server = await HttpServer.bind(InternetAddress.loopbackIPv4, 0);
      addTearDown(server.close);
      server.listen((request) async {
        seenIfNoneMatch.add(
          request.headers.value(HttpHeaders.ifNoneMatchHeader),
        );
        if (mode == 'matching-304') {
          request.response
            ..statusCode = HttpStatus.notModified
            ..headers.set(HttpHeaders.etagHeader, '"v1-etag"');
        } else if (mode == 'mismatch-then-200') {
          if (request.headers.value(HttpHeaders.ifNoneMatchHeader) != null) {
            request.response
              ..statusCode = HttpStatus.notModified
              ..headers.set(HttpHeaders.etagHeader, '"different-etag"');
          } else {
            request.response
              ..statusCode = HttpStatus.ok
              ..headers.contentType = ContentType.json
              ..headers.set(HttpHeaders.etagHeader, '"v2-etag"')
              ..write(
                jsonEncode(
                  _signedV2ClientManifest(
                    releaseSequence: 10,
                    packs: [_minimalFixturePackJson()],
                  ),
                ),
              );
          }
        } else if (mode == 'mismatch-always-304') {
          request.response
            ..statusCode = HttpStatus.notModified
            ..headers.set(HttpHeaders.etagHeader, '"different-etag"');
        } else if (mode == 'unexpected-304') {
          request.response.statusCode = HttpStatus.notModified;
        }
        await request.response.close();
      });

      final client = DataPackClient(
        manifestUri: Uri.parse(
          'http://${server.address.host}:${server.port}/manifest.json',
        ),
        stateRepository: stateRepository,
        now: () => currentTime,
      );
      addTearDown(() => client.close(force: true));

      // 1. Matching ETag on 304 -> accepted as notModified
      await stateRepository.saveManifestCache(
        etag: '"v1-etag"',
        checkedAt: currentTime.subtract(const Duration(hours: 2)),
        ttl: const Duration(minutes: 5),
        expiresAt: DateTime.utc(2026, 8, 1),
      );
      final matched = await client.fetchManifestIfNeeded();
      expect(matched.status, DataPackManifestFetchStatus.notModified);
      expect(matched.softTtlStage, DataPackSoftTtlStage.fresh);

      // 2. Mismatched ETag on 304 -> unconditional refetch without If-None-Match succeeds
      currentTime = currentTime.add(const Duration(minutes: 10));
      seenIfNoneMatch.clear();
      mode = 'mismatch-then-200';
      final refetched = await client.fetchManifestIfNeeded();
      expect(refetched.status, DataPackManifestFetchStatus.updated);
      expect(refetched.etag, '"v2-etag"');
      expect(seenIfNoneMatch, ['"v1-etag"', null]);

      // 3. Mismatched ETag followed by non-200/304 -> fail closed
      seenIfNoneMatch.clear();
      mode = 'mismatch-always-304';
      await expectLater(
        client.fetchManifestIfNeeded(),
        throwsA(isA<DataPackClientException>()),
      );
      expect(seenIfNoneMatch, ['"v1-etag"', null]);

      // 4. 304 when cache had no ETag -> fail closed
      await stateRepository.saveManifestCache(
        etag: null,
        checkedAt: currentTime.subtract(const Duration(hours: 2)),
        ttl: const Duration(minutes: 5),
      );
      mode = 'unexpected-304';
      await expectLater(
        client.fetchManifestIfNeeded(),
        throwsA(isA<DataPackClientException>()),
      );

      // 5. bypassCache: true skips fresh cache and omits If-None-Match
      await stateRepository.saveManifestCache(
        etag: '"v1-etag"',
        checkedAt: currentTime,
        ttl: const Duration(hours: 1),
        expiresAt: DateTime.utc(2026, 8, 1),
      );
      seenIfNoneMatch.clear();
      mode = 'mismatch-then-200';
      final forced = await client.fetchManifestIfNeeded(bypassCache: true);
      expect(forced.status, DataPackManifestFetchStatus.updated);
      expect(forced.manifest, isNotNull);
      expect(forced.etag, '"v2-etag"');
      expect(seenIfNoneMatch, [null]);
    },
  );

  test(
    'DataPackClient rejects empty packs manifests fail-closed and aligns 3-stage Soft TTL',
    () async {
      final userDatabase = user_db.UserDatabase.memory();
      addTearDown(userDatabase.close);
      var currentTime = DateTime.utc(2026, 7, 10, 10);
      final stateRepository = DataPackUpdateStateRepository(
        userDatabase: userDatabase,
        now: () => currentTime,
      );

      late Map<String, Object?> payload;
      final server = await HttpServer.bind(InternetAddress.loopbackIPv4, 0);
      addTearDown(server.close);
      server.listen((request) async {
        request.response
          ..statusCode = HttpStatus.ok
          ..headers.contentType = ContentType.json
          ..write(jsonEncode(payload));
        await request.response.close();
      });

      final client = DataPackClient(
        manifestUri: Uri.parse(
          'http://${server.address.host}:${server.port}/manifest.json',
        ),
        stateRepository: stateRepository,
        now: () => currentTime,
      );
      addTearDown(() => client.close(force: true));

      // 1. v1 empty packs without activePack -> rejected
      payload = {'ttlSeconds': 60, 'packs': <Object?>[]};
      await expectLater(
        client.fetchManifestIfNeeded(),
        throwsA(isA<DataPackClientException>()),
      );

      // 2. v2 empty packs (even with activePack) -> rejected
      payload = _signedV2ClientManifest(
        releaseSequence: 11,
        activePack: {'id': 'nationwide', 'version': '1'},
        packs: const [],
      );
      await expectLater(
        client.fetchManifestIfNeeded(),
        throwsA(isA<DataPackClientException>()),
      );

      // 3. Invalid softExpiresAt (> expiresAt) -> rejected
      payload = _signedV2ClientManifest(
        releaseSequence: 12,
        packs: [_minimalFixturePackJson()],
        expiresAt: '2026-08-01T00:00:00.000Z',
        softExpiresAt: '2026-08-02T00:00:00.000Z',
      );
      await expectLater(
        client.fetchManifestIfNeeded(),
        throwsA(isA<DataPackClientException>()),
      );

      // 4. Valid 3-stage Soft TTL: fresh -> softExpired -> hardExpired
      payload = _signedV2ClientManifest(
        releaseSequence: 12,
        packs: [_minimalFixturePackJson()],
        expiresAt: '2026-08-01T00:00:00.000Z',
        softExpiresAt: '2026-07-25T00:00:00.000Z',
      );
      final freshResult = await client.fetchManifestIfNeeded();
      expect(freshResult.softTtlStage, DataPackSoftTtlStage.fresh);
      await client.saveManifestCache(freshResult);

      // Within TTL and before softExpiresAt -> freshCache with fresh stage
      final cachedFresh = await client.fetchManifestIfNeeded();
      expect(cachedFresh.status, DataPackManifestFetchStatus.freshCache);
      expect(cachedFresh.softTtlStage, DataPackSoftTtlStage.fresh);

      // Between softExpiresAt (July 25) and expiresAt (Aug 1) -> softExpired
      currentTime = DateTime.utc(2026, 7, 26, 0);
      final softResult = await client.fetchManifestIfNeeded();
      expect(softResult.softTtlStage, DataPackSoftTtlStage.softExpired);

      // At/after expiresAt -> hardExpired (rejected by client) and BundledDataPackFreshness aligned
      final bundled = BundledDataPackFreshness.fromExpiry(
        freshnessExpiresAt: DateTime.utc(2026, 8, 1),
        staleReasonCode: 'BUNDLED_PACK_EXPIRED',
        evaluationAt: DateTime.utc(2026, 7, 10),
      );
      expect(
        bundled.softTtlStageAt(DateTime.utc(2026, 7, 10)),
        DataPackSoftTtlStage.fresh,
      );
      expect(
        bundled.softTtlStageAt(DateTime.utc(2026, 7, 26)),
        DataPackSoftTtlStage.softExpired,
      );
      expect(
        bundled.softTtlStageAt(DateTime.utc(2026, 8, 1)),
        DataPackSoftTtlStage.hardExpired,
      );
    },
  );

  test(
    'DataPackClient enforces signing keys and positive minimumReleaseSequence in release mode',
    () async {
      final userDb = user_db.UserDatabase.memory();
      addTearDown(userDb.close);
      final validKey = DataPackSigningPublicKey(
        modulusBase64Url: base64Url.encode(List<int>.filled(256, 0xab)),
        exponentBase64Url: 'AQAB',
        keyId: 'production-v1',
      );
      final malformedKey = const DataPackSigningPublicKey(
        modulusBase64Url: 'short-key',
        exponentBase64Url: 'AQAB',
        keyId: 'production-v1',
      );

      final missingKeyClient = DataPackClient(
        manifestUri: Uri.parse('https://datapacks.example.test/current.json'),
        stateRepository: DataPackUpdateStateRepository(
          userDatabase: userDb,
          minimumReleaseSequence: 114,
        ),
        isReleaseMode: true,
      );
      addTearDown(missingKeyClient.close);
      await expectLater(
        missingKeyClient.fetchManifestIfNeeded(),
        throwsA(isA<DataPackClientException>()),
      );

      final malformedKeyClient = DataPackClient(
        manifestUri: Uri.parse('https://datapacks.example.test/current.json'),
        stateRepository: DataPackUpdateStateRepository(
          userDatabase: userDb,
          minimumReleaseSequence: 114,
        ),
        productionSigningPublicKey: malformedKey,
        isReleaseMode: true,
      );
      addTearDown(malformedKeyClient.close);
      await expectLater(
        malformedKeyClient.fetchManifestIfNeeded(),
        throwsA(isA<DataPackClientException>()),
      );

      final missingFloorClient = DataPackClient(
        manifestUri: Uri.parse('https://datapacks.example.test/current.json'),
        stateRepository: DataPackUpdateStateRepository(userDatabase: userDb),
        productionSigningPublicKey: validKey,
        isReleaseMode: true,
      );
      addTearDown(missingFloorClient.close);
      await expectLater(
        missingFloorClient.fetchManifestIfNeeded(),
        throwsA(isA<DataPackClientException>()),
      );

      final zeroFloorClient = DataPackClient(
        manifestUri: Uri.parse('https://datapacks.example.test/current.json'),
        stateRepository: DataPackUpdateStateRepository(
          userDatabase: userDb,
          minimumReleaseSequence: 0,
        ),
        productionSigningPublicKey: validKey,
        isReleaseMode: true,
      );
      addTearDown(zeroFloorClient.close);
      await expectLater(
        zeroFloorClient.fetchManifestIfNeeded(),
        throwsA(isA<DataPackClientException>()),
      );

      final stagingChannelReleaseClient = DataPackClient(
        manifestUri: Uri.parse('https://datapacks.example.test/current.json'),
        stateRepository: DataPackUpdateStateRepository(
          userDatabase: userDb,
          minimumReleaseSequence: 114,
        ),
        productionSigningPublicKey: validKey,
        expectedManifestChannel: 'staging',
        isReleaseMode: true,
      );
      addTearDown(stagingChannelReleaseClient.close);
      await expectLater(
        stagingChannelReleaseClient.fetchManifestIfNeeded(),
        throwsA(isA<DataPackClientException>()),
      );

      final fixedNow = DateTime.utc(2026, 7, 1, 12);
      final validStateRepo = DataPackUpdateStateRepository(
        userDatabase: userDb,
        minimumReleaseSequence: 114,
        now: () => fixedNow,
      );
      await validStateRepo.saveManifestCache(
        etag: '"etag-release-114"',
        checkedAt: fixedNow,
        ttl: const Duration(hours: 6),
        expiresAt: DateTime.utc(2026, 7, 20),
      );
      final validReleaseClient = DataPackClient(
        manifestUri: Uri.parse('https://datapacks.example.test/current.json'),
        stateRepository: validStateRepo,
        productionSigningPublicKey: validKey,
        isReleaseMode: true,
        now: () => fixedNow,
      );
      addTearDown(validReleaseClient.close);
      final cachedResult = await validReleaseClient.fetchManifestIfNeeded();
      expect(cachedResult.status, DataPackManifestFetchStatus.freshCache);
      expect(cachedResult.softTtlStage, DataPackSoftTtlStage.fresh);
    },
  );
}

class _StalledDrainHttpClient implements HttpClient {
  _StalledDrainHttpClient({required this.statusCode, required this.stream});

  final int statusCode;
  final Stream<List<int>> stream;

  @override
  Future<HttpClientRequest> getUrl(Uri url) async =>
      _StalledDrainHttpClientRequest(statusCode: statusCode, stream: stream);

  @override
  dynamic noSuchMethod(Invocation invocation) => super.noSuchMethod(invocation);
}

class _StalledDrainHttpClientRequest implements HttpClientRequest {
  _StalledDrainHttpClientRequest({
    required this.statusCode,
    required this.stream,
  });

  final int statusCode;
  final Stream<List<int>> stream;
  final _FakeHttpHeaders _headers = _FakeHttpHeaders();

  @override
  bool followRedirects = true;

  @override
  HttpHeaders get headers => _headers;

  @override
  Future<HttpClientResponse> close() async =>
      _StalledDrainHttpClientResponse(statusCode: statusCode, stream: stream);

  @override
  dynamic noSuchMethod(Invocation invocation) => super.noSuchMethod(invocation);
}

class _FakeHttpHeaders implements HttpHeaders {
  @override
  void set(String name, Object value, {bool preserveHeaderCase = false}) {}

  @override
  dynamic noSuchMethod(Invocation invocation) => super.noSuchMethod(invocation);
}

class _StalledDrainHttpClientResponse extends Stream<List<int>>
    implements HttpClientResponse {
  _StalledDrainHttpClientResponse({
    required this.statusCode,
    required this.stream,
  });

  @override
  final int statusCode;

  final Stream<List<int>> stream;

  @override
  StreamSubscription<List<int>> listen(
    void Function(List<int> event)? onData, {
    Function? onError,
    void Function()? onDone,
    bool? cancelOnError,
  }) {
    return stream.listen(
      onData,
      onError: onError,
      onDone: onDone,
      cancelOnError: cancelOnError,
    );
  }

  @override
  dynamic noSuchMethod(Invocation invocation) => super.noSuchMethod(invocation);
}
