import 'dart:async';

import 'package:easysubway_mobile/accessible_design.dart';
import 'package:easysubway_mobile/core/ui/app_svg_icon.dart';
import 'package:easysubway_mobile/features/service_notice/data/notice_repository.dart';
import 'package:easysubway_mobile/features/service_notice/domain/service_notice.dart';
import 'package:easysubway_mobile/features/service_notice/presentation/notice_controller.dart';
import 'package:easysubway_mobile/features/service_notice/presentation/service_notice_list_screen.dart';
import 'package:flutter/material.dart';
import 'package:flutter_svg/flutter_svg.dart';
import 'package:flutter_test/flutter_test.dart';

ServiceNotice _notice(
  String id, {
  NoticeSeverity severity = NoticeSeverity.disruption,
  String? title,
  DateTime? publishedAt,
}) {
  return ServiceNotice(
    id: id,
    scope: NoticeScope.all,
    title: title ?? '제목 $id',
    body: '본문 $id',
    severity: severity,
    publishedAt: publishedAt ?? DateTime(2026, 7, 6, 9, 0, 0),
  );
}

class _FakeRepository implements NoticeRepository {
  _FakeRepository(this.result);
  final ActiveNoticesResult result;
  int calls = 0;
  @override
  Future<ActiveNoticesResult> activeNotices() async {
    calls++;
    return result;
  }
}

class _DeferredRepository implements NoticeRepository {
  _DeferredRepository(this.completer);

  final Completer<ActiveNoticesResult> completer;
  int calls = 0;

  @override
  Future<ActiveNoticesResult> activeNotices() {
    calls++;
    return completer.future;
  }
}

class _QueuedRepository implements NoticeRepository {
  _QueuedRepository(this._results);

  final List<Future<ActiveNoticesResult>> _results;
  int calls = 0;

  @override
  Future<ActiveNoticesResult> activeNotices() => _results[calls++];
}

Future<NoticeController> _seed(ActiveNoticesResult result) async {
  final controller = NoticeController(repository: _FakeRepository(result));
  await controller.refresh();
  return controller;
}

Widget _host(NoticeController controller) {
  return MaterialApp(home: ServiceNoticeListScreen(controller: controller));
}

void main() {
  testWidgets('발행일은 연-월-일 형식으로 표시한다', (tester) async {
    final controller = await _seed(
      ActiveNoticesResult(
        notices: [
          _notice('first', publishedAt: DateTime(2026, 7, 6, 9)),
          _notice('second', publishedAt: DateTime(2025, 11, 30, 9, 5)),
        ],
        stale: false,
      ),
    );

    await tester.pumpWidget(_host(controller));
    await tester.pumpAndSettle();

    expect(find.text('2026-07-06'), findsOneWidget);
    expect(find.text('2025-11-30'), findsOneWidget);
    expect(find.text('7월 6일 09:00'), findsNothing);
    expect(find.text('2025년 11월 30일'), findsNothing);
  });

  testWidgets('UTC 발행 시각은 기기 로컬 날짜로 표시한다', (tester) async {
    final instant = DateTime.utc(2025, 12, 31, 20);
    final local = instant.toLocal();
    final expected =
        '${local.year.toString().padLeft(4, '0')}-'
        '${local.month.toString().padLeft(2, '0')}-'
        '${local.day.toString().padLeft(2, '0')}';
    final controller = await _seed(
      ActiveNoticesResult(
        notices: [_notice('boundary', publishedAt: instant)],
        stale: false,
      ),
    );

    await tester.pumpWidget(_host(controller));
    await tester.pumpAndSettle();

    expect(find.text(expected), findsOneWidget);
  });

  testWidgets('제목·본문·심각도를 목록으로 노출한다', (tester) async {
    final controller = await _seed(
      ActiveNoticesResult(
        notices: [
          _notice('n1', title: '2호선 지연'),
          _notice('i1', severity: NoticeSeverity.info, title: '역사 안내'),
        ],
        stale: false,
      ),
    );

    await tester.pumpWidget(_host(controller));
    await tester.pumpAndSettle();

    expect(find.text('공지사항'), findsOneWidget);
    expect(find.text('운행 공지'), findsNothing);
    final appBar = tester.widget<AppBar>(
      find.byKey(const Key('serviceNoticeAppBar')),
    );
    expect(
      tester.getSize(find.byKey(const Key('serviceNoticeAppBar'))).height,
      60,
    );
    expect(appBar.backgroundColor, EasySubwayAccessibleColors.primary);
    expect(appBar.foregroundColor, EasySubwayAccessibleColors.onPrimary);
    expect(appBar.toolbarHeight, 60);
    expect(appBar.centerTitle, isFalse);
    expect(appBar.titleTextStyle?.fontSize, 21);
    expect(appBar.titleTextStyle?.fontWeight, EasySubwayFontWeight.emphasis);
    expect(appBar.titleTextStyle?.color, EasySubwayAccessibleColors.onPrimary);
    expect(
      find.byWidgetPredicate(
        (widget) =>
            widget is SvgPicture &&
            (widget.bytesLoader as SvgAssetLoader).assetName ==
                'assets/icons/tabler/arrow-left.svg',
      ),
      findsOneWidget,
    );

    expect(find.byKey(const Key('serviceNoticeHeaderDivider')), findsOneWidget);
    expect(
      tester.widget<EasySubwayHeaderDivider>(
        find.byKey(const Key('serviceNoticeHeaderDivider')),
      ),
      isA<EasySubwayHeaderDivider>(),
    );
    expect(find.text('2호선 지연'), findsOneWidget);
    expect(find.text('역사 안내'), findsOneWidget);
  });

  testWidgets('공지 행은 제목·날짜·셰브런을 두고 탭하면 본문을 펼친다', (tester) async {
    final controller = await _seed(
      ActiveNoticesResult(
        notices: [
          _notice(
            'd1',
            title: '운행 지연 안내',
            publishedAt: DateTime(2026, 7, 6, 9),
          ),
          _notice(
            'i1',
            severity: NoticeSeverity.info,
            title: '역사 안내',
            publishedAt: DateTime(2026, 7, 5, 9),
          ),
        ],
        stale: false,
      ),
    );

    await tester.pumpWidget(_host(controller));
    await tester.pumpAndSettle();

    expect(find.text('2026-07-06'), findsOneWidget);
    expect(find.text('본문 d1'), findsNothing);
    expect(find.byKey(const Key('serviceNoticeBodyDivider-d1')), findsNothing);
    expect(
      find.byWidgetPredicate(
        (widget) =>
            widget is SvgPicture &&
            (widget.bytesLoader as SvgAssetLoader).assetName ==
                'assets/icons/notice_warning.svg',
      ),
      findsOneWidget,
    );
    expect(
      find.byWidgetPredicate(
        (widget) =>
            widget is SvgPicture &&
            (widget.bytesLoader as SvgAssetLoader).assetName ==
                'assets/icons/notice_chevron_down.svg',
      ),
      findsNWidgets(2),
    );

    await tester.tap(find.text('운행 지연 안내'));
    await tester.pumpAndSettle();

    expect(find.text('본문 d1'), findsOneWidget);
    final divider = tester.widget<Divider>(
      find.byKey(const Key('serviceNoticeBodyDivider-d1')),
    );
    expect(divider.height, 1);
    expect(divider.thickness, 1);
    expect(divider.color, EasySubwayAccessibleColors.line);
    expect(
      find.byWidgetPredicate(
        (widget) =>
            widget is SvgPicture &&
            (widget.bytesLoader as SvgAssetLoader).assetName ==
                'assets/icons/notice_chevron_up.svg',
      ),
      findsOneWidget,
    );

    await tester.tap(find.text('운행 지연 안내'));
    await tester.pumpAndSettle();

    expect(find.text('본문 d1'), findsNothing);
    expect(find.byKey(const Key('serviceNoticeBodyDivider-d1')), findsNothing);
  });

  testWidgets('공지 행 시맨틱은 펼침 상태에서 본문을 함께 읽는다', (tester) async {
    final semantics = tester.ensureSemantics();
    try {
      final controller = await _seed(
        ActiveNoticesResult(
          notices: [
            _notice(
              'd1',
              title: '운행 지연 안내',
              publishedAt: DateTime(2026, 7, 6, 9),
            ),
          ],
          stale: false,
        ),
      );

      await tester.pumpWidget(_host(controller));
      await tester.pumpAndSettle();

      expect(
        tester.getSemantics(find.text('운행 지연 안내')),
        matchesSemantics(
          label: '운행 장애, 운행 지연 안내, 2026-07-06',
          isButton: true,
          hasTapAction: true,
          hasExpandedState: true,
          isExpanded: false,
        ),
      );

      await tester.tap(find.text('운행 지연 안내'));
      await tester.pumpAndSettle();

      expect(
        tester.getSemantics(find.text('운행 지연 안내')),
        matchesSemantics(
          label: '운행 장애, 운행 지연 안내, 2026-07-06, 본문 d1',
          isButton: true,
          hasTapAction: true,
          hasExpandedState: true,
          isExpanded: true,
        ),
      );
    } finally {
      semantics.dispose();
    }
  });

  testWidgets('공지가 없으면 빈 상태 안내를 노출한다', (tester) async {
    final controller = await _seed(
      const ActiveNoticesResult(notices: [], stale: false),
    );

    await tester.pumpWidget(_host(controller));
    await tester.pumpAndSettle();

    expect(find.text('지금은 공지사항이 없어요'), findsOneWidget);
    expect(find.text('지금은 운행 공지가 없어요'), findsNothing);
    expect(find.text('운행 장애나 안내가 생기면 여기에 표시돼요'), findsNothing);
    expect(find.byIcon(Icons.check_circle_outline_rounded), findsNothing);
    final iconFinder = find.byKey(const Key('serviceNoticeEmptyImage'));
    expect(tester.getSize(iconFinder), const Size.square(36));
    final svg = tester.widget<AppSvgIcon>(iconFinder);
    expect(svg.assetPath, 'assets/icons/notice_empty.svg');
    expect(svg.size, 36);
    expect(svg.color, EasySubwayAccessibleColors.mutedText);
    final emptyText = tester.widget<Text>(find.text('지금은 공지사항이 없어요'));
    expect(emptyText.style?.fontSize, 14);
    expect(emptyText.style?.fontWeight, EasySubwayFontWeight.regular);
    expect(emptyText.style?.color, EasySubwayAccessibleColors.mutedText);
    final content = tester.widget<Align>(
      find.byKey(const Key('serviceNoticeEmptyContent')),
    );
    expect(content.alignment, Alignment.topCenter);
    final fill = tester.widget<SliverFillRemaining>(
      find.byKey(const Key('serviceNoticeEmptyFill')),
    );
    expect(fill.hasScrollBody, isFalse);
  });

  testWidgets('unavailable은 빈 상태 대신 다시 시도 카드로 노출한다', (tester) async {
    final repository = _FakeRepository(const ActiveNoticesResult.unavailable());
    final controller = NoticeController(repository: repository);
    await controller.refresh();

    await tester.pumpWidget(_host(controller));
    await tester.pumpAndSettle();

    expect(
      find.byKey(const Key('serviceNoticeUnavailableState')),
      findsOneWidget,
    );
    expect(find.text('공지사항을 불러오지 못했어요'), findsOneWidget);
    expect(find.text('지금은 공지사항이 없어요'), findsNothing);
    expect(find.text('다시 시도'), findsOneWidget);
    expect(
      tester.getSemantics(find.text('다시 시도')),
      matchesSemantics(
        isButton: true,
        hasTapAction: true,
        hasFocusAction: true,
        isFocusable: true,
        hasEnabledState: true,
        isEnabled: true,
      ),
    );

    await tester.tap(find.text('다시 시도'));
    await tester.pumpAndSettle();

    expect(repository.calls, 2);
  });

  testWidgets('첫 요청 loading 중에는 빈 상태 문구를 보이지 않는다', (tester) async {
    final completer = Completer<ActiveNoticesResult>();
    final controller = NoticeController(
      repository: _DeferredRepository(completer),
    );

    await tester.pumpWidget(_host(controller));
    final refresh = controller.refresh();
    await tester.pump();

    expect(find.byKey(const Key('serviceNoticeLoadingState')), findsOneWidget);
    expect(find.text('지금은 공지사항이 없어요'), findsNothing);

    completer.complete(const ActiveNoticesResult.unavailable());
    await refresh;
  });

  testWidgets('기존 결과가 있으면 refresh loading에도 공지 목록을 유지한다', (tester) async {
    final completer = Completer<ActiveNoticesResult>();
    final repository = _QueuedRepository([
      Future.value(ActiveNoticesResult.fresh([_notice('n1')])),
      completer.future,
    ]);
    final controller = NoticeController(repository: repository);
    await controller.refresh();

    await tester.pumpWidget(_host(controller));
    final refresh = controller.refresh();
    await tester.pump();

    expect(find.text('제목 n1'), findsOneWidget);
    expect(find.byKey(const Key('serviceNoticeLoadingState')), findsNothing);

    completer.complete(ActiveNoticesResult.fresh([_notice('n1')]));
    await refresh;
  });

  testWidgets('오프라인(stale)이어도 저장된 공지를 배지 없이 조용히 보여준다', (tester) async {
    final controller = await _seed(
      ActiveNoticesResult(
        notices: [_notice('n1')],
        stale: true,
        asOf: DateTime(2026, 9, 6, 9, 0, 0),
      ),
    );

    await tester.pumpWidget(_host(controller));
    await tester.pumpAndSettle();

    expect(find.text('제목 n1'), findsOneWidget);
    expect(find.byKey(const Key('serviceNoticeStaleBar')), findsNothing);
    expect(find.textContaining('오프라인'), findsNothing);
    expect(find.textContaining('기준'), findsNothing);
  });

  testWidgets('오프라인(stale) 빈 목록에도 신선도 배지를 두지 않는다', (tester) async {
    final controller = await _seed(
      ActiveNoticesResult(
        notices: const [],
        stale: true,
        asOf: DateTime(2026, 9, 6, 9, 0, 0),
      ),
    );

    await tester.pumpWidget(_host(controller));
    await tester.pumpAndSettle();

    expect(find.text('지금은 공지사항이 없어요'), findsOneWidget);
    expect(find.byKey(const Key('serviceNoticeStaleBar')), findsNothing);
    expect(find.textContaining('오프라인'), findsNothing);
  });

  testWidgets('새로고침이 실패해 저장된 공지를 유지하면 사용자에게 결과를 알린다', (tester) async {
    final repository = _QueuedRepository([
      Future.value(ActiveNoticesResult.fresh([_notice('n1')])),
      Future.value(
        ActiveNoticesResult(
          notices: [_notice('n1')],
          stale: true,
          asOf: DateTime(2026, 9, 6, 9, 0, 0),
        ),
      ),
    ]);
    final controller = NoticeController(repository: repository);
    await controller.refresh();
    await tester.pumpWidget(_host(controller));
    await tester.pumpAndSettle();

    unawaited(
      tester.state<RefreshIndicatorState>(find.byType(RefreshIndicator)).show(),
    );
    for (var frame = 0; frame < 4; frame++) {
      await tester.pump(const Duration(milliseconds: 500));
    }
    await tester.pumpAndSettle();

    expect(find.text('최신 공지를 불러오지 못했어요. 잠시 후 다시 시도해 주세요.'), findsOneWidget);
    expect(find.text('제목 n1'), findsOneWidget);
    expect(find.textContaining('오프라인'), findsNothing);
    expect(find.textContaining('기준'), findsNothing);
  });

  testWidgets('새로고침이 성공하면 결과 안내를 띄우지 않는다', (tester) async {
    final repository = _QueuedRepository([
      Future.value(ActiveNoticesResult.fresh([_notice('n1')])),
      Future.value(ActiveNoticesResult.fresh([_notice('n2')])),
    ]);
    final controller = NoticeController(repository: repository);
    await controller.refresh();
    await tester.pumpWidget(_host(controller));
    await tester.pumpAndSettle();

    unawaited(
      tester.state<RefreshIndicatorState>(find.byType(RefreshIndicator)).show(),
    );
    for (var frame = 0; frame < 4; frame++) {
      await tester.pump(const Duration(milliseconds: 500));
    }
    await tester.pumpAndSettle();

    expect(find.text('제목 n2'), findsOneWidget);
    expect(find.text('최신 공지를 불러오지 못했어요. 잠시 후 다시 시도해 주세요.'), findsNothing);
  });
}
