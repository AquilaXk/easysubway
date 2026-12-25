import 'dart:math' as math;

import 'get_off_alarm_scheduler.dart';

/// 하차 알림 정책의 정본 상수.
///
/// `apps/mobile/release/get-off-alarm-policy.json`을 그대로 반영하며, 그 JSON이
/// node 리포 계약 테스트와 `get_off_alarm_policy_test.dart` 양쪽에서 강제되는
/// 단일 진실 원본이다. JSON을 함께 바꾸지 않고 여기 값만 바꾸면(또는 그 반대)
/// 동기화 테스트가 실패한다.
class GetOffAlarmPolicyDefaults {
  const GetOffAlarmPolicyDefaults._();

  /// 도착역 도착 전 리드타임(초).
  static const int leadSeconds = 120;

  /// 사용자 설정 리드타임 하한(초, `get-off-alarm-policy.json` 정본).
  static const int minLeadSeconds = 30;

  /// 사용자 설정 리드타임 상한(초, `get-off-alarm-policy.json` 정본).
  static const int maxLeadSeconds = 900;

  /// 환승역 도착 전 리드타임(초).
  static const int transferLeadSeconds = 120;

  /// 환승 알림 기본 on 여부.
  static const bool transferAlarmEnabled = true;

  /// 동시에 활성 알림을 가질 수 있는 최대 경로 수(v1: 단일 경로).
  static const int maxConcurrentRoutes = 1;

  /// N정거장 전 알림 기본·최소·최대 정거장 수(휴리스틱 범위, 위치 미사용).
  static const int defaultStopsBeforeAlighting = 1;
  static const int minStopsBeforeAlighting = 1;
  static const int maxStopsBeforeAlighting = 5;

  /// 중간 정차 시각이 없을 때 정거장 1개당 평균 소요 시간(휴리스틱 120초).
  static const Duration defaultFallbackPerStop = Duration(seconds: 120);

  /// 정확 알람 권한이 거부되어 부정확 예약으로 강등될 때 표시하는 고지 문구.
  static const String inexactNoticeKo = '정확 알람 권한이 없어 알림 시각에 오차가 생깁니다.';

  /// 스케줄러가 사용하는 기본 정책.
  static const GetOffAlarmPolicy policy = GetOffAlarmPolicy(
    destinationLead: Duration(seconds: leadSeconds),
    transferLead: Duration(seconds: transferLeadSeconds),
    transferAlarmEnabled: transferAlarmEnabled,
  );

  /// 사용자 지정 리드타임을 정책 정본 `[minLeadSeconds, maxLeadSeconds]` 범위로 보정한다.
  static Duration clampLeadDuration(Duration requested) {
    final seconds = requested.inSeconds.clamp(minLeadSeconds, maxLeadSeconds);
    return Duration(seconds: seconds);
  }

  /// 정책 정본 범위를 지키는 사용자 지정 [GetOffAlarmPolicy]를 생성한다.
  static GetOffAlarmPolicy policyWithLead({
    Duration? destinationLead,
    Duration? transferLead,
    bool transferAlarmEnabled = transferAlarmEnabled,
  }) {
    return GetOffAlarmPolicy(
      destinationLead: clampLeadDuration(
        destinationLead ?? const Duration(seconds: leadSeconds),
      ),
      transferLead: clampLeadDuration(
        transferLead ?? const Duration(seconds: transferLeadSeconds),
      ),
      transferAlarmEnabled: transferAlarmEnabled,
    );
  }

  /// 위치 권한(GPS) 없이 시간표·계획 도착 시각만으로 N정거장 전 알림 리드타임을 계산한다.
  ///
  /// [intermediateStopArrivals]와 [targetArrivalAt]이 주어지면 목적지 직전
  /// `N`번째 정차역의 계획 도착 시각 차이를 사용하고, 중간 시각이 없으면
  /// 정거장 수에 [fallbackPerStop]을 곱해 계산한다. 결과는 정책 정본 범위
  /// `[minLeadSeconds, maxLeadSeconds]`로 보정된다.
  static Duration computeLeadDurationForStopsBeforeAlighting({
    required int stopsBefore,
    List<DateTime>? intermediateStopArrivals,
    DateTime? targetArrivalAt,
    Duration fallbackPerStop = defaultFallbackPerStop,
  }) {
    final clampedStops = stopsBefore.clamp(
      minStopsBeforeAlighting,
      maxStopsBeforeAlighting,
    );
    if (targetArrivalAt != null && intermediateStopArrivals != null) {
      final prior = [
        for (final arrival in intermediateStopArrivals)
          if (arrival.isBefore(targetArrivalAt)) arrival,
      ]..sort();
      if (prior.isNotEmpty) {
        final triggerIndex = math.max(0, prior.length - clampedStops);
        return clampLeadDuration(
          targetArrivalAt.difference(prior[triggerIndex]),
        );
      }
    }
    return clampLeadDuration(
      Duration(seconds: fallbackPerStop.inSeconds * clampedStops),
    );
  }
}
