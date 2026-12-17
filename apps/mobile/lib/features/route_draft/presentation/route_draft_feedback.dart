import 'package:flutter/material.dart';

import '../domain/route_draft.dart';

/// 슬롯 지정 결과를 사용자 안내 문구로 바꾼다. 거부된 경우 성공 문구를 쓰지 않는다.
String routeDraftSetFeedback({
  required RouteDraftSlot slot,
  required RouteDraftStation station,
  required RouteDraftSetResult? result,
}) {
  final rejectionMessage = result?.userMessage;
  if (rejectionMessage != null) {
    return rejectionMessage;
  }
  return switch (slot) {
    RouteDraftSlot.origin => '${station.displayName}을 출발역으로 설정했습니다',
    RouteDraftSlot.destination =>
      '${station.displayName}을 도착역으로 설정했습니다',
    RouteDraftSlot.waypoint => '${station.displayName}을 경유역으로 설정했습니다',
  };
}

/// 안내 문구를 스크린리더가 읽는 스낵바로 띄운다.
void showRouteDraftFeedback(BuildContext context, String message) {
  final messenger = ScaffoldMessenger.of(context);
  messenger.hideCurrentSnackBar();
  messenger.showSnackBar(
    SnackBar(
      content: Semantics(
        container: true,
        liveRegion: true,
        child: Text(message),
      ),
    ),
  );
}
