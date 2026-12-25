import 'dart:async';
import 'dart:convert';
import 'dart:io';
import 'dart:typed_data';

import 'package:crypto/crypto.dart' as crypto;
import 'package:vector_graphics_codec/vector_graphics_codec.dart';

import 'package:easysubway_mobile/features/network_map/domain/route_map_line_overlay_index.dart';
import 'package:easysubway_mobile/features/network_map/domain/route_map_owner_labels.dart';
import 'package:easysubway_mobile/features/network_map/presentation/route_map_basemap_assets.dart';
import 'package:flutter/foundation.dart';
import 'package:flutter_test/flutter_test.dart';

import '../../../support/basemap_index.dart';
import '../../../support/basemap_waits.dart';

/// 첫 [loadString]이 비동기 함수의 첫 await에 닿기도 전에 던지는 묶음.
class _ThrowsBeforeFirstAwaitBundle extends FakeBasemapBundle {
  int loadStringCalls = 0;

  @override
  Future<String> loadString(String key, {bool cache = true}) {
    if (loadStringCalls++ == 0) {
      throw StateError('색인 읽기 시작 실패');
    }
    return super.loadString(key, cache: cache);
  }
}

/// 첫 [load]가 호출 자리에서 바로 던지는 묶음.
class _ThrowsOnFirstLoadBundle extends FakeBasemapBundle {
  @override
  Future<ByteData> load(String key) {
    if (requests.isEmpty) {
      requests.add(key);
      throw StateError('그림 읽기 시작 실패');
    }
    return super.load(key);
  }
}

/// [hasPendingReads]가 [script]의 값을 차례로 돌려주고, 다 쓰면 마지막 값을 계속 돌려주는
/// 자산. 조용한 상태의 판정만 따로 확인하려고 쓴다.
class _ScriptedReadsAssets extends RouteMapBasemapAssets {
  _ScriptedReadsAssets(this._script)
    : super(variant: RouteMapBasemapVariant.text);

  final List<bool> _script;
  int reads = 0;

  @override
  bool get hasPendingReads {
    final value = _script[reads < _script.length ? reads : _script.length - 1];
    reads++;
    return value;
  }
}

class _SyntheticIndexBundle extends FakeBasemapBundle {
  _SyntheticIndexBundle(this.assetBytes) : assetName = 'synthetic.vec';

  final Uint8List assetBytes;
  final String assetName;

  String get assetKey => '$kRouteMapBasemapAssetDir/$assetName';

  @override
  Future<String> loadString(String key, {bool cache = true}) async {
    if (key == kRouteMapLineOverlayIndexAssetPath) {
      final digest = crypto.sha256.convert(assetBytes).toString();
      Map<String, Object?> region(String variant, String id) => {
        'baseVector': '$variant-$id.vec',
        'baseVectorSha256': digest,
        'lines': <String, Object?>{},
      };
      final ids = ['seoul', 'busan', 'gwangju', 'daegu', 'daejeon'];
      return jsonEncode({
        'schemaVersion': 2,
        'artifactKind': 'route-map-basemap-line-overlays',
        'variants': {
          'outlined': {
            'labels': 'outlined-into-vec',
            'regions': {for (final id in ids) id: region('outlined', id)},
          },
          'text': {
            'labels': 'text-into-vec',
            'regions': {
              for (final id in ids)
                id: id == 'seoul'
                    ? {
                        'baseVector': assetName,
                        'baseVectorSha256': digest,
                        'lines': <String, Object?>{},
                      }
                    : region('text', id),
            },
          },
        },
      });
    }
    return super.loadString(key, cache: cache);
  }

  @override
  Future<ByteData> load(String key) async {
    if (key == assetKey) {
      requests.add(key);
      return ByteData.sublistView(assetBytes);
    }
    return super.load(key);
  }
}

Uint8List _pngBytes() => base64Decode(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
);

Uint8List _encodedImageVector() {
  final buffer = VectorGraphicsBuffer();
  const codec = VectorGraphicsCodec();
  codec.writeSize(buffer, 24, 24);
  final imageId = codec.writeImage(buffer, ImageFormatTypes.png, _pngBytes());
  codec.writeDrawImage(buffer, imageId, 0, 0, 24, 24, null);
  final data = buffer.done();
  return Uint8List.fromList(
    data.buffer.asUint8List(data.offsetInBytes, data.lengthInBytes),
  );
}

Uint8List _pendingDoubleImageVector() {
  final image = _pngBytes();
  final out = BytesBuilder()
    ..add([0x62, 0x2d, 0x88, 0x00, 1]) // magic + version
    ..addByte(41) // size
    ..add(_float32(24))
    ..add(_float32(24))
    ..addByte(46) // first image config
    ..add([0, 0, 0])
    ..add(_uint32(image.length))
    ..add(image)
    ..addByte(48) // first beginCommands (어느 쪽을 읽을지 정한다)
    ..addByte(46) // second image config
    ..add([1, 0, 0])
    ..add(_uint32(image.length))
    ..add(image)
    ..addByte(48); // second beginCommands -> 다시 미완료
  return out.toBytes();
}

List<int> _float32(double value) {
  final data = ByteData(4)..setFloat32(0, value, Endian.little);
  return data.buffer.asUint8List();
}

List<int> _uint32(int value) => [
  value & 0xFF,
  (value >> 8) & 0xFF,
  (value >> 16) & 0xFF,
  (value >> 24) & 0xFF,
];

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  const variant = RouteMapBasemapVariant.text;
  final daejeon = bundledBasemapIndex.variant(variant).baseAssetFor('daejeon');

  late RouteMapBasemapAssets assets;
  late List<FlutterErrorDetails> errors;
  late FlutterExceptionHandler? previousOnError;

  setUp(() {
    assets = RouteMapBasemapAssets(variant: variant);
    errors = [];
    previousOnError = FlutterError.onError;
    FlutterError.onError = errors.add;
  });

  tearDown(() {
    FlutterError.onError = previousOnError;
    assets.resetForTest();
    stopServingBasemapAssets();
  });

  Iterable<String> requestsFor(List<String> requests, String key) =>
      requests.where((request) => request == key);

  test('같은 그림을 함께 디코드하면 한 번 읽고 같은 그림을 준다', () async {
    final requests = serveBasemapAssets();

    final decoded = await Future.wait([
      assets.decode(daejeon),
      assets.decode(daejeon),
    ]);

    expect(decoded.first, isNotNull);
    expect(decoded.last, same(decoded.first));
    expect(assets.picture(daejeon), same(decoded.first));
    expect(requestsFor(requests, daejeon), hasLength(1));
  });

  test('끝난 그림을 다시 디코드하면 다시 읽지 않고 같은 그림을 준다', () async {
    final bundle = FakeBasemapBundle();
    final assets = RouteMapBasemapAssets(variant: variant, bundle: bundle);
    addTearDown(assets.resetForTest);

    final first = await assets.decode(daejeon);
    final second = await assets.decode(daejeon);

    expect(first, isNotNull);
    expect(second, same(first));
    expect(assets.picture(daejeon), same(first));
    expect(requestsFor(bundle.requests, daejeon), hasLength(1));
  });

  test('그림 읽기가 호출 자리에서 던져도 보고하고 디코드를 남기지 않아 다음 디코드가 다시 읽는다', () async {
    final bundle = _ThrowsOnFirstLoadBundle();
    final assets = RouteMapBasemapAssets(variant: variant, bundle: bundle);
    addTearDown(assets.resetForTest);

    expect(await assets.decode(daejeon), isNull);
    expect(assets.picture(daejeon), isNull);
    expect(errors, hasLength(1));
    expect(errors.single.context.toString(), contains(daejeon));

    final retried = await assets.decode(daejeon);

    expect(retried, isNotNull);
    expect(assets.picture(daejeon), same(retried));
    expect(requestsFor(bundle.requests, daejeon), hasLength(2));
    expect(errors, hasLength(1));
  });

  test('디코드에 실패하면 기다리는 곳이 둘이어도 한 번 보고하고, 다음 디코드가 다시 읽는다', () async {
    serveBasemapAssets({daejeon: () async => null});

    final failed = await Future.wait([
      assets.decode(daejeon),
      assets.decode(daejeon),
    ]);

    expect(failed, [null, null]);
    expect(assets.picture(daejeon), isNull);
    expect(errors, hasLength(1));
    expect(errors.single.context.toString(), contains(daejeon));

    final requests = serveBasemapAssets();
    final retried = await assets.decode(daejeon);

    expect(retried, isNotNull);
    expect(assets.picture(daejeon), same(retried));
    expect(requestsFor(requests, daejeon), hasLength(1));
    expect(errors, hasLength(1));
  });

  test('색인을 읽지 못하면 한 번 보고하고, 다음 읽기가 다시 읽는다', () async {
    serveBasemapAssets({kRouteMapLineOverlayIndexAssetPath: () async => null});

    final failed = await Future.wait([assets.loadFiles(), assets.loadFiles()]);

    expect(failed, [null, null]);
    expect(assets.files, isNull);
    expect(errors, hasLength(1));
    expect(
      errors.single.context.toString(),
      contains(kRouteMapLineOverlayIndexAssetPath),
    );

    serveBasemapAssets();
    final files = await assets.loadFiles();

    expect(files, isNotNull);
    expect(assets.files, same(files));
    expect(files!.baseAssetFor('daejeon'), daejeon);
    expect(errors, hasLength(1));
  });

  test('색인 읽기가 첫 await 전에 던져도 보고하고 로드를 남기지 않아 다음 읽기가 다시 읽는다', () async {
    final bundle = _ThrowsBeforeFirstAwaitBundle();
    final assets = RouteMapBasemapAssets(variant: variant, bundle: bundle);
    addTearDown(assets.resetForTest);

    expect(await assets.loadFiles(), isNull);
    expect(assets.files, isNull);
    expect(errors, hasLength(1));
    expect(errors.single.exception, isA<StateError>());

    final files = await assets.loadFiles();

    expect(files, isNotNull);
    expect(assets.files, same(files));
    expect(bundle.loadStringCalls, 2);
    expect(errors, hasLength(1));
  });

  test('읽은 색인은 다시 읽지 않는다', () async {
    final requests = serveBasemapAssets();

    final first = await assets.loadFiles();
    final second = await assets.loadFiles();

    expect(second, same(first));
    expect(
      requestsFor(requests, kRouteMapLineOverlayIndexAssetPath),
      hasLength(1),
    );
  });

  group('끝나지 않은 읽기가 있는지', () {
    test('디코드하는 동안만 true이고, 성공하면 false다', () async {
      final bytes = Completer<ByteData?>();
      serveBasemapAssets({daejeon: () => bytes.future});
      expect(assets.hasPendingReads, isFalse);

      final decoded = assets.decode(daejeon);

      expect(assets.hasPendingReads, isTrue);

      bytes.complete(bundledAsset(daejeon));
      expect(await decoded, isNotNull);

      expect(assets.hasPendingReads, isFalse);
    });

    test('디코드에 실패하면 false이고, 기억을 남기지 않아 다시 디코드하면 다시 true다', () async {
      final bytes = Completer<ByteData?>();
      serveBasemapAssets({daejeon: () => bytes.future});
      final failed = assets.decode(daejeon);
      bytes.complete(null);
      expect(await failed, isNull);

      expect(assets.hasPendingReads, isFalse);

      serveBasemapAssets({daejeon: () => Completer<ByteData?>().future});
      unawaited(assets.decode(daejeon));

      expect(assets.hasPendingReads, isTrue);
    });

    test('색인을 읽는 동안만 true이고, 성공하면 false다', () async {
      final index = Completer<ByteData?>();
      serveBasemapAssets({
        kRouteMapLineOverlayIndexAssetPath: () => index.future,
      });
      expect(assets.hasPendingReads, isFalse);

      final files = assets.loadFiles();

      expect(assets.hasPendingReads, isTrue);

      index.complete(bundledAsset(kRouteMapLineOverlayIndexAssetPath));
      expect(await files, isNotNull);

      expect(assets.hasPendingReads, isFalse);
    });

    test('색인 읽기에 실패하면 false이고, 기억을 남기지 않아 다시 읽으면 다시 true다', () async {
      final index = Completer<ByteData?>();
      serveBasemapAssets({
        kRouteMapLineOverlayIndexAssetPath: () => index.future,
      });
      final failed = assets.loadFiles();
      index.complete(null);
      expect(await failed, isNull);

      expect(assets.hasPendingReads, isFalse);

      serveBasemapAssets({
        kRouteMapLineOverlayIndexAssetPath: () => Completer<ByteData?>().future,
      });
      unawaited(assets.loadFiles());

      expect(assets.hasPendingReads, isTrue);
    });

    test('읽는 중에 초기화하면 false이고, 늦게 끝나도 false다', () async {
      final bytes = Completer<ByteData?>();
      final index = Completer<ByteData?>();
      serveBasemapAssets({
        daejeon: () => bytes.future,
        kRouteMapLineOverlayIndexAssetPath: () => index.future,
      });
      final stale = [assets.decode(daejeon), assets.loadFiles()];
      expect(assets.hasPendingReads, isTrue);

      assets.resetForTest();

      expect(assets.hasPendingReads, isFalse);

      bytes.complete(bundledAsset(daejeon));
      index.complete(bundledAsset(kRouteMapLineOverlayIndexAssetPath));
      expect(await Future.wait(stale), [null, null]);

      expect(assets.hasPendingReads, isFalse);
    });
  });

  group('조용해질 때까지 기다리기', () {
    testWidgets('막힌 디코드가 끝나기 전에는 돌아오지 않는다', (tester) async {
      final bytes = Completer<ByteData?>();
      serveBasemapAssets({daejeon: () => bytes.future});
      unawaited(assets.decode(daejeon));
      await tester.runAsync(
        () async => Timer(
          const Duration(milliseconds: 100),
          () => bytes.complete(bundledAsset(daejeon)),
        ),
      );

      await pumpUntilQuiet(tester, assets);

      expect(assets.picture(daejeon), isNotNull);
    });

    testWidgets('읽는 일이 없는 상태가 이어지면 돌아온다', (tester) async {
      final scripted = _ScriptedReadsAssets([true, true, false]);

      await pumpUntilQuiet(tester, scripted);

      expect(scripted.hasPendingReads, isFalse);
    });

    testWidgets('조용해진 뒤 마지막 바퀴에 읽기가 다시 시작하면 그 바퀴를 밝혀 실패한다', (tester) async {
      final scripted = _ScriptedReadsAssets([true, false, false, false, true]);

      await expectLater(
        () => pumpUntilQuiet(tester, scripted),
        throwsA(
          isA<TestFailure>().having(
            (failure) => failure.message,
            'message',
            contains('3번째 바퀴'),
          ),
        ),
      );
    });

    testWidgets('조용해진 첫 바퀴에 읽기가 다시 시작해도 그 바퀴를 밝혀 실패한다', (tester) async {
      final scripted = _ScriptedReadsAssets([false, true]);

      await expectLater(
        () => pumpUntilQuiet(tester, scripted),
        throwsA(
          isA<TestFailure>().having(
            (failure) => failure.message,
            'message',
            contains('1번째 바퀴'),
          ),
        ),
      );
    });
  });

  group('초기화 전에 시작한 로드는 늦게 끝나도 아무것도 남기지 않는다', () {
    test('디코드한 그림', () async {
      final bytes = Completer<ByteData?>();
      serveBasemapAssets({daejeon: () => bytes.future});

      final stale = assets.decode(daejeon);
      assets.resetForTest();
      bytes.complete(bundledAsset(daejeon));

      expect(await stale, isNull);
      expect(assets.picture(daejeon), isNull);
    });

    test('읽지 못한 색인의 보고', () async {
      final index = Completer<ByteData?>();
      serveBasemapAssets({
        kRouteMapLineOverlayIndexAssetPath: () => index.future,
      });

      final stale = assets.loadFiles();
      assets.resetForTest();
      index.complete(null);

      expect(await stale, isNull);
      expect(assets.files, isNull);
      expect(errors, isEmpty);
    });

    test('읽은 색인', () async {
      final index = Completer<ByteData?>();
      serveBasemapAssets({
        kRouteMapLineOverlayIndexAssetPath: () => index.future,
      });

      final stale = assets.loadFiles();
      assets.resetForTest();
      index.complete(bundledAsset(kRouteMapLineOverlayIndexAssetPath));

      expect(await stale, isNull);
      expect(assets.files, isNull);
    });
  });

  test('.vec 바이트 SHA-256이 색인과 다르면 디코드를 거부하고 실패를 기록한다', () async {
    final original = bundledAsset(daejeon);
    final tamperedBytes = Uint8List.fromList(
      original.buffer.asUint8List(
        original.offsetInBytes,
        original.lengthInBytes,
      ),
    );
    tamperedBytes[tamperedBytes.length - 1] ^= 0xff;
    serveBasemapAssets({
      daejeon: () async => ByteData.sublistView(tamperedBytes),
    });

    final decoded = await assets.decode(daejeon);

    expect(decoded, isNull);
    expect(assets.picture(daejeon), isNull);
    expect(assets.hasAssetFailed(daejeon), isTrue);
    expect(errors, hasLength(1));
    expect(errors.single.exception.toString(), contains('SHA-256'));

    serveBasemapAssets();
    final recovered = await assets.decode(daejeon);
    expect(recovered, isNotNull);
    expect(assets.hasAssetFailed(daejeon), isFalse);
  });

  group('바탕 색인 실패와 누락 해시 처리', () {
    test(
      '색인 로드 실패 상태(hasFilesFailed)는 재시도 성공 시 해제되고 디코드 시 StateError를 보고한다',
      () async {
        expect(assets.hasFilesFailed, isFalse);
        serveBasemapAssets({
          kRouteMapLineOverlayIndexAssetPath: () async => null,
        });

        expect(await assets.decode(daejeon), isNull);
        expect(assets.hasFilesFailed, isTrue);
        expect(assets.hasAssetFailed(daejeon), isTrue);
        expect(errors.any((e) => e.exception is StateError), isTrue);

        serveBasemapAssets();
        final decoded = await assets.decode(daejeon);
        expect(decoded, isNotNull);
        expect(assets.hasFilesFailed, isFalse);
        expect(assets.hasAssetFailed(daejeon), isFalse);
      },
    );

    test('색인에 파일 해시가 없는 자산 디코드는 FormatException으로 실패 상태를 기록한다', () async {
      const unknownAsset = 'assets/basemap/unknown_line.vec';
      serveBasemapAssets({unknownAsset: () async => ByteData(8)});

      expect(await assets.decode(unknownAsset), isNull);
      expect(assets.hasAssetFailed(unknownAsset), isTrue);
      expect(errors.single.exception, isA<FormatException>());
    });
  });

  test('큰 글자용 역명 제거 디코드는 텍스트 변형에서 역명만 빼고 별도 캐시한다', () async {
    final local = RouteMapBasemapAssets(
      variant: RouteMapBasemapVariant.outlined,
      bundle: FakeBasemapBundle(),
    );
    addTearDown(local.resetForTest);
    await local.loadFiles();
    expect(local.filesFor(stripStationLabels: false), same(local.files));
    expect(
      local.filesFor(stripStationLabels: true),
      same(local.labelFreeFiles),
    );
    final textAsset = local.labelFreeFiles!.baseAssetFor('seoul');
    final labels = parseRouteMapOwnerLabelsForRegion(
      File(kRouteMapOwnerLabelsAssetPath).readAsStringSync(),
      'seoul',
    );
    final info = await local.decodeLabelFree(
      textAsset,
      stationLabels: [for (final list in labels.values) ...list],
    );
    expect(info, isNotNull);
    expect(local.labelFreePicture(textAsset), same(info));
    // 같은 .text.vec라도 일반 디코드 캐시와 섞이지 않는다.
    expect(local.picture(textAsset), isNull);
    final again = await local.decodeLabelFree(
      textAsset,
      stationLabels: [for (final list in labels.values) ...list],
    );
    expect(again, same(info));
  });

  test('초기화된 세대의 그림은 캐시하지 않고 즉시 버린다', () {
    final local = RouteMapBasemapAssets(variant: RouteMapBasemapVariant.text);
    addTearDown(local.resetForTest);
    final info = RouteMapLabelFilteringListener.forTest().toPicture();

    expect(local.cacheDecodedPictureForTest(info, -1), isFalse);
    expect(local.picture('test'), isNull);
  });

  testWidgets('역명 제거 리스너는 모든 벡터 명령을 안쪽 리스너로 전달한다', (tester) async {
    final listener = RouteMapLabelFilteringListener.forTest(
      labelSizesByText: const {
        '역': [16.0],
      },
    );
    listener.onSize(100, 100);
    listener.onPaintObject(
      color: 0xFF000000,
      strokeCap: null,
      strokeJoin: null,
      blendMode: 0,
      strokeMiterLimit: null,
      strokeWidth: null,
      paintStyle: 0,
      id: 0,
      shaderId: null,
    );
    listener.onLinearGradient(
      0,
      0,
      10,
      0,
      Int32List.fromList([0xFF000000, 0xFFFFFFFF]),
      Float32List.fromList([0, 1]),
      0,
      0,
    );
    listener.onRadialGradient(
      0,
      0,
      10,
      null,
      null,
      Int32List.fromList([0xFF000000, 0xFFFFFFFF]),
      Float32List.fromList([0, 1]),
      null,
      0,
      1,
    );
    listener.onPaintObject(
      color: 0xFF000000,
      strokeCap: null,
      strokeJoin: null,
      blendMode: 0,
      strokeMiterLimit: null,
      strokeWidth: 2,
      paintStyle: 1,
      id: 1,
      shaderId: 0,
    );
    listener.onPathStart(0, 0);
    listener.onPathMoveTo(0, 0);
    listener.onPathLineTo(10, 0);
    listener.onPathCubicTo(10, 0, 10, 10, 0, 10);
    listener.onPathClose();
    listener.onPathFinished();
    listener.onDrawPath(0, 0, null);
    listener.onDrawVertices(
      Float32List.fromList([0, 0, 10, 0, 0, 10]),
      Uint16List.fromList([0, 1, 2]),
      0,
    );
    listener.onSaveLayer(0);
    listener.onRestoreLayer();
    listener.onMask();
    listener.onRestoreLayer();
    listener.onClipPath(0);
    listener.onRestoreLayer();
    listener.onTextConfig('역', null, 0, 0, 16, 0, 0, 0xFF000000, 0);
    listener.onTextConfig('문장', null, 0, 0, 12, 0, 0, 0xFF000000, 1);
    listener.onTextPosition(0, 0, 0, null, null, true, null);
    listener.onUpdateTextPosition(0);
    listener.onDrawText(0, 0, null, null);
    listener.onDrawText(1, 0, null, null);
    listener.onImage(
      7,
      0,
      Uint8List(0),
      onError: (Object error, StackTrace? stackTrace) {},
    );
    await expectLater(listener.waitForImageDecode(), completes);
    expect(
      () => listener.onDrawImage(7, 0, 0, 10, 10, null),
      throwsAssertionError,
    );
    final transform = Float64List.fromList([
      1,
      0,
      0,
      0,
      0,
      1,
      0,
      0,
      0,
      0,
      1,
      0,
      0,
      0,
      0,
      1,
    ]);
    listener.onPatternStart(0, 0, 0, 2, 2, transform);
    listener.onRestoreLayer();
    listener.onDrawPath(0, 1, 0);
    final info = listener.toPicture();
    info.picture.dispose();
  });

  testWidgets('역명 제거 디코드는 이미지가 있는 벡터를 재개해 디코드한다', (tester) async {
    final bytes = _encodedImageVector();
    final bundle = _SyntheticIndexBundle(bytes);
    final local = RouteMapBasemapAssets(
      variant: RouteMapBasemapVariant.text,
      bundle: bundle,
    );
    addTearDown(local.resetForTest);
    await local.loadFiles();
    final asset = local.labelFreeFiles!.baseAssetFor('seoul');
    final info = await tester.runAsync(
      () => local.decodeLabelFree(asset, stationLabels: const []),
    );
    expect(info, isNotNull);
    expect(local.labelFreePicture(asset), same(info));
  });

  test('역명 제거 디코드의 검증 실패와 미완료 재개는 null로 닫고 보고한다', () async {
    final valid = _encodedImageVector();
    final tampered = Uint8List.fromList(valid)..[valid.length - 1] ^= 0xFF;
    final local = RouteMapBasemapAssets(
      variant: RouteMapBasemapVariant.text,
      bundle: _SyntheticIndexBundle(tampered),
    );
    addTearDown(local.resetForTest);
    await local.loadFiles();
    final asset = local.labelFreeFiles!.baseAssetFor('seoul');
    expect(await local.decodeLabelFree(asset, stationLabels: const []), isNull);
    expect(errors, isNotEmpty);
    expect(local.hasAssetFailed(asset), isTrue);

    errors.clear();
    // 이미지 설정과 명령 구간을 번갈아 두어 한 번 재개한 뒤에도 미완료로 남긴다.
    final pending = _pendingDoubleImageVector();
    final second = RouteMapBasemapAssets(
      variant: RouteMapBasemapVariant.text,
      bundle: _SyntheticIndexBundle(pending),
    );
    addTearDown(second.resetForTest);
    await second.loadFiles();
    final secondAsset = second.labelFreeFiles!.baseAssetFor('seoul');
    expect(
      await second.decodeLabelFree(secondAsset, stationLabels: const []),
      isNull,
    );
    expect(errors, isNotEmpty);
  });

  testWidgets('outlined 변형에서 색인 미로드 상태로 decodeLabelFree를 호출해도 text 해시로 검증한다', (
    tester,
  ) async {
    final bytes = _encodedImageVector();
    final bundle = _SyntheticIndexBundle(bytes);
    final local = RouteMapBasemapAssets(
      variant: RouteMapBasemapVariant.outlined,
      bundle: bundle,
    );
    addTearDown(local.resetForTest);
    final textAsset = bundle.assetKey;
    final info = await tester.runAsync(
      () => local.decodeLabelFree(textAsset, stationLabels: const []),
    );
    expect(info, isNotNull);
    expect(local.labelFreePicture(textAsset), same(info));
    expect(local.hasAssetFailed(textAsset), isFalse);
    expect(errors, isEmpty);
  });

  testWidgets('역명 제거 디코드는 대기 중 hasPendingReads가 true이고 재시도 성공 시 실패 상태를 지운다', (
    tester,
  ) async {
    final valid = _encodedImageVector();
    final tampered = Uint8List.fromList(valid)..[valid.length - 1] ^= 0xFF;
    var serveValid = false;
    final gate = Completer<void>();
    final bundle = _DynamicLabelFreeBundle(
      validBytes: valid,
      tamperedBytes: tampered,
      shouldServeValid: () => serveValid,
      onLoadAsset: () => gate.future,
    );
    final local = RouteMapBasemapAssets(
      variant: RouteMapBasemapVariant.outlined,
      bundle: bundle,
    );
    addTearDown(local.resetForTest);
    final textAsset = bundle.assetKey;

    final firstFuture = local.decodeLabelFree(
      textAsset,
      stationLabels: const [],
    );
    expect(local.hasPendingReads, isTrue);
    gate.complete();
    expect(await tester.runAsync(() => firstFuture), isNull);
    expect(tester.takeException(), isA<FormatException>());
    expect(local.hasPendingReads, isFalse);
    expect(local.hasAssetFailed(textAsset), isTrue);

    serveValid = true;
    final recovered = await tester.runAsync(
      () => local.decodeLabelFree(textAsset, stationLabels: const []),
    );
    expect(recovered, isNotNull);
    expect(local.hasAssetFailed(textAsset), isFalse);
    expect(tester.takeException(), isNull);
  });
}

class _DynamicLabelFreeBundle extends _SyntheticIndexBundle {
  _DynamicLabelFreeBundle({
    required Uint8List validBytes,
    required this.tamperedBytes,
    required this.shouldServeValid,
    required this.onLoadAsset,
  }) : super(validBytes);

  final Uint8List tamperedBytes;
  final bool Function() shouldServeValid;
  final Future<void> Function() onLoadAsset;

  @override
  Future<ByteData> load(String key) async {
    await onLoadAsset();
    if (shouldServeValid()) {
      return super.load(key);
    }
    return ByteData.sublistView(tamperedBytes);
  }
}
