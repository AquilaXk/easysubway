import 'package:easysubway_mobile/accessible_design.dart';
import 'package:easysubway_mobile/app/app_components.dart';
import 'package:easysubway_mobile/core/ui/app_svg_icon.dart';
import 'package:easysubway_mobile/features/facility_report/domain/facility_report_repository.dart';
import 'package:easysubway_mobile/features/facility_report/domain/facility_report_request.dart';
import 'package:easysubway_mobile/features/facility_report/domain/facility_report_result.dart';
import 'package:easysubway_mobile/features/notifications/presentation/notification_inbox_screen.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

class _EmptyFacilityReportRepository implements FacilityReportRepository {
  @override
  Future<FacilityReportResult> createReport(FacilityReportRequest request) {
    throw UnimplementedError();
  }

  @override
  Future<FacilityReportResult> getReport(String reportId) {
    throw UnimplementedError();
  }

  @override
  Future<List<FacilityReportResult>> listMyReports() async => const [];
}

void main() {
  testWidgets(
    '알림 빈 상태는 설명 부제 없이 공지 빈 상태와 동일한 36dp SVG·14sp regular 규격으로 표시한다',
    (tester) async {
      await tester.pumpWidget(
        MaterialApp(
          home: NotificationInboxScreen(
            favoriteFacilityRepository: null,
            reportRepository: _EmptyFacilityReportRepository(),
            notificationRepository: null,
            notificationPermissionProvider: null,
            onOpenReport: (_) {},
          ),
        ),
      );
      await tester.pumpAndSettle();

      final scaffold = tester.widget<Scaffold>(find.byType(Scaffold));
      expect(scaffold.backgroundColor, EasySubwayAccessibleColors.surface);

      final appBar = tester.widget<AppBar>(
        find.byKey(const Key('notificationInboxAppBar')),
      );
      expect(appBar.backgroundColor, EasySubwayAccessibleColors.primary);
      expect(appBar.foregroundColor, EasySubwayAccessibleColors.onPrimary);
      expect(appBar.toolbarHeight, 60);
      expect(appBar.centerTitle, isFalse);
      expect(appBar.titleTextStyle?.fontSize, 21);
      expect(appBar.titleTextStyle?.fontWeight, EasySubwayFontWeight.emphasis);

      expect(find.byType(EasySubwayEmptyState), findsOneWidget);
      expect(find.text('새 알림이 없습니다'), findsOneWidget);
      expect(find.textContaining('표시됩니다'), findsNothing);
      expect(find.textContaining('바뀌면'), findsNothing);

      final emptyTexts = tester
          .widgetList<Text>(
            find.descendant(
              of: find.byType(EasySubwayEmptyState),
              matching: find.byType(Text),
            ),
          )
          .toList();
      expect(emptyTexts, hasLength(1));
      expect(emptyTexts.single.data, '새 알림이 없습니다');
      expect(emptyTexts.single.style?.fontSize, EasySubwayEmptyState.fontSize);
      expect(emptyTexts.single.style?.fontWeight, EasySubwayFontWeight.regular);
      expect(
        emptyTexts.single.style?.color,
        EasySubwayAccessibleColors.mutedText,
      );

      final iconFinder = find.byKey(const Key('notificationInboxEmptyIcon'));
      expect(tester.getSize(iconFinder), const Size.square(36));
      final svg = tester.widget<AppSvgIcon>(iconFinder);
      expect(svg.assetPath, 'assets/icons/notice_bell_empty.svg');
      expect(svg.size, EasySubwayEmptyState.iconSize);
      expect(svg.color, EasySubwayAccessibleColors.mutedText);

      final appBarBottom = tester
          .getBottomLeft(find.byKey(const Key('notificationInboxAppBar')))
          .dy;
      final iconTop = tester.getTopLeft(iconFinder).dy;
      expect(iconTop - appBarBottom, EasySubwayEmptyState.topOffset);
    },
  );
}
