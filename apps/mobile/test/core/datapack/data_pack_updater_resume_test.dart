import 'dart:async';
import 'dart:convert';
import 'dart:io';

import 'package:crypto/crypto.dart';
import 'package:easysubway_mobile/core/database/catalog/catalog_database.dart';
import 'package:easysubway_mobile/core/database/user/user_database.dart'
    as user_db;
import 'package:easysubway_mobile/core/datapack/data_pack_client.dart';
import 'package:easysubway_mobile/core/datapack/data_pack_installer.dart';
import 'package:easysubway_mobile/core/datapack/data_pack_update_state.dart';
import 'package:easysubway_mobile/core/datapack/data_pack_updater.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  Future<({List<int> sqliteBytes, List<int> compressedBytes})> buildValidPack(
    Directory directory,
  ) async {
    final file = File('${directory.path}/seed.sqlite');
    final database = CatalogDatabase.file(file);
    await database.seedBaselineIfEmpty();
    await database.close();
    final sqliteBytes = await file.readAsBytes();
    return (
      sqliteBytes: sqliteBytes,
      compressedBytes: gzip.encode(sqliteBytes),
    );
  }

  const representativeRouteRegressions = [
    {
      'id': 'direct-local-capital',
      'pattern': 'DIRECT',
      'fromNodeId': 'station-a-line-1',
      'toNodeId': 'station-b-line-1',
      'requiredEdgeIds': ['edge-a-b'],
    },
    {
      'id': 'transfer-capital',
      'pattern': 'TRANSFER',
      'fromNodeId': 'station-a-line-1',
      'toNodeId': 'station-c-line-2',
      'requiredEdgeIds': ['edge-a-b', 'edge-b-transfer', 'edge-b-c'],
    },
    {
      'id': 'multi-transfer-capital',
      'pattern': 'MULTI_TRANSFER',
      'fromNodeId': 'station-a-line-1',
      'toNodeId': 'station-d-line-3',
      'requiredEdgeIds': [
        'edge-a-b',
        'edge-b-transfer',
        'edge-c-transfer',
        'edge-c-d',
      ],
    },
    {
      'id': 'loop-branch-capital',
      'pattern': 'LOOP_BRANCH',
      'fromNodeId': 'station-branch-line-2',
      'toNodeId': 'station-c-line-2',
      'requiredEdgeIds': ['edge-branch-loop', 'edge-loop-c'],
    },
    {
      'id': 'express-local-capital',
      'pattern': 'EXPRESS_LOCAL',
      'fromNodeId': 'station-a-line-1-express',
      'toNodeId': 'station-b-line-1-express',
      'requiredEdgeIds': ['edge-a-b-express'],
    },
  ];

  Map<String, Object?> manifestPayload({
    required String version,
    required String url,
    required List<int> compressedBytes,
    required List<int> sqliteBytes,
    int? sizeBytes,
  }) {
    final compressedSha = sha256.convert(compressedBytes).toString();
    final sqliteSha = sha256.convert(sqliteBytes).toString();
    final effectiveSize = sizeBytes ?? compressedBytes.length;
    final signature = sha256
        .convert(
          utf8.encode(
            'nationwide:$version:$compressedSha:$sqliteSha:$effectiveSize',
          ),
        )
        .toString();
    final routeRegressionSignature = sha256
        .convert(
          utf8.encode(
            'nationwide:$version:$compressedSha:$sqliteSha:$effectiveSize:${jsonEncode(representativeRouteRegressions)}',
          ),
        )
        .toString();
    return {
      'ttlSeconds': 60,
      'packs': [
        {
          'id': 'nationwide',
          'version': version,
          'url': url,
          'sha256': compressedSha,
          'sqliteSha256': sqliteSha,
          'sizeBytes': effectiveSize,
          'artifactKind': 'fixture',
          'representativeRouteRegressions': representativeRouteRegressions,
          'representativeRouteRegressionSignature': {
            'algorithm': 'sha256-route-regression-v1',
            'value': routeRegressionSignature,
          },
          'signature': {
            'algorithm': 'sha256-pack-manifest-v1',
            'value': signature,
          },
          'sourceInventory': [
            {
              'id': 'fixture-capital-catalog',
              'owner': '테스트',
              'url': 'https://example.invalid/fixture',
              'license': 'fixture-only',
              'licenseStatus': 'fixture-only',
              'redistributionAllowed': false,
              'updateFrequency': 'manual',
              'updatedAt': '2026-06-19T00:00:00.000Z',
              'fields': ['stations'],
            },
          ],
          'regionalQualityMetrics': {
            'stationCount': 2,
            'facilityCoverageRatio': 0.5,
            'edgeCount': 2,
            'unknownAccessibilityRatio': 0.0,
          },
          'schemaVersion': '1',
          'requiredTables': ['catalog_metadata'],
        },
      ],
    };
  }

  test(
    '스트림 유휴 stall 후 Range/If-Range/ETag로 이어받아 SHA-256 검증 뒤 원자적으로 설치한다',
    () async {
      final directory = await Directory.systemTemp.createTemp(
        'easysubway-dp-resume-stall-',
      );
      addTearDown(() => directory.delete(recursive: true));
      final userDatabase = user_db.UserDatabase.memory();
      addTearDown(userDatabase.close);
      final catalogDirectory = Directory('${directory.path}/catalog');
      final pack = await buildValidPack(directory);
      final splitAt = pack.compressedBytes.length ~/ 2;
      final stallCompleter = Completer<void>();
      addTearDown(() {
        if (!stallCompleter.isCompleted) stallCompleter.complete();
      });

      final seenRangeHeaders = <String?>[];
      final seenIfRangeHeaders = <String?>[];
      var packHits = 0;
      final server = await HttpServer.bind(InternetAddress.loopbackIPv4, 0);
      addTearDown(() => server.close(force: true));

      server.listen((request) async {
        if (request.uri.path == '/manifest.json') {
          request.response
            ..statusCode = HttpStatus.ok
            ..headers.contentType = ContentType.json
            ..write(
              jsonEncode(
                manifestPayload(
                  version: '21',
                  url: 'nationwide-v21.sqlite.gz',
                  compressedBytes: pack.compressedBytes,
                  sqliteBytes: pack.sqliteBytes,
                ),
              ),
            );
          await request.response.close();
          return;
        }
        packHits++;
        seenRangeHeaders.add(request.headers.value(HttpHeaders.rangeHeader));
        seenIfRangeHeaders.add(
          request.headers.value(HttpHeaders.ifRangeHeader),
        );
        if (packHits == 1) {
          request.response
            ..bufferOutput = false
            ..statusCode = HttpStatus.ok
            ..headers.set(HttpHeaders.etagHeader, '"pack-v21-etag"')
            ..contentLength = pack.compressedBytes.length
            ..add(pack.compressedBytes.sublist(0, splitAt));
          await request.response.flush();
          await stallCompleter.future;
          await request.response.close();
          return;
        }
        final tail = pack.compressedBytes.sublist(splitAt);
        request.response
          ..statusCode = HttpStatus.partialContent
          ..headers.set(HttpHeaders.etagHeader, '"pack-v21-etag"')
          ..headers.set(
            HttpHeaders.contentRangeHeader,
            'bytes $splitAt-${pack.compressedBytes.length - 1}/${pack.compressedBytes.length}',
          )
          ..contentLength = tail.length
          ..add(tail);
        await request.response.close();
      });

      final stateRepository = DataPackUpdateStateRepository(
        userDatabase: userDatabase,
        now: () => DateTime.utc(2026, 7, 10, 10),
      );
      final installer = DataPackInstaller(
        catalogDirectory: catalogDirectory,
        userDatabase: userDatabase,
      );
      final updater = DataPackUpdater(
        client: DataPackClient(
          manifestUri: Uri.parse(
            'http://${server.address.host}:${server.port}/manifest.json',
          ),
          stateRepository: stateRepository,
        ),
        installer: installer,
        streamIdleTimeout: const Duration(milliseconds: 60),
      );
      addTearDown(() => updater.close(force: true));

      final results = await updater.checkForUpdates();
      expect(results.single.status, DataPackInstallStatus.installed);
      expect(packHits, 2);
      expect(seenRangeHeaders, [null, 'bytes=$splitAt-']);
      expect(seenIfRangeHeaders, [null, '"pack-v21-etag"']);
      expect(
        catalogDirectory.listSync().where((f) => f.path.endsWith('.part')),
        isEmpty,
      );
    },
  );

  test(
    '조기 EOF·416·Last-Modified 기반 If-Range 200 전체 재전송 및 Content-Range 위변조 거부를 처리한다',
    () async {
      final directory = await Directory.systemTemp.createTemp(
        'easysubway-dp-resume-edges-',
      );
      addTearDown(() => directory.delete(recursive: true));
      final userDatabase = user_db.UserDatabase.memory();
      addTearDown(userDatabase.close);
      final catalogDirectory = Directory('${directory.path}/catalog');
      final pack = await buildValidPack(directory);
      final splitAt = pack.compressedBytes.length ~/ 3;

      var scenario = 'truncated_then_416_then_200';
      var packHits = 0;
      final server = await HttpServer.bind(InternetAddress.loopbackIPv4, 0);
      addTearDown(() => server.close(force: true));
      server.listen((request) async {
        if (request.uri.path == '/manifest.json') {
          request.response
            ..statusCode = HttpStatus.ok
            ..headers.contentType = ContentType.json
            ..write(
              jsonEncode(
                manifestPayload(
                  version: '22',
                  url: 'nationwide-v22.sqlite.gz',
                  compressedBytes: pack.compressedBytes,
                  sqliteBytes: pack.sqliteBytes,
                ),
              ),
            );
          await request.response.close();
          return;
        }
        packHits++;
        if (scenario == 'truncated_then_416_then_200') {
          if (packHits == 1) {
            // Last-Modified validator + 조기 EOF (chunked)
            request.response
              ..statusCode = HttpStatus.ok
              ..headers.set(
                HttpHeaders.lastModifiedHeader,
                'Fri, 10 Jul 2026 09:00:00 GMT',
              )
              ..add(pack.compressedBytes.sublist(0, splitAt));
            await request.response.close();
            return;
          }
          if (packHits == 2) {
            request.response.statusCode =
                HttpStatus.requestedRangeNotSatisfiable;
            await request.response.close();
            return;
          }
          request.response
            ..statusCode = HttpStatus.ok
            ..add(pack.compressedBytes);
          await request.response.close();
          return;
        }
        if (scenario == 'bad_content_range') {
          request.response
            ..statusCode = HttpStatus.partialContent
            ..headers.set(
              HttpHeaders.contentRangeHeader,
              'bytes 9999-10000/10001',
            )
            ..add(const [1, 2]);
          await request.response.close();
          return;
        }
        if (scenario == 'oversized_content_range') {
          request.response
            ..statusCode = HttpStatus.partialContent
            ..headers.set(
              HttpHeaders.contentRangeHeader,
              'bytes 10-${pack.compressedBytes.length + 100}/${pack.compressedBytes.length + 101}',
            )
            ..add(const [1, 2]);
          await request.response.close();
          return;
        }
        if (scenario == 'malformed_content_range') {
          request.response
            ..statusCode = HttpStatus.partialContent
            ..headers.set(HttpHeaders.contentRangeHeader, 'invalid')
            ..add(const [1, 2]);
          await request.response.close();
          return;
        }
        if (scenario == 'inverted_content_range') {
          request.response
            ..statusCode = HttpStatus.partialContent
            ..headers.set(HttpHeaders.contentRangeHeader, 'bytes 10-5/100')
            ..add(const [1, 2]);
          await request.response.close();
          return;
        }
        request.response.statusCode = HttpStatus.requestedRangeNotSatisfiable;
        await request.response.close();
      });

      DataPackUpdater buildUpdater({
        int maxResume = 2,
        Duration idleTimeout = const Duration(seconds: 5),
      }) {
        final localUserDb = user_db.UserDatabase.memory();
        addTearDown(localUserDb.close);
        final stateRepository = DataPackUpdateStateRepository(
          userDatabase: localUserDb,
          now: () => DateTime.utc(2026, 7, 10, 10),
        );
        return DataPackUpdater(
          client: DataPackClient(
            manifestUri: Uri.parse(
              'http://${server.address.host}:${server.port}/manifest.json',
            ),
            stateRepository: stateRepository,
          ),
          installer: DataPackInstaller(
            catalogDirectory: catalogDirectory,
            userDatabase: localUserDb,
          ),
          maxDownloadResumeAttempts: maxResume,
          streamIdleTimeout: idleTimeout,
        );
      }

      // 1) 조기 EOF -> 416 -> 200 전체 재전송으로 정상 설치
      final updater1 = buildUpdater();
      addTearDown(() => updater1.close(force: true));
      final okResult = await updater1.checkForUpdates(
        trigger: UpdateTrigger.userConsent,
      );
      expect(okResult.single.status, DataPackInstallStatus.installed);
      expect(packHits, 3);

      // Helper to seed a stale .part + .part.meta for negative Content-Range tests
      final shaPrefix = sha256
          .convert(pack.compressedBytes)
          .toString()
          .substring(0, 12);
      final partFile = File(
        '${catalogDirectory.path}/nationwide-v22.$shaPrefix.sqlite.gz.part',
      );
      final metaFile = File('${partFile.path}.meta');

      // 2) 메타 없는 잔여 .part와 상한 초과 .part는 자동 정리된다
      await partFile.writeAsBytes(List.filled(10, 1));
      await metaFile.writeAsString('   ');
      scenario = 'always_416';
      await expectLater(
        buildUpdater(
          maxResume: 0,
        ).checkForUpdates(trigger: UpdateTrigger.userConsent),
        throwsA(isA<DataPackClientException>()),
      );
      expect(partFile.existsSync(), isFalse);

      // 3) Content-Range 불일치 / 초과 / 형식 오류 / 역전 범위는 Fail-Closed 거부
      for (final badCase in const [
        'bad_content_range',
        'oversized_content_range',
        'malformed_content_range',
        'inverted_content_range',
      ]) {
        await partFile.writeAsBytes(List.filled(10, 1));
        await metaFile.writeAsString('"etag-x"');
        scenario = badCase;
        await expectLater(
          buildUpdater(
            maxResume: 0,
          ).checkForUpdates(trigger: UpdateTrigger.userConsent),
          throwsA(isA<DataPackClientException>()),
          reason: 'Should reject $badCase',
        );
        expect(partFile.existsSync(), isFalse);
      }
    },
  );

  test('재시도 상한 소진 시 부분 파일(.part)과 ETag 메타를 보존해 다음 호출에서 이어받는다', () async {
    final directory = await Directory.systemTemp.createTemp(
      'easysubway-dp-resume-persist-',
    );
    addTearDown(() => directory.delete(recursive: true));
    final userDatabase = user_db.UserDatabase.memory();
    addTearDown(userDatabase.close);
    final catalogDirectory = Directory('${directory.path}/catalog');
    final pack = await buildValidPack(directory);
    final splitAt = pack.compressedBytes.length ~/ 2;
    final stallCompleter = Completer<void>();
    addTearDown(() {
      if (!stallCompleter.isCompleted) stallCompleter.complete();
    });

    var attempt = 0;
    final server = await HttpServer.bind(InternetAddress.loopbackIPv4, 0);
    addTearDown(() => server.close(force: true));
    server.listen((request) async {
      if (request.uri.path == '/manifest.json') {
        request.response
          ..statusCode = HttpStatus.ok
          ..headers.contentType = ContentType.json
          ..write(
            jsonEncode(
              manifestPayload(
                version: '23',
                url: 'nationwide-v23.sqlite.gz',
                compressedBytes: pack.compressedBytes,
                sqliteBytes: pack.sqliteBytes,
              ),
            ),
          );
        await request.response.close();
        return;
      }
      attempt++;
      if (attempt == 1) {
        request.response
          ..bufferOutput = false
          ..statusCode = HttpStatus.ok
          ..headers.set(HttpHeaders.etagHeader, '"etag-v23"')
          ..contentLength = pack.compressedBytes.length
          ..add(pack.compressedBytes.sublist(0, splitAt));
        await request.response.flush();
        await stallCompleter.future;
        await request.response.close();
        return;
      }
      expect(request.headers.value(HttpHeaders.rangeHeader), 'bytes=$splitAt-');
      expect(request.headers.value(HttpHeaders.ifRangeHeader), '"etag-v23"');
      final tail = pack.compressedBytes.sublist(splitAt);
      request.response
        ..statusCode = HttpStatus.partialContent
        ..headers.set(
          HttpHeaders.contentRangeHeader,
          'bytes $splitAt-${pack.compressedBytes.length - 1}/${pack.compressedBytes.length}',
        )
        ..contentLength = tail.length
        ..add(tail);
      await request.response.close();
    });

    final stateRepository = DataPackUpdateStateRepository(
      userDatabase: userDatabase,
      now: () => DateTime.utc(2026, 7, 10, 10),
    );
    final updater = DataPackUpdater(
      client: DataPackClient(
        manifestUri: Uri.parse(
          'http://${server.address.host}:${server.port}/manifest.json',
        ),
        stateRepository: stateRepository,
      ),
      installer: DataPackInstaller(
        catalogDirectory: catalogDirectory,
        userDatabase: userDatabase,
      ),
      streamIdleTimeout: const Duration(milliseconds: 50),
      maxDownloadResumeAttempts: 0,
    );
    addTearDown(() => updater.close(force: true));

    // 첫 호출은 유휴 타임아웃으로 실패하되 .part와 .meta를 보존한다.
    await expectLater(
      updater.checkForUpdates(trigger: UpdateTrigger.userConsent),
      throwsA(isA<TimeoutException>()),
    );
    // 다음 호출이 보존된 .part에서 Range 이어받기로 설치를 완료한다.
    final results = await updater.checkForUpdates(
      trigger: UpdateTrigger.userConsent,
    );
    expect(results.single.status, DataPackInstallStatus.installed);
    expect(attempt, 2);
  });

  test('스트림 도중 SocketException·HttpException이 발생해도 Range 이어받기로 자동 복구한다', () async {
    final directory = await Directory.systemTemp.createTemp(
      'easysubway-dp-resume-stream-err-',
    );
    addTearDown(() => directory.delete(recursive: true));
    final userDatabase = user_db.UserDatabase.memory();
    addTearDown(userDatabase.close);
    final catalogDirectory = Directory('${directory.path}/catalog');
    final pack = await buildValidPack(directory);
    final split1 = pack.compressedBytes.length ~/ 3;
    final split2 = (pack.compressedBytes.length * 2) ~/ 3;

    var downloadAttempt = 0;
    final fakeHttp = _StreamErrorResumeHttpClient(
      manifestJson: jsonEncode(
        manifestPayload(
          version: '24',
          url: 'https://packs.easysubway.example/nationwide-v24.sqlite.gz',
          compressedBytes: pack.compressedBytes,
          sqliteBytes: pack.sqliteBytes,
        ),
      ),
      onDownload: (headers) {
        downloadAttempt++;
        if (downloadAttempt == 1) {
          return _ErroringStreamHttpClientResponse(
            statusCode: HttpStatus.ok,
            etag: '"etag-v24"',
            chunks: [pack.compressedBytes.sublist(0, split1)],
            errorAfterChunks: const SocketException('tunnel reset'),
          );
        }
        if (downloadAttempt == 2) {
          expect(headers[HttpHeaders.rangeHeader], 'bytes=$split1-');
          expect(headers[HttpHeaders.ifRangeHeader], '"etag-v24"');
          return _ErroringStreamHttpClientResponse(
            statusCode: HttpStatus.partialContent,
            contentRange:
                'bytes $split1-${pack.compressedBytes.length - 1}/${pack.compressedBytes.length}',
            chunks: [pack.compressedBytes.sublist(split1, split2)],
            errorAfterChunks: const HttpException('premature eof'),
          );
        }
        expect(headers[HttpHeaders.rangeHeader], 'bytes=$split2-');
        expect(headers[HttpHeaders.ifRangeHeader], '"etag-v24"');
        return _ErroringStreamHttpClientResponse(
          statusCode: HttpStatus.partialContent,
          contentRange:
              'bytes $split2-${pack.compressedBytes.length - 1}/${pack.compressedBytes.length}',
          chunks: [pack.compressedBytes.sublist(split2)],
        );
      },
    );

    final stateRepository = DataPackUpdateStateRepository(
      userDatabase: userDatabase,
      now: () => DateTime.utc(2026, 7, 10, 10),
    );
    final updater = DataPackUpdater(
      client: DataPackClient(
        manifestUri: Uri.parse(
          'https://packs.easysubway.example/manifest.json',
        ),
        httpClient: fakeHttp,
        stateRepository: stateRepository,
      ),
      installer: DataPackInstaller(
        catalogDirectory: catalogDirectory,
        userDatabase: userDatabase,
      ),
      httpClient: fakeHttp,
      maxDownloadResumeAttempts: 2,
    );
    addTearDown(() => updater.close(force: true));

    final results = await updater.checkForUpdates(
      trigger: UpdateTrigger.userConsent,
    );
    expect(results.single.status, DataPackInstallStatus.installed);
    expect(downloadAttempt, 3);
  });

  test(
    'HTTP 403 on Range resume and exact-size .part delete stale .part/.meta and recover via full download',
    () async {
      final directory = await Directory.systemTemp.createTemp(
        'easysubway-dp-resume-403-',
      );
      addTearDown(() => directory.delete(recursive: true));
      final userDatabase = user_db.UserDatabase.memory();
      addTearDown(userDatabase.close);
      final catalogDirectory = Directory('${directory.path}/catalog')
        ..createSync(recursive: true);
      final pack = await buildValidPack(directory);
      final shaPrefix = sha256
          .convert(pack.compressedBytes)
          .toString()
          .substring(0, 12);
      final partFile = File(
        '${catalogDirectory.path}/nationwide-v25.$shaPrefix.sqlite.gz.part',
      );
      final metaFile = File('${partFile.path}.meta');

      // Seed a partial file; edge proxy rewrites Range rejection to HTTP 403
      await partFile.writeAsBytes(pack.compressedBytes.sublist(0, 32));
      await metaFile.writeAsString('"stale-etag"');

      final seenRangeHeaders = <String?>[];
      final server = await HttpServer.bind(InternetAddress.loopbackIPv4, 0);
      addTearDown(() => server.close(force: true));
      server.listen((request) async {
        if (request.uri.path == '/manifest.json') {
          request.response
            ..statusCode = HttpStatus.ok
            ..headers.contentType = ContentType.json
            ..write(
              jsonEncode(
                manifestPayload(
                  version: '25',
                  url: 'nationwide-v25.sqlite.gz',
                  compressedBytes: pack.compressedBytes,
                  sqliteBytes: pack.sqliteBytes,
                ),
              ),
            );
          await request.response.close();
          return;
        }
        final range = request.headers.value(HttpHeaders.rangeHeader);
        seenRangeHeaders.add(range);
        if (range != null) {
          request.response.statusCode = HttpStatus.forbidden;
          await request.response.close();
          return;
        }
        request.response
          ..statusCode = HttpStatus.ok
          ..add(pack.compressedBytes);
        await request.response.close();
      });

      final stateRepository = DataPackUpdateStateRepository(
        userDatabase: userDatabase,
        now: () => DateTime.utc(2026, 7, 10, 10),
      );
      final updater = DataPackUpdater(
        client: DataPackClient(
          manifestUri: Uri.parse(
            'http://${server.address.host}:${server.port}/manifest.json',
          ),
          stateRepository: stateRepository,
          now: () => DateTime.utc(2026, 7, 10, 10),
        ),
        installer: DataPackInstaller(
          catalogDirectory: catalogDirectory,
          userDatabase: userDatabase,
          now: () => DateTime.utc(2026, 7, 10, 10),
        ),
        now: () => DateTime.utc(2026, 7, 10, 10),
      );
      addTearDown(() => updater.close(force: true));

      final results = await updater.checkForUpdates(
        trigger: UpdateTrigger.userConsent,
      );
      expect(results.single.status, DataPackInstallStatus.installed);
      expect(seenRangeHeaders, ['bytes=32-', null]);
      expect(partFile.existsSync(), isFalse);
      expect(metaFile.existsSync(), isFalse);

      // Exact-size .part (interrupted right at EOF) must be cleared before sending Range
      seenRangeHeaders.clear();
      await partFile.writeAsBytes(pack.compressedBytes);
      await metaFile.writeAsString('"eof-etag"');
      final updater2 = DataPackUpdater(
        client: DataPackClient(
          manifestUri: Uri.parse(
            'http://${server.address.host}:${server.port}/manifest.json',
          ),
          stateRepository: DataPackUpdateStateRepository(
            userDatabase: user_db.UserDatabase.memory()..let(addTearDown),
            now: () => DateTime.utc(2026, 7, 10, 10),
          ),
          now: () => DateTime.utc(2026, 7, 10, 10),
        ),
        installer: DataPackInstaller(
          catalogDirectory: catalogDirectory,
          userDatabase: userDatabase,
          now: () => DateTime.utc(2026, 7, 10, 10),
        ),
        now: () => DateTime.utc(2026, 7, 10, 10),
      );
      addTearDown(() => updater2.close(force: true));

      final results2 = await updater2.checkForUpdates(
        trigger: UpdateTrigger.userConsent,
      );
      expect(results2.single.status, DataPackInstallStatus.installed);
      // Never sent an invalid bytes=<len>- Range request
      expect(seenRangeHeaders, [null]);
    },
  );

  test(
    'cleanStalePartials sweeps orphaned .part/.meta and expired partials while keeping fresh resumable pairs',
    () async {
      final directory = await Directory.systemTemp.createTemp(
        'easysubway-dp-sweep-partials-',
      );
      addTearDown(() => directory.delete(recursive: true));
      final userDatabase = user_db.UserDatabase.memory();
      addTearDown(userDatabase.close);
      final catalogDirectory = Directory('${directory.path}/catalog')
        ..createSync(recursive: true);

      final orphanPart = File('${catalogDirectory.path}/old-v1.sqlite.gz.part')
        ..writeAsBytesSync([1, 2, 3]);
      final orphanMeta = File(
        '${catalogDirectory.path}/missing-v2.sqlite.gz.part.meta',
      )..writeAsStringSync('"etag-orphan"');
      final freshPart = File('${catalogDirectory.path}/cur-v3.sqlite.gz.part')
        ..writeAsBytesSync([4, 5, 6]);
      final freshMeta = File('${freshPart.path}.meta')
        ..writeAsStringSync('"etag-fresh"');
      final expiredPart = File('${catalogDirectory.path}/exp-v4.sqlite.gz.part')
        ..writeAsBytesSync([7, 8, 9]);
      final expiredMeta = File('${expiredPart.path}.meta')
        ..writeAsStringSync('"etag-exp"');
      expiredPart.setLastModifiedSync(DateTime.utc(2026, 7, 1, 0));

      final now = DateTime.utc(2026, 7, 10, 12);
      final installer = DataPackInstaller(
        catalogDirectory: catalogDirectory,
        userDatabase: userDatabase,
        now: () => now,
      );

      await installer.cleanStalePartials();
      expect(orphanPart.existsSync(), isFalse);
      expect(orphanMeta.existsSync(), isFalse);
      expect(expiredPart.existsSync(), isFalse);
      expect(expiredMeta.existsSync(), isFalse);
      // Fresh resumable pair preserved for cross-session Range resume
      expect(freshPart.existsSync(), isTrue);
      expect(freshMeta.existsSync(), isTrue);

      // Post-install sweep removes remaining partials cleanly
      await installer.cleanStalePartials(includeAllPartials: true);
      expect(freshPart.existsSync(), isFalse);
      expect(freshMeta.existsSync(), isFalse);
    },
  );

  test('상위 버전 다운로드 시작 시 구버전 및 해시 불일치 .part/.meta를 즉시 정리한다', () async {
    final directory = await Directory.systemTemp.createTemp(
      'easysubway-dp-superseded-partials-',
    );
    addTearDown(() => directory.delete(recursive: true));
    final userDatabase = user_db.UserDatabase.memory();
    addTearDown(userDatabase.close);
    final catalogDirectory = Directory('${directory.path}/catalog')
      ..createSync(recursive: true);
    final pack = await buildValidPack(directory);
    final shaPrefix = sha256
        .convert(pack.compressedBytes)
        .toString()
        .substring(0, 12);

    // 구버전(v25)과 동일 버전(v26) 구 해시 잔여물 시드(24시간 이내 신선 상태)
    final olderPart = File(
      '${catalogDirectory.path}/nationwide-v25.111111111111.sqlite.gz.part',
    )..writeAsBytesSync([1, 2, 3]);
    final olderMeta = File('${olderPart.path}.meta')
      ..writeAsStringSync('"etag-v25"');
    final staleHashPart = File(
      '${catalogDirectory.path}/nationwide-v26.000000000000.sqlite.gz.part',
    )..writeAsBytesSync([4, 5, 6]);
    final staleHashMeta = File('${staleHashPart.path}.meta')
      ..writeAsStringSync('"etag-old-v26"');

    final fakeHttp = _StreamErrorResumeHttpClient(
      manifestJson: jsonEncode(
        manifestPayload(
          version: '26',
          url: 'https://packs.easysubway.example/nationwide-v26.sqlite.gz',
          compressedBytes: pack.compressedBytes,
          sqliteBytes: pack.sqliteBytes,
        ),
      ),
      onDownload: (_) => _ErroringStreamHttpClientResponse(
        statusCode: HttpStatus.ok,
        etag: '"etag-v26"',
        chunks: [pack.compressedBytes.sublist(0, 32)],
        errorAfterChunks: const SocketException('tunnel drop'),
      ),
    );

    final stateRepository = DataPackUpdateStateRepository(
      userDatabase: userDatabase,
      now: () => DateTime.utc(2026, 7, 10, 10),
    );
    final updater = DataPackUpdater(
      client: DataPackClient(
        manifestUri: Uri.parse(
          'https://packs.easysubway.example/manifest.json',
        ),
        httpClient: fakeHttp,
        stateRepository: stateRepository,
        now: () => DateTime.utc(2026, 7, 10, 10),
      ),
      installer: DataPackInstaller(
        catalogDirectory: catalogDirectory,
        userDatabase: userDatabase,
        now: () => DateTime.utc(2026, 7, 10, 10),
      ),
      httpClient: fakeHttp,
      maxDownloadResumeAttempts: 0,
      now: () => DateTime.utc(2026, 7, 10, 10),
    );
    addTearDown(() => updater.close(force: true));

    await expectLater(
      updater.checkForUpdates(trigger: UpdateTrigger.userConsent),
      throwsA(isA<SocketException>()),
    );

    // 구버전 및 동일 버전 구 해시 잔여물은 새 다운로드 실패와 무관하게 제거된다.
    expect(olderPart.existsSync(), isFalse);
    expect(olderMeta.existsSync(), isFalse);
    expect(staleHashPart.existsSync(), isFalse);
    expect(staleHashMeta.existsSync(), isFalse);

    // 현재 대상 버전(v26)의 재개 가능 .part/.meta는 보존된다.
    final currentPart = File(
      '${catalogDirectory.path}/nationwide-v26.$shaPrefix.sqlite.gz.part',
    );
    expect(currentPart.existsSync(), isTrue);
    expect(File('${currentPart.path}.meta').existsSync(), isTrue);
  });
}

extension on user_db.UserDatabase {
  user_db.UserDatabase let(void Function(Future<void> Function()) register) {
    register(close);
    return this;
  }
}

class _StreamErrorResumeHttpClient implements HttpClient {
  _StreamErrorResumeHttpClient({
    required this.manifestJson,
    required this.onDownload,
  });

  final String manifestJson;
  final HttpClientResponse Function(Map<String, String> headers) onDownload;

  @override
  Future<HttpClientRequest> getUrl(Uri url) async {
    return _StreamErrorResumeRequest(
      url: url,
      manifestJson: manifestJson,
      onDownload: onDownload,
    );
  }

  @override
  void close({bool force = false}) {}

  @override
  dynamic noSuchMethod(Invocation invocation) => super.noSuchMethod(invocation);
}

class _StreamErrorResumeRequest implements HttpClientRequest {
  _StreamErrorResumeRequest({
    required this.url,
    required this.manifestJson,
    required this.onDownload,
  });

  final Uri url;
  final String manifestJson;
  final HttpClientResponse Function(Map<String, String> headers) onDownload;
  final _headers = _SimpleHttpHeaders();

  @override
  bool followRedirects = true;

  @override
  int maxRedirects = 5;

  @override
  HttpHeaders get headers => _headers;

  @override
  Future<HttpClientResponse> close() async {
    if (url.path == '/manifest.json') {
      return _ErroringStreamHttpClientResponse(
        statusCode: HttpStatus.ok,
        chunks: [utf8.encode(manifestJson)],
      );
    }
    return onDownload(_headers.values);
  }

  @override
  dynamic noSuchMethod(Invocation invocation) => super.noSuchMethod(invocation);
}

class _SimpleHttpHeaders implements HttpHeaders {
  final values = <String, String>{};

  @override
  void set(String name, Object value, {bool preserveHeaderCase = false}) {
    values[name.toLowerCase()] = value.toString();
  }

  @override
  String? value(String name) => values[name.toLowerCase()];

  @override
  dynamic noSuchMethod(Invocation invocation) => super.noSuchMethod(invocation);
}

class _ErroringStreamHttpClientResponse extends Stream<List<int>>
    implements HttpClientResponse {
  _ErroringStreamHttpClientResponse({
    required this.statusCode,
    required this.chunks,
    this.etag,
    this.contentRange,
    this.errorAfterChunks,
  });

  @override
  final int statusCode;

  @override
  int get contentLength => -1;

  final List<List<int>> chunks;
  final String? etag;
  final String? contentRange;
  final Object? errorAfterChunks;

  @override
  HttpHeaders get headers {
    final h = _SimpleHttpHeaders();
    if (etag != null) {
      h.set(HttpHeaders.etagHeader, etag!);
    }
    if (contentRange != null) {
      h.set(HttpHeaders.contentRangeHeader, contentRange!);
    }
    return h;
  }

  @override
  StreamSubscription<List<int>> listen(
    void Function(List<int> event)? onData, {
    Function? onError,
    void Function()? onDone,
    bool? cancelOnError,
  }) {
    final controller = StreamController<List<int>>();
    scheduleMicrotask(() {
      for (final chunk in chunks) {
        controller.add(chunk);
      }
      if (errorAfterChunks != null) {
        controller.addError(errorAfterChunks!);
      }
      unawaited(controller.close());
    });
    return controller.stream.listen(
      onData,
      onError: onError,
      onDone: onDone,
      cancelOnError: cancelOnError,
    );
  }

  @override
  dynamic noSuchMethod(Invocation invocation) => super.noSuchMethod(invocation);
}
