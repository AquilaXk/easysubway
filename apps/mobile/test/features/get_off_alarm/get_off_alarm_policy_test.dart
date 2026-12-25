import 'dart:convert';
import 'dart:io';

import 'package:easysubway_mobile/features/get_off_alarm/get_off_alarm_policy.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  // apps/mobile/release/get-off-alarm-policy.json의 JSON 계약이 단일 진실
  // 원본이다(node 리포 계약 테스트에서도 검증). 이 테스트는 Dart 상수를 그
  // JSON에 고정해 둘이 서로 어긋나지 않게 한다.
  test('Dart policy defaults stay in sync with the release policy JSON', () {
    final json =
        jsonDecode(File('release/get-off-alarm-policy.json').readAsStringSync())
            as Map<String, dynamic>;
    final leadTime = json['leadTime'] as Map<String, dynamic>;
    final exactAlarm = json['exactAlarm'] as Map<String, dynamic>;
    final activeAlarm = json['activeAlarm'] as Map<String, dynamic>;

    expect(
      GetOffAlarmPolicyDefaults.leadSeconds,
      leadTime['defaultLeadSeconds'],
    );
    expect(
      GetOffAlarmPolicyDefaults.minLeadSeconds,
      leadTime['minLeadSeconds'],
    );
    expect(
      GetOffAlarmPolicyDefaults.maxLeadSeconds,
      leadTime['maxLeadSeconds'],
    );
    expect(
      GetOffAlarmPolicyDefaults.transferLeadSeconds,
      leadTime['transferLeadSeconds'],
    );
    expect(
      GetOffAlarmPolicyDefaults.transferAlarmEnabled,
      leadTime['transferAlarmDefaultOn'],
    );
    expect(
      GetOffAlarmPolicyDefaults.maxConcurrentRoutes,
      activeAlarm['maxConcurrentRoutes'],
    );
    expect(
      GetOffAlarmPolicyDefaults.inexactNoticeKo,
      exactAlarm['inexactNoticeKo'],
    );
  });

  test('default policy exposes the JSON lead times as Durations', () {
    expect(
      GetOffAlarmPolicyDefaults.policy.destinationLead,
      const Duration(seconds: GetOffAlarmPolicyDefaults.leadSeconds),
    );
    expect(GetOffAlarmPolicyDefaults.policy.transferAlarmEnabled, isTrue);
  });

  test('clampLeadDuration and policyWithLead enforce JSON min/max bounds', () {
    expect(
      GetOffAlarmPolicyDefaults.clampLeadDuration(const Duration(seconds: 5)),
      const Duration(seconds: GetOffAlarmPolicyDefaults.minLeadSeconds),
    );
    expect(
      GetOffAlarmPolicyDefaults.clampLeadDuration(
        const Duration(seconds: 1800),
      ),
      const Duration(seconds: GetOffAlarmPolicyDefaults.maxLeadSeconds),
    );
    final custom = GetOffAlarmPolicyDefaults.policyWithLead(
      destinationLead: const Duration(seconds: 180),
      transferLead: const Duration(seconds: 10),
      transferAlarmEnabled: false,
    );
    expect(custom.destinationLead, const Duration(seconds: 180));
    expect(
      custom.transferLead,
      const Duration(seconds: GetOffAlarmPolicyDefaults.minLeadSeconds),
    );
    expect(custom.transferAlarmEnabled, isFalse);

    final defaulted = GetOffAlarmPolicyDefaults.policyWithLead();
    expect(
      defaulted.destinationLead,
      const Duration(seconds: GetOffAlarmPolicyDefaults.leadSeconds),
    );
    expect(
      defaulted.transferLead,
      const Duration(seconds: GetOffAlarmPolicyDefaults.transferLeadSeconds),
    );
  });

  test(
    'computeLeadDurationForStopsBeforeAlighting computes Zero-GPS lead from stop schedule or fallback',
    () {
      final target = DateTime.utc(2026, 7, 10, 10, 20);
      final arrivals = [
        DateTime.utc(2026, 7, 10, 10, 11),
        DateTime.utc(2026, 7, 10, 10, 14),
        DateTime.utc(2026, 7, 10, 10, 17, 30),
        DateTime.utc(2026, 7, 10, 10, 22), // 목적지 이후 시각은 무시
      ];
      // 1정거장 전: 10:17:30 -> 150초 전
      expect(
        GetOffAlarmPolicyDefaults.computeLeadDurationForStopsBeforeAlighting(
          stopsBefore: 1,
          intermediateStopArrivals: arrivals,
          targetArrivalAt: target,
        ),
        const Duration(seconds: 150),
      );
      // 2정거장 전: 10:14:00 -> 360초 전
      expect(
        GetOffAlarmPolicyDefaults.computeLeadDurationForStopsBeforeAlighting(
          stopsBefore: 2,
          intermediateStopArrivals: arrivals,
          targetArrivalAt: target,
        ),
        const Duration(seconds: 360),
      );
      // 정거장 수 초과 시 첫 정차역으로 보정
      expect(
        GetOffAlarmPolicyDefaults.computeLeadDurationForStopsBeforeAlighting(
          stopsBefore: 10,
          intermediateStopArrivals: arrivals,
          targetArrivalAt: target,
        ),
        const Duration(seconds: 540),
      );
      // 중간 시각이 없으면 정거장 수 × 기본 간격(120초)으로 계산하고 범위 보정
      expect(
        GetOffAlarmPolicyDefaults.computeLeadDurationForStopsBeforeAlighting(
          stopsBefore: 3,
        ),
        const Duration(seconds: 360),
      );
      expect(
        GetOffAlarmPolicyDefaults.computeLeadDurationForStopsBeforeAlighting(
          stopsBefore: 0,
        ),
        const Duration(seconds: 120),
      );
    },
  );
}
