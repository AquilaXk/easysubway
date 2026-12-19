import 'package:easysubway_mobile/features/realtime/realtime_repository.dart';
import 'package:easysubway_mobile/features/stations/presentation/station_realtime_summary.dart';
import 'package:flutter/material.dart';
import 'package:flutter/rendering.dart';
import 'package:flutter_test/flutter_test.dart';

import '../../../support/ios_text_scale.dart';

/// 역 상세 실시간 도착 행(행선지 + 도착 시간)이 기본 글자와 iOS 최대 접근성
/// 글꼴 크기(AX5)에서 문구를 자르지 않고 줄을 나누는지 검사한다.
const _viewport = Size(402, 874);
const _devicePixelRatio = 3.0;

void main() {
  void useScale(WidgetTester tester, double scale) {
    tester.view.devicePixelRatio = _devicePixelRatio;
    tester.view.physicalSize = _viewport * _devicePixelRatio;
    tester.platformDispatcher.textScaleFactorTestValue = scale;
    addTearDown(() {
      tester.view.reset();
      tester.platformDispatcher.clearTextScaleFactorTestValue();
    });
  }

  const shortArrival = RealtimeArrival(
    lineId: 'seoul-2',
    stationName: '강남',
    destination: '성수행',
    direction: '역삼 방면',
    trainNo: '2104',
    message: '곧 도착',
    positionMessage: '',
  );
  const longMessage = '전역 출발 후 세 정거장을 지나 곧 도착 예정입니다';
  const longArrival = RealtimeArrival(
    lineId: 'seoul-2',
    stationName: '강남',
    destination: '신도림행',
    direction: '교대 방면',
    trainNo: '2107',
    message: longMessage,
    positionMessage: '교대 출발',
  );

  Future<void> pumpRealtime(WidgetTester tester, RealtimeArrival arrival) {
    return tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: SingleChildScrollView(
            child: StationRealtimeSummary(
              snapshot: RealtimeSnapshot(
                status: RealtimeSnapshotStatus.fresh,
                arrivals: [arrival],
              ),
              onRetry: () {},
            ),
          ),
        ),
      ),
    );
  }

  testWidgets('기본 글자에서는 행선지와 도착 상태가 한 줄에 나란히 놓인다', (tester) async {
    useScale(tester, 1.0);
    await pumpRealtime(tester, shortArrival);

    final destination = tester.getRect(find.text('성수행'));
    final status = tester.getRect(find.text('곧 도착'));
    expect(
      tester.renderObject<RenderParagraph>(find.text('곧 도착')).didExceedMaxLines,
      isFalse,
    );
    expect(destination.top, lessThan(status.bottom));
    expect(status.top, lessThan(destination.bottom));
    expect(status.left, greaterThanOrEqualTo(destination.right));
    expect(tester.takeException(), isNull);
  });

  testWidgets('AX5에서는 긴 도착 문구 전체를 자르지 않고 줄바꿈한다', (tester) async {
    useScale(tester, iosAx5TextScale);
    await pumpRealtime(tester, longArrival);

    final eta = find.text(longMessage);
    expect(eta, findsOneWidget);
    final text = tester.widget<Text>(eta);
    expect(text.maxLines, isNull);
    expect(text.overflow, isNull);
    final paragraph = tester.renderObject<RenderParagraph>(eta);
    expect(paragraph.didExceedMaxLines, isFalse);
    final screenRect = tester.getRect(find.byType(Scaffold));
    final etaRect = tester.getRect(eta);
    expect(etaRect.left, greaterThanOrEqualTo(screenRect.left));
    expect(etaRect.right, lessThanOrEqualTo(screenRect.right));
    expect(find.textContaining('신도림'), findsWidgets);
    expect(tester.takeException(), isNull);
  });
}
