import 'dart:ui' as ui;

import 'package:flutter/material.dart';

import 'core/ui/app_svg_icon.dart';

abstract final class EasySubwayColorPrimitives {
  static const brand50 = Color(0xFFF8F9FF);
  static const brand100 = Color(0xFFF0F2FE);
  static const brand200 = Color(0xFFE2E5FD);
  static const brand300 = Color(0xFFCCD2FC);
  static const brand400 = Color(0xFFB4BCFB);
  static const brand500 = Color(0xFF949FE8);
  static const brand600 = Color(0xFF7480D2);
  static const brand700 = Color(0xFF5C6BC0);
  static const brand800 = Color(0xFF4A58A9);
  static const brand900 = Color(0xFF3B4890);
  static const brand950 = Color(0xFF1F2340);
  static const neutralWhite = Color(0xFFFFFFFF);
  static const neutralScaffold = Color(0xFFF7F8FC);
  static const neutralSubtle = Color(0xFFF0F2F7);
  static const neutralBorder = Color(0xFFE1E4EE);
  static const inkSecondary = Color(0xFF4D536B);
  static const inkMuted = Color(0xFF5E6478);
  static const statusSuccess = Color(0xFF0A705A);
  static const statusWarning = Color(0xFF9A5600);
  static const statusDanger = Color(0xFFB42318);
  static const statusInfo = Color(0xFF215EA8);
  static const statusSuccessSoft = Color(0xFFF0FBF7);
  static const statusWarningSoft = Color(0xFFFFF0D1);
  static const statusDangerSoft = Color(0xFFFFE8E6);
  static const statusInfoSoft = Color(0xFFEEF5FF);
}

/// 글자 굵기 역할. 기본은 [regular]이고 화면 제목·섹션 머리·선택 상태·주 버튼·
/// 상태 강조만 [emphasis]를 쓴다(#503).
///
/// 값은 Flutter `Typography.material2021`이 Material 3 역할에 주는 두 굵기다
/// (packages/flutter/lib/src/material/typography.dart `_M3Typography`).
abstract final class EasySubwayFontWeight {
  static const regular = FontWeight.w400;
  static const emphasis = FontWeight.w500;

  /// 노선색과 흰색이 맞닿은 글자의 대비용 굵기다. 노선색과 흰색의 대비는 2호선 3.13,
  /// 6호선 3.22, 공항철도 3.55로 3:1~4.5:1이라, 14pt 이상 굵은 글자일 때만 큰 글자
  /// 기준(3:1)을 받는다. 3·4·9호선, 경의중앙선, 수인분당선은 굵게 해도 3:1에 못
  /// 미친다. Flutter `textContrastGuideline`은 w700만 굵게 본다(flutter_test
  /// accessibility.dart `kBoldTextMinimumSize`). 쓸 수 있는 곳과 곳마다의 이유는
  /// design_guard_test의 허용 목록이 정하며, 새 사용처는 거기에 올려 검토를 거친다.
  static const boldForContrast = FontWeight.w700;

  /// 대비 때문이 아니라 굵게 읽는 기존 모양을 지키려는 노선색 면 위 흰 글자 굵기다.
  /// 11px 구간 막대의 분 표시와 노선도 배지가 쓴다. 이 크기는 굵게 해도 큰 글자 기준을
  /// 받지 못해 [boldForContrast]와 용도를 나눈다(에픽 7-48).
  static const markGlyph = FontWeight.w700;
}

/// 노선도 화면을 기준으로 삼는 앱 공용 색 팔레트.
///
/// 역할별로 상수를 묶어 화면마다 색이 섞이지 않게 한다.
/// - 브랜드 액센트는 [primary] 1계열만 사용한다. 과거 navy 액센트([brand])는
///   이 액센트로 통일했다.
/// - 상태색(정상/주의/고장)은 의미가 있는 곳에만 쓴다.
/// - soft 틴트 배경은 상태 표현용이며 장식용으로 쓰지 않는다.
///
/// 글자 굵기는 [EasySubwayFontWeight] 역할을 쓴다.
class EasySubwayAccessibleColors {
  const EasySubwayAccessibleColors._();

  static const surfaceDefault = EasySubwayColorPrimitives.neutralWhite;
  static const surfaceScaffold = EasySubwayColorPrimitives.neutralScaffold;
  static const surfaceSubtle = EasySubwayColorPrimitives.neutralSubtle;
  static const surfaceBrandChrome = EasySubwayColorPrimitives.brand50;
  static const surfaceBrand = EasySubwayColorPrimitives.brand100;
  static const surfaceBrandStrong = EasySubwayColorPrimitives.brand200;
  static const surfaceSignature = EasySubwayColorPrimitives.brand400;
  static const borderSubtle = EasySubwayColorPrimitives.neutralBorder;
  static const contentPrimary = EasySubwayColorPrimitives.brand950;
  static const contentSecondary = EasySubwayColorPrimitives.inkSecondary;
  static const contentMuted = EasySubwayColorPrimitives.inkMuted;
  static const interactionPrimary = EasySubwayColorPrimitives.brand700;
  static const interactionPrimaryPressed = EasySubwayColorPrimitives.brand800;
  static const interactionOnPrimary = EasySubwayColorPrimitives.neutralWhite;
  static const interactionSecondarySurface = EasySubwayColorPrimitives.brand100;
  static const interactionSecondaryBorder = EasySubwayColorPrimitives.brand600;
  static const interactionSecondaryPressedSurface =
      EasySubwayColorPrimitives.brand200;
  static const interactionSecondaryPressedBorder =
      EasySubwayColorPrimitives.brand700;
  static const interactionOnSignatureBorder =
      EasySubwayColorPrimitives.brand900;
  static const interactionOnBrand = EasySubwayColorPrimitives.brand900;
  static const focusDefault = EasySubwayColorPrimitives.brand700;
  static const focusOnSignature = EasySubwayColorPrimitives.brand900;
  static const decorativeDivider = EasySubwayColorPrimitives.brand300;
  static const statusSuccessContent = EasySubwayColorPrimitives.statusSuccess;
  static const statusSuccessSurface =
      EasySubwayColorPrimitives.statusSuccessSoft;
  static const statusWarningContent = EasySubwayColorPrimitives.statusWarning;
  static const statusWarningSurface =
      EasySubwayColorPrimitives.statusWarningSoft;
  static const statusDangerContent = EasySubwayColorPrimitives.statusDanger;
  static const statusDangerSurface = EasySubwayColorPrimitives.statusDangerSoft;
  static const statusDestructive = statusDangerContent;
  static const statusInfoContent = EasySubwayColorPrimitives.statusInfo;
  static const statusInfoSurface = EasySubwayColorPrimitives.statusInfoSoft;

  static const surface = surfaceDefault;
  static const text = contentPrimary;
  static const secondaryText = contentSecondary;
  static const mutedText = contentMuted;
  static const line = borderSubtle;
  static const primary = interactionPrimary;
  static const onPrimary = interactionOnPrimary;
  static const brand = interactionPrimary;
  static const brandSignature = interactionPrimary;
  static const brandSignatureMedium = interactionSecondaryBorder;
  static const brandSignatureSoft = surfaceBrandStrong;
  static const brandSignatureSurface = surfaceSignature;
  static const topBarSurface = primary;
  static const searchFieldSurface = surfaceDefault;
  static const needsInfo = statusInfoContent;
  static const skySoft = statusInfoSurface;
  static const scaffoldSurface = surfaceScaffold;

  /// 목록 행 라벨 (기준 화면 좌측 메뉴의 행 텍스트 톤).
  static const listRowText = contentPrimary;

  /// 섹션 캡션·부제 (기준 화면 좌측 메뉴의 섹션 톤).
  static const caption = contentMuted;

  /// 보조 아이콘 (기준 화면 검색바 아이콘 톤).
  static const iconMuted = contentMuted;

  /// 셰브런·디스클로저·비활성 아이콘.
  static const disclosure = contentMuted;

  /// 다크 히어로 등 짙은 브랜드 표면(레거시). 신규 화면에서는 사용하지 않는다.
  static const brandDark = contentPrimary;

  // --- 상태색: 정상/복구 (success) ---
  /// 정상·복구 상태 텍스트/아이콘.
  static const mint = statusSuccessContent;

  /// 정상·복구 상태 강조.
  static const mintDark = statusSuccessContent;

  /// 정상·복구 상태 배경 틴트.
  static const mintSoft = statusSuccessSurface;

  /// 정상·복구 상태 테두리.
  static const mintBorder = statusSuccessContent;

  // --- 상태색: 주의 (warning) ---
  /// 주의 상태 텍스트/아이콘.
  static const amber = statusWarningContent;

  /// 주의 상태 배경 틴트.
  static const amberSoft = statusWarningSurface;

  /// 주의 상태 테두리.
  static const amberBorder = statusWarningContent;

  // --- 상태색: 고장·오류 (danger) ---
  /// 고장·오류 상태 텍스트/아이콘.
  static const red = statusDangerContent;

  /// 고장·오류 상태 배경 틴트.
  static const redSoft = statusDangerSurface;

  /// 카드 그림자(최소 그림자 원칙).
  static const cardShadow = Color(0x0A071B2F);

  /// 스위치 켜짐 트랙.
  static const switchActiveTrack = brandSignature;

  /// 스위치 꺼짐 트랙.
  static const switchInactiveTrack = borderSubtle;

  // --- 지도 오버레이 전용 ---
  // 지도 배경 시인성 때문에 브랜드 액센트로 수렴하지 않는다 (기준 화면 실측 값).

  /// 지도 위 선택 역 말풍선 톤(밝은 시안).
  static const mapSelectionAccent = Color(0xFF007C91);

  /// 지도 위 지역 선택 칩 톤(밝은 블루).
  static const mapRegionAccent = Color(0xFF006FD6);

  /// 검색 결과에서 검색어와 일치한 글자(밝은 블루).
  static const searchMatchHighlight = mapRegionAccent;

  // --- 홈 신규 알림 안내 바 (오너 스펙 2026-07-16, #2200) ---
  /// 신규 알림 안내 바 배경.
  static const noticeBarSurface = statusWarningSurface;

  /// 신규 알림 안내 바 하단 테두리(1dp).
  static const noticeBarBorder = statusWarningContent;

  /// 신규 알림 안내 바 기본 문구.
  static const noticeBarText = statusWarningContent;

  /// 신규 알림 안내 바 벨 아이콘·"알림 보기".
  static const noticeBarAccent = statusWarningContent;

  // --- 주변역 패널 실시간/시간표 토글 (오너 스펙 2026-07-16, #2200) ---
  /// 토글 비선택 세그먼트 배경.
  static const nearbyToggleIdleFill = surfaceSubtle;

  /// 토글 비선택 세그먼트 글자.
  static const nearbyToggleIdleText = contentSecondary;

  /// 좌우 열차 정보 구분선.
  static const arrivalColumnDivider = borderSubtle;

  // --- 고대비 모드 ---
  static const highContrastText = Color(0xFF000000);
  static const highContrastPrimary = Color(0xFF1A1D1E);
  static const highContrastSecondary = Color(0xFF3A4143);
}

/// 하단 배너 슬롯이 렌더 자체를 접어 안전영역을 예약하지 않아도 되는지 알려 주는 계약.
/// 기능 경계를 넘지 않도록 광고 기능은 이 중립 인터페이스를 구현하고, 지도 화면은 이 계약만 본다.
abstract interface class CollapsibleBannerSlot {
  bool get collapses;
}

/// 다크 테마 의미 색. 라이트 [EasySubwayAccessibleColors]와 같은 역할 이름을 쓰고
/// 어두운 표면(#1A2030 계열) 위에서 본문 4.5:1, 경계 2.3:1 이상을 넘기도록 골랐다.
abstract final class EasySubwayDarkColors {
  static const surfaceDefault = Color(0xFF1A2030);
  static const surfaceScaffold = Color(0xFF0B101B);
  static const surfaceSubtle = Color(0xFF2D3548);
  static const surfaceBrandChrome = Color(0xFF1D2545);
  static const surfaceBrand = Color(0xFF232C56);
  static const surfaceBrandStrong = Color(0xFF2C386C);
  static const surfaceSignature = Color(0xFF3A4A91);
  static const borderSubtle = Color(0xFF4E5A7A);
  static const contentPrimary = Color(0xFFF4F6FC);
  static const contentSecondary = Color(0xFFCBD2E3);
  static const contentMuted = Color(0xFFA6B0C7);
  static const interactionPrimary = Color(0xFFAEB8FF);
  static const interactionPrimaryPressed = Color(0xFFC6CFFF);
  static const interactionOnPrimary = Color(0xFFFFFFFF);
  static const interactionOnPrimaryAccent = Color(0xFF10121A);
  static const interactionSecondarySurface = Color(0xFF252D52);
  static const interactionSecondaryBorder = Color(0xFF8C98E8);
  static const interactionSecondaryPressedSurface = Color(0xFF2F3A6B);
  static const interactionSecondaryPressedBorder = Color(0xFFA6B0F5);
  static const interactionOnSignatureBorder = Color(0xFFC7D0FF);
  static const interactionOnBrand = Color(0xFFC7D0FF);
  static const focusDefault = Color(0xFFAEB8FF);
  static const focusOnSignature = Color(0xFFD5DBFF);
  static const decorativeDivider = Color(0xFF3B456B);
  static const statusSuccessContent = Color(0xFF6FE0C0);
  static const statusSuccessSurface = Color(0xFF123029);
  static const statusWarningContent = Color(0xFFFFC56B);
  static const statusWarningSurface = Color(0xFF33280F);
  static const statusDangerContent = Color(0xFFFF9A91);
  static const statusDangerSurface = Color(0xFF3A1D1C);
  static const statusInfoContent = Color(0xFF8FC1FF);
  static const statusInfoSurface = Color(0xFF172B45);
  static const mapSelectionAccent = Color(0xFF5FD6E8);
  static const mapRegionAccent = Color(0xFF8AB4FF);
  static const cardShadow = Color(0x33000000);
  static const switchActiveTrack = Color(0xFF5C6BC0);
  static const switchInactiveTrack = Color(0xFF3A4055);
  static const topBarSurface = Color(0xFF232B56);
  static const topBarForeground = Color(0xFFF5F7FF);
  static const highContrastText = Color(0xFFFFFFFF);
  static const highContrastPrimary = Color(0xFFFFFFFF);
  static const highContrastSecondary = Color(0xFFD0D6E4);
}

/// 화면이 [BuildContext]로 읽는 의미 색 팔레트. 라이트 값은
/// [EasySubwayAccessibleColors], 다크 값은 [EasySubwayDarkColors]를 원천으로 하고
/// [Theme]의 `extensions`에 등록한다.
@immutable
class EasySubwayPalette extends ThemeExtension<EasySubwayPalette> {
  const EasySubwayPalette({
    required this.ink,
    required this.inkSecondary,
    required this.inkMuted,
    required this.line,
    required this.surface,
    required this.scaffold,
    required this.accent,
    required this.accentPressed,
    required this.onPrimary,
    required this.onLine,
    required this.good,
    required this.warn,
    required this.danger,
    required this.info,
    required this.surfaceSubtle,
    required this.surfaceBrandChrome,
    required this.surfaceBrand,
    required this.surfaceBrandStrong,
    required this.surfaceSignature,
    required this.interactionSecondarySurface,
    required this.interactionSecondaryBorder,
    required this.interactionSecondaryPressedSurface,
    required this.interactionSecondaryPressedBorder,
    required this.interactionOnSignatureBorder,
    required this.interactionOnBrand,
    required this.focusDefault,
    required this.focusOnSignature,
    required this.decorativeDivider,
    required this.statusSuccessSurface,
    required this.statusWarningSurface,
    required this.statusDangerSurface,
    required this.statusInfoSurface,
    required this.mapSelectionAccent,
    required this.mapRegionAccent,
    required this.cardShadow,
    required this.switchActiveTrack,
    required this.switchInactiveTrack,
    required this.topBarSurface,
    required this.topBarForeground,
    required this.highContrastText,
    required this.highContrastPrimary,
    required this.highContrastSecondary,
  });

  static const light = EasySubwayPalette(
    ink: EasySubwayAccessibleColors.contentPrimary,
    inkSecondary: EasySubwayAccessibleColors.contentSecondary,
    inkMuted: EasySubwayAccessibleColors.contentMuted,
    line: EasySubwayAccessibleColors.borderSubtle,
    surface: EasySubwayAccessibleColors.surfaceDefault,
    scaffold: EasySubwayAccessibleColors.surfaceScaffold,
    accent: EasySubwayAccessibleColors.interactionPrimary,
    accentPressed: EasySubwayAccessibleColors.interactionPrimaryPressed,
    onPrimary: EasySubwayAccessibleColors.interactionOnPrimary,
    onLine: EasySubwayAccessibleColors.interactionOnPrimary,
    good: EasySubwayAccessibleColors.statusSuccessContent,
    warn: EasySubwayAccessibleColors.statusWarningContent,
    danger: EasySubwayAccessibleColors.statusDangerContent,
    info: EasySubwayAccessibleColors.statusInfoContent,
    surfaceSubtle: EasySubwayAccessibleColors.surfaceSubtle,
    surfaceBrandChrome: EasySubwayAccessibleColors.surfaceBrandChrome,
    surfaceBrand: EasySubwayAccessibleColors.surfaceBrand,
    surfaceBrandStrong: EasySubwayAccessibleColors.surfaceBrandStrong,
    surfaceSignature: EasySubwayAccessibleColors.surfaceSignature,
    interactionSecondarySurface:
        EasySubwayAccessibleColors.interactionSecondarySurface,
    interactionSecondaryBorder:
        EasySubwayAccessibleColors.interactionSecondaryBorder,
    interactionSecondaryPressedSurface:
        EasySubwayAccessibleColors.interactionSecondaryPressedSurface,
    interactionSecondaryPressedBorder:
        EasySubwayAccessibleColors.interactionSecondaryPressedBorder,
    interactionOnSignatureBorder:
        EasySubwayAccessibleColors.interactionOnSignatureBorder,
    interactionOnBrand: EasySubwayAccessibleColors.interactionOnBrand,
    focusDefault: EasySubwayAccessibleColors.focusDefault,
    focusOnSignature: EasySubwayAccessibleColors.focusOnSignature,
    decorativeDivider: EasySubwayAccessibleColors.decorativeDivider,
    statusSuccessSurface: EasySubwayAccessibleColors.statusSuccessSurface,
    statusWarningSurface: EasySubwayAccessibleColors.statusWarningSurface,
    statusDangerSurface: EasySubwayAccessibleColors.statusDangerSurface,
    statusInfoSurface: EasySubwayAccessibleColors.statusInfoSurface,
    mapSelectionAccent: EasySubwayAccessibleColors.mapSelectionAccent,
    mapRegionAccent: EasySubwayAccessibleColors.mapRegionAccent,
    cardShadow: EasySubwayAccessibleColors.cardShadow,
    switchActiveTrack: EasySubwayAccessibleColors.switchActiveTrack,
    switchInactiveTrack: EasySubwayAccessibleColors.switchInactiveTrack,
    topBarSurface: EasySubwayAccessibleColors.topBarSurface,
    topBarForeground: EasySubwayAccessibleColors.interactionOnPrimary,
    highContrastText: EasySubwayAccessibleColors.highContrastText,
    highContrastPrimary: EasySubwayAccessibleColors.highContrastPrimary,
    highContrastSecondary: EasySubwayAccessibleColors.highContrastSecondary,
  );

  static const dark = EasySubwayPalette(
    ink: EasySubwayDarkColors.contentPrimary,
    inkSecondary: EasySubwayDarkColors.contentSecondary,
    inkMuted: EasySubwayDarkColors.contentMuted,
    line: EasySubwayDarkColors.borderSubtle,
    surface: EasySubwayDarkColors.surfaceDefault,
    scaffold: EasySubwayDarkColors.surfaceScaffold,
    accent: EasySubwayDarkColors.interactionPrimary,
    accentPressed: EasySubwayDarkColors.interactionPrimaryPressed,
    onPrimary: EasySubwayDarkColors.interactionOnPrimaryAccent,
    onLine: EasySubwayDarkColors.interactionOnPrimary,
    good: EasySubwayDarkColors.statusSuccessContent,
    warn: EasySubwayDarkColors.statusWarningContent,
    danger: EasySubwayDarkColors.statusDangerContent,
    info: EasySubwayDarkColors.statusInfoContent,
    surfaceSubtle: EasySubwayDarkColors.surfaceSubtle,
    surfaceBrandChrome: EasySubwayDarkColors.surfaceBrandChrome,
    surfaceBrand: EasySubwayDarkColors.surfaceBrand,
    surfaceBrandStrong: EasySubwayDarkColors.surfaceBrandStrong,
    surfaceSignature: EasySubwayDarkColors.surfaceSignature,
    interactionSecondarySurface:
        EasySubwayDarkColors.interactionSecondarySurface,
    interactionSecondaryBorder: EasySubwayDarkColors.interactionSecondaryBorder,
    interactionSecondaryPressedSurface:
        EasySubwayDarkColors.interactionSecondaryPressedSurface,
    interactionSecondaryPressedBorder:
        EasySubwayDarkColors.interactionSecondaryPressedBorder,
    interactionOnSignatureBorder:
        EasySubwayDarkColors.interactionOnSignatureBorder,
    interactionOnBrand: EasySubwayDarkColors.interactionOnBrand,
    focusDefault: EasySubwayDarkColors.focusDefault,
    focusOnSignature: EasySubwayDarkColors.focusOnSignature,
    decorativeDivider: EasySubwayDarkColors.decorativeDivider,
    statusSuccessSurface: EasySubwayDarkColors.statusSuccessSurface,
    statusWarningSurface: EasySubwayDarkColors.statusWarningSurface,
    statusDangerSurface: EasySubwayDarkColors.statusDangerSurface,
    statusInfoSurface: EasySubwayDarkColors.statusInfoSurface,
    mapSelectionAccent: EasySubwayDarkColors.mapSelectionAccent,
    mapRegionAccent: EasySubwayDarkColors.mapRegionAccent,
    cardShadow: EasySubwayDarkColors.cardShadow,
    switchActiveTrack: EasySubwayDarkColors.switchActiveTrack,
    switchInactiveTrack: EasySubwayDarkColors.switchInactiveTrack,
    topBarSurface: EasySubwayDarkColors.topBarSurface,
    topBarForeground: EasySubwayDarkColors.topBarForeground,
    highContrastText: EasySubwayDarkColors.highContrastText,
    highContrastPrimary: EasySubwayDarkColors.highContrastPrimary,
    highContrastSecondary: EasySubwayDarkColors.highContrastSecondary,
  );

  final Color ink;
  final Color inkSecondary;
  final Color inkMuted;
  final Color line;
  final Color surface;
  final Color scaffold;
  final Color accent;
  final Color accentPressed;
  final Color onPrimary;
  final Color onLine;
  final Color good;
  final Color warn;
  final Color danger;
  final Color info;
  final Color surfaceSubtle;
  final Color surfaceBrandChrome;
  final Color surfaceBrand;
  final Color surfaceBrandStrong;
  final Color surfaceSignature;
  final Color interactionSecondarySurface;
  final Color interactionSecondaryBorder;
  final Color interactionSecondaryPressedSurface;
  final Color interactionSecondaryPressedBorder;
  final Color interactionOnSignatureBorder;
  final Color interactionOnBrand;
  final Color focusDefault;
  final Color focusOnSignature;
  final Color decorativeDivider;
  final Color statusSuccessSurface;
  final Color statusWarningSurface;
  final Color statusDangerSurface;
  final Color statusInfoSurface;
  final Color mapSelectionAccent;
  final Color mapRegionAccent;
  final Color cardShadow;
  final Color switchActiveTrack;
  final Color switchInactiveTrack;
  final Color topBarSurface;
  final Color topBarForeground;
  final Color highContrastText;
  final Color highContrastPrimary;
  final Color highContrastSecondary;

  // 라이트 팔레트 시절 이름과의 호환 별칭.
  Color get text => ink;
  Color get contentPrimary => ink;
  Color get contentSecondary => inkSecondary;
  Color get contentMuted => inkMuted;
  Color get secondaryText => inkSecondary;
  Color get mutedText => inkMuted;
  Color get caption => inkMuted;
  Color get iconMuted => inkMuted;
  Color get disclosure => inkMuted;
  Color get listRowText => ink;
  Color get borderSubtle => line;
  Color get arrivalColumnDivider => line;
  Color get surfaceDefault => surface;
  Color get searchFieldSurface => surface;
  Color get surfaceScaffold => scaffold;
  Color get scaffoldSurface => scaffold;
  Color get primary => accent;
  Color get brand => accent;
  Color get brandSignature => accent;
  Color get interactionPrimary => accent;
  Color get interactionPrimaryPressed => accentPressed;
  Color get interactionOnPrimary => onLine;
  Color get brandSignatureMedium => interactionSecondaryBorder;
  Color get brandSignatureSoft => surfaceBrandStrong;
  Color get brandSignatureSurface => surfaceSignature;
  Color get statusSuccessContent => good;
  Color get statusWarningContent => warn;
  Color get statusDangerContent => danger;
  Color get statusDestructive => danger;
  Color get statusInfoContent => info;
  Color get needsInfo => info;
  Color get mint => good;
  Color get mintDark => good;
  Color get mintBorder => good;
  Color get mintSoft => statusSuccessSurface;
  Color get amber => warn;
  Color get amberBorder => warn;
  Color get amberSoft => statusWarningSurface;
  Color get red => danger;
  Color get redSoft => statusDangerSurface;
  Color get searchMatchHighlight => mapRegionAccent;
  Color get noticeBarSurface => statusWarningSurface;
  Color get noticeBarBorder => warn;
  Color get noticeBarText => warn;
  Color get noticeBarAccent => warn;
  Color get nearbyToggleIdleFill => surfaceSubtle;
  Color get nearbyToggleIdleText => inkSecondary;

  static EasySubwayPalette of(BuildContext context) =>
      Theme.of(context).extension<EasySubwayPalette>() ?? light;

  @override
  EasySubwayPalette copyWith({
    Color? ink,
    Color? inkSecondary,
    Color? inkMuted,
    Color? line,
    Color? surface,
    Color? scaffold,
    Color? accent,
    Color? accentPressed,
    Color? onPrimary,
    Color? onLine,
    Color? good,
    Color? warn,
    Color? danger,
    Color? info,
    Color? surfaceSubtle,
    Color? surfaceBrandChrome,
    Color? surfaceBrand,
    Color? surfaceBrandStrong,
    Color? surfaceSignature,
    Color? interactionSecondarySurface,
    Color? interactionSecondaryBorder,
    Color? interactionSecondaryPressedSurface,
    Color? interactionSecondaryPressedBorder,
    Color? interactionOnSignatureBorder,
    Color? interactionOnBrand,
    Color? focusDefault,
    Color? focusOnSignature,
    Color? decorativeDivider,
    Color? statusSuccessSurface,
    Color? statusWarningSurface,
    Color? statusDangerSurface,
    Color? statusInfoSurface,
    Color? mapSelectionAccent,
    Color? mapRegionAccent,
    Color? cardShadow,
    Color? switchActiveTrack,
    Color? switchInactiveTrack,
    Color? topBarSurface,
    Color? topBarForeground,
    Color? highContrastText,
    Color? highContrastPrimary,
    Color? highContrastSecondary,
  }) {
    return EasySubwayPalette(
      ink: ink ?? this.ink,
      inkSecondary: inkSecondary ?? this.inkSecondary,
      inkMuted: inkMuted ?? this.inkMuted,
      line: line ?? this.line,
      surface: surface ?? this.surface,
      scaffold: scaffold ?? this.scaffold,
      accent: accent ?? this.accent,
      accentPressed: accentPressed ?? this.accentPressed,
      onPrimary: onPrimary ?? this.onPrimary,
      onLine: onLine ?? this.onLine,
      good: good ?? this.good,
      warn: warn ?? this.warn,
      danger: danger ?? this.danger,
      info: info ?? this.info,
      surfaceSubtle: surfaceSubtle ?? this.surfaceSubtle,
      surfaceBrandChrome: surfaceBrandChrome ?? this.surfaceBrandChrome,
      surfaceBrand: surfaceBrand ?? this.surfaceBrand,
      surfaceBrandStrong: surfaceBrandStrong ?? this.surfaceBrandStrong,
      surfaceSignature: surfaceSignature ?? this.surfaceSignature,
      interactionSecondarySurface:
          interactionSecondarySurface ?? this.interactionSecondarySurface,
      interactionSecondaryBorder:
          interactionSecondaryBorder ?? this.interactionSecondaryBorder,
      interactionSecondaryPressedSurface:
          interactionSecondaryPressedSurface ??
          this.interactionSecondaryPressedSurface,
      interactionSecondaryPressedBorder:
          interactionSecondaryPressedBorder ??
          this.interactionSecondaryPressedBorder,
      interactionOnSignatureBorder:
          interactionOnSignatureBorder ?? this.interactionOnSignatureBorder,
      interactionOnBrand: interactionOnBrand ?? this.interactionOnBrand,
      focusDefault: focusDefault ?? this.focusDefault,
      focusOnSignature: focusOnSignature ?? this.focusOnSignature,
      decorativeDivider: decorativeDivider ?? this.decorativeDivider,
      statusSuccessSurface: statusSuccessSurface ?? this.statusSuccessSurface,
      statusWarningSurface: statusWarningSurface ?? this.statusWarningSurface,
      statusDangerSurface: statusDangerSurface ?? this.statusDangerSurface,
      statusInfoSurface: statusInfoSurface ?? this.statusInfoSurface,
      mapSelectionAccent: mapSelectionAccent ?? this.mapSelectionAccent,
      mapRegionAccent: mapRegionAccent ?? this.mapRegionAccent,
      cardShadow: cardShadow ?? this.cardShadow,
      switchActiveTrack: switchActiveTrack ?? this.switchActiveTrack,
      switchInactiveTrack: switchInactiveTrack ?? this.switchInactiveTrack,
      topBarSurface: topBarSurface ?? this.topBarSurface,
      topBarForeground: topBarForeground ?? this.topBarForeground,
      highContrastText: highContrastText ?? this.highContrastText,
      highContrastPrimary: highContrastPrimary ?? this.highContrastPrimary,
      highContrastSecondary:
          highContrastSecondary ?? this.highContrastSecondary,
    );
  }

  @override
  EasySubwayPalette lerp(EasySubwayPalette? other, double t) {
    if (other == null) {
      return this;
    }
    Color c(Color a, Color b) => Color.lerp(a, b, t)!;
    return EasySubwayPalette(
      ink: c(ink, other.ink),
      inkSecondary: c(inkSecondary, other.inkSecondary),
      inkMuted: c(inkMuted, other.inkMuted),
      line: c(line, other.line),
      surface: c(surface, other.surface),
      scaffold: c(scaffold, other.scaffold),
      accent: c(accent, other.accent),
      accentPressed: c(accentPressed, other.accentPressed),
      onPrimary: c(onPrimary, other.onPrimary),
      onLine: c(onLine, other.onLine),
      good: c(good, other.good),
      warn: c(warn, other.warn),
      danger: c(danger, other.danger),
      info: c(info, other.info),
      surfaceSubtle: c(surfaceSubtle, other.surfaceSubtle),
      surfaceBrandChrome: c(surfaceBrandChrome, other.surfaceBrandChrome),
      surfaceBrand: c(surfaceBrand, other.surfaceBrand),
      surfaceBrandStrong: c(surfaceBrandStrong, other.surfaceBrandStrong),
      surfaceSignature: c(surfaceSignature, other.surfaceSignature),
      interactionSecondarySurface: c(
        interactionSecondarySurface,
        other.interactionSecondarySurface,
      ),
      interactionSecondaryBorder: c(
        interactionSecondaryBorder,
        other.interactionSecondaryBorder,
      ),
      interactionSecondaryPressedSurface: c(
        interactionSecondaryPressedSurface,
        other.interactionSecondaryPressedSurface,
      ),
      interactionSecondaryPressedBorder: c(
        interactionSecondaryPressedBorder,
        other.interactionSecondaryPressedBorder,
      ),
      interactionOnSignatureBorder: c(
        interactionOnSignatureBorder,
        other.interactionOnSignatureBorder,
      ),
      interactionOnBrand: c(interactionOnBrand, other.interactionOnBrand),
      focusDefault: c(focusDefault, other.focusDefault),
      focusOnSignature: c(focusOnSignature, other.focusOnSignature),
      decorativeDivider: c(decorativeDivider, other.decorativeDivider),
      statusSuccessSurface: c(statusSuccessSurface, other.statusSuccessSurface),
      statusWarningSurface: c(statusWarningSurface, other.statusWarningSurface),
      statusDangerSurface: c(statusDangerSurface, other.statusDangerSurface),
      statusInfoSurface: c(statusInfoSurface, other.statusInfoSurface),
      mapSelectionAccent: c(mapSelectionAccent, other.mapSelectionAccent),
      mapRegionAccent: c(mapRegionAccent, other.mapRegionAccent),
      cardShadow: c(cardShadow, other.cardShadow),
      switchActiveTrack: c(switchActiveTrack, other.switchActiveTrack),
      switchInactiveTrack: c(switchInactiveTrack, other.switchInactiveTrack),
      topBarSurface: c(topBarSurface, other.topBarSurface),
      topBarForeground: c(topBarForeground, other.topBarForeground),
      highContrastText: c(highContrastText, other.highContrastText),
      highContrastPrimary: c(highContrastPrimary, other.highContrastPrimary),
      highContrastSecondary: c(
        highContrastSecondary,
        other.highContrastSecondary,
      ),
    );
  }
}

class EasySubwayTouchTarget {
  const EasySubwayTouchTarget._();

  static const iconOnly = 48.0;
  static const general = 56.0;
  static const primary = 60.0;
}

/// 홈 노선도·역 검색 상단바 콘텐츠 높이(SafeArea/상태바 제외).
///
/// 두 화면은 왼쪽 아이콘(메뉴/뒤로)만 다르고 패딩·검색 필드·지역·구분선
/// 계약을 공유한다. 이 상수를 바꾸면 양쪽을 함께 갱신한다.
const easySubwayTopBarContentHeight = 60.0;

/// 네비/상단바 하단 구분선 색. 인디고 상단바(#5C6BC0)와 조화되는 톤온톤 엣지.
const easySubwayHeaderDividerColor = EasySubwayColorPrimitives.brand800;

/// 상단바·시트와 본문을 나누는 1px 구분선.
///
/// 선 톤은 전 화면이 [easySubwayHeaderDividerColor]를 쓴다. 짧은
/// 드롭은 노선도·좌측 메뉴만 [EasySubwayHeaderDivider.mapChrome]으로 켠다.
/// 그림자는 이 공용 위젯에만 두고 화면 파일에 직접 쓰지 않는다(#1933).
class EasySubwayHeaderDivider extends SizedBox {
  const EasySubwayHeaderDivider({super.key})
    : super(
        height: 1,
        width: double.infinity,
        child: const DecoratedBox(
          decoration: BoxDecoration(color: easySubwayHeaderDividerColor),
        ),
      );

  /// 노선도 상단바·좌측 메뉴 헤더용. 동일 선 톤 + 짧은 드롭.
  ///
  /// 그림자 톤은 참조 앱 스크린의 흰 지도 위 페이드
  /// (#CD→#E2→#EE→#F8→투명, ~5px)를 검정 반투명으로 그대로 환산했다.
  /// BoxShadow 근사 대신 짧은 페이드 드롭으로 길이와 색을 맞춘다.
  const EasySubwayHeaderDivider.mapChrome({super.key})
    : super(
        height: 1,
        width: double.infinity,
        child: const _EasySubwayMapChromeHeaderDivider(),
      );
}

/// 참조 앱 톤 환산: 흰 배경 기준 205/226/238/248 → alpha 0x32/0x1D/0x11/0x07.
///
/// Material gradient decoration은 design_guard 하드 밴(#1915)이라
/// [CustomPaint] + `dart:ui` 셰이더로만 그린다.
const easySubwayMapChromeHeaderDropColors = <Color>[
  Color(0x32000000),
  Color(0x1D000000),
  Color(0x11000000),
  Color(0x07000000),
  Color(0x00000000),
];

/// 단방향 페이드 셰이더. Material 그라데이션 위젯은 design_guard 하드 밴이라
/// [CustomPaint]·[ShaderMask]가 `dart:ui` 셰이더만 이 공용 함수로 만든다.
Shader easySubwayLinearFadeShader({
  required Offset from,
  required Offset to,
  required List<Color> colors,
  List<double>? stops,
}) => ui.Gradient.linear(from, to, colors, stops);

/// [EasySubwayHeaderDivider.mapChrome] 본체. 1px 톤온톤 선 + 아래로 부드럽게 퍼지는 소프트 섀도우.
class _EasySubwayMapChromeHeaderDivider extends StatelessWidget {
  const _EasySubwayMapChromeHeaderDivider();

  @override
  Widget build(BuildContext context) {
    // 참조 앱 기준 실측치: 단정하고 은은한 소프트 마이크로 드롭 섀도우 (logical 3.5dp)
    const dropHeight = 3.5;
    return const Stack(
      clipBehavior: Clip.none,
      children: [
        ColoredBox(
          color: easySubwayHeaderDividerColor,
          child: SizedBox.expand(),
        ),
        Positioned(
          left: 0,
          right: 0,
          top: 1,
          height: dropHeight,
          child: IgnorePointer(
            child: CustomPaint(
              painter: _MapChromeHeaderDropPainter(),
              child: SizedBox(height: dropHeight, width: double.infinity),
            ),
          ),
        ),
      ],
    );
  }
}

class _MapChromeHeaderDropPainter extends CustomPainter {
  const _MapChromeHeaderDropPainter();

  @override
  void paint(Canvas canvas, Size size) {
    if (size.isEmpty) {
      return;
    }
    final paint = Paint()
      ..shader = easySubwayLinearFadeShader(
        from: Offset.zero,
        to: Offset(0, size.height),
        colors: easySubwayMapChromeHeaderDropColors,
        stops: const <double>[0, 0.25, 0.5, 0.75, 1],
      );
    canvas.drawRect(Offset.zero & size, paint);
  }

  @override
  bool shouldRepaint(covariant _MapChromeHeaderDropPainter oldDelegate) =>
      false;
}

EdgeInsets easySubwayBottomActionInsets(
  BuildContext context, {
  double horizontal = 20,
  double top = 8,
  double bottom = 32,
}) {
  final viewPadding = MediaQuery.viewPaddingOf(context);
  final viewInsets = MediaQuery.viewInsetsOf(context);
  final left = viewPadding.left > horizontal ? viewPadding.left : horizontal;
  final right = viewPadding.right > horizontal ? viewPadding.right : horizontal;
  final bottomInset = viewInsets.bottom > viewPadding.bottom
      ? viewInsets.bottom
      : viewPadding.bottom;
  return EdgeInsets.fromLTRB(left, top, right, bottom + bottomInset);
}

class AccessibleShortcutButton extends StatelessWidget {
  const AccessibleShortcutButton({
    required this.onPressed,
    required this.icon,
    required this.label,
    super.key,
  });

  final VoidCallback onPressed;
  final Widget icon;
  final String label;

  @override
  Widget build(BuildContext context) {
    final colorScheme = Theme.of(context).colorScheme;
    return OutlinedButton.icon(
      onPressed: onPressed,
      style: OutlinedButton.styleFrom(
        alignment: Alignment.center,
        backgroundColor: EasySubwayAccessibleColors.surface,
        foregroundColor: EasySubwayAccessibleColors.primary,
        minimumSize: const Size.fromHeight(EasySubwayTouchTarget.general),
        side: BorderSide(color: colorScheme.outlineVariant),
        textStyle: Theme.of(
          context,
        ).textTheme.labelLarge?.copyWith(fontSize: 16),
        padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 8),
      ),
      icon: IconTheme.merge(data: const IconThemeData(size: 22), child: icon),
      label: Text(label, textAlign: TextAlign.center),
    );
  }
}

class AccessibleStateCard extends StatelessWidget {
  const AccessibleStateCard({
    this.icon,
    this.svgIconName,
    required this.title,
    required this.subtitle,
    this.actions = const [],
    super.key,
  }) : assert(icon != null || svgIconName != null);

  final IconData? icon;
  final String? svgIconName;
  final String title;
  final String subtitle;
  final List<Widget> actions;

  @override
  Widget build(BuildContext context) {
    final colorScheme = Theme.of(context).colorScheme;
    final leading = svgIconName != null
        ? AppSvgIcon.tabler(svgIconName!, color: colorScheme.primary, size: 28)
        : Icon(icon, color: colorScheme.primary, size: 28);
    return Semantics(
      container: true,
      liveRegion: true,
      label: '$title, $subtitle',
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          ExcludeSemantics(
            child: Row(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                leading,
                const SizedBox(width: 14),
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(
                        title,
                        style: Theme.of(context).textTheme.titleMedium
                            ?.copyWith(
                              fontWeight: EasySubwayFontWeight.emphasis,
                              height: 1.25,
                            ),
                      ),
                      const SizedBox(height: 4),
                      Text(
                        subtitle,
                        style: Theme.of(
                          context,
                        ).textTheme.bodyMedium?.copyWith(height: 1.35),
                      ),
                    ],
                  ),
                ),
              ],
            ),
          ),
          if (actions.isNotEmpty) ...[const SizedBox(height: 12), ...actions],
        ],
      ),
    );
  }
}
