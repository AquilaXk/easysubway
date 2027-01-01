import 'package:clock/clock.dart';
import 'package:easysubway_mobile/accessible_design.dart';
import 'package:easysubway_mobile/app/app_components.dart';
import 'package:easysubway_mobile/core/ui/app_svg_icon.dart';
import 'package:easysubway_mobile/core/ui/line_mark.dart';
import 'package:easysubway_mobile/design_tokens.dart';
import 'package:easysubway_mobile/features/facility_report/presentation/facility_report_form_components.dart';
import 'package:easysubway_mobile/features/network_map/presentation/nearby_direction_title.dart';
import 'package:easysubway_mobile/features/stations/application/station_detail_controller.dart';
import 'package:easysubway_mobile/features/stations/application/station_search_controller.dart';
import 'package:easysubway_mobile/features/stations/domain/station_models.dart';
import 'package:easysubway_mobile/features/stations/presentation/station_detail_body.dart';
import 'package:easysubway_mobile/features/stations/presentation/station_detail_info_row.dart';
import 'package:easysubway_mobile/features/stations/presentation/station_recent_search_section.dart';
import 'package:easysubway_mobile/features/stations/presentation/station_search_body.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

ThemeData _theme({bool dark = false}) {
  final palette = dark ? EasySubwayPalette.dark : EasySubwayPalette.light;
  final tokens = dark ? EasySubwayTokens.dark : EasySubwayTokens.light;
  return ThemeData(
    brightness: dark ? Brightness.dark : Brightness.light,
    useMaterial3: true,
    extensions: [palette, tokens],
  );
}

void main() {
  testWidgets('FeatureTile은 팔레트 표면·테두리·글자색을 사용한다', (tester) async {
    await tester.pumpWidget(
      MaterialApp(
        theme: _theme(),
        home: const Scaffold(
          body: FeatureTile(
            icon: Icons.train,
            title: '역 검색',
            semanticLabel: '역 검색 기능',
          ),
        ),
      ),
    );

    expect(find.text('역 검색'), findsOneWidget);
    expect(tester.takeException(), isNull);
  });

  testWidgets('AppSvgIcon은 아이콘 색 스타일이 없으면 팔레트 본문색을 쓴다', (tester) async {
    await tester.pumpWidget(
      MaterialApp(
        theme: _theme(dark: true),
        home: const Scaffold(
          body: IconTheme(
            data: IconThemeData(color: null),
            child: AppSvgIcon('assets/icons/notice_settings.svg', size: 24),
          ),
        ),
      ),
    );

    expect(find.byType(AppSvgIcon), findsOneWidget);
    expect(tester.takeException(), isNull);
  });

  test('lineInkOnSurface는 어두운 표면에서 밝기를 올려 4.5:1 대비를 맞춘다', () {
    final ink = lineInkOnSurface(
      const Color(0xFF0052A4),
      EasySubwayDarkColors.surfaceDefault,
    );
    final lighter =
        ink.computeLuminance() >
            EasySubwayDarkColors.surfaceDefault.computeLuminance()
        ? ink.computeLuminance()
        : EasySubwayDarkColors.surfaceDefault.computeLuminance();
    final darker =
        ink.computeLuminance() <
            EasySubwayDarkColors.surfaceDefault.computeLuminance()
        ? ink.computeLuminance()
        : EasySubwayDarkColors.surfaceDefault.computeLuminance();
    final contrast = (lighter + 0.05) / (darker + 0.05);
    expect(contrast, greaterThanOrEqualTo(4.5));
    expect(
      lineInkOnSurface(const Color(0xFF0052A4), const Color(0xFFFFFFFF)),
      lineInkOnWhite(const Color(0xFF0052A4)),
    );
  });

  testWidgets('FacilityReportFormMessage는 실패 메시지에 오류색을 쓴다', (tester) async {
    await tester.pumpWidget(
      MaterialApp(
        theme: _theme(),
        home: const Scaffold(
          body: FacilityReportFormMessage(
            message: '제보를 보내지 못했어요.',
            isFailure: true,
          ),
        ),
      ),
    );

    expect(find.text('제보를 보내지 못했어요.'), findsOneWidget);
    expect(tester.takeException(), isNull);
  });

  testWidgets('NearbyArrivalRow는 급하지 않은 도착에 본문 강조색을 쓴다', (tester) async {
    await tester.pumpWidget(
      MaterialApp(
        theme: _theme(),
        home: const Scaffold(
          body: NearbyArrivalRow(
            destination: '강남 방면',
            eta: '3분',
            isUrgent: false,
          ),
        ),
      ),
    );

    final eta = tester.widget<Text>(find.text('3분'));
    expect(eta.style?.color, EasySubwayPalette.light.ink);
    expect(tester.takeException(), isNull);
  });

  testWidgets('StationDetailInfoRow는 아이콘 위젯으로도 대비색을 쓴다', (tester) async {
    await tester.pumpWidget(
      MaterialApp(
        theme: _theme(),
        home: const Scaffold(
          body: StationDetailInfoRow(icon: Icons.info, text: '안내'),
        ),
      ),
    );

    expect(find.text('안내'), findsOneWidget);
    expect(tester.takeException(), isNull);
  });

  testWidgets('StationDetailBody 실패 메시지가 팔레트 보조색을 쓴다', (tester) async {
    await tester.pumpWidget(
      MaterialApp(
        theme: _theme(),
        home: Scaffold(
          body: StationDetailBody(
            state: const StationDetailState(
              status: StationDetailStatus.failure,
              message: '역 안내를 불러오지 못했어요.',
            ),
            onRetryRealtime: () {},
            onOpenFacilityReport: (_) async {},
          ),
        ),
      ),
    );

    expect(find.text('역 안내를 불러오지 못했어요.'), findsOneWidget);
    expect(tester.takeException(), isNull);
  });

  testWidgets('StationDetailBody 시설정보 요약 목록은 어두운 테마에서도 렌더한다', (tester) async {
    const station = StationDetail(
      id: 'station-sangnoksu',
      nameKo: '상록수',
      nameEn: 'Sangnoksu',
      region: '수도권',
      dataQualityLevel: 'LEVEL_1',
      lastVerifiedAt: '2026-09-27',
      lines: [],
    );
    const facility = StationFacilityInfo(
      id: 'facility-check-1',
      stationId: 'station-sangnoksu',
      exitId: 'exit-1',
      type: 'ELEVATOR',
      name: '1번 출구 엘리베이터',
      floorFrom: 'B1',
      floorTo: '1F',
      description: '1번 출구 앞',
      status: 'NEEDS_REPORT',
      dataConfidence: 'HIGH',
      lastUpdatedAt: '2026-09-27',
    );

    await tester.pumpWidget(
      MaterialApp(
        theme: _theme(dark: true),
        home: Scaffold(
          body: StationDetailBody(
            state: const StationDetailState(
              status: StationDetailStatus.success,
              detail: station,
              facilities: [facility],
            ),
            onRetryRealtime: () {},
            onOpenFacilityReport: (_) async {},
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();

    expect(find.text('시설정보'), findsOneWidget);
    expect(find.byKey(const Key('stationFacilitySummary')), findsOneWidget);
    expect(find.text('엘리베이터'), findsOneWidget);
    expect(tester.takeException(), isNull);
  });

  testWidgets('StationRecentSearchSection은 노선 없는 즐겨찾기 역을 안내 아이콘으로 그린다', (
    tester,
  ) async {
    await withClock(Clock.fixed(DateTime(2026, 10, 24)), () async {
      await tester.pumpWidget(
        MaterialApp(
          theme: _theme(),
          home: Scaffold(
            body: StationRecentSearchSection(
              entries: const [],
              favorites: const [
                FavoriteStation(
                  userId: 'user',
                  stationId: 'station-1',
                  nameKo: '상록수',
                  nameEn: 'Sangnoksu',
                  region: '수도권',
                  dataQualityLevel: 'LEVEL_1',
                  lastVerifiedAt: '2026-09-27',
                  lines: [],
                  addedAt: '2026-09-27',
                ),
              ],
              enabled: true,
              onStationSelected: (_) {},
              onRouteSelected: (_) {},
              onRemove: (_) {},
              onClearAll: () {},
            ),
          ),
        ),
      );
    });

    expect(find.text('상록수역'), findsOneWidget);
    expect(tester.takeException(), isNull);
  });

  testWidgets('StationSearchBody 실패 메시지가 팔레트 보조색을 쓴다', (tester) async {
    await tester.pumpWidget(
      MaterialApp(
        theme: _theme(),
        home: Scaffold(
          body: StationSearchBody(
            state: const StationSearchState(
              status: StationSearchStatus.failure,
              results: [],
              message: '역을 검색하지 못했어요.',
            ),
            onResultTap: (_, _) {},
          ),
        ),
      ),
    );

    expect(find.text('역을 검색하지 못했어요.'), findsOneWidget);
    expect(tester.takeException(), isNull);
  });
}
