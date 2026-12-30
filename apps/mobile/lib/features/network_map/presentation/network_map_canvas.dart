import 'dart:async';
import 'dart:math' as math;
import 'dart:ui' show FramePhase;

import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';
import 'package:flutter/physics.dart' show FrictionSimulation;
import 'package:flutter/scheduler.dart';

import '../../../accessible_design.dart';
import '../../../core/l10n/l10n.dart';
import '../../../core/perf/easy_subway_perf.dart';
import '../../../design_tokens.dart';
import '../../../mobile_error_reporter.dart';
import '../../realtime/realtime_repository.dart';
import '../../route_draft/domain/route_draft.dart';
import '../application/realtime_train_controller.dart';
import '../data/network_map_attribution_cache.dart';
import '../data/network_map_owner_labels_cache.dart';
import '../data/network_map_owner_nodes_cache.dart';
import '../domain/map_camera.dart';
import '../domain/network_map_models.dart';
import '../domain/network_map_station_aligner.dart';
import '../domain/network_map_station_selection.dart';
import '../domain/realtime_train_coverage.dart';
import '../domain/realtime_train_projector.dart';
import '../domain/route_map_design_space.dart';
import '../domain/route_map_line_overlay_index.dart'
    show routeMapBasemapRegionId;
import '../domain/route_map_owner_labels.dart';
import '../domain/route_map_owner_nodes.dart';
import '../domain/structured_route_map.dart';
import 'network_map_accessible_station_list.dart';
import 'network_map_camera_policy.dart';
import 'network_map_draft_pin.dart';
import 'network_map_geometry.dart';
import 'network_map_overlay_inset.dart';
import 'network_map_unavailable_states.dart';
import 'realtime_train_overlay.dart';
import 'route_map_basemap_assets.dart';
import 'route_map_basemap_view.dart';
import 'route_map_large_text_labels.dart';
import 'route_map_owner_label_bounds.dart';
import 'station_popover_menu.dart';
import 'station_fan_menu_policy.dart';
import 'station_hit_target.dart';
import 'structured_route_map_painter.dart';

part 'network_map_canvas_camera.dart';
part 'network_map_canvas_overlays.dart';

/// 노선도 캔버스의 줌·팬·선택 해제를 외부 버튼과 키보드 단축키에서 제어하는 컨트롤러.
class NetworkMapCameraController {
  VoidCallback? _onZoomIn;
  VoidCallback? _onZoomOut;
  ValueChanged<Offset>? _onPanBy;
  VoidCallback? _onDismissSelection;

  void _attach({
    required VoidCallback onZoomIn,
    required VoidCallback onZoomOut,
    required ValueChanged<Offset> onPanBy,
    required VoidCallback onDismissSelection,
  }) {
    _onZoomIn = onZoomIn;
    _onZoomOut = onZoomOut;
    _onPanBy = onPanBy;
    _onDismissSelection = onDismissSelection;
  }

  void _detach() {
    _onZoomIn = null;
    _onZoomOut = null;
    _onPanBy = null;
    _onDismissSelection = null;
  }

  void zoomIn() => _onZoomIn?.call();

  void zoomOut() => _onZoomOut?.call();

  void panBy(Offset viewportDelta) => _onPanBy?.call(viewportDelta);

  void dismissSelection() => _onDismissSelection?.call();
}

/// 역 말풍선이 가리키는 [station]에서 할 동작. 줄 수 없으면 null이다.
typedef StationPopoverActionFor =
    VoidCallback? Function(NetworkMapStation station);

/// 노선 선택이 카메라에 보내는 요청. 같은 노선을 다시 골라도 [revision]이 달라
/// 카메라가 다시 그 노선 역 전체로 간다.
typedef NetworkMapLineFocusRequest = ({String lineId, int revision});

class NetworkMapCanvas extends StatefulWidget {
  const NetworkMapCanvas({
    super.key,
    required this.data,
    required this.initialViewport,
    required this.focusedStationId,
    required this.preserveFocusedStationScale,
    required this.selectedStationId,
    required this.selectionClearRevision,
    required this.onSetOrigin,
    required this.onSetWaypoint,
    required this.onSetDestination,
    required this.onClearOrigin,
    required this.onClearWaypoint,
    required this.onClearDestination,
    required this.onViewportChanged,
    required this.onSelectionDismissed,
    required this.onStationTapped,
    this.realtimeActionFor,
    this.timetableActionFor,
    this.detailActionFor,
    this.originStationId,
    this.waypointStationId,
    this.destinationStationId,
    this.focusedLine,
    this.basemapAssets,
    this.cameraController,
    this.realtimeTrainPositionRepository,
    this.realtimeTrainCongestionRepository,
  });

  final NetworkMapData data;
  final Rect? initialViewport;
  final String? focusedStationId;
  final bool preserveFocusedStationScale;
  final String? selectedStationId;
  final int selectionClearRevision;

  /// #1948: draft 핀을 그릴 지정 역 id (없으면 null).
  final String? originStationId;
  final String? waypointStationId;
  final String? destinationStationId;

  final ValueChanged<NetworkMapStation> onSetOrigin;
  final ValueChanged<NetworkMapStation> onSetWaypoint;
  final ValueChanged<NetworkMapStation> onSetDestination;

  /// #2109: 역 말풍선에서 이미 지정된 슬롯을 재탭하면 해당 슬롯을 비운다. clear는
  /// 슬롯 단위라 역 인자가 불필요(컨트롤러가 슬롯을 비운다).
  final VoidCallback onClearOrigin;
  final VoidCallback onClearWaypoint;
  final VoidCallback onClearDestination;
  final ValueChanged<Rect> onViewportChanged;

  /// #2109 역 말풍선이 부모(검색 결과 탭 등)에서 [selectedStationId]로 열린 경우,
  /// 메뉴가 닫힐 때(액션 선택·닫기·배경 탭) 부모의 선택 상태도 비워야 한다.
  /// 내부 [_selectedStation]만 null로 두면 prop이 다시 메뉴를 띄운다.
  final VoidCallback onSelectionDismissed;

  /// #2200 캔버스에서 역 노드를 탭하면(역 말풍선 표시와 동시에) 부모가 그 역을
  /// 해석해 하단 역 정보 패널을 함께 열도록 통지한다. 검색·focus 채널로 열린
  /// 역 말풍선([selectedStationId] prop 경로)는 이 콜백을 태우지 않는다.
  final ValueChanged<NetworkMapStation> onStationTapped;

  /// 역 말풍선 아랫줄의 실시간·전체 시간표. 말풍선이 가리키는 역마다 부모에게 묻고,
  /// 부모가 그 역의 하단 패널을 열어 둔 동안만 동작을 돌려준다. null이면 그 칸을
  /// 그리지 않는다.
  final StationPopoverActionFor? realtimeActionFor;
  final StationPopoverActionFor? timetableActionFor;

  /// 역 말풍선의 상세 진입. null이면 그 칸을 그리지 않는다.
  final StationPopoverActionFor? detailActionFor;

  /// 노선 줄·노선 선택 시트에서 고른 노선. 요청이 바뀔 때마다 카메라가 그 노선
  /// 역이 모두 보이게 옮기고, 바탕을 흐린 채 그 노선을 진하게 그린다.
  final NetworkMapLineFocusRequest? focusedLine;

  /// 바탕 .vec 자산 로더. null이면 [RouteMapBasemapAssets.shared]를 사용한다.
  final RouteMapBasemapAssets? basemapAssets;

  /// 버튼·키보드 단축키에서 줌·팬·선택 해제를 제어할 때 연결한다.
  final NetworkMapCameraController? cameraController;

  /// 실시간 열차 위치 저장소. null이면 열차 오버레이 조회를 생략한다.
  final RealtimeTrainPositionRepository? realtimeTrainPositionRepository;

  /// 실시간 열차 칸별 혼잡도 저장소. null이면 혼잡도 영역을 표시하지 않는다.
  final RealtimeTrainCongestionRepository? realtimeTrainCongestionRepository;

  @override
  State<NetworkMapCanvas> createState() => _NetworkMapCanvasState();
}

/// #1643 성능 QA: 노선도 프레임 한 장의 [FrameTiming]을 logcat 한 줄로 만든다.
/// `tools/mobile/analyze-route-map-android-evidence.mjs`가 이 줄을 읽는다.
/// frame과 vsyncStartUs로 빠진 프레임 번호와 vsync 간격을 센다(#517).
@visibleForTesting
String routeMapFrameTimingLine(FrameTiming timing) {
  String ms(Duration duration) =>
      (duration.inMicroseconds / 1000.0).toStringAsFixed(2);
  return 'routeMapFrame '
      'buildMs=${ms(timing.buildDuration)} '
      'rasterMs=${ms(timing.rasterDuration)} '
      'totalMs=${ms(timing.totalSpan)} '
      'frame=${timing.frameNumber} '
      'vsyncStartUs=${timing.timestampInMicroseconds(FramePhase.vsyncStart)}';
}

/// #1643 성능 QA 프레임 로그 옵트인 플래그.
/// profile 빌드(`kProfileMode`)에서는 벤치마크 스크립트 호환을 위해 기본 활성화하고,
/// debug 빌드에서는 일상 logcat 노이즈를 막기 위해 `--dart-define=EASYSUBWAY_ROUTE_MAP_FRAME_LOG=true`
/// 로 명시 옵트인할 때만 활성화한다(release 빌드는 `!kReleaseMode`로 항상 차단).
const bool _kRouteMapFrameTimingLogEnabled = bool.fromEnvironment(
  'EASYSUBWAY_ROUTE_MAP_FRAME_LOG',
  defaultValue: kProfileMode,
);

/// run-route-map-android-evidence.sh가 'routeMapFrame' 라인을 grep해 jank·백분위를
/// 산출한다(Flutter는 dumpsys gfxinfo로 프레임이 안 잡혀 FrameTiming으로 계측).
void _logRouteMapFrameTimings(List<FrameTiming> timings) {
  for (final timing in timings) {
    // debugPrint는 throttle(debugPrintThrottled)이라 pan 중 다량의 프레임 로그를
    // 큐잉·드롭해 janky burst 구간을 undercount할 수 있다(jank% 하향 편향). 측정
    // 정확도를 위해 unthrottled synchronous 출력으로 모든 프레임을 남긴다.
    debugPrintSynchronously(routeMapFrameTimingLine(timing));
  }
}

class _NetworkMapCanvasState extends State<NetworkMapCanvas>
    with WidgetsBindingObserver, TickerProviderStateMixin {
  String? _layoutKey;
  String? _layoutRegion;
  MapCameraState? _camera;
  MapCameraState? _pendingCamera;
  bool _cameraFrameCallbackScheduled = false;
  bool _gestureActive = false;
  bool _scaleChangedInGesture = false;
  DateTime? _lastCanvasTapAt;
  Offset? _lastCanvasTapPosition;
  late final AnimationController _cameraAnimController;
  VoidCallback? _cameraAnimListener;
  (String, bool)? _cameraFocusedStationKey;
  bool _cameraFocusedAvoidedBottom = false;
  NetworkMapLineFocusRequest? _cameraFocusedLine;
  MapCameraState? _gestureStartCamera;
  Offset? _gestureStartFocalPoint;
  // 상단 오버레이(상단바·알림 바)에 가려지는 지도 위쪽 높이. 핀과 역 말풍선은 이 아래에
  // 둔다. 측정 전에는 0이다.
  NetworkMapTopInset _topInset = const NetworkMapTopInsetUnmeasured();
  double _obscuredBottom = 0;

  /// 측정된 가려진 높이. 측정 전에는 0이다. 제스처·reveal·메뉴 배치는 지도를 처음
  /// 그린 뒤(= 측정 뒤)에만 실행되므로 0이 추정값으로 쓰이지 않는다.
  double get _obscuredTop => switch (_topInset) {
    NetworkMapTopInsetMeasured(:final height) => height,
    NetworkMapTopInsetUnmeasured() => 0,
  };
  // 사용자가 마지막으로 지정한 핀의 역 id. 오버레이가 커질 때 이 핀만 기준으로 패닝한다.
  List<String> _designatedPinStationIds = const [];
  // 마지막 핀 지정 뒤 사용자가 지도를 직접 움직였는지. 움직였다면 그 위치를 존중한다.
  bool _cameraMovedSinceDesignation = false;
  String? _geometryCacheKey;
  NetworkMapGeometry? _geometryCache;
  // 구조화 canvas 렌더러(#1641) 파생 데이터 캐시 — region 단위로 재계산.
  String? _structuredCacheKey;
  StructuredRouteMap? _structuredRouteMapCache;
  Map<String, Color>? _structuredLineColorsCache;
  Map<String, String>? _structuredOwnerLocalizedLabelCache;
  // 역 말풍선 환승 앵커(#2192): 렌더 캡슐 중심 유도에 쓰는 파생값. structured 캐시와
  // 같은 키로 무효화한다. designScale은 렌더러 모드 판정과 동일 값이어야 한다.
  double? _structuredDesignScaleCache;
  Map<String, RouteMapTransferGroup>? _structuredTransferGroupCache;
  RealtimeTrainProjector? _realtimeTrainProjectorCache;
  RealtimeTrainController? _realtimeTrainController;
  String? _selectedTrainId;
  RealtimeTrainCongestionSnapshot? _selectedTrainCongestion;
  String? _selectedTrainCongestionTrainId;
  int _trainCongestionRequestId = 0;
  bool _appResumed = true;
  bool _routeVisible = true;
  String? _lastRealtimeSyncKey;
  NetworkMapStation? _selectedStation;
  // region → attribution 표시 문자열(#1951). manifest 로드 전에는 null로 두고
  // attribution을 표시하지 않는다(로드 실패 시에도 동일하게 조용히 미표기).
  Map<String, String>? _attributionTextByRegion;
  // basemap 6차(#2068): asset id(seoul/busan/...) → station명 → 오너 라벨 앵커.
  // 소비처는 (1) geometry bounds 확장(networkMapOwnerLabelSourceRects — 라벨까지
  // 담아 탭 히트·팬 한계를 맞춘다)과 (2) 초기 카메라 가독 배율뿐이다. 라벨 렌더는
  // canonical SVG 바탕층이 담당한다(#2068 SVG 충실도). 로드 전·실패 시 null →
  // 두 소비처 모두 기존(라벨 미반영) 동작으로 안전 폴백한다.
  Map<String, Map<String, List<RouteMapOwnerLabelEntry>>>? _ownerLabelsByRegion;
  Map<String, List<Rect>>? _ownerLogoObstacleRectsByRegion;
  Map<String, RouteMapOwnerNodesLookup>? _ownerNodesByRegion;
  // 초기 카메라 가독 배율(#2068 트랙 QA 후속) 캐시 — _readableInitialMapScaleFor.
  double? _readableInitialMapScaleCache;
  String? _readableInitialMapScaleCacheKey;
  // onTapUp 경로에서만 쓰는 stationLinesById를 매 build(팬 프레임)마다 재계산하지 않도록
  // region·stations identity로 캐시한다(#1973). 800역/24노선 재계산이 build 스파이크 원인.
  NetworkMapData? _alignedDataCache;
  Object? _alignedDataInput;
  Object? _alignedDataOwnerNodes;
  Object? _alignedDataOwnerEntries;
  List<NetworkMapStation>? _stationLookupSource;
  NetworkMapStationLookup? _stationLookupCache;
  String? _basemapFailureMessage;

  void _updateCanvasState(VoidCallback fn) => setState(fn);

  void _handleBasemapFailureMessageChanged(String? message) {
    if (!mounted || _basemapFailureMessage == message) {
      return;
    }
    setState(() => _basemapFailureMessage = message);
  }

  NetworkMapStationLookup _stationLookup(List<NetworkMapStation> stations) {
    final cached = _stationLookupCache;
    if (identical(_stationLookupSource, stations) && cached != null) {
      return cached;
    }
    final built = NetworkMapStationLookup.fromStations(stations);
    _stationLookupSource = stations;
    _stationLookupCache = built;
    return built;
  }

  NetworkMapData _alignedData(NetworkMapData data) {
    final basemapAssetId = routeMapBasemapRegionId(data.selectedRegion);
    final ownerNodes = basemapAssetId == null
        ? null
        : _ownerNodesByRegion?[basemapAssetId];
    final ownerEntries = basemapAssetId == null
        ? null
        : _ownerLabelsByRegion?[basemapAssetId];
    if (identical(_alignedDataInput, data) &&
        identical(_alignedDataOwnerNodes, ownerNodes) &&
        identical(_alignedDataOwnerEntries, ownerEntries) &&
        _alignedDataCache != null) {
      return _alignedDataCache!;
    }
    final aligned = alignNetworkMapDataForBasemap(
      data,
      ownerNodes: ownerNodes,
      ownerEntries: ownerEntries,
    );
    _alignedDataInput = data;
    _alignedDataOwnerNodes = ownerNodes;
    _alignedDataOwnerEntries = ownerEntries;
    _alignedDataCache = aligned;
    return aligned;
  }

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    _cameraAnimController = AnimationController.unbounded(vsync: this);
    _attachCameraController(widget.cameraController);
    _appResumed =
        WidgetsBinding.instance.lifecycleState == null ||
        WidgetsBinding.instance.lifecycleState == AppLifecycleState.resumed;
    _initRealtimeTrainController();
    // #1643 성능 QA: 노선도가 떠 있는 동안 프레임 build/raster 시간을 logcat에
    // 기록한다. 구조화 canvas는 Flutter 자체 렌더 파이프라인이라 dumpsys gfxinfo로
    // 프레임이 잡히지 않으므로 FrameTiming으로 계측한다. release에는 넣지 않는다.
    if (!kReleaseMode && _kRouteMapFrameTimingLogEnabled) {
      SchedulerBinding.instance.addTimingsCallback(_logRouteMapFrameTimings);
    }
    unawaited(_loadAttributionText());
    // #2068 트랙 QA 후속: 초기 카메라 가독 배율이 sidecar에 의존하므로, 이미
    // 해석된 값이 있으면 **첫 build 전에 동기로** 시드해 과축소 → 확대 줌 팝을
    // 없앤다. 값이 없을 때만 비동기 로드를 태운다(선행 로드가 아직 끝나지 않은
    // 경합 케이스 — 도착하면 setState로 카메라가 한 번 재계산된다).
    _ownerLabelsByRegion = cachedNetworkMapOwnerLabelsByRegion;
    if (_ownerLabelsByRegion == null) {
      unawaited(_loadOwnerLabels());
    }
    _ownerLogoObstacleRectsByRegion =
        cachedNetworkMapOwnerLogoObstaclesByRegion;
    if (_ownerLogoObstacleRectsByRegion == null) {
      unawaited(_loadOwnerLogoObstacles());
    }
    _ownerNodesByRegion = cachedNetworkMapOwnerNodesByRegion;
    if (_ownerNodesByRegion == null) {
      unawaited(_loadOwnerNodes());
    }
    _scheduleFirstInfoDisplayedMark();
  }

  void _scheduleFirstInfoDisplayedMark() {
    if (!easySubwayStartupTracker.isEnabled ||
        easySubwayStartupTracker.hasFirstInfoDisplayed ||
        widget.data.stations.isEmpty) {
      return;
    }
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (!mounted || widget.data.stations.isEmpty) {
        return;
      }
      easySubwayStartupTracker.recordFirstInfoDisplayedOnce(
        surface: 'route_map',
      );
    });
  }

  Future<void> _loadAttributionText() async {
    try {
      final byRegion = await loadNetworkMapAttributionTextByRegion();
      if (!mounted) {
        return;
      }
      setState(() => _attributionTextByRegion = byRegion);
    } catch (error, stackTrace) {
      // asset 로드/파싱 실패는 attribution 미표기로 폴백한다(#1951). 일시 오류가
      // 영구 미표기로 고정되지 않도록 실패한 Future는 캐시에서 비워 다음 마운트
      // 때 재시도되게 한다 — 화면은 죽지 않되, 원인 파악을 위해 예외는 리포터로
      // 남긴다.
      resetNetworkMapAttributionCache();
      reportMobileError(
        error,
        stackTrace,
        context: '지도 datapack manifest에서 attribution 정보를 불러오는 중 예외가 발생했습니다.',
      );
    }
  }

  Future<void> _loadOwnerLabels() async {
    try {
      final byRegion = await loadNetworkMapOwnerLabelsByRegion();
      if (!mounted) {
        return;
      }
      setState(() => _ownerLabelsByRegion = byRegion);
    } catch (error, stackTrace) {
      // #2068 6차: 로드/파싱 실패는 basemap 라벨의 4차 자동 솔버 폴백으로
      // 안전 처리한다(크래시 금지). 재시도를 위해 캐시를 비운다.
      invalidateNetworkMapOwnerLabelsLoad();
      reportMobileError(
        error,
        stackTrace,
        context: '노선도 오너 라벨 sidecar를 불러오는 중 예외가 발생했습니다.',
      );
    }
  }

  Future<void> _loadOwnerLogoObstacles() async {
    try {
      final byRegion = await loadNetworkMapOwnerLogoObstacleRectsByRegion();
      if (!mounted) {
        return;
      }
      setState(() => _ownerLogoObstacleRectsByRegion = byRegion);
    } catch (error, stackTrace) {
      invalidateNetworkMapOwnerLabelsLoad();
      reportMobileError(
        error,
        stackTrace,
        context: '노선도 오너 로고 장애물을 불러오는 중 예외가 발생했습니다.',
      );
    }
  }

  Future<void> _loadOwnerNodes() async {
    try {
      final byRegion = await loadNetworkMapOwnerNodesByRegion();
      if (!mounted) {
        return;
      }
      setState(() => _ownerNodesByRegion = byRegion);
    } catch (error, stackTrace) {
      invalidateNetworkMapOwnerNodesLoad();
      reportMobileError(
        error,
        stackTrace,
        context: '노선도 오너 노드 sidecar를 불러오는 중 예외가 발생했습니다.',
      );
    }
  }

  void _attachCameraController(NetworkMapCameraController? controller) {
    controller?._attach(
      onZoomIn: () => _zoomByFactor(1.4),
      onZoomOut: () => _zoomByFactor(1 / 1.4),
      onPanBy: _panByViewportDelta,
      onDismissSelection: _dismissSelection,
    );
  }

  @override
  void dispose() {
    widget.cameraController?._detach();
    _stopCameraAnimation();
    _cameraAnimController.dispose();
    if (!kReleaseMode && _kRouteMapFrameTimingLogEnabled) {
      SchedulerBinding.instance.removeTimingsCallback(_logRouteMapFrameTimings);
    }
    WidgetsBinding.instance.removeObserver(this);
    _realtimeTrainController?.dispose();
    _realtimeTrainController = null;
    _pendingCamera = null;
    super.dispose();
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    _appResumed = state == AppLifecycleState.resumed;
    _realtimeTrainController?.setActive(_appResumed && _routeVisible);
  }

  void _initRealtimeTrainController() {
    _realtimeTrainController?.dispose();
    _realtimeTrainController = null;
    _lastRealtimeSyncKey = null;
    _trainCongestionRequestId++;
    _selectedTrainCongestion = null;
    _selectedTrainCongestionTrainId = null;
    final repo = widget.realtimeTrainPositionRepository;
    if (repo == null) {
      return;
    }
    _realtimeTrainController = RealtimeTrainController(repository: repo)
      ..setActive(_appResumed && _routeVisible);
  }

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    final routeVisible = TickerMode.valuesOf(context).enabled;
    if (_routeVisible != routeVisible) {
      _routeVisible = routeVisible;
      _realtimeTrainController?.setActive(_appResumed && _routeVisible);
    }
    final previousTop = _obscuredTop;
    final previousBottom = _obscuredBottom;
    _topInset = NetworkMapObscuredTop.of(context);
    _obscuredBottom = NetworkMapObscuredBottom.of(context);
    final nextTop = _obscuredTop;
    final nextBottom = _obscuredBottom;
    // 자동 패닝은 사용자가 방금 지정한 대상에만 한다.
    // - 줄어드는 변화는 되돌리지 않는다(패닝이 한쪽으로 쌓이지 않는다).
    // - 커지는 변화는 마지막 지정 뒤 사용자가 지도를 움직이지 않았을 때만, 마지막 지정
    //   핀과 열린 역 말풍선을 기준으로 패닝한다. 역 말풍선은 제스처가 시작되면 닫히므로
    //   열려 있다면 사용자가 움직이지 않은 것이다.
    // - 저장된 viewport를 복원해 처음 열릴 때는 지정한 대상이 없고(핀은 didUpdateWidget의
    //   변화로만 지정으로 친다) 첫 측정(0에서 늘어남)도 움직일 대상이 없어 패닝하지 않는다.
    if (nextTop <= previousTop && nextBottom <= previousBottom) {
      return;
    }
    _scheduleReveal(
      pinStationIds: _cameraMovedSinceDesignation
          ? const []
          : _designatedPinStationIds,
      menu: true,
    );
  }

  /// #2109 Fix: 검색 채널(인플레이스 `_focusStationFromSearch` + 풀페이지
  /// `focusStationRequestId` 소비)로 역 말풍선이 [selectedStationId] prop을 통해
  /// 열릴 때도, 지도 탭(`_selectStation`)과 동일하게 화면 경계에서 메뉴가 잘리면
  /// 카메라를 최소 패닝해 전부 노출한다. prop이 null→역 id로 전이하는 순간을
  /// 감지해 카메라 focus가 확정되는 다음 프레임에 패닝을 예약한다.
  @override
  void didUpdateWidget(covariant NetworkMapCanvas oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (widget.cameraController != oldWidget.cameraController) {
      oldWidget.cameraController?._detach();
      _attachCameraController(widget.cameraController);
    }
    if (widget.realtimeTrainPositionRepository !=
        oldWidget.realtimeTrainPositionRepository) {
      _initRealtimeTrainController();
      _selectedTrainId = null;
    }
    if (widget.realtimeTrainCongestionRepository !=
        oldWidget.realtimeTrainCongestionRepository) {
      _trainCongestionRequestId++;
      _selectedTrainCongestion = null;
      _selectedTrainCongestionTrainId = null;
    }
    if (widget.data.selectedRegion != oldWidget.data.selectedRegion ||
        widget.basemapAssets != oldWidget.basemapAssets) {
      _basemapFailureMessage = null;
      _selectedTrainId = null;
    }
    if (widget.selectionClearRevision != oldWidget.selectionClearRevision) {
      _selectedStation = null;
      _selectedTrainId = null;
    }
    final designated = _newlyDesignatedPinStationIds(oldWidget);
    if (designated.isNotEmpty) {
      _designatedPinStationIds = designated;
      // 제스처 중에 지정됐다면 사용자는 이미 지도를 움직이고 있다.
      _cameraMovedSinceDesignation = _gestureActive;
      _scheduleReveal(pinStationIds: designated);
    }
    final selectedId = widget.selectedStationId;
    if (selectedId != null && selectedId != oldWidget.selectedStationId) {
      WidgetsBinding.instance.addPostFrameCallback((_) {
        if (!mounted || widget.selectedStationId != selectedId) {
          return;
        }
        final data = _alignedData(widget.data);
        final station = _stationLookup(data.stations).byId(selectedId);
        if (station != null) {
          _panCameraToRevealStationPopover(station);
        }
      });
    }
  }

  @override
  Widget build(BuildContext context) {
    return Container(
      key: const Key('networkMapSurface'),
      decoration: BoxDecoration(
        color: EasySubwayPalette.of(context).surfaceDefault,
      ),
      child: LayoutBuilder(
        builder: (context, constraints) {
          // 상단 오버레이를 아직 측정하지 못했으면 카메라를 정하지 않는다. 추정 높이로
          // 그리면 측정 뒤 지도가 점프한다. 측정은 첫 프레임 직후에 끝나 바로 다음
          // 프레임에 올바른 위치로 처음 그린다.
          if (_topInset is NetworkMapTopInsetUnmeasured) {
            return const SizedBox.shrink();
          }
          final data = _alignedData(widget.data);
          final geometry = _geometryFor(data);
          final hitGeometry = NetworkMapStationHitGeometry(geometry: geometry);
          final camera = _resolveCameraForLayout(data, geometry, constraints);
          if (data.stations.isEmpty) {
            return const OriginalRouteMapUnavailable();
          }
          _ensureStructuredRouteMap(context.l10n, data);
          _scheduleRealtimeTrainContextSync(camera, geometry, data);
          final selectedStation = _selectedStationIn(data);
          return Stack(
            children: [
              Positioned.fill(
                child: _buildStructuredRouteMapCanvas(
                  camera,
                  geometry.origin,
                  data,
                ),
              ),
              if (_realtimeTrainController case final trainController?)
                Positioned.fill(
                  child: RealtimeTrainOverlayLayer(
                    controller: trainController,
                    camera: camera,
                    designScale: _structuredDesignScaleCache ?? 1.0,
                    sourceOrigin: geometry.origin,
                    selectedTrainId: _selectedTrainId,
                    transferBadges:
                        _realtimeTrainProjectorCache?.transferBadges ??
                        const [],
                  ),
                ),
              Positioned.fill(
                child: _buildGestureSurface(camera, hitGeometry, geometry),
              ),
              if (!_gestureActive)
                ..._buildStationHitTargets(camera, hitGeometry),
              if (!_gestureActive)
                ..._buildRealtimeTrainHitTargets(camera, geometry),
              ..._buildDraftPinOverlays(camera, data, geometry),
              if (!_gestureActive && selectedStation != null)
                _buildStationPopoverOverlay(
                  selectedStation,
                  camera,
                  geometry,
                  constraints,
                ),
              if (!_gestureActive && _selectedTrainId != null)
                ?_buildRealtimeTrainPopoverOverlay(
                  camera,
                  geometry,
                  constraints,
                ),
              if (_basemapFailureMessage != null)
                Positioned(
                  top: _obscuredTop + 12,
                  left: 16,
                  right: 16,
                  child: _buildBasemapFailureNotice(_basemapFailureMessage!),
                ),
            ],
          );
        },
      ),
    );
  }

  List<Widget> _buildStationHitTargets(
    MapCameraState camera,
    NetworkMapStationHitGeometry hitGeometry,
  ) {
    return [
      for (final station in hitGeometry.visibleCanonicalStations(
        camera: camera,
      ))
        Positioned.fromRect(
          rect: hitGeometry.viewportBoundsFor(
            station,
            camera: camera,
            nodeRadius: 24 / camera.scale,
            labelHeight: 40 / camera.scale,
          ),
          child: NetworkMapStationHitTarget(
            key: Key(
              'networkMapStation-${station.id.replaceFirst('station-', '')}-${station.lineId}',
            ),
            station: station,
            onTap: () => _selectStation(station),
          ),
        ),
    ];
  }

  List<Widget> _buildDraftPinOverlays(
    MapCameraState camera,
    NetworkMapData data,
    NetworkMapGeometry geometry,
  ) {
    final l10n = context.l10n;
    final lookup = _stationLookup(data.stations);
    final originStation = lookup.byId(widget.originStationId);
    final waypointStation = lookup.byId(widget.waypointStationId);
    final destinationStation = lookup.byId(widget.destinationStationId);
    // 드래프트 핀은 줌/팬 중에도 유지한다(역 hit·역 말풍선과 달리 상태
    // 표시). Positioned는 Stack 직접 자식이어야 하므로, 제스처 중
    // 포인터 통과는 핀 위젯 내부 IgnorePointer로 처리한다.
    return [
      if (originStation != null)
        NetworkMapDraftPin(
          key: const Key('networkMapDraftPin-origin'),
          station: originStation,
          // 환승역은 캡슐 중심, 일반역은 노드 중심(역 말풍선과 동일 앵커).
          anchorSource: _stationPopoverAnchorSource(originStation, geometry),
          camera: camera,
          label: l10n.networkMapRouteSlotOrigin,
          role: EasySubwayFanMenuColors.departureRole,
          semanticSuffix: l10n.networkMapDraftPinSuffix(
            l10n.networkMapRouteSlotOrigin,
          ),
          clearButtonKey: const Key('networkMapDraftPinClear-origin'),
          ignorePointers: _gestureActive,
          onClear: widget.onClearOrigin,
        ),
      if (waypointStation != null)
        NetworkMapDraftPin(
          key: const Key('networkMapDraftPin-waypoint'),
          station: waypointStation,
          anchorSource: _stationPopoverAnchorSource(waypointStation, geometry),
          camera: camera,
          label: l10n.networkMapRouteSlotWaypoint,
          role: EasySubwayFanMenuColors.waypointRole,
          semanticSuffix: l10n.networkMapDraftPinSuffix(
            l10n.networkMapRouteSlotWaypoint,
          ),
          clearButtonKey: const Key('networkMapDraftPinClear-waypoint'),
          ignorePointers: _gestureActive,
          onClear: widget.onClearWaypoint,
        ),
      if (destinationStation != null)
        NetworkMapDraftPin(
          key: const Key('networkMapDraftPin-destination'),
          station: destinationStation,
          anchorSource: _stationPopoverAnchorSource(
            destinationStation,
            geometry,
          ),
          camera: camera,
          label: l10n.networkMapRouteSlotDestination,
          role: EasySubwayFanMenuColors.arrivalRole,
          semanticSuffix: l10n.networkMapDraftPinSuffix(
            l10n.networkMapRouteSlotDestination,
          ),
          clearButtonKey: const Key('networkMapDraftPinClear-destination'),
          ignorePointers: _gestureActive,
          onClear: widget.onClearDestination,
        ),
    ];
  }

  NetworkMapGeometry _geometryFor(NetworkMapData data) {
    // basemap 오너 라벨 sidecar(로드는 async)를 geometry bounds에 반영한다(#2068).
    // 로드 전엔 null → 라벨 rect 없이 계산되지만, 로드가 끝나면 setState로 rebuild
    // 되며 ownerKey가 바뀌어 캐시가 무효화되고 라벨 extents를 포함해 재계산된다
    // (stale bounds 방지 — sidecar 로드 전/후 캐시 키 구분).
    final basemapAssetId = routeMapBasemapRegionId(data.selectedRegion);
    final ownerEntries = basemapAssetId == null
        ? null
        : _ownerLabelsByRegion?[basemapAssetId];
    final ownerKey = ownerEntries == null
        ? 'none'
        : 'owner:${ownerEntries.length}';
    final cacheKey =
        'generated:${data.selectedRegion}:${identityHashCode(data.stations)}:${data.stations.length}:$ownerKey';
    final cached = _geometryCache;
    if (_geometryCacheKey == cacheKey && cached != null) {
      return cached;
    }
    final ownerLabelSourceRects = ownerEntries == null || ownerEntries.isEmpty
        ? const <Rect>[]
        : networkMapOwnerLabelSourceRects(
            ownerLabels: ownerEntries.values.expand((entries) => entries),
          );
    final geometry = NetworkMapGeometry.fromStations(
      data.stations,
      ownerLabelSourceRects: ownerLabelSourceRects,
      stationSourceBoundsFor:
          NetworkMapStationHitGeometry.sourceBoundsForStation,
      stationKeyFor: NetworkMapStationHitGeometry.stationKeyFor,
    );
    _geometryCacheKey = cacheKey;
    _geometryCache = geometry;
    return geometry;
  }

  /// 이 지역 오너 라벨 sidecar로 산출한 초기 카메라 가독 배율(#2068 트랙 QA
  /// 후속). sidecar 미로드·미매핑이면 null → 초기 카메라는 기존 contain-fit.
  /// build는 팬 프레임마다 호출되므로 [_geometryFor]와 같은 키 규칙으로 캐시해
  /// 라벨 수백~수천 건 중앙값 계산이 매 프레임 반복되지 않게 한다.
  double? _readableInitialMapScaleFor(NetworkMapData data) {
    final basemapAssetId = routeMapBasemapRegionId(data.selectedRegion);
    final ownerEntries = basemapAssetId == null
        ? null
        : _ownerLabelsByRegion?[basemapAssetId];
    final cacheKey =
        '${data.selectedRegion}:${identityHashCode(data.stations)}:'
        '${data.stations.length}:'
        '${ownerEntries == null ? 'none' : 'owner:${ownerEntries.length}'}';
    if (_readableInitialMapScaleCacheKey == cacheKey) {
      return _readableInitialMapScaleCache;
    }
    final scale = ownerEntries == null || ownerEntries.isEmpty
        ? null
        : networkMapReadableInitialMapScale(
            ownerLabelsByStationName: ownerEntries,
            stationNames: {for (final station in data.stations) station.nameKo},
          );
    _readableInitialMapScaleCacheKey = cacheKey;
    _readableInitialMapScaleCache = scale;
    return scale;
  }

  void _openNearestStation(
    Offset viewportPosition,
    NetworkMapStationHitGeometry hitGeometry,
    MapCameraState camera,
  ) {
    final station = hitGeometry.stationAtViewportPosition(
      viewportPosition,
      camera: camera,
    );
    if (station == null) {
      return;
    }
    _selectStation(station);
  }

  /// 역 말풍선을 닫는다: 내부 선택과 함께, prop([selectedStationId])으로 열린
  /// 경우 부모 선택 상태도 비우도록 알린다(그렇지 않으면 prop이 다시 띄운다).
  void _clearSelectionAndNotify() {
    _selectedStation = null;
    _selectedTrainId = null;
    widget.onSelectionDismissed();
  }

  void _dismissSelection() => setState(_clearSelectionAndNotify);

  void _selectStation(NetworkMapStation station) {
    setState(() {
      _selectedStation = station;
      _selectedTrainId = null;
    });
    // #2200: 캔버스 역 탭은 역 말풍선과 함께 하단 역 정보 패널도 열도록 부모에
    // 통지한다(부모가 역을 StationSearchResult로 해석해 패널을 연다).
    widget.onStationTapped(station);
    // #2109: 화면 경계에서 역 말풍선이 잘리면 카메라를 최소 거리만 패닝해 전체
    // 노출한다. 다음 프레임(레이아웃 확정 후) 뷰포트 대비 메뉴 bbox를 계산한다.
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (!mounted || _selectedStation?.id != station.id) {
        return;
      }
      _panCameraToRevealStationPopover(station);
    });
  }
}
