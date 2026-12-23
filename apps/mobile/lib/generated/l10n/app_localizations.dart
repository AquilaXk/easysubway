// GENERATED CODE - DO NOT MODIFY BY HAND
import 'dart:async';

import 'package:flutter/foundation.dart';
import 'package:flutter/widgets.dart';
import 'package:flutter_localizations/flutter_localizations.dart';
import 'package:intl/intl.dart' as intl;

import 'app_localizations_en.dart';
import 'app_localizations_ja.dart';
import 'app_localizations_ko.dart';
import 'app_localizations_zh.dart';

// ignore_for_file: type=lint

/// Callers can lookup localized strings with an instance of AppLocalizations
/// returned by `AppLocalizations.of(context)`.
///
/// Applications need to include `AppLocalizations.delegate()` in their app's
/// `localizationDelegates` list, and the locales they support in the app's
/// `supportedLocales` list. For example:
///
/// ```dart
/// import 'l10n/app_localizations.dart';
///
/// return MaterialApp(
///   localizationsDelegates: AppLocalizations.localizationsDelegates,
///   supportedLocales: AppLocalizations.supportedLocales,
///   home: MyApplicationHome(),
/// );
/// ```
///
/// ## Update pubspec.yaml
///
/// Please make sure to update your pubspec.yaml to include the following
/// packages:
///
/// ```yaml
/// dependencies:
///   # Internationalization support.
///   flutter_localizations:
///     sdk: flutter
///   intl: any # Use the pinned version from flutter_localizations
///
///   # Rest of dependencies
/// ```
///
/// ## iOS Applications
///
/// iOS applications define key application metadata, including supported
/// locales, in an Info.plist file that is built into the application bundle.
/// To configure the locales supported by your app, you’ll need to edit this
/// file.
///
/// First, open your project’s ios/Runner.xcworkspace Xcode workspace file.
/// Then, in the Project Navigator, open the Info.plist file under the Runner
/// project’s Runner folder.
///
/// Next, select the Information Property List item, select Add Item from the
/// Editor menu, then select Localizations from the pop-up menu.
///
/// Select and expand the newly-created Localizations item then, for each
/// locale your application supports, add a new item and select the locale
/// you wish to add from the pop-up menu in the Value field. This list should
/// be consistent with the languages listed in the AppLocalizations.supportedLocales
/// property.
abstract class AppLocalizations {
  AppLocalizations(String locale)
    : localeName = intl.Intl.canonicalizedLocale(locale.toString());

  final String localeName;

  static AppLocalizations of(BuildContext context) {
    return Localizations.of<AppLocalizations>(context, AppLocalizations)!;
  }

  static const LocalizationsDelegate<AppLocalizations> delegate =
      _AppLocalizationsDelegate();

  /// A list of this localizations delegate along with the default localizations
  /// delegates.
  ///
  /// Returns a list of localizations delegates containing this delegate along with
  /// GlobalMaterialLocalizations.delegate, GlobalCupertinoLocalizations.delegate,
  /// and GlobalWidgetsLocalizations.delegate.
  ///
  /// Additional delegates can be added by appending to this list in
  /// MaterialApp. This list does not have to be used at all if a custom list
  /// of delegates is preferred or required.
  static const List<LocalizationsDelegate<dynamic>> localizationsDelegates =
      <LocalizationsDelegate<dynamic>>[
        delegate,
        GlobalMaterialLocalizations.delegate,
        GlobalCupertinoLocalizations.delegate,
        GlobalWidgetsLocalizations.delegate,
      ];

  /// A list of this localizations delegate's supported locales.
  static const List<Locale> supportedLocales = <Locale>[
    Locale('en'),
    Locale('ja'),
    Locale('ko'),
    Locale('zh'),
  ];

  /// Application display name shown in the app bar and task switcher.
  ///
  /// In ko, this message translates to:
  /// **'쉬운 지하철'**
  String get appTitle;

  /// No description provided for @commonBack.
  ///
  /// In ko, this message translates to:
  /// **'뒤로'**
  String get commonBack;

  /// No description provided for @commonClose.
  ///
  /// In ko, this message translates to:
  /// **'닫기'**
  String get commonClose;

  /// No description provided for @commonCancel.
  ///
  /// In ko, this message translates to:
  /// **'취소'**
  String get commonCancel;

  /// No description provided for @commonRetry.
  ///
  /// In ko, this message translates to:
  /// **'다시 시도'**
  String get commonRetry;

  /// No description provided for @commonRefresh.
  ///
  /// In ko, this message translates to:
  /// **'새로고침'**
  String get commonRefresh;

  /// No description provided for @settingsTitle.
  ///
  /// In ko, this message translates to:
  /// **'설정'**
  String get settingsTitle;

  /// No description provided for @settingsSectionJourney.
  ///
  /// In ko, this message translates to:
  /// **'길찾기 설정'**
  String get settingsSectionJourney;

  /// No description provided for @settingsSectionReading.
  ///
  /// In ko, this message translates to:
  /// **'화면 및 접근성'**
  String get settingsSectionReading;

  /// No description provided for @settingsSectionApp.
  ///
  /// In ko, this message translates to:
  /// **'앱 설정'**
  String get settingsSectionApp;

  /// No description provided for @settingsSectionNotification.
  ///
  /// In ko, this message translates to:
  /// **'알림'**
  String get settingsSectionNotification;

  /// No description provided for @settingsSectionActivity.
  ///
  /// In ko, this message translates to:
  /// **'내 활동'**
  String get settingsSectionActivity;

  /// No description provided for @settingsSectionHelp.
  ///
  /// In ko, this message translates to:
  /// **'서비스 정보 및 도움말'**
  String get settingsSectionHelp;

  /// No description provided for @settingsSimpleView.
  ///
  /// In ko, this message translates to:
  /// **'간편 보기'**
  String get settingsSimpleView;

  /// No description provided for @settingsHighContrast.
  ///
  /// In ko, this message translates to:
  /// **'고대비'**
  String get settingsHighContrast;

  /// No description provided for @settingsExcludedLines.
  ///
  /// In ko, this message translates to:
  /// **'길찾기 제외 노선'**
  String get settingsExcludedLines;

  /// No description provided for @settingsTransferWalkTime.
  ///
  /// In ko, this message translates to:
  /// **'환승 도보 시간'**
  String get settingsTransferWalkTime;

  /// No description provided for @settingsNotificationSettings.
  ///
  /// In ko, this message translates to:
  /// **'알림 설정'**
  String get settingsNotificationSettings;

  /// No description provided for @settingsMyReports.
  ///
  /// In ko, this message translates to:
  /// **'내 제보'**
  String get settingsMyReports;

  /// No description provided for @settingsServiceInfo.
  ///
  /// In ko, this message translates to:
  /// **'서비스 정보'**
  String get settingsServiceInfo;

  /// No description provided for @settingsHelp.
  ///
  /// In ko, this message translates to:
  /// **'도움말'**
  String get settingsHelp;

  /// No description provided for @settingsInquiry.
  ///
  /// In ko, this message translates to:
  /// **'문의하기'**
  String get settingsInquiry;

  /// No description provided for @settingsLanguage.
  ///
  /// In ko, this message translates to:
  /// **'언어'**
  String get settingsLanguage;

  /// No description provided for @settingsSaveFailed.
  ///
  /// In ko, this message translates to:
  /// **'설정을 저장하지 못했어요. 이전 값으로 되돌렸어요.'**
  String get settingsSaveFailed;

  /// No description provided for @settingsOn.
  ///
  /// In ko, this message translates to:
  /// **'켜짐'**
  String get settingsOn;

  /// No description provided for @settingsOff.
  ///
  /// In ko, this message translates to:
  /// **'꺼짐'**
  String get settingsOff;

  /// No description provided for @settingsTurnOn.
  ///
  /// In ko, this message translates to:
  /// **'켜기'**
  String get settingsTurnOn;

  /// No description provided for @settingsTurnOff.
  ///
  /// In ko, this message translates to:
  /// **'끄기'**
  String get settingsTurnOff;

  /// No description provided for @settingsToggleSemantics.
  ///
  /// In ko, this message translates to:
  /// **'{title}, {value}, 두 번 탭해 {action}'**
  String settingsToggleSemantics(String title, String value, String action);

  /// No description provided for @mobilityCondition.
  ///
  /// In ko, this message translates to:
  /// **'이동 조건'**
  String get mobilityCondition;

  /// No description provided for @mobilityWalkingSpeed.
  ///
  /// In ko, this message translates to:
  /// **'걷는 속도'**
  String get mobilityWalkingSpeed;

  /// No description provided for @mobilityPaceSlow.
  ///
  /// In ko, this message translates to:
  /// **'느린 걸음'**
  String get mobilityPaceSlow;

  /// No description provided for @mobilityPaceStandard.
  ///
  /// In ko, this message translates to:
  /// **'보통 걸음'**
  String get mobilityPaceStandard;

  /// No description provided for @mobilityPaceFast.
  ///
  /// In ko, this message translates to:
  /// **'빠른 걸음'**
  String get mobilityPaceFast;

  /// No description provided for @mobilityConvenience.
  ///
  /// In ko, this message translates to:
  /// **'이동 편의'**
  String get mobilityConvenience;

  /// No description provided for @mobilityFacilityStandard.
  ///
  /// In ko, this message translates to:
  /// **'일반'**
  String get mobilityFacilityStandard;

  /// No description provided for @mobilityFacilityStandardDetail.
  ///
  /// In ko, this message translates to:
  /// **'계단 포함'**
  String get mobilityFacilityStandardDetail;

  /// No description provided for @mobilityFacilityNoStairs.
  ///
  /// In ko, this message translates to:
  /// **'계단 없이'**
  String get mobilityFacilityNoStairs;

  /// No description provided for @mobilityFacilityNoStairsDetail.
  ///
  /// In ko, this message translates to:
  /// **'에스컬레이터·승강기'**
  String get mobilityFacilityNoStairsDetail;

  /// No description provided for @mobilityFacilityStepFree.
  ///
  /// In ko, this message translates to:
  /// **'휠체어·유모차'**
  String get mobilityFacilityStepFree;

  /// No description provided for @mobilityFacilityStepFreeDetail.
  ///
  /// In ko, this message translates to:
  /// **'승강기 전용'**
  String get mobilityFacilityStepFreeDetail;

  /// No description provided for @mobilityPresetSlowShort.
  ///
  /// In ko, this message translates to:
  /// **'천천히'**
  String get mobilityPresetSlowShort;

  /// No description provided for @mobilityPresetStandard.
  ///
  /// In ko, this message translates to:
  /// **'보통 걸음'**
  String get mobilityPresetStandard;

  /// No description provided for @mobilityPresetSlow.
  ///
  /// In ko, this message translates to:
  /// **'천천히'**
  String get mobilityPresetSlow;

  /// No description provided for @mobilityPresetNoStairs.
  ///
  /// In ko, this message translates to:
  /// **'계단 없이'**
  String get mobilityPresetNoStairs;

  /// No description provided for @mobilityPresetStepFree.
  ///
  /// In ko, this message translates to:
  /// **'휠체어 이용'**
  String get mobilityPresetStepFree;

  /// No description provided for @mobilityPresetStandardDescription.
  ///
  /// In ko, this message translates to:
  /// **'일반적인 걸음 속도'**
  String get mobilityPresetStandardDescription;

  /// No description provided for @mobilityPresetSlowDescription.
  ///
  /// In ko, this message translates to:
  /// **'여유 있는 걸음 속도'**
  String get mobilityPresetSlowDescription;

  /// No description provided for @mobilityPresetNoStairsDescription.
  ///
  /// In ko, this message translates to:
  /// **'에스컬레이터·엘리베이터 우선'**
  String get mobilityPresetNoStairsDescription;

  /// No description provided for @mobilityPresetStepFreeDescription.
  ///
  /// In ko, this message translates to:
  /// **'엘리베이터 전용 경로\n유모차 동반 가능'**
  String get mobilityPresetStepFreeDescription;

  /// No description provided for @languageScreenTitle.
  ///
  /// In ko, this message translates to:
  /// **'언어'**
  String get languageScreenTitle;

  /// No description provided for @languageFollowSystem.
  ///
  /// In ko, this message translates to:
  /// **'시스템 언어 따르기'**
  String get languageFollowSystem;

  /// No description provided for @languageFollowSystemDescription.
  ///
  /// In ko, this message translates to:
  /// **'기기 언어가 지원 언어면 그 언어로, 아니면 한국어로 표시해요.'**
  String get languageFollowSystemDescription;

  /// No description provided for @languageCurrentResolved.
  ///
  /// In ko, this message translates to:
  /// **'현재 표시 언어: {language}'**
  String languageCurrentResolved(String language);

  /// No description provided for @languageNativeKorean.
  ///
  /// In ko, this message translates to:
  /// **'한국어'**
  String get languageNativeKorean;

  /// No description provided for @languageNativeEnglish.
  ///
  /// In ko, this message translates to:
  /// **'English'**
  String get languageNativeEnglish;

  /// No description provided for @languageNativeJapanese.
  ///
  /// In ko, this message translates to:
  /// **'日本語'**
  String get languageNativeJapanese;

  /// No description provided for @languageNativeChineseSimplified.
  ///
  /// In ko, this message translates to:
  /// **'中文 (简体)'**
  String get languageNativeChineseSimplified;

  /// No description provided for @languageOptionSemantics.
  ///
  /// In ko, this message translates to:
  /// **'{language} 선택'**
  String languageOptionSemantics(String language);

  /// No description provided for @languageOptionSelectedSemantics.
  ///
  /// In ko, this message translates to:
  /// **'{language} 선택됨'**
  String languageOptionSelectedSemantics(String language);

  /// No description provided for @languageSaveFailed.
  ///
  /// In ko, this message translates to:
  /// **'언어 설정을 저장하지 못했어요. 이전 언어로 되돌렸어요.'**
  String get languageSaveFailed;

  /// No description provided for @languageSummaryFollowSystem.
  ///
  /// In ko, this message translates to:
  /// **'시스템 언어 따르기 ({language})'**
  String languageSummaryFollowSystem(String language);

  /// No description provided for @homeAutoRouteAnnouncement.
  ///
  /// In ko, this message translates to:
  /// **'출발과 도착이 정해져 경로 결과를 표시합니다.'**
  String get homeAutoRouteAnnouncement;

  /// {preset} 조건으로 변경했습니다
  ///
  /// In ko, this message translates to:
  /// **'{preset} 조건으로 변경했습니다'**
  String homeMobilityChanged(String preset);

  /// No description provided for @homeMobilitySaveFailed.
  ///
  /// In ko, this message translates to:
  /// **'이동 조건을 저장하지 못했어요. 이전 조건으로 되돌렸어요.'**
  String get homeMobilitySaveFailed;

  /// No description provided for @homeStationLookupFailed.
  ///
  /// In ko, this message translates to:
  /// **'역 정보를 불러오지 못했어요.'**
  String get homeStationLookupFailed;

  /// No description provided for @networkMapServiceNotice.
  ///
  /// In ko, this message translates to:
  /// **'운행 공지'**
  String get networkMapServiceNotice;

  /// No description provided for @networkMapNotifications.
  ///
  /// In ko, this message translates to:
  /// **'알림'**
  String get networkMapNotifications;

  /// No description provided for @networkMapCloseMenu.
  ///
  /// In ko, this message translates to:
  /// **'메뉴 닫기'**
  String get networkMapCloseMenu;

  /// No description provided for @networkMapRegionUnavailable.
  ///
  /// In ko, this message translates to:
  /// **'이 지역은 아직 노선도를 제공하지 않아요.'**
  String get networkMapRegionUnavailable;

  /// No description provided for @networkMapLoadFailedTitle.
  ///
  /// In ko, this message translates to:
  /// **'노선도를 불러오지 못했어요'**
  String get networkMapLoadFailedTitle;

  /// No description provided for @networkMapLoadFailedSubtitle.
  ///
  /// In ko, this message translates to:
  /// **'네트워크 상태를 확인한 뒤 다시 시도하거나 역명으로 검색해 주세요.'**
  String get networkMapLoadFailedSubtitle;

  /// No description provided for @networkMapMenuSearch.
  ///
  /// In ko, this message translates to:
  /// **'역 검색'**
  String get networkMapMenuSearch;

  /// No description provided for @networkMapMenuTrainSearch.
  ///
  /// In ko, this message translates to:
  /// **'기차 조회'**
  String get networkMapMenuTrainSearch;

  /// No description provided for @networkMapMenuFavorites.
  ///
  /// In ko, this message translates to:
  /// **'즐겨찾기'**
  String get networkMapMenuFavorites;

  /// No description provided for @networkMapMenuNotices.
  ///
  /// In ko, this message translates to:
  /// **'공지사항'**
  String get networkMapMenuNotices;

  /// No description provided for @networkMapMenuTooltip.
  ///
  /// In ko, this message translates to:
  /// **'메뉴'**
  String get networkMapMenuTooltip;

  /// 지역: {region}, 지역 변경
  ///
  /// In ko, this message translates to:
  /// **'지역: {region}, 지역 변경'**
  String networkMapSearchRegionSemantics(String region);

  /// 지역: {region}
  ///
  /// In ko, this message translates to:
  /// **'지역: {region}'**
  String networkMapSearchRegionOnly(String region);

  /// No description provided for @networkMapCurrentLocationSemantics.
  ///
  /// In ko, this message translates to:
  /// **'현재 위치에서 가장 가까운 역 찾기'**
  String get networkMapCurrentLocationSemantics;

  /// No description provided for @networkMapRouteSwapTooltip.
  ///
  /// In ko, this message translates to:
  /// **'출발역, 도착역 전환'**
  String get networkMapRouteSwapTooltip;

  /// No description provided for @networkMapRouteAddWaypointTooltip.
  ///
  /// In ko, this message translates to:
  /// **'경유역 칸 추가'**
  String get networkMapRouteAddWaypointTooltip;

  /// No description provided for @networkMapRouteSlotOrigin.
  ///
  /// In ko, this message translates to:
  /// **'출발'**
  String get networkMapRouteSlotOrigin;

  /// No description provided for @networkMapRouteSlotWaypoint.
  ///
  /// In ko, this message translates to:
  /// **'경유'**
  String get networkMapRouteSlotWaypoint;

  /// No description provided for @networkMapRouteSlotDestination.
  ///
  /// In ko, this message translates to:
  /// **'도착'**
  String get networkMapRouteSlotDestination;

  /// {label} 지우기
  ///
  /// In ko, this message translates to:
  /// **'{label} 지우기'**
  String networkMapRouteSlotClear(String label);

  /// {label} 칸 닫기
  ///
  /// In ko, this message translates to:
  /// **'{label} 칸 닫기'**
  String networkMapRouteSlotClose(String label);

  /// {label}으로 이동
  ///
  /// In ko, this message translates to:
  /// **'{label}으로 이동'**
  String networkMapRouteMoveTo(String label);

  /// No description provided for @regionMenuCloseBarrier.
  ///
  /// In ko, this message translates to:
  /// **'지역 메뉴 닫기'**
  String get regionMenuCloseBarrier;

  /// No description provided for @networkMapPopoverRealtime.
  ///
  /// In ko, this message translates to:
  /// **'실시간'**
  String get networkMapPopoverRealtime;

  /// No description provided for @networkMapPopoverTimetable.
  ///
  /// In ko, this message translates to:
  /// **'전체 시간표'**
  String get networkMapPopoverTimetable;

  /// No description provided for @networkMapPopoverDetail.
  ///
  /// In ko, this message translates to:
  /// **'상세'**
  String get networkMapPopoverDetail;

  /// {name} 메뉴
  ///
  /// In ko, this message translates to:
  /// **'{name} 메뉴'**
  String networkMapStationMenuSemantics(String name);

  /// No description provided for @searchHint.
  ///
  /// In ko, this message translates to:
  /// **'역명 검색'**
  String get searchHint;

  /// No description provided for @searchSlotOrigin.
  ///
  /// In ko, this message translates to:
  /// **'출발역'**
  String get searchSlotOrigin;

  /// No description provided for @searchSlotDestination.
  ///
  /// In ko, this message translates to:
  /// **'도착역'**
  String get searchSlotDestination;

  /// No description provided for @searchSlotWaypoint.
  ///
  /// In ko, this message translates to:
  /// **'경유역'**
  String get searchSlotWaypoint;

  /// No description provided for @searchSlotAny.
  ///
  /// In ko, this message translates to:
  /// **'출발/도착/경유역'**
  String get searchSlotAny;

  /// No description provided for @searchRecentClearFailed.
  ///
  /// In ko, this message translates to:
  /// **'최근 검색을 지우지 못했어요.'**
  String get searchRecentClearFailed;

  /// No description provided for @searchRouteUnavailable.
  ///
  /// In ko, this message translates to:
  /// **'경로를 다시 찾을 수 없어요.'**
  String get searchRouteUnavailable;

  /// No description provided for @searchRecentClearTitle.
  ///
  /// In ko, this message translates to:
  /// **'최근 검색 모두 지우기'**
  String get searchRecentClearTitle;

  /// No description provided for @searchRecentClearMessage.
  ///
  /// In ko, this message translates to:
  /// **'이 지역의 최근 검색·경로 기록을 모두 지울까요?'**
  String get searchRecentClearMessage;

  /// No description provided for @searchRecentClearConfirm.
  ///
  /// In ko, this message translates to:
  /// **'지우기'**
  String get searchRecentClearConfirm;

  /// No description provided for @recentSearchTitle.
  ///
  /// In ko, this message translates to:
  /// **'최근 검색'**
  String get recentSearchTitle;

  /// No description provided for @recentSearchClearAll.
  ///
  /// In ko, this message translates to:
  /// **'모두 지우기'**
  String get recentSearchClearAll;

  /// No description provided for @recentSearchEmpty.
  ///
  /// In ko, this message translates to:
  /// **'최근 검색 내역이 없습니다.'**
  String get recentSearchEmpty;

  /// 즐겨찾기 역, {name} 선택
  ///
  /// In ko, this message translates to:
  /// **'즐겨찾기 역, {name} 선택'**
  String recentSearchFavoriteSelect(String name);

  /// 즐겨찾기 역, {name}, {lines} 선택
  ///
  /// In ko, this message translates to:
  /// **'즐겨찾기 역, {name}, {lines} 선택'**
  String recentSearchFavoriteSelectWithLines(String name, String lines);

  /// {query} 최근 검색 삭제
  ///
  /// In ko, this message translates to:
  /// **'{query} 최근 검색 삭제'**
  String recentSearchRemoveStation(String query);

  /// {route} 최근 경로 삭제
  ///
  /// In ko, this message translates to:
  /// **'{route} 최근 경로 삭제'**
  String recentSearchRemoveRoute(String route);

  /// 최근 경로 {route} 다시 찾기
  ///
  /// In ko, this message translates to:
  /// **'최근 경로 {route} 다시 찾기'**
  String recentSearchRouteSemantics(String route);

  /// 최근 검색어 {query} 검색
  ///
  /// In ko, this message translates to:
  /// **'최근 검색어 {query} 검색'**
  String recentSearchStationSemantics(String query);

  /// 최근 검색어 {query}, {lines} 검색
  ///
  /// In ko, this message translates to:
  /// **'최근 검색어 {query}, {lines} 검색'**
  String recentSearchStationLinesSemantics(String query, String lines);

  /// {label}, {date} 검색
  ///
  /// In ko, this message translates to:
  /// **'{label}, {date} 검색'**
  String recentSearchSearchedOn(String label, String date);

  /// No description provided for @searchSearching.
  ///
  /// In ko, this message translates to:
  /// **'역 검색 중'**
  String get searchSearching;

  /// 검색 결과 {count}개
  ///
  /// In ko, this message translates to:
  /// **'검색 결과 {count}개'**
  String searchResultCount(int count);

  /// {name}, 선택
  ///
  /// In ko, this message translates to:
  /// **'{name}, 선택'**
  String searchResultSelect(String name);

  /// {name}, {line}, 선택
  ///
  /// In ko, this message translates to:
  /// **'{name}, {line}, 선택'**
  String searchResultSelectWithLine(String name, String line);

  /// No description provided for @stationSuffix.
  ///
  /// In ko, this message translates to:
  /// **'역'**
  String get stationSuffix;

  /// No description provided for @searchNoResults.
  ///
  /// In ko, this message translates to:
  /// **'검색 결과가 없습니다.'**
  String get searchNoResults;

  /// No description provided for @searchNearbyEmpty.
  ///
  /// In ko, this message translates to:
  /// **'주변 역을 찾지 못했어요.'**
  String get searchNearbyEmpty;

  /// No description provided for @searchLocationUnavailable.
  ///
  /// In ko, this message translates to:
  /// **'현재 위치를 사용할 수 없어요.'**
  String get searchLocationUnavailable;

  /// No description provided for @searchLocationCheckFailed.
  ///
  /// In ko, this message translates to:
  /// **'현재 위치를 확인하지 못했어요.'**
  String get searchLocationCheckFailed;

  /// No description provided for @searchStationLoadFailed.
  ///
  /// In ko, this message translates to:
  /// **'역 정보를 불러오지 못했어요.'**
  String get searchStationLoadFailed;

  /// No description provided for @networkMapPopoverDetailSemantics.
  ///
  /// In ko, this message translates to:
  /// **'상세 보기'**
  String get networkMapPopoverDetailSemantics;

  /// No description provided for @searchForSlot.
  ///
  /// In ko, this message translates to:
  /// **'{slot} 검색'**
  String searchForSlot(String slot);

  /// No description provided for @networkMapDraftPinSuffix.
  ///
  /// In ko, this message translates to:
  /// **'{role} 지정됨'**
  String networkMapDraftPinSuffix(String role);

  /// No description provided for @networkMapRoleClearLabel.
  ///
  /// In ko, this message translates to:
  /// **'{role} 해제'**
  String networkMapRoleClearLabel(String role);

  /// No description provided for @networkMapRoleSetOriginVerb.
  ///
  /// In ko, this message translates to:
  /// **'출발역으로 설정'**
  String get networkMapRoleSetOriginVerb;

  /// No description provided for @networkMapRoleSetWaypointVerb.
  ///
  /// In ko, this message translates to:
  /// **'경유지로 추가'**
  String get networkMapRoleSetWaypointVerb;

  /// No description provided for @networkMapRoleSetDestinationVerb.
  ///
  /// In ko, this message translates to:
  /// **'도착역으로 설정'**
  String get networkMapRoleSetDestinationVerb;

  /// No description provided for @networkMapRoleClearOriginVerb.
  ///
  /// In ko, this message translates to:
  /// **'출발역 해제'**
  String get networkMapRoleClearOriginVerb;

  /// No description provided for @networkMapRoleClearWaypointVerb.
  ///
  /// In ko, this message translates to:
  /// **'경유지 해제'**
  String get networkMapRoleClearWaypointVerb;

  /// No description provided for @networkMapRoleClearDestinationVerb.
  ///
  /// In ko, this message translates to:
  /// **'도착역 해제'**
  String get networkMapRoleClearDestinationVerb;

  /// No description provided for @stationDetailLoading.
  ///
  /// In ko, this message translates to:
  /// **'역 안내 불러오는 중'**
  String get stationDetailLoading;

  /// No description provided for @stationDetailBadgeTimetable.
  ///
  /// In ko, this message translates to:
  /// **'시간표'**
  String get stationDetailBadgeTimetable;

  /// No description provided for @stationDetailBadgeRealtime.
  ///
  /// In ko, this message translates to:
  /// **'실시간'**
  String get stationDetailBadgeRealtime;

  /// No description provided for @stationDetailRealtimeUnavailable.
  ///
  /// In ko, this message translates to:
  /// **'네트워크 연결 상태를 확인 후 다시 시도해주세요.'**
  String get stationDetailRealtimeUnavailable;

  /// No description provided for @stationDetailFacilityReportUnavailable.
  ///
  /// In ko, this message translates to:
  /// **'시설 제보 화면을 열 수 없어요. 잠시 후 다시 시도해 주세요.'**
  String get stationDetailFacilityReportUnavailable;

  /// No description provided for @stationDetailInfoTitle.
  ///
  /// In ko, this message translates to:
  /// **'안내'**
  String get stationDetailInfoTitle;

  /// No description provided for @stationDetailOtherFacilities.
  ///
  /// In ko, this message translates to:
  /// **'그 밖의 시설'**
  String get stationDetailOtherFacilities;

  /// No description provided for @stationDetailInsideMove.
  ///
  /// In ko, this message translates to:
  /// **'역 안 이동'**
  String get stationDetailInsideMove;

  /// No description provided for @stationDetailScrollToTop.
  ///
  /// In ko, this message translates to:
  /// **'맨위로 이동'**
  String get stationDetailScrollToTop;

  /// No description provided for @stationExitMapOpened.
  ///
  /// In ko, this message translates to:
  /// **'지도 앱을 열었어요.'**
  String get stationExitMapOpened;

  /// No description provided for @stationExitCoordinatesCopied.
  ///
  /// In ko, this message translates to:
  /// **'좌표를 복사했습니다. 지도 앱에서 붙여넣어 주세요.'**
  String get stationExitCoordinatesCopied;

  /// No description provided for @stationExitMapOpenFailed.
  ///
  /// In ko, this message translates to:
  /// **'지도 앱을 열지 못했어요. 잠시 후 다시 시도해 주세요.'**
  String get stationExitMapOpenFailed;

  /// No description provided for @stationExitPrevious.
  ///
  /// In ko, this message translates to:
  /// **'이전 출구'**
  String get stationExitPrevious;

  /// No description provided for @stationExitNext.
  ///
  /// In ko, this message translates to:
  /// **'다음 출구'**
  String get stationExitNext;

  /// No description provided for @stationExitNumberSuffix.
  ///
  /// In ko, this message translates to:
  /// **'번 출구'**
  String get stationExitNumberSuffix;

  /// No description provided for @stationExitMapExpandSemantics.
  ///
  /// In ko, this message translates to:
  /// **'{name} 지도 크게 보기'**
  String stationExitMapExpandSemantics(String name);

  /// No description provided for @stationExitListSemantics.
  ///
  /// In ko, this message translates to:
  /// **'{name}, 출구 목록 열기'**
  String stationExitListSemantics(String name);

  /// No description provided for @stationTimetableTitleSemantics.
  ///
  /// In ko, this message translates to:
  /// **'{stationName} 시간표'**
  String stationTimetableTitleSemantics(String stationName);

  /// No description provided for @stationTimetableUnavailableTitle.
  ///
  /// In ko, this message translates to:
  /// **'지금은 시간표를 불러올 수 없어요'**
  String get stationTimetableUnavailableTitle;

  /// No description provided for @stationTimetableUnavailableBody.
  ///
  /// In ko, this message translates to:
  /// **'잠시 후 다시 시도해 주세요.'**
  String get stationTimetableUnavailableBody;

  /// No description provided for @stationTimetableServerErrorSemantics.
  ///
  /// In ko, this message translates to:
  /// **'지금은 시간표를 불러올 수 없어요. 잠시 후 다시 시도해 주세요.'**
  String get stationTimetableServerErrorSemantics;

  /// No description provided for @stationTimetableNetworkTitle.
  ///
  /// In ko, this message translates to:
  /// **'네트워크 연결 불안정'**
  String get stationTimetableNetworkTitle;

  /// No description provided for @stationTimetableNetworkBody.
  ///
  /// In ko, this message translates to:
  /// **'시간표 정보를 불러올 수 없어요.\n네트워크 상태를 확인하고 다시 시도해 주세요.'**
  String get stationTimetableNetworkBody;

  /// No description provided for @stationTimetableNetworkSemantics.
  ///
  /// In ko, this message translates to:
  /// **'네트워크 연결 불안정, 시간표 정보를 불러오지 못했습니다. 다시 시도해 주세요.'**
  String get stationTimetableNetworkSemantics;

  /// No description provided for @stationTimetableEmpty.
  ///
  /// In ko, this message translates to:
  /// **'시간표 정보가 없어요'**
  String get stationTimetableEmpty;

  /// No description provided for @stationTimetableServiceDayNote.
  ///
  /// In ko, this message translates to:
  /// **'{month}월 {day}일({weekday})은 {dayLabel} 시간표로 운행해요'**
  String stationTimetableServiceDayNote(
    int month,
    int day,
    String weekday,
    String dayLabel,
  );

  /// No description provided for @stationTimetableWeekday.
  ///
  /// In ko, this message translates to:
  /// **'평일'**
  String get stationTimetableWeekday;

  /// No description provided for @stationTimetableSaturday.
  ///
  /// In ko, this message translates to:
  /// **'토요일'**
  String get stationTimetableSaturday;

  /// No description provided for @stationTimetableSundayHoliday.
  ///
  /// In ko, this message translates to:
  /// **'공휴일'**
  String get stationTimetableSundayHoliday;

  /// No description provided for @weekdayShortMon.
  ///
  /// In ko, this message translates to:
  /// **'월'**
  String get weekdayShortMon;

  /// No description provided for @weekdayShortTue.
  ///
  /// In ko, this message translates to:
  /// **'화'**
  String get weekdayShortTue;

  /// No description provided for @weekdayShortWed.
  ///
  /// In ko, this message translates to:
  /// **'수'**
  String get weekdayShortWed;

  /// No description provided for @weekdayShortThu.
  ///
  /// In ko, this message translates to:
  /// **'목'**
  String get weekdayShortThu;

  /// No description provided for @weekdayShortFri.
  ///
  /// In ko, this message translates to:
  /// **'금'**
  String get weekdayShortFri;

  /// No description provided for @weekdayShortSat.
  ///
  /// In ko, this message translates to:
  /// **'토'**
  String get weekdayShortSat;

  /// No description provided for @weekdayShortSun.
  ///
  /// In ko, this message translates to:
  /// **'일'**
  String get weekdayShortSun;

  /// No description provided for @journeySaveRemoved.
  ///
  /// In ko, this message translates to:
  /// **'경로 저장을 해제했어요.'**
  String get journeySaveRemoved;

  /// No description provided for @journeySaved.
  ///
  /// In ko, this message translates to:
  /// **'경로를 저장했어요.'**
  String get journeySaved;

  /// No description provided for @journeySaveFailed.
  ///
  /// In ko, this message translates to:
  /// **'경로를 저장하지 못했어요.'**
  String get journeySaveFailed;

  /// No description provided for @journeySearching.
  ///
  /// In ko, this message translates to:
  /// **'경로를 찾고 있어요.'**
  String get journeySearching;

  /// No description provided for @journeyFoundCount.
  ///
  /// In ko, this message translates to:
  /// **'경로 {count}개를 찾았어요.'**
  String journeyFoundCount(int count);

  /// No description provided for @journeySameOriginTitle.
  ///
  /// In ko, this message translates to:
  /// **'출발지와 도착지가 동일합니다.'**
  String get journeySameOriginTitle;

  /// No description provided for @journeySameOriginDescription.
  ///
  /// In ko, this message translates to:
  /// **'확인 후 다시 지정해주세요.'**
  String get journeySameOriginDescription;

  /// No description provided for @journeyDuplicateWaypoint.
  ///
  /// In ko, this message translates to:
  /// **'경유역에는 출발역·도착역과 다른 역을 골라 주세요.'**
  String get journeyDuplicateWaypoint;

  /// No description provided for @journeySearchTitle.
  ///
  /// In ko, this message translates to:
  /// **'경로 찾기'**
  String get journeySearchTitle;

  /// No description provided for @journeySearchCloseTooltip.
  ///
  /// In ko, this message translates to:
  /// **'경로 찾기 닫기'**
  String get journeySearchCloseTooltip;

  /// No description provided for @journeySwapStationsTooltip.
  ///
  /// In ko, this message translates to:
  /// **'출발·도착역 바꾸기'**
  String get journeySwapStationsTooltip;

  /// No description provided for @journeyChange.
  ///
  /// In ko, this message translates to:
  /// **'변경'**
  String get journeyChange;

  /// No description provided for @journeyNextTrain.
  ///
  /// In ko, this message translates to:
  /// **'다음열차'**
  String get journeyNextTrain;

  /// No description provided for @journeyDepartureTimeSemantics.
  ///
  /// In ko, this message translates to:
  /// **'출발 시각 설정, {label}'**
  String journeyDepartureTimeSemantics(String label);

  /// No description provided for @journeyAlarmTransitionFailed.
  ///
  /// In ko, this message translates to:
  /// **'기존 하차 알림을 끄지 못해 경로를 바꾸지 않았어요.'**
  String get journeyAlarmTransitionFailed;

  /// No description provided for @journeyViaLabel.
  ///
  /// In ko, this message translates to:
  /// **'경유 {name}'**
  String journeyViaLabel(String name);

  /// No description provided for @journeySelectOrigin.
  ///
  /// In ko, this message translates to:
  /// **'출발역 선택'**
  String get journeySelectOrigin;

  /// No description provided for @journeySelectDestination.
  ///
  /// In ko, this message translates to:
  /// **'도착역 선택'**
  String get journeySelectDestination;

  /// No description provided for @journeySelectWaypoint.
  ///
  /// In ko, this message translates to:
  /// **'경유역 선택'**
  String get journeySelectWaypoint;

  /// No description provided for @journeyClearWaypointTooltip.
  ///
  /// In ko, this message translates to:
  /// **'경유역 지우기'**
  String get journeyClearWaypointTooltip;

  /// No description provided for @journeyCheckStations.
  ///
  /// In ko, this message translates to:
  /// **'출발역과 도착역을 다시 확인해 주세요.'**
  String get journeyCheckStations;

  /// No description provided for @journeyActionChangeStations.
  ///
  /// In ko, this message translates to:
  /// **'출발·도착역 다시 선택'**
  String get journeyActionChangeStations;

  /// No description provided for @journeyFallbackStationName.
  ///
  /// In ko, this message translates to:
  /// **'역'**
  String get journeyFallbackStationName;

  /// No description provided for @journeyShare.
  ///
  /// In ko, this message translates to:
  /// **'공유'**
  String get journeyShare;

  /// No description provided for @journeySaveRoute.
  ///
  /// In ko, this message translates to:
  /// **'경로 저장'**
  String get journeySaveRoute;

  /// No description provided for @journeyUnsaveRoute.
  ///
  /// In ko, this message translates to:
  /// **'경로 저장 해제'**
  String get journeyUnsaveRoute;

  /// No description provided for @journeyShareFailed.
  ///
  /// In ko, this message translates to:
  /// **'경로 요약을 공유하지 못했어요.'**
  String get journeyShareFailed;

  /// No description provided for @journeyCriterionFastest.
  ///
  /// In ko, this message translates to:
  /// **'최단시간'**
  String get journeyCriterionFastest;

  /// No description provided for @journeyCriterionFewestTransfers.
  ///
  /// In ko, this message translates to:
  /// **'최소환승'**
  String get journeyCriterionFewestTransfers;

  /// No description provided for @journeyCriterionStairFree.
  ///
  /// In ko, this message translates to:
  /// **'계단 없는 경로'**
  String get journeyCriterionStairFree;

  /// No description provided for @journeyTransferNone.
  ///
  /// In ko, this message translates to:
  /// **'환승없음'**
  String get journeyTransferNone;

  /// No description provided for @journeyTransferCount.
  ///
  /// In ko, this message translates to:
  /// **'환승 {count}회'**
  String journeyTransferCount(int count);

  /// No description provided for @journeyFareCard.
  ///
  /// In ko, this message translates to:
  /// **'카드 {amount}원'**
  String journeyFareCard(String amount);

  /// No description provided for @durationHoursUnit.
  ///
  /// In ko, this message translates to:
  /// **'시간'**
  String get durationHoursUnit;

  /// No description provided for @durationMinutesUnit.
  ///
  /// In ko, this message translates to:
  /// **'분'**
  String get durationMinutesUnit;

  /// No description provided for @journeyToday.
  ///
  /// In ko, this message translates to:
  /// **'오늘'**
  String get journeyToday;

  /// No description provided for @journeyTomorrow.
  ///
  /// In ko, this message translates to:
  /// **'내일'**
  String get journeyTomorrow;

  /// No description provided for @journeyMonthDayWeekday.
  ///
  /// In ko, this message translates to:
  /// **'{month}월 {day}일({weekday})'**
  String journeyMonthDayWeekday(int month, int day, String weekday);

  /// No description provided for @journeyDepartureAtLabel.
  ///
  /// In ko, this message translates to:
  /// **'{day} {clock} 출발'**
  String journeyDepartureAtLabel(String day, String clock);

  /// No description provided for @journeyLastTrainLabel.
  ///
  /// In ko, this message translates to:
  /// **'{day} 막차'**
  String journeyLastTrainLabel(String day);

  /// No description provided for @journeyDepartureWord.
  ///
  /// In ko, this message translates to:
  /// **' 출발'**
  String get journeyDepartureWord;

  /// No description provided for @journeyBoardingPlatform.
  ///
  /// In ko, this message translates to:
  /// **'탑승 승강장'**
  String get journeyBoardingPlatform;

  /// No description provided for @journeyAlightingPlatform.
  ///
  /// In ko, this message translates to:
  /// **'하차 승강장'**
  String get journeyAlightingPlatform;

  /// No description provided for @journeyBoardingWord.
  ///
  /// In ko, this message translates to:
  /// **'탑승'**
  String get journeyBoardingWord;

  /// No description provided for @journeyAlightingWord.
  ///
  /// In ko, this message translates to:
  /// **'하차'**
  String get journeyAlightingWord;

  /// No description provided for @journeyStationPlatformSemantics.
  ///
  /// In ko, this message translates to:
  /// **'{station} {action} 승강장'**
  String journeyStationPlatformSemantics(String station, String action);

  /// No description provided for @journeyBasisLabel.
  ///
  /// In ko, this message translates to:
  /// **'{clock} 기준'**
  String journeyBasisLabel(String clock);

  /// No description provided for @journeyBasisWait.
  ///
  /// In ko, this message translates to:
  /// **'(출발 대기 {duration})'**
  String journeyBasisWait(String duration);

  /// No description provided for @journeySummaryDuration.
  ///
  /// In ko, this message translates to:
  /// **'{duration} 소요'**
  String journeySummaryDuration(String duration);

  /// No description provided for @journeySummaryDepart.
  ///
  /// In ko, this message translates to:
  /// **'{time} 출발'**
  String journeySummaryDepart(String time);

  /// No description provided for @journeySummaryArrive.
  ///
  /// In ko, this message translates to:
  /// **'{time} 도착'**
  String journeySummaryArrive(String time);

  /// No description provided for @journeyWalkSegment.
  ///
  /// In ko, this message translates to:
  /// **'도보 {duration}'**
  String journeyWalkSegment(String duration);

  /// No description provided for @journeyTransferWalkSegment.
  ///
  /// In ko, this message translates to:
  /// **'환승 도보 {duration}'**
  String journeyTransferWalkSegment(String duration);

  /// No description provided for @journeyRideSegmentSemantics.
  ///
  /// In ko, this message translates to:
  /// **'{line} {station} {time} 출발 {duration}'**
  String journeyRideSegmentSemantics(
    String line,
    String station,
    String time,
    String duration,
  );

  /// No description provided for @journeySegmentsSemantics.
  ///
  /// In ko, this message translates to:
  /// **'구간: {segments}'**
  String journeySegmentsSemantics(String segments);

  /// No description provided for @journeyStairFreeUnavailableTitle.
  ///
  /// In ko, this message translates to:
  /// **'계단 없이 갈 수 있는 경로가 없어요'**
  String get journeyStairFreeUnavailableTitle;

  /// No description provided for @journeyStairFreeUnavailableBody.
  ///
  /// In ko, this message translates to:
  /// **'찾은 경로는 모두 환승할 때 계단을 지나요.'**
  String get journeyStairFreeUnavailableBody;

  /// No description provided for @journeyFailureDefault.
  ///
  /// In ko, this message translates to:
  /// **'경로를 찾지 못했어요. 잠시 후 다시 시도해 주세요.'**
  String get journeyFailureDefault;

  /// No description provided for @journeyFailureStairFree.
  ///
  /// In ko, this message translates to:
  /// **'계단 없이 갈 수 있는 경로를 찾지 못했어요.'**
  String get journeyFailureStairFree;

  /// No description provided for @journeyFailureStairFreeDetail.
  ///
  /// In ko, this message translates to:
  /// **'일반 경로도 함께 찾습니다. 환승 구간의 계단 여부를 표시합니다.'**
  String get journeyFailureStairFreeDetail;

  /// No description provided for @journeyFailureExcludedLines.
  ///
  /// In ko, this message translates to:
  /// **'제외한 노선만 이용하는 경로예요. 제외 노선 설정을 변경해 주세요.'**
  String get journeyFailureExcludedLines;

  /// No description provided for @journeyLastTrainTab.
  ///
  /// In ko, this message translates to:
  /// **'막차'**
  String get journeyLastTrainTab;

  /// No description provided for @journeyWalkToPlatform.
  ///
  /// In ko, this message translates to:
  /// **'승강장까지 도보 {duration}'**
  String journeyWalkToPlatform(String duration);

  /// No description provided for @journeyWalkToExit.
  ///
  /// In ko, this message translates to:
  /// **'출구까지 도보 {duration}'**
  String journeyWalkToExit(String duration);

  /// No description provided for @journeyWalkLabel.
  ///
  /// In ko, this message translates to:
  /// **'도보 {duration}'**
  String journeyWalkLabel(String duration);

  /// No description provided for @journeyTransferWait.
  ///
  /// In ko, this message translates to:
  /// **'환승 대기 {duration}'**
  String journeyTransferWait(String duration);

  /// No description provided for @journeyStationTransferSemantics.
  ///
  /// In ko, this message translates to:
  /// **'{station} 환승'**
  String journeyStationTransferSemantics(String station);

  /// No description provided for @journeyMinutesLabel.
  ///
  /// In ko, this message translates to:
  /// **'{minutes}분'**
  String journeyMinutesLabel(int minutes);

  /// No description provided for @journeyRemainingMinutes.
  ///
  /// In ko, this message translates to:
  /// **'{minutes}분 남음'**
  String journeyRemainingMinutes(int minutes);

  /// No description provided for @journeyRemainingShort.
  ///
  /// In ko, this message translates to:
  /// **'{minutes}분'**
  String journeyRemainingShort(int minutes);

  /// No description provided for @journeyStopCount.
  ///
  /// In ko, this message translates to:
  /// **'{count}개 역 이동'**
  String journeyStopCount(int count);

  /// No description provided for @journeyStopCountWithMinutes.
  ///
  /// In ko, this message translates to:
  /// **'{count}개 역 이동 · {minutes}분'**
  String journeyStopCountWithMinutes(int count, int minutes);

  /// No description provided for @journeyRideMinutes.
  ///
  /// In ko, this message translates to:
  /// **'{minutes}분'**
  String journeyRideMinutes(int minutes);

  /// No description provided for @journeyRemainingSuffix.
  ///
  /// In ko, this message translates to:
  /// **'{label} 남음'**
  String journeyRemainingSuffix(String label);

  /// No description provided for @journeyRemainingLabel.
  ///
  /// In ko, this message translates to:
  /// **'{minutes}분'**
  String journeyRemainingLabel(int minutes);

  /// No description provided for @journeyTrainDepartureSemantics.
  ///
  /// In ko, this message translates to:
  /// **'{time} 출발 열차'**
  String journeyTrainDepartureSemantics(String time);
}

class _AppLocalizationsDelegate
    extends LocalizationsDelegate<AppLocalizations> {
  const _AppLocalizationsDelegate();

  @override
  Future<AppLocalizations> load(Locale locale) {
    return SynchronousFuture<AppLocalizations>(lookupAppLocalizations(locale));
  }

  @override
  bool isSupported(Locale locale) =>
      <String>['en', 'ja', 'ko', 'zh'].contains(locale.languageCode);

  @override
  bool shouldReload(_AppLocalizationsDelegate old) => false;
}

AppLocalizations lookupAppLocalizations(Locale locale) {
  // Lookup logic when only language code is specified.
  switch (locale.languageCode) {
    case 'en':
      return AppLocalizationsEn();
    case 'ja':
      return AppLocalizationsJa();
    case 'ko':
      return AppLocalizationsKo();
    case 'zh':
      return AppLocalizationsZh();
  }

  throw FlutterError(
    'AppLocalizations.delegate failed to load unsupported locale "$locale". This is likely '
    'an issue with the localizations generation tool. Please file an issue '
    'on GitHub with a reproducible sample app and the gen-l10n configuration '
    'that was used.',
  );
}
