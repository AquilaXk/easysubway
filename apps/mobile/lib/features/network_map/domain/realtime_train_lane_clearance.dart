import 'dart:math' as math;
import 'dart:ui' show Offset, Size;

import 'map_camera.dart';

/// 실시간 열차 마커 근접 모서리와 선로 중심선 사이의 목표 여백(dp).
///
/// 참조 앱 실기기 실측(1.5~4dp) 범위 안에서, 차체 외곽 스트로크·정차/선택 링
/// (최대 +2.4dp)이 선로를 침범하지 않도록 3.0dp로 잡는다.
const double kRealtimeTrainRightLaneGapDp = 3.0;

/// 진행 방향(heading) 기준 오른편 단위 법선 벡터.
/// +X 오른쪽·+Y 아래쪽 좌표계에서 (cos θ, sin θ)의 오른쪽 법선은 (-sin θ, cos θ).
Offset realtimeTrainRightNormal(double headingRadians) =>
    Offset(-math.sin(headingRadians), math.cos(headingRadians));

/// 마커 중심에서 선로 중심선까지의 화면 오프셋(dp) = 마커 두께 절반 + 여백.
double realtimeTrainRightLaneOffsetDp({required Size markerSize}) =>
    markerSize.height * 0.5 + kRealtimeTrainRightLaneGapDp;

/// basemap 환승 캡슐 반폭(design px). 오너 SVG 실측(외곽 스트로크 51.7368 local /
/// 2 × 0.455 레이어 스케일 × designScale ≈ 15.8 design px)에 여유를 더한 값이다.
const double kRealtimeTrainTransferBadgeClearanceDesignPx = 16.0;

/// 마커 외곽과 환승 캡슐 사이 최소 화면 여백(dp).
const double kRealtimeTrainTransferBadgeGapDp = 2.0;

/// 실시간 열차 마커가 가리지 않도록 비워 둘 환승 배지 원(source 좌표).
class RealtimeTrainTransferBadge {
  const RealtimeTrainTransferBadge({
    required this.center,
    required this.radius,
  });

  final Offset center;
  final double radius;
}

/// 환승 배지 원 주변으로 마커를 진행 방향 오른편으로 밀어내 배지 가림을 피한다.
/// 마커의 진행 방향 오른편 규칙은 유지하며, 이동량은 오른쪽 법선 방향뿐이다.
Offset realtimeTrainMarkerCenterAvoidingTransferBadges({
  required Offset screenCenter,
  required double headingRadians,
  required Size markerSize,
  required MapCameraState camera,
  required Offset sourceOrigin,
  required Iterable<RealtimeTrainTransferBadge> transferBadges,
}) {
  var center = screenCenter;
  final normal = realtimeTrainRightNormal(headingRadians);
  final cosHeading = math.cos(headingRadians);
  final sinHeading = math.sin(headingRadians);
  final halfWidth = markerSize.width * 0.5;
  final halfHeight = markerSize.height * 0.5;
  for (var pass = 0; pass < 2; pass += 1) {
    var moved = false;
    for (final badge in transferBadges) {
      final badgeCenter = camera.sourceToViewportPoint(
        badge.center - sourceOrigin,
      );
      final clearance =
          badge.radius * camera.scale + kRealtimeTrainTransferBadgeGapDp;
      if (!clearance.isFinite || clearance <= 0) {
        continue;
      }
      final delta = badgeCenter - center;
      // 마커 로컬 좌표: +X가 진행 방향, +Y가 진행 방향 오른편(법선)이다.
      final localX = delta.dx * cosHeading + delta.dy * sinHeading;
      final localY = -delta.dx * sinHeading + delta.dy * cosHeading;
      final closestX = localX.clamp(-halfWidth, halfWidth);
      final dx = localX - closestX;
      if (dx.abs() >= clearance) {
        continue;
      }
      final closestY = localY.clamp(-halfHeight, halfHeight);
      final dy = localY - closestY;
      if (dx * dx + dy * dy >= clearance * clearance) {
        continue;
      }
      final remaining = math.sqrt(
        math.max(0.0, clearance * clearance - dx * dx),
      );
      final shift = localY + halfHeight + remaining;
      if (shift > 0) {
        center += normal * shift;
        moved = true;
      }
    }
    if (!moved) {
      break;
    }
  }
  return center;
}

/// 현재 카메라 배율에서 마커 중심을 진행 방향 오른편으로 옮긴 source 좌표.
Offset realtimeTrainRightLaneSourcePosition({
  required Offset sourcePosition,
  required double headingRadians,
  required MapCameraState camera,
  required Size markerSize,
  Iterable<RealtimeTrainTransferBadge> transferBadges = const [],
}) {
  if (!camera.scale.isFinite || camera.scale <= 0) {
    return sourcePosition;
  }
  final offsetSource =
      realtimeTrainRightLaneOffsetDp(markerSize: markerSize) / camera.scale;
  final base =
      sourcePosition + realtimeTrainRightNormal(headingRadians) * offsetSource;
  if (transferBadges.isEmpty) {
    return base;
  }
  final cleared = realtimeTrainRightLaneScreenCenter(
    sourcePosition: sourcePosition,
    headingRadians: headingRadians,
    camera: camera,
    sourceOrigin: Offset.zero,
    markerSize: markerSize,
    transferBadges: transferBadges,
  );
  final baseScreen = camera.sourceToViewportPoint(base);
  return base + (cleared - baseScreen) / camera.scale;
}

/// 현재 카메라 배율에서 마커 중심을 진행 방향 오른편으로 옮긴 화면 좌표(dp).
Offset realtimeTrainRightLaneScreenCenter({
  required Offset sourcePosition,
  required double headingRadians,
  required MapCameraState camera,
  required Offset sourceOrigin,
  required Size markerSize,
  Iterable<RealtimeTrainTransferBadge> transferBadges = const [],
}) {
  final base = camera.sourceToViewportPoint(sourcePosition - sourceOrigin);
  final center =
      base +
      realtimeTrainRightNormal(headingRadians) *
          realtimeTrainRightLaneOffsetDp(markerSize: markerSize);
  if (transferBadges.isEmpty) {
    return center;
  }
  return realtimeTrainMarkerCenterAvoidingTransferBadges(
    screenCenter: center,
    headingRadians: headingRadians,
    markerSize: markerSize,
    camera: camera,
    sourceOrigin: sourceOrigin,
    transferBadges: transferBadges,
  );
}
