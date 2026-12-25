import 'dart:async';
import 'dart:typed_data';
import 'dart:ui' as ui;

import 'package:crypto/crypto.dart' as crypto;
import 'package:flutter/foundation.dart';
import 'package:flutter/services.dart';
import 'package:flutter/widgets.dart' show BuildContext;
import 'package:vector_graphics/vector_graphics.dart';
// ignore: implementation_imports
import 'package:vector_graphics/src/listener.dart'
    show FlutterVectorGraphicsListener;
import 'package:vector_graphics_codec/vector_graphics_codec.dart';

import '../domain/route_map_line_overlay_index.dart';
import '../domain/route_map_owner_labels.dart';

/// 바탕 자산을 읽거나 찾지 못한 오류를 Flutter 오류로 드러낸다.
void reportRouteMapBasemapFailure(
  Object error,
  StackTrace stack,
  String context,
) {
  FlutterError.reportError(
    FlutterErrorDetails(
      exception: error,
      stack: stack,
      library: 'network_map',
      context: ErrorDescription(context),
    ),
  );
}

/// 바탕 색인과 디코드한 바탕·노선 레이어 그림. 앱의 바탕 뷰는 모두 [shared]를 함께 써서
/// 같은 .vec를 한 번만 디코드한다. 색인 읽기와 디코드 실패는 그 그림을 기다리는 뷰가 있든
/// 없든 시도마다 한 번 보고한다.
class RouteMapBasemapAssets {
  RouteMapBasemapAssets({
    required this.variant,
    AssetBundle? bundle,
    this.maxCachedPictures = defaultMaxCachedPictures,
  }) : _bundle = bundle ?? rootBundle {
    if (maxCachedPictures <= 0) {
      throw ArgumentError.value(
        maxCachedPictures,
        'maxCachedPictures',
        'must be greater than 0',
      );
    }
  }

  /// LRU 그림 캐시 기본 상한(모든 권역 바탕 + 강조 노선 레이어를 여유 있게 수용).
  static const int defaultMaxCachedPictures = 64;

  /// 앱의 바탕 자산. dart:ui는 엔진의 Impeller 설정을 [ui.ImageFilter.isShaderFilterSupported]로
  /// 그대로 돌려주고(sky_engine painting.dart `isShaderFilterSupported => _impellerEnabled`),
  /// 렌더러는 프로세스 안에서 바뀌지 않는다.
  static final RouteMapBasemapAssets shared = RouteMapBasemapAssets(
    variant: RouteMapBasemapVariant.forRenderer(
      impeller: ui.ImageFilter.isShaderFilterSupported,
    ),
  );

  /// 바탕과 노선 레이어를 고르는 변형.
  final RouteMapBasemapVariant variant;

  /// 캐시에 동시에 보관할 최대 [PictureInfo] 수.
  final int maxCachedPictures;

  final AssetBundle _bundle;

  final Map<String, PictureInfo> _pictures = {};
  final Map<String, int> _pinCounts = {};
  final Map<String, Future<PictureInfo?>> _decodes = {};
  // 큰 글자 라벨 오버레이용: 텍스트 변형 .vec에서 역명 텍스트만 뺀 그림.
  final Map<String, Future<PictureInfo?>> _labelFreeDecodes = {};
  final Set<String> _failedAssets = {};
  RouteMapBasemapVariantFiles? _files;
  RouteMapBasemapVariantFiles? _labelFreeFiles;
  Future<RouteMapBasemapVariantFiles?>? _filesLoad;
  bool _filesFailed = false;
  // [resetForTest]마다 올린다. 그 전에 시작한 로드는 끝나도 아무것도 남기거나 보고하지 않는다.
  int _generation = 0;

  @visibleForTesting
  int get cachedPictureCount => _pictures.length;

  /// 바탕 색인 로드가 마지막 시도에서 실패했는지.
  bool get hasFilesFailed => _filesFailed;

  /// [asset] 디코드 또는 무결성 검증이 마지막 시도에서 실패했는지.
  bool hasAssetFailed(String asset) => _failedAssets.contains(asset);

  /// 현재 화면이 사용 중인 [asset]이 LRU 제거로 조기 `dispose()` 되지 않도록 고정한다.
  void retain(String asset) {
    _pinCounts[asset] = (_pinCounts[asset] ?? 0) + 1;
    _touch(asset);
  }

  /// [retain]으로 고정한 [asset]의 사용 참조를 해제하고, 상한 초과 미사용 캐시가 있으면 정리한다.
  void release(String asset) {
    final current = _pinCounts[asset];
    if (current == null) {
      return;
    }
    if (current <= 1) {
      _pinCounts.remove(asset);
      _evictIfNeeded();
      return;
    }
    _pinCounts[asset] = current - 1;
  }

  /// 읽고 검증한 색인의 [variant] 바탕·노선 레이어. 아직 읽지 않았으면 null.
  RouteMapBasemapVariantFiles? get files => _files;

  /// 큰 글자 라벨 오버레이용 텍스트 변형 바탕·노선 레이어.
  RouteMapBasemapVariantFiles? get labelFreeFiles => _labelFreeFiles;

  /// [stripStationLabels]면 텍스트 변형( 역명만 런타임에 제거) 파일을, 아니면
  /// 렌더러에 맞는 기본 변형 파일을 돌려준다.
  RouteMapBasemapVariantFiles? filesFor({required bool stripStationLabels}) =>
      stripStationLabels ? _labelFreeFiles : _files;

  /// 텍스트 변형 자산을 역명 제거 캐시로 저장할 때 쓰는 키.
  static String labelFreeKey(String asset) => '$asset#labels-off';

  /// 색인을 읽어 [files]를 채운다. 읽는 중이면 그 로드를 함께 기다리고, 읽었으면 그 색인을
  /// 준다. 실패하면 보고하고 null로 끝나며, 로드를 남기지 않아 다음 호출이 다시 읽는다.
  Future<RouteMapBasemapVariantFiles?> loadFiles() {
    final generation = _generation;
    return _filesLoad ??= _readFiles(generation).whenComplete(() {
      if (generation == _generation && _files == null) {
        _filesLoad = null;
      }
    });
  }

  /// 끝나지 않은 색인 로드나 .vec 디코드가 있는지. 읽는 일이 모두 끝났다는 확인에 시험이 쓴다.
  @visibleForTesting
  bool get hasPendingReads =>
      _decodes.isNotEmpty ||
      _labelFreeDecodes.isNotEmpty ||
      (_filesLoad != null && _files == null);

  /// 디코드한 [asset] 그림. 아직 디코드하지 않았으면 null.
  PictureInfo? picture(String asset) {
    final info = _pictures[asset];
    if (info != null) {
      _touch(asset);
    }
    return info;
  }

  /// 큰 글자 라벨 오버레이용 역명 제거 그림. 아직 없으면 null.
  PictureInfo? labelFreePicture(String asset) => picture(labelFreeKey(asset));

  /// [asset]을 텍스트 변형의 `.text.vec`에서 역명 텍스트만 빼고 디코드한다.
  Future<PictureInfo?> decodeLabelFree(
    String asset, {
    required Iterable<RouteMapOwnerLabelEntry> stationLabels,
  }) {
    final key = labelFreeKey(asset);
    final decoded = _pictures[key];
    if (decoded != null) {
      _touch(key);
      return Future.value(decoded);
    }
    final generation = _generation;
    final future = _labelFreeDecodes[key] ??=
        _decodeLabelFreePicture(
          asset,
          key,
          stationLabels,
          generation,
        ).whenComplete(() {
          if (generation == _generation) {
            unawaited(_labelFreeDecodes.remove(key));
          }
        });
    return future;
  }

  /// [asset]을 디코드해 [picture]에 둔다. 디코드했으면 그 그림을 그대로 주고, 디코드하는
  /// 중이면 그 디코드를 함께 기다린다. 실패하면 보고하고 null로 끝나며, 다음 호출이 다시
  /// 디코드한다.
  Future<PictureInfo?> decode(String asset) {
    final decoded = _pictures[asset];
    if (decoded != null) {
      _touch(asset);
      return Future.value(decoded);
    }
    final generation = _generation;
    return _decodes[asset] ??= _decodePicture(asset, generation).whenComplete(
      () {
        if (generation == _generation) {
          unawaited(_decodes.remove(asset));
        }
      },
    );
  }

  /// 디코드한 그림과 읽은 색인을 버린다. 진행 중인 로드는 끝나도 아무것도 남기지 않는다.
  @visibleForTesting
  void resetForTest() {
    _generation++;
    for (final info in _pictures.values) {
      info.picture.dispose();
    }
    _pictures.clear();
    _pinCounts.clear();
    _decodes.clear();
    _labelFreeDecodes.clear();
    _failedAssets.clear();
    _files = null;
    _labelFreeFiles = null;
    _filesLoad = null;
    _filesFailed = false;
  }

  void _touch(String asset) {
    final existing = _pictures.remove(asset);
    if (existing != null) {
      _pictures[asset] = existing;
    }
  }

  @visibleForTesting
  bool cacheDecodedPictureForTest(PictureInfo info, int generation) =>
      _cacheIfCurrent('test', info, generation);

  bool _cacheIfCurrent(
    String cacheKey,
    PictureInfo info,
    int generation, {
    String? assetKey,
  }) {
    if (generation != _generation) {
      info.picture.dispose();
      return false;
    }
    _failedAssets.remove(assetKey ?? cacheKey);
    _putPicture(cacheKey, info);
    return true;
  }

  void _putPicture(String asset, PictureInfo info) {
    _pictures[asset] = info;
    _evictIfNeeded();
  }

  void _evictIfNeeded() {
    while (_pictures.length > maxCachedPictures) {
      String? evictKey;
      for (final key in _pictures.keys) {
        if ((_pinCounts[key] ?? 0) == 0) {
          evictKey = key;
          break;
        }
      }
      if (evictKey == null) {
        break;
      }
      final evicted = _pictures.remove(evictKey);
      evicted?.picture.dispose();
    }
  }

  Future<RouteMapBasemapVariantFiles?> _readFiles(int generation) async {
    try {
      final json = await _bundle.loadString(
        kRouteMapLineOverlayIndexAssetPath,
        cache: false,
      );
      final index = RouteMapLineOverlayIndex.parse(json);
      final files = index.variant(variant);
      if (generation != _generation) {
        return null;
      }
      _files = files;
      _labelFreeFiles = index.variant(RouteMapBasemapVariant.text);
      _filesFailed = false;
      return files;
    } catch (error, stack) {
      if (generation == _generation) {
        _filesFailed = true;
        reportRouteMapBasemapFailure(
          error,
          stack,
          '노선도 바탕 색인 로드 실패($kRouteMapLineOverlayIndexAssetPath)',
        );
      }
      return null;
    }
  }

  Future<PictureInfo?> _decodePicture(String asset, int generation) async {
    try {
      final bytes = await _bundle.load(asset);
      if (generation != _generation) {
        return null;
      }
      final files = _files ?? await loadFiles();
      if (generation != _generation) {
        return null;
      }
      _verifyBytes(files, asset, bytes);
      final info = await vg.loadPicture(
        _VerifiedVectorBytesLoader(asset, bytes),
        null,
      );
      return _cacheIfCurrent(asset, info, generation) ? info : null;
    } catch (error, stack) {
      if (generation == _generation) {
        _failedAssets.add(asset);
        reportRouteMapBasemapFailure(error, stack, '노선도 .vec 로드 실패($asset)');
      }
      return null;
    }
  }

  Future<PictureInfo?> _decodeLabelFreePicture(
    String asset,
    String cacheKey,
    Iterable<RouteMapOwnerLabelEntry> stationLabels,
    int generation,
  ) async {
    try {
      if (_labelFreeFiles == null) {
        await loadFiles();
      }
      final files = _labelFreeFiles;
      if (generation != _generation) {
        return null;
      }
      final bytes = await _bundle.load(asset);
      if (generation != _generation) {
        return null;
      }
      _verifyBytes(files, asset, bytes);
      final listener = RouteMapLabelFilteringListener(
        inner: FlutterVectorGraphicsListener(
          id: cacheKey.hashCode,
          locale: null,
          textDirection: ui.TextDirection.ltr,
          clipViewbox: true,
        ),
        labelSizesByText: _labelSizesByText(stationLabels),
      );
      const codec = VectorGraphicsCodec();
      var response = codec.decode(bytes, listener);
      if (!response.complete) {
        await listener.waitForImageDecode();
        response = codec.decode(bytes, listener, response: response);
      }
      if (!response.complete) {
        throw StateError('노선도 .vec 디코드가 끝나지 않았습니다($asset)');
      }
      final info = listener.toPicture();
      return _cacheIfCurrent(cacheKey, info, generation, assetKey: asset)
          ? info
          : null;
    } catch (error, stack) {
      if (generation == _generation) {
        _failedAssets.add(asset);
        reportRouteMapBasemapFailure(
          error,
          stack,
          '노선도 .vec(역명 제거) 로드 실패($asset)',
        );
      }
      return null;
    }
  }

  Map<String, List<double>> _labelSizesByText(
    Iterable<RouteMapOwnerLabelEntry> labels,
  ) {
    final sizes = <String, List<double>>{};
    void add(String text, double fontSize) {
      (sizes[text] ??= <double>[]).add(fontSize);
    }

    for (final entry in labels) {
      add(entry.station, entry.fontSizePx);
      for (final line in entry.lines) {
        add(line.text, entry.fontSizePx);
      }
    }
    return sizes;
  }

  /// 바탕·레이어 바이트의 SHA-256을 색인과 대조한다. 실패 시 예외.
  static void _verifyBytes(
    RouteMapBasemapVariantFiles? files,
    String asset,
    ByteData bytes,
  ) {
    if (files == null) {
      throw StateError('노선도 색인을 읽지 못했습니다($asset)');
    }
    final expectedSha256 = files.sha256ForAsset(asset);
    if (expectedSha256 == null) {
      throw FormatException('노선도 바탕 색인에 파일 해시가 없습니다($asset)');
    }
    final view = bytes.buffer.asUint8List(
      bytes.offsetInBytes,
      bytes.lengthInBytes,
    );
    final actualSha256 = crypto.sha256.convert(view).toString();
    if (actualSha256 != expectedSha256) {
      throw FormatException(
        '노선도 파일(.vec) SHA-256 확인에 실패했습니다($asset): expected=$expectedSha256 actual=$actualSha256',
      );
    }
  }
}

/// 벡터 그래픽 텍스트 중 역명(오너 라벨) drawText만 건너뛰는 디코드 리스너.
/// 표장 안 숫자·노선명 텍스트는 남겨 바탕층 심벌을 그대로 유지한다.
@visibleForTesting
class RouteMapLabelFilteringListener extends VectorGraphicsCodecListener {
  RouteMapLabelFilteringListener({
    required this.inner,
    required this.labelSizesByText,
  });

  @visibleForTesting
  factory RouteMapLabelFilteringListener.forTest({
    Map<String, List<double>> labelSizesByText = const {},
  }) => RouteMapLabelFilteringListener(
    inner: FlutterVectorGraphicsListener(
      id: 0,
      locale: null,
      textDirection: ui.TextDirection.ltr,
      clipViewbox: true,
    ),
    labelSizesByText: labelSizesByText,
  );

  final FlutterVectorGraphicsListener inner;
  final Map<String, List<double>> labelSizesByText;
  final Set<int> _skippedTextIds = <int>{};

  PictureInfo toPicture() => inner.toPicture();

  Future<void> waitForImageDecode() => inner.waitForImageDecode();

  bool _isStationLabel(String text, double fontSize) {
    final sizes = labelSizesByText[text];
    if (sizes == null) {
      return false;
    }
    for (final size in sizes) {
      if ((size - fontSize).abs() < 0.05) {
        return true;
      }
    }
    return false;
  }

  @override
  void onSize(double width, double height) => inner.onSize(width, height);

  @override
  void onPaintObject({
    required int color,
    required int? strokeCap,
    required int? strokeJoin,
    required int blendMode,
    required double? strokeMiterLimit,
    required double? strokeWidth,
    required int paintStyle,
    required int id,
    required int? shaderId,
  }) => inner.onPaintObject(
    color: color,
    strokeCap: strokeCap,
    strokeJoin: strokeJoin,
    blendMode: blendMode,
    strokeMiterLimit: strokeMiterLimit,
    strokeWidth: strokeWidth,
    paintStyle: paintStyle,
    id: id,
    shaderId: shaderId,
  );

  @override
  void onPathStart(int id, int fillType) => inner.onPathStart(id, fillType);

  @override
  void onPathMoveTo(double x, double y) => inner.onPathMoveTo(x, y);

  @override
  void onPathLineTo(double x, double y) => inner.onPathLineTo(x, y);

  @override
  void onPathCubicTo(
    double x1,
    double y1,
    double x2,
    double y2,
    double x3,
    double y3,
  ) => inner.onPathCubicTo(x1, y1, x2, y2, x3, y3);

  @override
  void onPathClose() => inner.onPathClose();

  @override
  void onPathFinished() => inner.onPathFinished();

  @override
  void onDrawPath(int pathId, int? paintId, int? patternId) =>
      unawaited(inner.onDrawPath(pathId, paintId, patternId));

  @override
  void onDrawVertices(
    Float32List vertices,
    Uint16List? indices,
    int? paintId,
  ) => inner.onDrawVertices(vertices, indices, paintId);

  @override
  void onSaveLayer(int paintId) => inner.onSaveLayer(paintId);

  @override
  void onClipPath(int pathId) => inner.onClipPath(pathId);

  @override
  void onRestoreLayer() => inner.onRestoreLayer();

  @override
  void onMask() => inner.onMask();

  @override
  void onRadialGradient(
    double centerX,
    double centerY,
    double radius,
    double? focalX,
    double? focalY,
    Int32List colors,
    Float32List? offsets,
    Float64List? transform,
    int tileMode,
    int id,
  ) => inner.onRadialGradient(
    centerX,
    centerY,
    radius,
    focalX,
    focalY,
    colors,
    offsets,
    transform,
    tileMode,
    id,
  );

  @override
  void onLinearGradient(
    double fromX,
    double fromY,
    double toX,
    double toY,
    Int32List colors,
    Float32List? offsets,
    int tileMode,
    int id,
  ) => inner.onLinearGradient(
    fromX,
    fromY,
    toX,
    toY,
    colors,
    offsets,
    tileMode,
    id,
  );

  @override
  void onTextConfig(
    String text,
    String? familyName,
    double xAnchorMultiplier,
    int fontWeight,
    double fontSize,
    int decoration,
    int decorationStyle,
    int decorationColor,
    int id,
  ) {
    if (_isStationLabel(text, fontSize)) {
      _skippedTextIds.add(id);
    }
    inner.onTextConfig(
      text,
      familyName,
      xAnchorMultiplier,
      fontWeight,
      fontSize,
      decoration,
      decorationStyle,
      decorationColor,
      id,
    );
  }

  @override
  void onDrawText(int textId, int? fillId, int? strokeId, int? patternId) {
    if (_skippedTextIds.contains(textId)) {
      return;
    }
    unawaited(inner.onDrawText(textId, fillId, strokeId, patternId));
  }

  @override
  void onImage(
    int imageId,
    int format,
    Uint8List data, {
    VectorGraphicsErrorListener? onError,
  }) => inner.onImage(imageId, format, data, onError: onError);

  @override
  void onDrawImage(
    int imageId,
    double x,
    double y,
    double width,
    double height,
    Float64List? transform,
  ) => inner.onDrawImage(imageId, x, y, width, height, transform);

  @override
  void onPatternStart(
    int patternId,
    double x,
    double y,
    double width,
    double height,
    Float64List transform,
  ) => inner.onPatternStart(patternId, x, y, width, height, transform);

  @override
  void onTextPosition(
    int textPositionId,
    double? x,
    double? y,
    double? dx,
    double? dy,
    bool reset,
    Float64List? transform,
  ) => inner.onTextPosition(textPositionId, x, y, dx, dy, reset, transform);

  @override
  void onUpdateTextPosition(int textPositionId) =>
      inner.onUpdateTextPosition(textPositionId);
}

final class _VerifiedVectorBytesLoader extends BytesLoader {
  const _VerifiedVectorBytesLoader(this.assetName, this.bytes);

  final String assetName;
  final ByteData bytes;

  @override
  Future<ByteData> loadBytes(BuildContext? context) => Future.value(bytes);
}
