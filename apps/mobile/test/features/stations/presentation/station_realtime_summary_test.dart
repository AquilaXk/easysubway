import 'package:easysubway_mobile/accessible_design.dart';
import 'package:easysubway_mobile/features/realtime/realtime_repository.dart';
import 'package:easysubway_mobile/features/stations/domain/station_direction_context.dart';
import 'package:easysubway_mobile/features/stations/presentation/station_realtime_summary.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  Future<void> pump(
    WidgetTester tester,
    RealtimeSnapshot snapshot, {
    Map<String, StationDirectionContext> lineDirectionContexts = const {},
    double textScale = 1.0,
    double width = 402,
  }) {
    return tester.pumpWidget(
      MaterialApp(
        home: MediaQuery(
          data: MediaQueryData(
            size: Size(width, 874),
            textScaler: TextScaler.linear(textScale),
          ),
          child: Scaffold(
            body: SingleChildScrollView(
              child: StationRealtimeSummary(
                snapshot: snapshot,
                lineDirectionContexts: lineDirectionContexts,
                onRetry: () {},
              ),
            ),
          ),
        ),
      ),
    );
  }

  testWidgets('실시간 요약 title은 상태별로 구분된 문구를 보여준다 (#2078)', (tester) async {
    // unsupported: 미지원 노선은 사실형으로 안내하고, 준비 중 진행형을 쓰지 않는다.
    await pump(
      tester,
      const RealtimeSnapshot(status: RealtimeSnapshotStatus.unsupported),
    );
    expect(find.text('시간표 기준'), findsOneWidget);
    expect(find.textContaining('미지원'), findsNothing);
    expect(find.text('지원 준비 중'), findsNothing);

    // loading: 실제 진행 중이라 진행형 title을 유지한다.
    await pump(
      tester,
      const RealtimeSnapshot(status: RealtimeSnapshotStatus.loading),
    );
    expect(find.text('실시간 정보 확인 중'), findsOneWidget);

    // unavailable: 제공자 안내 문구를 제목·오류 블록 없이 영역에 보여 준다.
    await pump(
      tester,
      const RealtimeSnapshot(
        status: RealtimeSnapshotStatus.unavailable,
        fallbackCode: 'EMPTY_PROVIDER_RESULT',
        message: '지금 확인되는 실시간 도착 정보가 없습니다. 시간표를 확인해 주세요.',
      ),
    );
    expect(find.text('실시간 정보 확인 불가'), findsNothing);
    expect(find.text('지금 확인되는 실시간 도착 정보가 없습니다. 시간표를 확인해 주세요.'), findsOneWidget);

    await pump(
      tester,
      const RealtimeSnapshot(
        status: RealtimeSnapshotStatus.unavailable,
        fallbackCode: 'PROVIDER_ERROR',
        message: '실시간 정보를 불러오지 못했습니다. 잠시 후 다시 시도해 주세요. 역 정보와 경로 검색은 계속 제공합니다.',
      ),
    );
    expect(
      find.text('실시간 정보를 불러오지 못했습니다. 잠시 후 다시 시도해 주세요. 역 정보와 경로 검색은 계속 제공합니다.'),
      findsOneWidget,
    );
  });

  testWidgets('네트워크 전송 실패는 영역을 비워 스낵바와 중복 안내하지 않는다', (tester) async {
    await pump(
      tester,
      const RealtimeSnapshot(
        status: RealtimeSnapshotStatus.unavailable,
        fallbackCode: 'NETWORK_ERROR',
        message: '인터넷 연결을 확인하지 못했어요. 역 정보와 경로 검색은 계속 제공합니다.',
        isNetworkFailure: true,
      ),
    );
    expect(find.byType(Text), findsNothing);
  });

  testWidgets('방향별 도착은 제목·카드 없이 2열 텍스트로 행선지와 도착 시간을 인라인 표시한다', (tester) async {
    const arrivals = [
      RealtimeArrival(
        lineId: 'seoul-4',
        stationName: '상록수',
        destination: '사당',
        direction: '상행',
        trainNo: '4012',
        message: '전역 도착',
        positionMessage: '상록수',
        etaSeconds: 120,
      ),
      RealtimeArrival(
        lineId: 'seoul-4',
        stationName: '상록수',
        destination: '오이도',
        direction: '하행',
        trainNo: '4015',
        message: '전역 출발',
        positionMessage: '중앙',
        etaSeconds: 720,
      ),
    ];

    await pump(
      tester,
      const RealtimeSnapshot(
        status: RealtimeSnapshotStatus.fresh,
        arrivals: arrivals,
      ),
    );

    expect(find.text('사당행'), findsOneWidget);
    expect(find.text('2분'), findsOneWidget);
    expect(find.text('오이도행'), findsOneWidget);
    expect(find.text('12분'), findsOneWidget);
    expect(
      find.byKey(const Key('stationRealtimeColumnDivider')),
      findsOneWidget,
    );
    expect(find.text('도착 정보'), findsNothing);
    expect(find.textContaining('방면'), findsNothing);
    expect(find.textContaining('뒤 도착'), findsNothing);

    final timeText = tester.widget<Text>(find.text('2분'));
    expect(timeText.style?.color, EasySubwayAccessibleColors.red);
  });

  testWidgets('인접역 문맥이 있으면 같은 방향 도착을 한 열로 묶고 방면 제목은 표시하지 않는다', (tester) async {
    await pump(
      tester,
      const RealtimeSnapshot(
        status: RealtimeSnapshotStatus.fresh,
        arrivals: [
          RealtimeArrival(
            lineId: 'seoul-2',
            stationName: '사당',
            destination: '성수',
            direction: '외선',
            trainNo: '2001',
            message: '2분 후',
            etaSeconds: 120,
          ),
          RealtimeArrival(
            lineId: 'seoul-2',
            stationName: '사당',
            destination: '신도림',
            direction: '내선',
            trainNo: '2002',
            message: '4분 후',
            etaSeconds: 240,
          ),
        ],
      ),
      lineDirectionContexts: const {
        'seoul-2': StationDirectionContext(
          previousStation: '방배',
          nextStation: '낙성대',
        ),
      },
    );

    expect(find.text('성수(외선)행'), findsOneWidget);
    expect(find.text('신도림(내선)행'), findsOneWidget);
    expect(
      find.byKey(const Key('stationRealtimeColumnDivider')),
      findsOneWidget,
    );
    final left = tester.getRect(find.text('성수(외선)행'));
    final right = tester.getRect(find.text('신도림(내선)행'));
    expect(left.left, lessThan(right.left));
    expect(find.textContaining('방면'), findsNothing);
    expect(find.text('외선 방면'), findsNothing);
    expect(find.text('내선 방면'), findsNothing);
    expect(find.text('상행 방면'), findsNothing);
    expect(find.text('하행 방면'), findsNothing);
  });

  testWidgets('도착 시간은 초 단위까지 표시하고 도착·전역 상태를 구분한다', (tester) async {
    const arrivals = [
      RealtimeArrival(
        lineId: 'seoul-4',
        stationName: '상록수',
        destination: '사당',
        direction: '상행',
        trainNo: '4001',
        message: '',
        etaSeconds: 30,
      ),
      RealtimeArrival(
        lineId: 'seoul-4',
        stationName: '상록수',
        destination: '안산',
        direction: '하행',
        trainNo: '4002',
        message: '운행중',
        etaSeconds: 150,
      ),
      RealtimeArrival(
        lineId: 'seoul-4',
        stationName: '상록수',
        destination: '청량리',
        direction: '내선',
        trainNo: '4003',
        message: '',
        etaSeconds: 3660,
      ),
      RealtimeArrival(
        lineId: 'seoul-4',
        stationName: '상록수',
        destination: '신창',
        direction: '외선',
        trainNo: '4004',
        message: '',
        etaSeconds: 7200,
      ),
      RealtimeArrival(
        lineId: 'seoul-4',
        stationName: '상록수',
        destination: '',
        direction: '',
        trainNo: '4005',
        message: '',
        positionMessage: '3역전',
      ),
      RealtimeArrival(
        lineId: 'seoul-4',
        stationName: '상록수',
        destination: '진접',
        direction: '상행',
        trainNo: '4006',
        message: '진입',
        etaSeconds: 0,
      ),
      RealtimeArrival(
        lineId: 'seoul-4',
        stationName: '상록수',
        destination: '오이도',
        direction: '하행',
        trainNo: '4007',
        message: '전역 도착',
        etaSeconds: 0,
      ),
    ];

    await pump(
      tester,
      const RealtimeSnapshot(
        status: RealtimeSnapshotStatus.fresh,
        arrivals: arrivals,
      ),
    );

    expect(find.text('곧 도착'), findsNWidgets(2));
    expect(find.text('2분 30초'), findsOneWidget);
    expect(find.text('1시간 1분'), findsOneWidget);
    expect(find.text('2시간'), findsOneWidget);
    expect(find.text('열차'), findsOneWidget);
    expect(find.text('3역전'), findsOneWidget);
    expect(find.text('도착'), findsNothing);
    expect(find.text('전역 도착'), findsOneWidget);
    expect(find.textContaining('뒤 도착'), findsNothing);
  });

  testWidgets('인접역 없이 목적지·방향 분기를 행선지로 정규화한다', (tester) async {
    await pump(
      tester,
      const RealtimeSnapshot(
        status: RealtimeSnapshotStatus.fresh,
        arrivals: [
          RealtimeArrival(
            lineId: 'line-1',
            stationName: '역',
            destination: '수원행',
            direction: '',
            trainNo: '101',
            message: '',
          ),
          RealtimeArrival(
            lineId: 'line-1',
            stationName: '역',
            destination: '',
            direction: '소요산',
            trainNo: '102',
            message: '전역',
          ),
          RealtimeArrival(
            lineId: 'line-1',
            stationName: '역',
            destination: '',
            direction: '상행',
            trainNo: '103',
            message: '전역',
          ),
          RealtimeArrival(
            lineId: 'line-1',
            stationName: '역',
            destination: '',
            direction: '하행',
            trainNo: '104',
            message: '전역',
          ),
        ],
      ),
    );

    expect(find.text('수원행'), findsOneWidget);
    expect(find.text('소요산행'), findsOneWidget);
    expect(find.text('열차'), findsNWidgets(2));
    expect(find.text('상행 방면'), findsNothing);
    expect(find.text('하행 방면'), findsNothing);
    expect(find.text('상행행'), findsNothing);
    expect(find.text('하행행'), findsNothing);
  });

  testWidgets('rawDir가 행으로 끝나도 행선지에 행이 중복되지 않는다', (tester) async {
    await pump(
      tester,
      const RealtimeSnapshot(
        status: RealtimeSnapshotStatus.fresh,
        arrivals: [
          RealtimeArrival(
            lineId: 'line-4',
            stationName: '역',
            destination: '',
            direction: '사당행',
            trainNo: '401',
            message: '전역',
          ),
        ],
      ),
    );

    expect(find.text('사당행'), findsOneWidget);
    expect(find.text('사당행행'), findsNothing);
    expect(find.text('사당행 방면'), findsNothing);
  });

  testWidgets('receivedAt ISO는 화면과 스크린리더 모두에 KST 기준 시각을 표시한다', (tester) async {
    final handle = tester.ensureSemantics();
    await pump(
      tester,
      const RealtimeSnapshot(
        status: RealtimeSnapshotStatus.fresh,
        receivedAt: '2026-12-17T13:56:23.828208959Z',
      ),
    );

    expect(find.text('오후 10:56 기준'), findsOneWidget);
    expect(
      find.byKey(const Key('stationRealtimeReceivedAtLabel')),
      findsOneWidget,
    );
    expect(find.textContaining('마지막 갱신'), findsNothing);
    expect(find.textContaining('2026-12-17T'), findsNothing);
    expect(find.textContaining('13:56:23'), findsNothing);
    expect(find.bySemanticsLabel(RegExp('오후 10시 56분 기준')), findsOneWidget);
    handle.dispose();
  });

  testWidgets('stale 도착 행은 최근 도착 정보·기준 시각·경고색 ETA로 fresh와 구분한다', (
    tester,
  ) async {
    final handle = tester.ensureSemantics();
    await pump(
      tester,
      const RealtimeSnapshot(
        status: RealtimeSnapshotStatus.stale,
        receivedAt: '2026-12-18T05:14:00Z',
        arrivals: [
          RealtimeArrival(
            lineId: 'seoul-4',
            stationName: '상록수',
            destination: '사당',
            direction: '상행',
            trainNo: '4012',
            message: '2분 후',
            etaSeconds: 120,
          ),
        ],
      ),
    );

    expect(find.byKey(const Key('stationRealtimeStaleLabel')), findsOneWidget);
    expect(find.text('최근 도착 정보'), findsOneWidget);
    expect(find.text('오후 2:14 기준'), findsOneWidget);
    final etaText = tester.widget<Text>(find.text('2분'));
    expect(etaText.style?.color, EasySubwayAccessibleColors.amber);
    final label = tester
        .getSemantics(find.bySemanticsLabel(RegExp('^실시간 열차')))
        .getSemanticsData()
        .label;
    expect(label, contains('최근 도착 정보'));
    expect(label, contains('오후 2시 14분 기준'));
    handle.dispose();
  });

  testWidgets('receivedAt이 비었거나 해석할 수 없으면 갱신 시각 안내를 숨긴다', (tester) async {
    await pump(
      tester,
      const RealtimeSnapshot(
        status: RealtimeSnapshotStatus.fresh,
        receivedAt: '',
      ),
    );
    expect(find.textContaining('기준'), findsNothing);

    await pump(
      tester,
      const RealtimeSnapshot(
        status: RealtimeSnapshotStatus.fresh,
        receivedAt: '방금',
      ),
    );
    expect(find.textContaining('기준'), findsNothing);
    expect(find.textContaining('방금'), findsNothing);
  });

  testWidgets('제공처 상태 문구는 사용자 표기로 정규화한다', (tester) async {
    await pump(
      tester,
      const RealtimeSnapshot(
        status: RealtimeSnapshotStatus.fresh,
        arrivals: [
          RealtimeArrival(
            lineId: 'seoul-4',
            stationName: '사당',
            destination: '불암산',
            direction: '상행',
            trainNo: '4001',
            message: '당역 진입',
            positionMessage: '사당',
          ),
          RealtimeArrival(
            lineId: 'seoul-4',
            stationName: '사당',
            destination: '오이도',
            direction: '하행',
            trainNo: '4002',
            message: '전역 출발',
            positionMessage: '반월출발',
          ),
          RealtimeArrival(
            lineId: 'seoul-2',
            stationName: '사당',
            destination: '인천',
            direction: '내선',
            trainNo: '2002',
            message: '전역 출발',
            positionMessage: '중앙',
            etaSeconds: 150,
          ),
        ],
      ),
    );

    expect(find.text('곧 도착'), findsOneWidget);
    expect(find.text('전역'), findsOneWidget);
    expect(find.text('2분 30초'), findsOneWidget);
    expect(find.textContaining('당역 진입'), findsNothing);
    expect(find.textContaining('전역 출발'), findsNothing);
    expect(find.text('사당'), findsNothing);
    expect(find.text('반월출발'), findsNothing);
    expect(find.text('중앙'), findsNothing);
  });

  testWidgets('제공처 출발 상태와 도착 예정 시각 0·진입 위치 표기를 사용자 문구로 정리한다', (tester) async {
    await pump(
      tester,
      const RealtimeSnapshot(
        status: RealtimeSnapshotStatus.fresh,
        arrivals: [
          RealtimeArrival(
            lineId: 'seoul-4',
            stationName: '사당',
            destination: '불암산',
            direction: '상행',
            trainNo: '4001',
            message: '출발',
          ),
          RealtimeArrival(
            lineId: 'seoul-4',
            stationName: '사당',
            destination: '오이도',
            direction: '하행',
            trainNo: '4002',
            message: '',
            etaSeconds: 0,
          ),
          RealtimeArrival(
            lineId: 'seoul-4',
            stationName: '사당',
            destination: '안산',
            direction: '하행',
            trainNo: '4003',
            message: '',
            positionMessage: '2역전 진입',
          ),
        ],
      ),
    );

    expect(find.text('출발'), findsOneWidget);
    expect(find.text('도착'), findsOneWidget);
    expect(find.text('2역전'), findsOneWidget);
    expect(find.text('2역전 진입'), findsNothing);
  });

  testWidgets('도착 행이 2열이어도 큰 글자(1.3x)에서는 세로로 쌓고 잘리지 않는다', (tester) async {
    await pump(
      tester,
      const RealtimeSnapshot(
        status: RealtimeSnapshotStatus.fresh,
        arrivals: [
          RealtimeArrival(
            lineId: 'seoul-4',
            stationName: '상록수',
            destination: '사당',
            direction: '상행',
            trainNo: '4012',
            message: '전역 도착',
            etaSeconds: 120,
          ),
          RealtimeArrival(
            lineId: 'seoul-4',
            stationName: '상록수',
            destination: '오이도',
            direction: '하행',
            trainNo: '4015',
            message: '전역 출발',
            etaSeconds: 720,
          ),
        ],
      ),
      textScale: 1.3,
    );

    expect(find.byKey(const Key('stationRealtimeColumnDivider')), findsNothing);
    final first = tester.getRect(find.text('사당행'));
    final second = tester.getRect(find.text('오이도행'));
    expect(first.left, closeTo(second.left, 0.5));
    expect(first.bottom, lessThan(second.top));
    expect(tester.takeException(), isNull);
  });

  testWidgets('실시간 도착 행의 행선지·도착 시간을 스크린리더 라벨에 순서대로 노출한다', (tester) async {
    final handle = tester.ensureSemantics();
    await pump(
      tester,
      const RealtimeSnapshot(
        status: RealtimeSnapshotStatus.fresh,
        receivedAt: '2026-12-18T05:14:00Z',
        arrivals: [
          RealtimeArrival(
            lineId: 'seoul-2',
            stationName: '사당',
            destination: '성수(외선)',
            direction: '외선',
            trainNo: '2026',
            message: '전역 출발',
            etaSeconds: 210,
          ),
          RealtimeArrival(
            lineId: 'seoul-2',
            stationName: '사당',
            destination: '성수(외선)',
            direction: '외선',
            trainNo: '2027',
            message: '전역 출발',
            etaSeconds: 593,
          ),
          RealtimeArrival(
            lineId: 'seoul-2',
            stationName: '사당',
            destination: '성수(내선)',
            direction: '내선',
            trainNo: '2028',
            message: '전역 출발',
            etaSeconds: 436,
          ),
        ],
      ),
    );

    final label = tester
        .getSemantics(find.bySemanticsLabel(RegExp('^실시간 열차')))
        .getSemanticsData()
        .label;
    expect(label, contains('성수(외선)행 3분 30초'));
    expect(label, contains('성수(외선)행 9분 53초'));
    expect(label, contains('성수(내선)행 7분 16초'));
    expect(label, contains('오후 2시 14분 기준'));
    expect(label, isNot(contains('사당 전역 출발')));
    expect(
      label.indexOf('성수(외선)행 3분 30초'),
      lessThan(label.indexOf('성수(외선)행 9분 53초')),
    );
    expect(
      label.indexOf('성수(외선)행 9분 53초'),
      lessThan(label.indexOf('성수(내선)행 7분 16초')),
    );
    handle.dispose();
  });

  testWidgets('제공자 오류 상태는 오류 라벨과 다시 시도 버튼 없이 안내 문구만 남긴다', (tester) async {
    final handle = tester.ensureSemantics();
    await pump(tester, const RealtimeSnapshot.unavailable());

    expect(find.bySemanticsLabel(RegExp('^실시간 열차')), findsOneWidget);
    expect(find.text('실시간 정보 확인 불가'), findsNothing);
    expect(find.textContaining('다시 시도할 수 있어요'), findsNothing);
    expect(find.byKey(const Key('stationRealtimeRetryButton')), findsNothing);
    expect(
      find.text('실시간 정보를 불러오지 못했어요. 역 정보와 경로 검색은 계속 제공합니다.'),
      findsOneWidget,
    );
    handle.dispose();
  });

  testWidgets('실시간 조회 실패에 기존 도착 행이 있으면 오류 블록 없이 도착 행을 유지한다', (tester) async {
    final handle = tester.ensureSemantics();
    await pump(
      tester,
      const RealtimeSnapshot(
        status: RealtimeSnapshotStatus.unavailable,
        arrivals: [
          RealtimeArrival(
            lineId: 'seoul-4',
            stationName: '상록수',
            destination: '사당',
            direction: '상행',
            trainNo: '4012',
            message: '전역 도착',
            etaSeconds: 120,
          ),
        ],
      ),
    );

    expect(find.text('사당행'), findsOneWidget);
    expect(find.text('2분'), findsOneWidget);
    expect(find.text('실시간 정보 확인 불가'), findsNothing);
    expect(find.byKey(const Key('stationRealtimeRetryButton')), findsNothing);
    final label = tester
        .getSemantics(find.bySemanticsLabel(RegExp('^실시간 열차')))
        .getSemanticsData()
        .label;
    expect(label, contains('사당행 2분'));
    expect(label, isNot(contains('실시간 정보 확인 불가')));
    expect(label, isNot(contains('다시 시도할 수 있어요')));
    expect(tester.takeException(), isNull);
    handle.dispose();
  });

  testWidgets('긴 제공처 메시지는 2열에서도 줄바꿈으로 전체를 보여 준다', (tester) async {
    const longMessage = '전역 출발 후 세 정거장을 지나 곧 도착 예정입니다';
    await pump(
      tester,
      const RealtimeSnapshot(
        status: RealtimeSnapshotStatus.fresh,
        arrivals: [
          RealtimeArrival(
            lineId: 'seoul-2',
            stationName: '강남',
            destination: '신도림행',
            direction: '교대 방면',
            trainNo: '2107',
            message: longMessage,
            positionMessage: '교대 출발',
          ),
        ],
      ),
      textScale: 1.3,
      width: 320,
    );

    expect(find.text(longMessage), findsOneWidget);
    final text = tester.widget<Text>(find.text(longMessage));
    expect(text.maxLines, isNull);
    expect(text.overflow, isNull);
    expect(tester.takeException(), isNull);
  });

  testWidgets('신선한 실시간 스냅샷은 receivedAt 기준 1초씩 카운트다운하며 0 이하(도착)를 가공하지 않는다', (
    tester,
  ) async {
    var currentNow = DateTime.utc(2026, 12, 26, 9, 0, 0);
    Future<void> pumpAt(RealtimeSnapshot snapshot) {
      return tester.pumpWidget(
        MaterialApp(
          home: Scaffold(
            body: StationRealtimeSummary(
              snapshot: snapshot,
              now: () => currentNow,
            ),
          ),
        ),
      );
    }

    final freshSnapshot = RealtimeSnapshot(
      status: RealtimeSnapshotStatus.fresh,
      receivedAt: currentNow.toIso8601String(),
      arrivals: const [
        RealtimeArrival(
          lineId: 'seoul-4',
          stationName: '사당',
          destination: '오이도',
          direction: '하행',
          trainNo: '4001',
          message: '2분 5초',
          etaSeconds: 125,
        ),
        RealtimeArrival(
          lineId: 'seoul-4',
          stationName: '사당',
          destination: '불암산',
          direction: '상행',
          trainNo: '4002',
          message: '곧 도착',
          etaSeconds: 3,
        ),
      ],
    );

    await pumpAt(freshSnapshot);
    expect(find.text('2분 5초'), findsOneWidget);
    expect(find.text('곧 도착'), findsOneWidget);
    expect(find.text('도착'), findsNothing);

    currentNow = currentNow.add(const Duration(seconds: 1));
    await tester.pump(const Duration(seconds: 1));
    expect(find.text('2분 4초'), findsOneWidget);

    // 4초 더 흘러도 eta=3 열차는 1초 이상('곧 도착')을 유지하고 '도착'으로 가공하지 않는다.
    currentNow = currentNow.add(const Duration(seconds: 4));
    await tester.pump(const Duration(seconds: 1));
    expect(find.text('2분'), findsOneWidget);
    expect(find.text('곧 도착'), findsOneWidget);
    expect(find.text('도착'), findsNothing);

    // 서버 신선도 TTL(90초)을 넘기면 타이머를 중단하고 더 이상 차감하지 않는다.
    currentNow = currentNow.add(kStationRealtimeFreshCountdownTtl);
    await tester.pump(const Duration(seconds: 1));
    expect(find.text('2분'), findsOneWidget);

    // 새 스냅샷으로 갱신(didUpdateWidget)되고 stale 상태면 카운트다운을 시작하지 않는다.
    await pumpAt(
      RealtimeSnapshot(
        status: RealtimeSnapshotStatus.stale,
        receivedAt: currentNow.toIso8601String(),
        arrivals: freshSnapshot.arrivals,
      ),
    );
    currentNow = currentNow.add(const Duration(seconds: 3));
    await tester.pump(const Duration(seconds: 1));
    expect(find.text('2분 5초'), findsOneWidget);

    // 위젯 dispose 시 타이머 누수 없이 정리된다.
    await tester.pumpWidget(const SizedBox.shrink());
    expect(tester.takeException(), isNull);
  });
}
