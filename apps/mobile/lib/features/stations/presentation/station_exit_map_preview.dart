import 'dart:async';

import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';
import 'package:kakao_map_sdk/kakao_map_sdk.dart';

import '../../../accessible_design.dart';
import '../../../core/external/kakao_map_configuration.dart';
import '../../../core/l10n/l10n.dart';
import '../../../core/ui/app_svg_icon.dart';
import '../../../design_tokens.dart';
import '../../../mobile_error_reporter.dart';
import '../domain/station_models.dart';
import 'station_exit_map_target.dart';

typedef StationExitPreviewPoint = ({
  String id,
  String number,
  double latitude,
  double longitude,
});

typedef StationExitNativeMapBuilder =
    Widget Function({
      required Key key,
      required KakaoMapOption option,
      required ValueChanged<KakaoMapController> onMapReady,
      required ValueChanged<Error> onMapError,
    });

List<StationExitPreviewPoint> stationExitPreviewPoints(
  List<StationExitInfo> exits,
) {
  return [
    for (final exit in exits)
      if (exit.latitude case final latitude?)
        if (exit.longitude case final longitude?)
          (
            id: exit.id,
            number: exit.exitNumber,
            latitude: latitude,
            longitude: longitude,
          ),
  ];
}

bool canShowStationExitMapPreview({
  required StationDetail station,
  required List<StationExitInfo> exits,
}) {
  return stationExitPreviewPoints(exits).isNotEmpty ||
      (station.latitude != null && station.longitude != null);
}

enum _StationExitMapFailure {
  auth,
  network,
  unavailable;

  String message(AppLocalizations l10n) => switch (this) {
    auth => l10n.stationExitMapAuthFailed,
    network => l10n.stationExitMapNetworkFailed,
    unavailable => l10n.stationExitMapUnavailableFailed,
  };

  String detail(AppLocalizations l10n) => switch (this) {
    auth => l10n.stationExitMapAuthDetail,
    network => l10n.stationExitMapNetworkDetail,
    unavailable => l10n.stationExitMapUnavailableDetail,
  };
}

_StationExitMapFailure _classifyStationExitMapFailure(Object error) {
  if (error is KakaoAuthError) {
    if (error.code == 499) {
      return _StationExitMapFailure.network;
    }
    if (error.code == 401 || error.code == 403) {
      return _StationExitMapFailure.auth;
    }
  }
  return _StationExitMapFailure.unavailable;
}

class StationExitMapPreview extends StatefulWidget {
  const StationExitMapPreview({
    required this.station,
    required this.exits,
    required this.selectedExitId,
    required this.onOpenSelected,
    this.nativeAppKey = kakaoMapNativeAppKey,
    this.nativeSdkInitialized,
    this.nativeMapBuilder,
    this.sdkInitializer,
    super.key,
  });

  final StationDetail station;
  final List<StationExitInfo> exits;
  final String selectedExitId;
  final VoidCallback onOpenSelected;
  final String nativeAppKey;
  final bool? nativeSdkInitialized;
  final StationExitNativeMapBuilder? nativeMapBuilder;
  final Future<void> Function(String appKey)? sdkInitializer;

  @override
  State<StationExitMapPreview> createState() => _StationExitMapPreviewState();
}

class _StationExitMapPreviewState extends State<StationExitMapPreview>
    with WidgetsBindingObserver {
  KakaoMapController? _controller;
  final _pois = <String, Poi>{};
  _StationExitMapFailure? _mapFailure;
  bool _sdkInitializedByRetry = false;
  bool _sdkInitializing = false;
  bool _appActive = true;
  bool _routeVisible = true;
  bool? _controllerRunning;
  int? _configuringGeneration;
  Future<void> _selectionStyleQueue = Future<void>.value();
  int _generation = 0;

  List<StationExitPreviewPoint> get _points => _previewPointsFor(widget);

  List<StationExitPreviewPoint> _previewPointsFor(
    StationExitMapPreview preview,
  ) {
    final points = stationExitPreviewPoints(preview.exits);
    final selectedExit = preview.exits.firstWhere(
      (exit) => exit.id == preview.selectedExitId,
    );
    if (selectedExit.hasCoordinate ||
        preview.station.latitude == null ||
        preview.station.longitude == null) {
      return points;
    }
    return [
      (
        id: selectedExit.id,
        number: selectedExit.exitNumber,
        latitude: preview.station.latitude!,
        longitude: preview.station.longitude!,
      ),
      ...points,
    ];
  }

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    _appActive =
        WidgetsBinding.instance.lifecycleState == null ||
        WidgetsBinding.instance.lifecycleState == AppLifecycleState.resumed;
    _maybeAutoInitializeSdk();
  }

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    final routeVisible = TickerMode.valuesOf(context).enabled;
    if (_routeVisible != routeVisible) {
      _routeVisible = routeVisible;
      _syncControllerLifecycle();
    }
  }

  @override
  void didUpdateWidget(covariant StationExitMapPreview oldWidget) {
    super.didUpdateWidget(oldWidget);
    final oldPoints = _previewPointsFor(oldWidget);
    final sdkConfigChanged =
        oldWidget.nativeAppKey != widget.nativeAppKey ||
        oldWidget.nativeSdkInitialized != widget.nativeSdkInitialized ||
        oldWidget.sdkInitializer != widget.sdkInitializer;
    if (oldWidget.station.id != widget.station.id ||
        oldWidget.station.latitude != widget.station.latitude ||
        oldWidget.station.longitude != widget.station.longitude ||
        sdkConfigChanged ||
        !listEquals(oldPoints, _points)) {
      _finishController();
      _pois.clear();
      _mapFailure = null;
      if (sdkConfigChanged) {
        _sdkInitializedByRetry = false;
        _sdkInitializing = false;
      }
      _generation++;
      if (sdkConfigChanged) {
        _maybeAutoInitializeSdk();
      }
      return;
    }
    if (oldWidget.selectedExitId != widget.selectedExitId) {
      _scheduleSelectedPoiStyleSync();
    }
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    _appActive = state == AppLifecycleState.resumed;
    _controllerRunning = null;
    _syncControllerLifecycle();
  }

  @override
  Widget build(BuildContext context) {
    if (!canShowStationExitMapPreview(
      station: widget.station,
      exits: widget.exits,
    )) {
      return const SizedBox.shrink();
    }
    final nativeSdkInitialized =
        _sdkInitializedByRetry ||
        (widget.nativeSdkInitialized ??
            ((widget.nativeMapBuilder != null &&
                    widget.sdkInitializer == null) ||
                kakaoMapSdkInitialized));
    final canRetrySdkInit = widget.nativeAppKey.trim().isNotEmpty;
    final retryColor = MediaQuery.highContrastOf(context)
        ? EasySubwayPalette.of(context).highContrastPrimary
        : EasySubwayPalette.of(context).interactionOnBrand;
    final l10n = context.l10n;
    if (widget.nativeAppKey.trim().isEmpty || !nativeSdkInitialized) {
      return _MapMessagePanel(
        message: _StationExitMapFailure.unavailable.message(l10n),
        detail: _StationExitMapFailure.unavailable.detail(l10n),
        action: canRetrySdkInit
            ? TextButton(
                key: const Key('stationExitMapRetryButton'),
                onPressed: _sdkInitializing ? null : _retrySdkInit,
                style: TextButton.styleFrom(
                  foregroundColor: retryColor,
                  minimumSize: const Size.square(
                    EasySubwayTouchTarget.iconOnly,
                  ),
                ),
                child: Text(l10n.commonRetry),
              )
            : null,
      );
    }
    final mapFailure = _mapFailure;
    if (mapFailure != null) {
      return _MapMessagePanel(
        message: mapFailure.message(l10n),
        detail: mapFailure.detail(l10n),
        action: TextButton(
          key: const Key('stationExitMapRetryButton'),
          onPressed: _retry,
          style: TextButton.styleFrom(
            foregroundColor: retryColor,
            minimumSize: const Size.square(EasySubwayTouchTarget.iconOnly),
          ),
          child: Text(l10n.commonRetry),
        ),
      );
    }

    final option = KakaoMapOption(position: _initialPosition, zoomLevel: 16);
    final builder = widget.nativeMapBuilder ?? buildStationExitNativeMap;
    final mapGeneration = _generation;
    final selectedExit = widget.exits.firstWhere(
      (exit) => exit.id == widget.selectedExitId,
    );
    final selectedTarget = stationExitMapTarget(
      station: widget.station,
      exit: selectedExit,
      l10n: context.l10n,
    );

    return SizedBox(
      key: const Key('stationExitMapPreview'),
      height: 144,
      child: Stack(
        fit: StackFit.expand,
        children: [
          ExcludeSemantics(
            child: builder(
              key: ValueKey('stationExitNativeMap-$_generation'),
              option: option,
              onMapReady: (controller) {
                if (mounted && mapGeneration == _generation) {
                  _onMapReady(controller);
                }
              },
              onMapError: (error) {
                if (mounted && mapGeneration == _generation) {
                  _onMapError(error);
                }
              },
            ),
          ),
          Positioned(
            top: 8,
            right: 8,
            child: IgnorePointer(
              child: Container(
                padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 4),
                decoration: BoxDecoration(
                  color: EasySubwayPalette.of(context).surfaceDefault,
                  borderRadius: BorderRadius.circular(6),
                  border: Border.all(color: EasySubwayPalette.of(context).line),
                ),
                child: Row(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    AppSvgIcon.tabler(
                      'external-link',
                      size: 12,
                      color: EasySubwayPalette.of(context).primary,
                    ),
                    const SizedBox(width: 4),
                    Text(
                      l10n.stationExitMapOpenInApp,
                      style: TextStyle(
                        color: EasySubwayPalette.of(context).text,
                        fontSize: EasySubwayTypography.micro,
                        fontWeight: EasySubwayFontWeight.emphasis,
                      ),
                    ),
                  ],
                ),
              ),
            ),
          ),
          if (selectedTarget != null)
            Semantics(
              button: true,
              label: selectedTarget.usesStationFallback
                  ? l10n.stationExitMapOpenInAppFallbackSemantics(
                      selectedExit.displayNameOf(l10n),
                    )
                  : l10n.stationExitMapOpenInAppSemantics(
                      widget.station.displayNameOf(l10n),
                      selectedExit.displayNameOf(l10n),
                    ),
              onTap: widget.onOpenSelected,
              child: ExcludeSemantics(
                child: GestureDetector(
                  behavior: HitTestBehavior.opaque,
                  onTap: widget.onOpenSelected,
                ),
              ),
            ),
        ],
      ),
    );
  }

  LatLng get _initialPosition {
    final points = _points;
    if (points.isNotEmpty) {
      return LatLng(points.first.latitude, points.first.longitude);
    }
    return LatLng(widget.station.latitude!, widget.station.longitude!);
  }

  void _onMapReady(KakaoMapController controller) {
    _controller = controller;
    _controllerRunning = true;
    _syncControllerLifecycle();
    final generation = _generation;
    unawaited(_configureMap(controller, generation));
  }

  Future<void> _configureMap(
    KakaoMapController controller,
    int generation,
  ) async {
    final selectedExitIdAtStart = widget.selectedExitId;
    _configuringGeneration = generation;
    try {
      await Future.wait([
        for (final gesture in GestureType.values)
          if (gesture != GestureType.unknown)
            controller.setGesture(gesture, false),
      ]);
      await controller.labelLayer.setClickable(false);
      for (final point in _points) {
        if (!mounted || generation != _generation) {
          return;
        }
        final style = await _markerStyle(
          point.number,
          selected: point.id == selectedExitIdAtStart,
        );
        if (!mounted || generation != _generation) {
          return;
        }
        final poi = await controller.labelLayer.addPoi(
          LatLng(point.latitude, point.longitude),
          id: point.id,
          style: style,
        );
        if (!mounted || generation != _generation) {
          return;
        }
        _pois[point.id] = poi;
      }
      final positions = [
        for (final point in _points) LatLng(point.latitude, point.longitude),
      ];
      if (positions.length > 1) {
        await controller.moveCamera(
          CameraUpdate.fitMapPoints(positions, padding: 32),
        );
      } else {
        await controller.moveCamera(
          CameraUpdate.newCenterPosition(_initialPosition, zoomLevel: 16),
        );
      }
      if (selectedExitIdAtStart != widget.selectedExitId) {
        await _synchronizeSelectedPoiStyles(generation);
      }
    } on Object catch (error, stackTrace) {
      _reportSanitizedError(error, stackTrace, '카카오맵 미리보기 구성 실패');
      if (mounted && generation == _generation) {
        _finishController();
        setState(() => _mapFailure = _classifyStationExitMapFailure(error));
      }
    } finally {
      if (_configuringGeneration == generation) {
        _configuringGeneration = null;
      }
    }
  }

  Future<void> _synchronizeSelectedPoiStyles(int generation) async {
    while (mounted && generation == _generation) {
      final selectedExitId = widget.selectedExitId;
      for (final point in _points) {
        if (!mounted || generation != _generation) {
          return;
        }
        final poi = _pois[point.id];
        if (poi != null) {
          final style = await _markerStyle(
            point.number,
            selected: point.id == selectedExitId,
          );
          if (!mounted || generation != _generation) {
            return;
          }
          await poi.changeStyles(style);
          if (!mounted || generation != _generation) {
            return;
          }
        }
      }
      if (selectedExitId == widget.selectedExitId) {
        return;
      }
    }
  }

  Future<PoiStyle> _markerStyle(String number, {required bool selected}) async {
    final size = selected ? 36.0 : 32.0;
    final image = await KImage.fromWidget(
      _ExitNumberMarker(number: number, selected: selected),
      Size.square(size),
      context: context,
    );
    return PoiStyle(icon: image, anchor: const KPoint(0.5, 0.5));
  }

  void _scheduleSelectedPoiStyleSync() {
    final generation = _generation;
    _selectionStyleQueue = _selectionStyleQueue.then((_) async {
      if (!mounted ||
          generation != _generation ||
          _configuringGeneration == generation) {
        return;
      }
      try {
        await _synchronizeSelectedPoiStyles(generation);
      } on Object catch (error, stackTrace) {
        _reportSanitizedError(error, stackTrace, '카카오맵 출구 선택 표시 실패');
      }
    });
  }

  void _onMapError(Error error) {
    _reportSanitizedError(error, StackTrace.current, '카카오맵 미리보기 렌더 오류');
    _generation++;
    _finishController();
    if (mounted) {
      setState(() => _mapFailure = _classifyStationExitMapFailure(error));
    }
  }

  void _retry() {
    _finishController();
    _pois.clear();
    setState(() {
      _mapFailure = null;
      _generation++;
    });
  }

  bool get _shouldAutoInitializeSdk =>
      widget.nativeSdkInitialized == null &&
      (widget.nativeMapBuilder == null || widget.sdkInitializer != null) &&
      !kakaoMapSdkInitialized &&
      !_sdkInitializedByRetry &&
      widget.nativeAppKey.trim().isNotEmpty &&
      canShowStationExitMapPreview(
        station: widget.station,
        exits: widget.exits,
      );

  void _maybeAutoInitializeSdk() {
    if (!_shouldAutoInitializeSdk || _sdkInitializing) {
      return;
    }
    unawaited(_retrySdkInit());
  }

  Future<void> _retrySdkInit() async {
    if (_sdkInitializing) {
      return;
    }
    final appKey = widget.nativeAppKey;
    if (appKey.trim().isEmpty) {
      return;
    }
    final retryGeneration = _generation;
    setState(() => _sdkInitializing = true);
    try {
      final initializer =
          widget.sdkInitializer ?? KakaoMapSdk.instance.initialize;
      await initializer(appKey);
      if (!mounted ||
          retryGeneration != _generation ||
          widget.nativeAppKey != appKey) {
        return;
      }
      if (widget.sdkInitializer == null || appKey == kakaoMapNativeAppKey) {
        markKakaoMapSdkInitialized();
      }
      _finishController();
      _pois.clear();
      setState(() {
        _sdkInitializedByRetry = true;
        _sdkInitializing = false;
        _mapFailure = null;
        _generation++;
      });
    } on Object catch (error, stackTrace) {
      _reportSanitizedError(error, stackTrace, '카카오맵 SDK 초기화 재시도 실패');
      if (mounted && retryGeneration == _generation) {
        setState(() => _sdkInitializing = false);
      }
    }
  }

  void _runControllerAction(Future<void> Function() action, String context) {
    unawaited(
      action().onError((error, stackTrace) {
        _reportSanitizedError(
          error ?? StateError('Unknown Kakao map controller error'),
          stackTrace,
          context,
        );
      }),
    );
  }

  void _syncControllerLifecycle() {
    final controller = _controller;
    if (controller == null) {
      return;
    }
    final shouldRun = _appActive && _routeVisible;
    if (_controllerRunning == shouldRun) {
      return;
    }
    _controllerRunning = shouldRun;
    _runControllerAction(
      shouldRun ? controller.resume : controller.pause,
      shouldRun ? '카카오맵 미리보기 resume 실패' : '카카오맵 미리보기 pause 실패',
    );
  }

  void _finishController() {
    final controller = _controller;
    _controller = null;
    _controllerRunning = null;
    if (controller != null) {
      _runControllerAction(controller.finish, '카카오맵 미리보기 종료 실패');
    }
  }

  void _reportSanitizedError(
    Object error,
    StackTrace stackTrace,
    String context,
  ) {
    reportMobileError(
      StateError('$context: ${error.runtimeType}'),
      stackTrace,
      context: context,
    );
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    _finishController();
    super.dispose();
  }
}

@visibleForTesting
Widget buildStationExitNativeMap({
  required Key key,
  required KakaoMapOption option,
  required ValueChanged<KakaoMapController> onMapReady,
  required ValueChanged<Error> onMapError,
}) {
  return KakaoMap(
    key: key,
    option: option,
    forceGesture: false,
    // Android 가상 디스플레이 플랫폼 뷰의 해제·리사이즈 경쟁으로 생기는
    // 네이티브 크래시를 피하려고 hybrid composition으로 호스팅한다.
    forceHybridComposition: true,
    onMapReady: onMapReady,
    onMapError: onMapError,
  );
}

class _ExitNumberMarker extends StatelessWidget {
  const _ExitNumberMarker({required this.number, required this.selected});

  final String number;
  final bool selected;

  @override
  Widget build(BuildContext context) {
    return DecoratedBox(
      decoration: BoxDecoration(
        color: EasySubwayExitBadgeColors.fill,
        shape: BoxShape.circle,
        border: Border.all(
          color: EasySubwayExitBadgeColors.border,
          width: selected ? 3 : 2,
        ),
      ),
      child: Center(
        child: FittedBox(
          child: Padding(
            padding: const EdgeInsets.all(5),
            child: Text(
              number,
              style: const TextStyle(
                color: EasySubwayExitBadgeColors.ink,
                fontWeight: EasySubwayFontWeight.emphasis,
              ),
            ),
          ),
        ),
      ),
    );
  }
}

class _MapMessagePanel extends StatelessWidget {
  const _MapMessagePanel({
    required this.message,
    required this.detail,
    this.action,
  });

  final String message;
  final String detail;
  final Widget? action;

  @override
  Widget build(BuildContext context) {
    return Semantics(
      container: true,
      explicitChildNodes: true,
      liveRegion: true,
      label: '$message $detail',
      child: Container(
        key: const Key('stationExitMapPreview'),
        constraints: const BoxConstraints(minHeight: 168),
        // 미리보기 오른쪽 아래 지도 확대 버튼(48dp, bottom/right 8) 영역만큼
        // 아래 여백을 비워 실패 안내 문구가 버튼 아래로 가리지 않게 한다.
        padding: const EdgeInsets.fromLTRB(16, 28, 16, 64),
        decoration: BoxDecoration(
          color: EasySubwayPalette.of(context).surface,
          borderRadius: BorderRadius.circular(8),
          border: Border.all(color: EasySubwayPalette.of(context).line),
        ),
        child: Column(
          mainAxisAlignment: MainAxisAlignment.center,
          children: [
            ExcludeSemantics(
              child: Column(
                mainAxisAlignment: MainAxisAlignment.center,
                children: [
                  Container(
                    width: 36,
                    height: 36,
                    decoration: BoxDecoration(
                      color: EasySubwayPalette.of(context).surfaceBrandChrome,
                      borderRadius: BorderRadius.circular(8),
                    ),
                    child: Center(
                      child: AppSvgIcon.tabler(
                        'map',
                        size: 20,
                        color: EasySubwayPalette.of(context).primary,
                      ),
                    ),
                  ),
                  const SizedBox(height: 8),
                  FittedBox(
                    fit: BoxFit.scaleDown,
                    child: Text(
                      message,
                      maxLines: 1,
                      softWrap: false,
                      textAlign: TextAlign.center,
                      style: TextStyle(
                        fontSize: EasySubwayTypography.label,
                        fontWeight: EasySubwayFontWeight.regular,
                        color: EasySubwayPalette.of(context).text,
                      ),
                    ),
                  ),
                  const SizedBox(height: 4),
                  Text(
                    detail,
                    textAlign: TextAlign.center,
                    style: TextStyle(
                      fontSize: EasySubwayTypography.caption,
                      color: EasySubwayPalette.of(context).secondaryText,
                    ),
                  ),
                ],
              ),
            ),
            if (action != null) ...[const SizedBox(height: 8), action!],
          ],
        ),
      ),
    );
  }
}
