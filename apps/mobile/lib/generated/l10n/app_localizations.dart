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

  /// No description provided for @regionNameCapital.
  ///
  /// In ko, this message translates to:
  /// **'수도권'**
  String get regionNameCapital;

  /// No description provided for @regionNameBusan.
  ///
  /// In ko, this message translates to:
  /// **'부산'**
  String get regionNameBusan;

  /// No description provided for @regionNameDaegu.
  ///
  /// In ko, this message translates to:
  /// **'대구'**
  String get regionNameDaegu;

  /// No description provided for @regionNameGwangju.
  ///
  /// In ko, this message translates to:
  /// **'광주'**
  String get regionNameGwangju;

  /// No description provided for @regionNameDaejeon.
  ///
  /// In ko, this message translates to:
  /// **'대전'**
  String get regionNameDaejeon;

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
  /// **'{count, plural, other{검색 결과 {count}개}}'**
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
  /// **'{count, plural, other{경로 {count}개를 찾았어요.}}'**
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
  /// **'{count, plural, other{환승 {count}회}}'**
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
  /// **'{count, plural, other{{count}개 역 이동}}'**
  String journeyStopCount(int count);

  /// No description provided for @journeyStopCountWithMinutes.
  ///
  /// In ko, this message translates to:
  /// **'{count, plural, other{{count}개 역 이동 · {minutes}분}}'**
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

  /// No description provided for @realtimeTitleArrivals.
  ///
  /// In ko, this message translates to:
  /// **'도착 정보'**
  String get realtimeTitleArrivals;

  /// No description provided for @realtimeTitleRecentArrivals.
  ///
  /// In ko, this message translates to:
  /// **'최근 도착 정보'**
  String get realtimeTitleRecentArrivals;

  /// No description provided for @realtimeTitleTimetableBased.
  ///
  /// In ko, this message translates to:
  /// **'시간표 기준'**
  String get realtimeTitleTimetableBased;

  /// No description provided for @realtimeTitleChecking.
  ///
  /// In ko, this message translates to:
  /// **'실시간 정보 확인 중'**
  String get realtimeTitleChecking;

  /// No description provided for @realtimeSummaryFallback.
  ///
  /// In ko, this message translates to:
  /// **'역 정보와 경로 검색은 계속 제공합니다.'**
  String get realtimeSummaryFallback;

  /// No description provided for @realtimeSummaryWithMessage.
  ///
  /// In ko, this message translates to:
  /// **'{message} 역 정보와 경로 검색은 계속 제공합니다.'**
  String realtimeSummaryWithMessage(String message);

  /// No description provided for @realtimeSemanticPrefix.
  ///
  /// In ko, this message translates to:
  /// **'실시간 열차'**
  String get realtimeSemanticPrefix;

  /// No description provided for @realtimeDirectionToward.
  ///
  /// In ko, this message translates to:
  /// **'{station} 방면'**
  String realtimeDirectionToward(String station);

  /// No description provided for @realtimeDirectionBound.
  ///
  /// In ko, this message translates to:
  /// **'{destination}행'**
  String realtimeDirectionBound(String destination);

  /// No description provided for @realtimeTrainFallback.
  ///
  /// In ko, this message translates to:
  /// **'열차'**
  String get realtimeTrainFallback;

  /// No description provided for @realtimeTrainArrivingTitle.
  ///
  /// In ko, this message translates to:
  /// **'열차 도착'**
  String get realtimeTrainArrivingTitle;

  /// No description provided for @realtimeOuterLoopSuffix.
  ///
  /// In ko, this message translates to:
  /// **'(외선)'**
  String get realtimeOuterLoopSuffix;

  /// No description provided for @realtimeInnerLoopSuffix.
  ///
  /// In ko, this message translates to:
  /// **'(내선)'**
  String get realtimeInnerLoopSuffix;

  /// No description provided for @realtimeArrivingSoon.
  ///
  /// In ko, this message translates to:
  /// **'곧 도착'**
  String get realtimeArrivingSoon;

  /// No description provided for @realtimeAtPreviousStation.
  ///
  /// In ko, this message translates to:
  /// **'전역'**
  String get realtimeAtPreviousStation;

  /// No description provided for @realtimeAtPreviousStationArriving.
  ///
  /// In ko, this message translates to:
  /// **'전역 도착'**
  String get realtimeAtPreviousStationArriving;

  /// No description provided for @realtimeArrived.
  ///
  /// In ko, this message translates to:
  /// **'도착'**
  String get realtimeArrived;

  /// No description provided for @realtimeDurationHoursMinutes.
  ///
  /// In ko, this message translates to:
  /// **'{hours}시간 {minutes}분'**
  String realtimeDurationHoursMinutes(int hours, int minutes);

  /// No description provided for @realtimeDurationHours.
  ///
  /// In ko, this message translates to:
  /// **'{hours}시간'**
  String realtimeDurationHours(int hours);

  /// No description provided for @realtimeDurationMinutesSeconds.
  ///
  /// In ko, this message translates to:
  /// **'{minutes}분 {seconds}초'**
  String realtimeDurationMinutesSeconds(int minutes, int seconds);

  /// No description provided for @realtimeServiceUnsupportedMessage.
  ///
  /// In ko, this message translates to:
  /// **'이 역·노선은 실시간 도착 정보를 지원하지 않습니다. 시간표를 확인해 주세요.'**
  String get realtimeServiceUnsupportedMessage;

  /// No description provided for @realtimeEmptyArrivalsMessage.
  ///
  /// In ko, this message translates to:
  /// **'지금 확인되는 실시간 도착 정보가 없습니다. 시간표를 확인해 주세요.'**
  String get realtimeEmptyArrivalsMessage;

  /// No description provided for @facilityStatusBlockedLabel.
  ///
  /// In ko, this message translates to:
  /// **'고장·폐쇄'**
  String get facilityStatusBlockedLabel;

  /// No description provided for @facilityStatusBlockedTitle.
  ///
  /// In ko, this message translates to:
  /// **'이용할 수 없어요'**
  String get facilityStatusBlockedTitle;

  /// No description provided for @facilityStatusBlockedAction.
  ///
  /// In ko, this message translates to:
  /// **'대체 출구 보기'**
  String get facilityStatusBlockedAction;

  /// No description provided for @facilityStatusBlockedDescription.
  ///
  /// In ko, this message translates to:
  /// **'이동 전 다른 출구와 역무원 안내를 확인하세요.'**
  String get facilityStatusBlockedDescription;

  /// No description provided for @facilityStatusCautionLabel.
  ///
  /// In ko, this message translates to:
  /// **'가기 전 살펴보기'**
  String get facilityStatusCautionLabel;

  /// No description provided for @facilityStatusCautionTitle.
  ///
  /// In ko, this message translates to:
  /// **'가기 전에 확인해 주세요'**
  String get facilityStatusCautionTitle;

  /// No description provided for @facilityStatusCautionAction.
  ///
  /// In ko, this message translates to:
  /// **'역무원 도움 요청'**
  String get facilityStatusCautionAction;

  /// No description provided for @facilityStatusCautionDescription.
  ///
  /// In ko, this message translates to:
  /// **'현장 안내를 확인하고 필요하면 역무원 도움을 요청하세요.'**
  String get facilityStatusCautionDescription;

  /// No description provided for @facilityStatusNormalLabel.
  ///
  /// In ko, this message translates to:
  /// **'정상'**
  String get facilityStatusNormalLabel;

  /// No description provided for @facilityStatusNormalTitle.
  ///
  /// In ko, this message translates to:
  /// **'정상 운행'**
  String get facilityStatusNormalTitle;

  /// No description provided for @facilityStatusNormalAction.
  ///
  /// In ko, this message translates to:
  /// **'자세히 보기'**
  String get facilityStatusNormalAction;

  /// No description provided for @facilityStatusNormalDescription.
  ///
  /// In ko, this message translates to:
  /// **'현장 안내를 확인해 주세요.'**
  String get facilityStatusNormalDescription;

  /// No description provided for @facilityStatusReportAction.
  ///
  /// In ko, this message translates to:
  /// **'시설 제보'**
  String get facilityStatusReportAction;

  /// No description provided for @facilityStatusReportDescription.
  ///
  /// In ko, this message translates to:
  /// **'시설 안내가 다르면 알려 주세요.'**
  String get facilityStatusReportDescription;

  /// No description provided for @facilityAttentionSummaryItem.
  ///
  /// In ko, this message translates to:
  /// **'{label} {count}개'**
  String facilityAttentionSummaryItem(String label, int count);

  /// No description provided for @facilityAttentionSemanticPrefix.
  ///
  /// In ko, this message translates to:
  /// **'살펴볼 시설, {summary}'**
  String facilityAttentionSemanticPrefix(String summary);

  /// No description provided for @facilityAttentionNone.
  ///
  /// In ko, this message translates to:
  /// **'살펴볼 시설이 없어요'**
  String get facilityAttentionNone;

  /// No description provided for @facilityAttentionNoneState.
  ///
  /// In ko, this message translates to:
  /// **'다시 볼 시설이 없어요'**
  String get facilityAttentionNoneState;

  /// No description provided for @facilityNameExitElevatorWithUnit.
  ///
  /// In ko, this message translates to:
  /// **'{exit}번 출구 엘리베이터 ({unit}호기)'**
  String facilityNameExitElevatorWithUnit(String exit, String unit);

  /// No description provided for @facilityNameExitElevator.
  ///
  /// In ko, this message translates to:
  /// **'{exit}번 출구 엘리베이터'**
  String facilityNameExitElevator(String exit);

  /// No description provided for @facilityNameDirectionElevatorWithUnit.
  ///
  /// In ko, this message translates to:
  /// **'{direction} 방면 엘리베이터 {unit}호기'**
  String facilityNameDirectionElevatorWithUnit(String direction, String unit);

  /// No description provided for @facilityNameDirectionElevator.
  ///
  /// In ko, this message translates to:
  /// **'{direction} 방면 엘리베이터'**
  String facilityNameDirectionElevator(String direction);

  /// No description provided for @facilityNameStreetToConcourseElevatorWithUnit.
  ///
  /// In ko, this message translates to:
  /// **'엘리베이터 {unit}호기 (지상 ↔ 대합실)'**
  String facilityNameStreetToConcourseElevatorWithUnit(String unit);

  /// No description provided for @facilityNameStreetToConcourseElevator.
  ///
  /// In ko, this message translates to:
  /// **'지상 ↔ 대합실 엘리베이터'**
  String get facilityNameStreetToConcourseElevator;

  /// No description provided for @facilityNameConcourseToPlatformElevatorWithUnit.
  ///
  /// In ko, this message translates to:
  /// **'엘리베이터 {unit}호기 (대합실 ↔ 승강장)'**
  String facilityNameConcourseToPlatformElevatorWithUnit(String unit);

  /// No description provided for @facilityNameConcourseToPlatformElevator.
  ///
  /// In ko, this message translates to:
  /// **'대합실 ↔ 승강장 엘리베이터'**
  String get facilityNameConcourseToPlatformElevator;

  /// No description provided for @facilityNameElevatorUnitWithFloors.
  ///
  /// In ko, this message translates to:
  /// **'엘리베이터 {unit}호기 ({from} ↔ {to})'**
  String facilityNameElevatorUnitWithFloors(
    String unit,
    String from,
    String to,
  );

  /// No description provided for @facilityNameElevatorWithFloors.
  ///
  /// In ko, this message translates to:
  /// **'엘리베이터 ({from} ↔ {to})'**
  String facilityNameElevatorWithFloors(String from, String to);

  /// No description provided for @facilityNameStationElevatorCount.
  ///
  /// In ko, this message translates to:
  /// **'역내 엘리베이터 ({count}대 설치)'**
  String facilityNameStationElevatorCount(String count);

  /// No description provided for @facilityNameStationElevator.
  ///
  /// In ko, this message translates to:
  /// **'역사 엘리베이터'**
  String get facilityNameStationElevator;

  /// No description provided for @facilityNameElevatorUnit.
  ///
  /// In ko, this message translates to:
  /// **'엘리베이터 {unit}호기'**
  String facilityNameElevatorUnit(String unit);

  /// No description provided for @facilityNameElevator.
  ///
  /// In ko, this message translates to:
  /// **'엘리베이터'**
  String get facilityNameElevator;

  /// No description provided for @facilityNameEscalatorUnit.
  ///
  /// In ko, this message translates to:
  /// **'에스컬레이터 {unit}호기'**
  String facilityNameEscalatorUnit(String unit);

  /// No description provided for @facilityNameEscalator.
  ///
  /// In ko, this message translates to:
  /// **'에스컬레이터'**
  String get facilityNameEscalator;

  /// No description provided for @facilityNameWheelchairLiftUnit.
  ///
  /// In ko, this message translates to:
  /// **'휠체어 리프트 {unit}호기'**
  String facilityNameWheelchairLiftUnit(String unit);

  /// No description provided for @facilityNameWheelchairLift.
  ///
  /// In ko, this message translates to:
  /// **'휠체어 리프트'**
  String get facilityNameWheelchairLift;

  /// No description provided for @facilityNameFacility.
  ///
  /// In ko, this message translates to:
  /// **'시설'**
  String get facilityNameFacility;

  /// No description provided for @facilityFloorBasement.
  ///
  /// In ko, this message translates to:
  /// **'지하 {floor}층'**
  String facilityFloorBasement(String floor);

  /// No description provided for @facilityFloorGround.
  ///
  /// In ko, this message translates to:
  /// **'지상 {floor}층'**
  String facilityFloorGround(String floor);

  /// No description provided for @facilityTypeRamp.
  ///
  /// In ko, this message translates to:
  /// **'경사로'**
  String get facilityTypeRamp;

  /// No description provided for @facilityTypeAccessibleToilet.
  ///
  /// In ko, this message translates to:
  /// **'장애인 화장실'**
  String get facilityTypeAccessibleToilet;

  /// No description provided for @facilityTypeToilet.
  ///
  /// In ko, this message translates to:
  /// **'화장실'**
  String get facilityTypeToilet;

  /// No description provided for @facilityTypeNursingRoom.
  ///
  /// In ko, this message translates to:
  /// **'수유실'**
  String get facilityTypeNursingRoom;

  /// No description provided for @facilityTypeCustomerCenter.
  ///
  /// In ko, this message translates to:
  /// **'고객센터'**
  String get facilityTypeCustomerCenter;

  /// No description provided for @facilityTypeStationOffice.
  ///
  /// In ko, this message translates to:
  /// **'역무실'**
  String get facilityTypeStationOffice;

  /// No description provided for @facilityStatusBrokenShort.
  ///
  /// In ko, this message translates to:
  /// **'고장'**
  String get facilityStatusBrokenShort;

  /// No description provided for @facilityStatusUnderConstruction.
  ///
  /// In ko, this message translates to:
  /// **'공사 중'**
  String get facilityStatusUnderConstruction;

  /// No description provided for @facilityStatusClosed.
  ///
  /// In ko, this message translates to:
  /// **'폐쇄'**
  String get facilityStatusClosed;

  /// No description provided for @facilityStatusUserReported.
  ///
  /// In ko, this message translates to:
  /// **'제보됨'**
  String get facilityStatusUserReported;

  /// No description provided for @facilityStatusAdminVerified.
  ///
  /// In ko, this message translates to:
  /// **'확인 완료'**
  String get facilityStatusAdminVerified;

  /// No description provided for @facilityStatusNeedsFieldCheck.
  ///
  /// In ko, this message translates to:
  /// **'현장 확인'**
  String get facilityStatusNeedsFieldCheck;

  /// No description provided for @facilityLabelCustomerInfoCenter.
  ///
  /// In ko, this message translates to:
  /// **'고객안내센터'**
  String get facilityLabelCustomerInfoCenter;

  /// No description provided for @facilityLabelTransferParking.
  ///
  /// In ko, this message translates to:
  /// **'환승주차장'**
  String get facilityLabelTransferParking;

  /// No description provided for @facilityLabelBicycleStorage.
  ///
  /// In ko, this message translates to:
  /// **'자전거보관소'**
  String get facilityLabelBicycleStorage;

  /// No description provided for @facilityLabelMeetingPoint.
  ///
  /// In ko, this message translates to:
  /// **'만남의장소'**
  String get facilityLabelMeetingPoint;

  /// No description provided for @facilityLabelCultureSpace.
  ///
  /// In ko, this message translates to:
  /// **'문화공간'**
  String get facilityLabelCultureSpace;

  /// No description provided for @facilityLabelDocumentKiosk.
  ///
  /// In ko, this message translates to:
  /// **'민원발급기'**
  String get facilityLabelDocumentKiosk;

  /// No description provided for @facilityLabelWheelchairCharging.
  ///
  /// In ko, this message translates to:
  /// **'휠체어 충전'**
  String get facilityLabelWheelchairCharging;

  /// No description provided for @facilityLabelNursingFacility.
  ///
  /// In ko, this message translates to:
  /// **'수유시설'**
  String get facilityLabelNursingFacility;

  /// No description provided for @stationInfoFacilityTitle.
  ///
  /// In ko, this message translates to:
  /// **'시설정보'**
  String get stationInfoFacilityTitle;

  /// No description provided for @stationInfoAmenitiesTitle.
  ///
  /// In ko, this message translates to:
  /// **'편의시설'**
  String get stationInfoAmenitiesTitle;

  /// No description provided for @stationInfoAccessibilityTitle.
  ///
  /// In ko, this message translates to:
  /// **'교통약자정보'**
  String get stationInfoAccessibilityTitle;

  /// No description provided for @stationInfoExitTitle.
  ///
  /// In ko, this message translates to:
  /// **'출구정보'**
  String get stationInfoExitTitle;

  /// No description provided for @stationInfoFacilityAccessibilitySemantic.
  ///
  /// In ko, this message translates to:
  /// **'{label}, {value}'**
  String stationInfoFacilityAccessibilitySemantic(String label, String value);

  /// No description provided for @stationTagPlatform.
  ///
  /// In ko, this message translates to:
  /// **'승강장'**
  String get stationTagPlatform;

  /// No description provided for @stationTagDoor.
  ///
  /// In ko, this message translates to:
  /// **'내리는 문'**
  String get stationTagDoor;

  /// No description provided for @stationTagOpposite.
  ///
  /// In ko, this message translates to:
  /// **'반대편'**
  String get stationTagOpposite;

  /// No description provided for @stationTagBothSides.
  ///
  /// In ko, this message translates to:
  /// **'양쪽'**
  String get stationTagBothSides;

  /// No description provided for @stationTagSideLeft.
  ///
  /// In ko, this message translates to:
  /// **'왼쪽'**
  String get stationTagSideLeft;

  /// No description provided for @stationTagSideRight.
  ///
  /// In ko, this message translates to:
  /// **'오른쪽'**
  String get stationTagSideRight;

  /// No description provided for @stationTagPlatformCenter.
  ///
  /// In ko, this message translates to:
  /// **'중앙'**
  String get stationTagPlatformCenter;

  /// No description provided for @stationTagPlatformOneSide.
  ///
  /// In ko, this message translates to:
  /// **'한쪽'**
  String get stationTagPlatformOneSide;

  /// No description provided for @stationTagPlatformDoubleTrack.
  ///
  /// In ko, this message translates to:
  /// **'복선'**
  String get stationTagPlatformDoubleTrack;

  /// No description provided for @stationTagCrossConnected.
  ///
  /// In ko, this message translates to:
  /// **'이동 가능'**
  String get stationTagCrossConnected;

  /// No description provided for @stationTagCrossBlocked.
  ///
  /// In ko, this message translates to:
  /// **'이동 불가능'**
  String get stationTagCrossBlocked;

  /// No description provided for @stationTagToiletInside.
  ///
  /// In ko, this message translates to:
  /// **'개찰구 안'**
  String get stationTagToiletInside;

  /// No description provided for @stationTagToiletOutside.
  ///
  /// In ko, this message translates to:
  /// **'개찰구 밖'**
  String get stationTagToiletOutside;

  /// No description provided for @stationTagToiletBoth.
  ///
  /// In ko, this message translates to:
  /// **'개찰구 안/밖'**
  String get stationTagToiletBoth;

  /// No description provided for @stationTagPlatformSemantics.
  ///
  /// In ko, this message translates to:
  /// **'플랫폼 승강장 {side}'**
  String stationTagPlatformSemantics(String side);

  /// No description provided for @stationContactTitle.
  ///
  /// In ko, this message translates to:
  /// **'주소 및 전화번호'**
  String get stationContactTitle;

  /// No description provided for @stationContactPhoneLabel.
  ///
  /// In ko, this message translates to:
  /// **'전화번호'**
  String get stationContactPhoneLabel;

  /// No description provided for @stationContactCallSemantics.
  ///
  /// In ko, this message translates to:
  /// **'역무실에 전화하기, {phone}'**
  String stationContactCallSemantics(String phone);

  /// No description provided for @stationContactCallWithLineSemantics.
  ///
  /// In ko, this message translates to:
  /// **'{line}, 역무실에 전화하기, {phone}'**
  String stationContactCallWithLineSemantics(String line, String phone);

  /// No description provided for @stationContactCallFailed.
  ///
  /// In ko, this message translates to:
  /// **'전화 앱을 열 수 없어요. {phone} 번호로 직접 연락해 주세요.'**
  String stationContactCallFailed(String phone);

  /// No description provided for @stationActionTimetableLabel.
  ///
  /// In ko, this message translates to:
  /// **'시간표'**
  String get stationActionTimetableLabel;

  /// No description provided for @stationActionTimetableSemantics.
  ///
  /// In ko, this message translates to:
  /// **'시간표 보기'**
  String get stationActionTimetableSemantics;

  /// No description provided for @stationActionOriginSet.
  ///
  /// In ko, this message translates to:
  /// **'{station}을 출발역으로 설정했습니다'**
  String stationActionOriginSet(String station);

  /// No description provided for @stationActionDestinationSet.
  ///
  /// In ko, this message translates to:
  /// **'{station}을 도착역으로 설정했습니다'**
  String stationActionDestinationSet(String station);

  /// No description provided for @stationFavoriteChecking.
  ///
  /// In ko, this message translates to:
  /// **'즐겨찾기 확인 중'**
  String get stationFavoriteChecking;

  /// No description provided for @stationFavoriteRemove.
  ///
  /// In ko, this message translates to:
  /// **'즐겨찾기 해제'**
  String get stationFavoriteRemove;

  /// No description provided for @stationFavoriteSave.
  ///
  /// In ko, this message translates to:
  /// **'즐겨찾기 저장'**
  String get stationFavoriteSave;

  /// No description provided for @stationFavoriteSavedMessage.
  ///
  /// In ko, this message translates to:
  /// **'즐겨찾기에 저장했습니다.'**
  String get stationFavoriteSavedMessage;

  /// No description provided for @stationFavoriteRemovedMessage.
  ///
  /// In ko, this message translates to:
  /// **'즐겨찾기에서 해제했습니다.'**
  String get stationFavoriteRemovedMessage;

  /// No description provided for @stationFavoriteCheckFailed.
  ///
  /// In ko, this message translates to:
  /// **'즐겨찾기를 확인하지 못했어요.'**
  String get stationFavoriteCheckFailed;

  /// No description provided for @stationFavoriteChangeFailed.
  ///
  /// In ko, this message translates to:
  /// **'즐겨찾기를 바꾸지 못했어요.'**
  String get stationFavoriteChangeFailed;

  /// No description provided for @stationDetailLoadFailed.
  ///
  /// In ko, this message translates to:
  /// **'역 안내를 불러오지 못했어요.'**
  String get stationDetailLoadFailed;

  /// No description provided for @stationLayoutEmpty.
  ///
  /// In ko, this message translates to:
  /// **'역 안 이동 안내가 아직 없어요'**
  String get stationLayoutEmpty;

  /// No description provided for @stationLayoutSemantic.
  ///
  /// In ko, this message translates to:
  /// **'역 안 이동 안내, {items}'**
  String stationLayoutSemantic(String items);

  /// No description provided for @stationLineNoInfo.
  ///
  /// In ko, this message translates to:
  /// **'노선 정보 없음'**
  String get stationLineNoInfo;

  /// No description provided for @stationVerifiedToday.
  ///
  /// In ko, this message translates to:
  /// **'오늘'**
  String get stationVerifiedToday;

  /// No description provided for @stationVerifiedYesterday.
  ///
  /// In ko, this message translates to:
  /// **'어제'**
  String get stationVerifiedYesterday;

  /// No description provided for @stationVerifiedDaysAgo.
  ///
  /// In ko, this message translates to:
  /// **'{days, plural, other{{days}일 전}}'**
  String stationVerifiedDaysAgo(int days);

  /// No description provided for @stationVerifiedWeeksAgo.
  ///
  /// In ko, this message translates to:
  /// **'{weeks, plural, other{{weeks}주 전}}'**
  String stationVerifiedWeeksAgo(int weeks);

  /// No description provided for @stationExitStairPresent.
  ///
  /// In ko, this message translates to:
  /// **'계단만 있는 길 있음'**
  String get stationExitStairPresent;

  /// No description provided for @stationExitStairAbsent.
  ///
  /// In ko, this message translates to:
  /// **'계단 없는 이동 가능'**
  String get stationExitStairAbsent;

  /// No description provided for @stationExitNearDoorTitle.
  ///
  /// In ko, this message translates to:
  /// **'출구와 가까운 하차문'**
  String get stationExitNearDoorTitle;

  /// No description provided for @stationExitNearDoorSemantic.
  ///
  /// In ko, this message translates to:
  /// **'출구와 가까운 하차문 {hint}'**
  String stationExitNearDoorSemantic(String hint);

  /// No description provided for @stationExitVerifiedRecently.
  ///
  /// In ko, this message translates to:
  /// **'최근 확인 {date}'**
  String stationExitVerifiedRecently(String date);

  /// No description provided for @stationFacilityLocationRef.
  ///
  /// In ko, this message translates to:
  /// **'역내 위치 안내 참조'**
  String get stationFacilityLocationRef;

  /// No description provided for @stationFacilityInstalled.
  ///
  /// In ko, this message translates to:
  /// **'설치'**
  String get stationFacilityInstalled;

  /// No description provided for @stationFacilityNotInstalled.
  ///
  /// In ko, this message translates to:
  /// **'미설치'**
  String get stationFacilityNotInstalled;

  /// No description provided for @stationFacilityCountInstalled.
  ///
  /// In ko, this message translates to:
  /// **'{count}대 설치'**
  String stationFacilityCountInstalled(String count);

  /// No description provided for @stationExitMapAuthFailed.
  ///
  /// In ko, this message translates to:
  /// **'지도 인증에 실패했습니다.'**
  String get stationExitMapAuthFailed;

  /// No description provided for @stationExitMapAuthDetail.
  ///
  /// In ko, this message translates to:
  /// **'지도 미리보기를 표시할 수 없어요.'**
  String get stationExitMapAuthDetail;

  /// No description provided for @stationExitMapNetworkFailed.
  ///
  /// In ko, this message translates to:
  /// **'네트워크 오류가 발생했습니다.'**
  String get stationExitMapNetworkFailed;

  /// No description provided for @stationExitMapNetworkDetail.
  ///
  /// In ko, this message translates to:
  /// **'네트워크 상태를 확인한 뒤 다시 시도해 주세요.'**
  String get stationExitMapNetworkDetail;

  /// No description provided for @stationExitMapUnavailableFailed.
  ///
  /// In ko, this message translates to:
  /// **'지도 미리보기를 표시하지 못했습니다.'**
  String get stationExitMapUnavailableFailed;

  /// No description provided for @stationExitMapUnavailableDetail.
  ///
  /// In ko, this message translates to:
  /// **'지도 서비스를 불러오지 못했어요. 잠시 후 다시 시도해 주세요.'**
  String get stationExitMapUnavailableDetail;

  /// No description provided for @stationExitMapOpenInApp.
  ///
  /// In ko, this message translates to:
  /// **'지도 앱에서 보기'**
  String get stationExitMapOpenInApp;

  /// No description provided for @stationExitMapOpenInAppFallbackSemantics.
  ///
  /// In ko, this message translates to:
  /// **'{exit} 지도 앱에서 보기, 출구 좌표가 없어 역 위치 기준으로 새 앱이 열립니다'**
  String stationExitMapOpenInAppFallbackSemantics(String exit);

  /// No description provided for @stationExitMapOpenInAppSemantics.
  ///
  /// In ko, this message translates to:
  /// **'{station} {exit} 지도 앱에서 보기, 새 앱이 열립니다'**
  String stationExitMapOpenInAppSemantics(String station, String exit);

  /// No description provided for @favoriteStationSemantic.
  ///
  /// In ko, this message translates to:
  /// **'즐겨찾기 역, {name}, {line}, {region}'**
  String favoriteStationSemantic(String name, String line, String region);

  /// No description provided for @stationDistanceFromHere.
  ///
  /// In ko, this message translates to:
  /// **'현재 위치에서 {distance}'**
  String stationDistanceFromHere(String distance);

  /// No description provided for @stationDetailSemantic.
  ///
  /// In ko, this message translates to:
  /// **'{name} 자세한 안내, {line}'**
  String stationDetailSemantic(String name, String line);

  /// No description provided for @stationDataSourceOfficial.
  ///
  /// In ko, this message translates to:
  /// **'공식 안내'**
  String get stationDataSourceOfficial;

  /// No description provided for @stationDataSourceOperator.
  ///
  /// In ko, this message translates to:
  /// **'운영기관 안내'**
  String get stationDataSourceOperator;

  /// No description provided for @stationDataSourceUserReport.
  ///
  /// In ko, this message translates to:
  /// **'이용자 제보'**
  String get stationDataSourceUserReport;

  /// No description provided for @stationDataSourceAdminVerified.
  ///
  /// In ko, this message translates to:
  /// **'확인된 안내'**
  String get stationDataSourceAdminVerified;

  /// No description provided for @stationDataSourcePartnerFeed.
  ///
  /// In ko, this message translates to:
  /// **'연계 안내'**
  String get stationDataSourcePartnerFeed;

  /// No description provided for @stationTimetableNoTrains.
  ///
  /// In ko, this message translates to:
  /// **'해당하는 열차가 없습니다'**
  String get stationTimetableNoTrains;

  /// No description provided for @stationTimetableFilterFirstLast.
  ///
  /// In ko, this message translates to:
  /// **'첫·막차'**
  String get stationTimetableFilterFirstLast;

  /// No description provided for @stationTimetableFilterExpress.
  ///
  /// In ko, this message translates to:
  /// **'급행'**
  String get stationTimetableFilterExpress;

  /// No description provided for @stationTimetableFilterFirstLastSemantics.
  ///
  /// In ko, this message translates to:
  /// **'첫·막차만 보기'**
  String get stationTimetableFilterFirstLastSemantics;

  /// No description provided for @stationTimetableFilterExpressSemantics.
  ///
  /// In ko, this message translates to:
  /// **'급행만 보기'**
  String get stationTimetableFilterExpressSemantics;

  /// No description provided for @stationTimetableFirstTrainBadge.
  ///
  /// In ko, this message translates to:
  /// **'첫차'**
  String get stationTimetableFirstTrainBadge;

  /// No description provided for @stationTimetableLastTrainBadge.
  ///
  /// In ko, this message translates to:
  /// **'막차'**
  String get stationTimetableLastTrainBadge;

  /// No description provided for @stationTimetableAllDestinations.
  ///
  /// In ko, this message translates to:
  /// **'전체'**
  String get stationTimetableAllDestinations;

  /// No description provided for @stationTimetableSelectTerminus.
  ///
  /// In ko, this message translates to:
  /// **'종착역 선택'**
  String get stationTimetableSelectTerminus;

  /// No description provided for @stationTimetableCountdownMinutes.
  ///
  /// In ko, this message translates to:
  /// **'{minutes}분 뒤 도착'**
  String stationTimetableCountdownMinutes(int minutes);

  /// No description provided for @stationTimetableCountdownHours.
  ///
  /// In ko, this message translates to:
  /// **'{hours}시간 뒤 도착'**
  String stationTimetableCountdownHours(int hours);

  /// No description provided for @stationTimetableCountdownHoursMinutes.
  ///
  /// In ko, this message translates to:
  /// **'{hours}시간 {minutes}분 뒤 도착'**
  String stationTimetableCountdownHoursMinutes(int minutes, int hours);

  /// No description provided for @stationTimetableHourLabel.
  ///
  /// In ko, this message translates to:
  /// **'{hour}시'**
  String stationTimetableHourLabel(int hour);

  /// No description provided for @stationTimetableDepartureTime.
  ///
  /// In ko, this message translates to:
  /// **'{hour}시 {minute}분 출발'**
  String stationTimetableDepartureTime(String hour, String minute);

  /// No description provided for @journeyDepartureNodeSemantics.
  ///
  /// In ko, this message translates to:
  /// **'{station}, {time} 출발, {walk}'**
  String journeyDepartureNodeSemantics(
    String station,
    String time,
    String walk,
  );

  /// No description provided for @journeyArrivalNodeSemantics.
  ///
  /// In ko, this message translates to:
  /// **'{station}, {time} 도착, {walk}'**
  String journeyArrivalNodeSemantics(String station, String time, String walk);

  /// No description provided for @journeyTimelineDepartureTitle.
  ///
  /// In ko, this message translates to:
  /// **'{station} 출발'**
  String journeyTimelineDepartureTitle(String station);

  /// No description provided for @journeyTimelineArrivalTitle.
  ///
  /// In ko, this message translates to:
  /// **'{station} 도착'**
  String journeyTimelineArrivalTitle(String station);

  /// No description provided for @journeyExpressBadge.
  ///
  /// In ko, this message translates to:
  /// **'급행'**
  String get journeyExpressBadge;

  /// No description provided for @serviceClassItxCheongchun.
  ///
  /// In ko, this message translates to:
  /// **'ITX-청춘'**
  String get serviceClassItxCheongchun;

  /// No description provided for @journeyCarDoorPrefixTransfer.
  ///
  /// In ko, this message translates to:
  /// **'빠른 환승'**
  String get journeyCarDoorPrefixTransfer;

  /// No description provided for @journeyCarDoorPrefixElevator.
  ///
  /// In ko, this message translates to:
  /// **'엘리베이터 가까운 문'**
  String get journeyCarDoorPrefixElevator;

  /// No description provided for @journeyCarDoorPrefixEscalator.
  ///
  /// In ko, this message translates to:
  /// **'에스컬레이터 가까운 문'**
  String get journeyCarDoorPrefixEscalator;

  /// No description provided for @journeyCarDoorPrefixStair.
  ///
  /// In ko, this message translates to:
  /// **'계단 가까운 문'**
  String get journeyCarDoorPrefixStair;

  /// No description provided for @journeyCarDoorPrefixWheelchairLift.
  ///
  /// In ko, this message translates to:
  /// **'휠체어 리프트 가까운 문'**
  String get journeyCarDoorPrefixWheelchairLift;

  /// No description provided for @journeyCarDoorSemanticPrefixTransfer.
  ///
  /// In ko, this message translates to:
  /// **'빠른 환승'**
  String get journeyCarDoorSemanticPrefixTransfer;

  /// No description provided for @journeyCarDoorSemanticPrefixElevator.
  ///
  /// In ko, this message translates to:
  /// **'엘리베이터 가까운'**
  String get journeyCarDoorSemanticPrefixElevator;

  /// No description provided for @journeyCarDoorSemanticPrefixEscalator.
  ///
  /// In ko, this message translates to:
  /// **'에스컬레이터 가까운'**
  String get journeyCarDoorSemanticPrefixEscalator;

  /// No description provided for @journeyCarDoorSemanticPrefixStair.
  ///
  /// In ko, this message translates to:
  /// **'계단 가까운'**
  String get journeyCarDoorSemanticPrefixStair;

  /// No description provided for @journeyCarDoorSemanticPrefixWheelchairLift.
  ///
  /// In ko, this message translates to:
  /// **'휠체어 리프트 가까운'**
  String get journeyCarDoorSemanticPrefixWheelchairLift;

  /// No description provided for @journeyCarDoorSemantic.
  ///
  /// In ko, this message translates to:
  /// **'{prefix} {car}호차 {door}번 문'**
  String journeyCarDoorSemantic(String prefix, String car, String door);

  /// No description provided for @journeyCarDoorShort.
  ///
  /// In ko, this message translates to:
  /// **'{car}호차 {door}번'**
  String journeyCarDoorShort(String car, String door);

  /// No description provided for @journeyCarDoorShortSemantics.
  ///
  /// In ko, this message translates to:
  /// **'{car}호차 {door}번 문'**
  String journeyCarDoorShortSemantics(String car, String door);

  /// No description provided for @journeyReboardingFareNotice.
  ///
  /// In ko, this message translates to:
  /// **'재승차 운임 발생'**
  String get journeyReboardingFareNotice;

  /// No description provided for @journeyLineUnknown.
  ///
  /// In ko, this message translates to:
  /// **'노선'**
  String get journeyLineUnknown;

  /// No description provided for @journeyLineNumber.
  ///
  /// In ko, this message translates to:
  /// **'{number}호선'**
  String journeyLineNumber(String number);

  /// No description provided for @journeyDepartureTimeShort.
  ///
  /// In ko, this message translates to:
  /// **'{time} 출발'**
  String journeyDepartureTimeShort(String time);

  /// No description provided for @journeyTimelineRealtimeSemantics.
  ///
  /// In ko, this message translates to:
  /// **'{station} 실시간 도착 정보'**
  String journeyTimelineRealtimeSemantics(String station);

  /// No description provided for @journeyTimelineTimetableSemantics.
  ///
  /// In ko, this message translates to:
  /// **'{station} 시간표'**
  String journeyTimelineTimetableSemantics(String station);

  /// No description provided for @journeyTimelineAlightingSemantics.
  ///
  /// In ko, this message translates to:
  /// **'{station} 하차, {time} 도착'**
  String journeyTimelineAlightingSemantics(String station, String time);

  /// No description provided for @journeyStationHeadingSemantics.
  ///
  /// In ko, this message translates to:
  /// **'{label}, 역 정보 보기'**
  String journeyStationHeadingSemantics(String label);

  /// No description provided for @journeyDepartureSheetTitle.
  ///
  /// In ko, this message translates to:
  /// **'출발 시각 설정'**
  String get journeyDepartureSheetTitle;

  /// No description provided for @journeyDepartureSheetDepartAt.
  ///
  /// In ko, this message translates to:
  /// **'출발 시각'**
  String get journeyDepartureSheetDepartAt;

  /// No description provided for @journeyDepartureSheetDateWheel.
  ///
  /// In ko, this message translates to:
  /// **'날짜'**
  String get journeyDepartureSheetDateWheel;

  /// No description provided for @journeyDepartureSheetAmPmWheel.
  ///
  /// In ko, this message translates to:
  /// **'오전 오후'**
  String get journeyDepartureSheetAmPmWheel;

  /// No description provided for @journeyDepartureSheetAm.
  ///
  /// In ko, this message translates to:
  /// **'오전'**
  String get journeyDepartureSheetAm;

  /// No description provided for @journeyDepartureSheetPm.
  ///
  /// In ko, this message translates to:
  /// **'오후'**
  String get journeyDepartureSheetPm;

  /// No description provided for @journeyDepartureSheetHourWheel.
  ///
  /// In ko, this message translates to:
  /// **'시'**
  String get journeyDepartureSheetHourWheel;

  /// No description provided for @journeyDepartureSheetMinuteWheel.
  ///
  /// In ko, this message translates to:
  /// **'분'**
  String get journeyDepartureSheetMinuteWheel;

  /// No description provided for @journeyDepartureSheetNow.
  ///
  /// In ko, this message translates to:
  /// **'지금 출발'**
  String get journeyDepartureSheetNow;

  /// No description provided for @journeyDepartureSheetConfirm.
  ///
  /// In ko, this message translates to:
  /// **'확인'**
  String get journeyDepartureSheetConfirm;

  /// No description provided for @journeyAlarmDisableFailed.
  ///
  /// In ko, this message translates to:
  /// **'알림을 끄지 못했어요. 다시 시도해 주세요.'**
  String get journeyAlarmDisableFailed;

  /// No description provided for @journeyAlarmCannotEnable.
  ///
  /// In ko, this message translates to:
  /// **'이 경로로 하차 알림을 켤 수 없어요.'**
  String get journeyAlarmCannotEnable;

  /// No description provided for @journeyAlarmStationNameUnavailable.
  ///
  /// In ko, this message translates to:
  /// **'역 이름을 확인하지 못해 알림을 켜지 않았어요.'**
  String get journeyAlarmStationNameUnavailable;

  /// No description provided for @journeyAlarmEnableFailed.
  ///
  /// In ko, this message translates to:
  /// **'하차 알림을 켜지 못했어요. 다시 시도해 주세요.'**
  String get journeyAlarmEnableFailed;

  /// No description provided for @journeyAlarmTitle.
  ///
  /// In ko, this message translates to:
  /// **'하차 알림'**
  String get journeyAlarmTitle;

  /// No description provided for @journeyAlarmPreparing.
  ///
  /// In ko, this message translates to:
  /// **'알림을 준비하고 있어요.'**
  String get journeyAlarmPreparing;

  /// No description provided for @journeyShowStandardRoutes.
  ///
  /// In ko, this message translates to:
  /// **'일반 경로 보기'**
  String get journeyShowStandardRoutes;

  /// No description provided for @journeyTransferGuideStepsCount.
  ///
  /// In ko, this message translates to:
  /// **'이동 방법 {count}단계'**
  String journeyTransferGuideStepsCount(int count);

  /// No description provided for @journeyPlatformGapNarrowDoors.
  ///
  /// In ko, this message translates to:
  /// **'틈이 좁은 문 {doors}'**
  String journeyPlatformGapNarrowDoors(String doors);

  /// No description provided for @journeyPlatformGapNarrowSemantics.
  ///
  /// In ko, this message translates to:
  /// **'{platform}, 틈이 좁은 문 {doors}'**
  String journeyPlatformGapNarrowSemantics(String platform, String doors);

  /// No description provided for @journeyPlatformGapWidePlaces.
  ///
  /// In ko, this message translates to:
  /// **'틈 넓은 곳 {count}곳'**
  String journeyPlatformGapWidePlaces(int count);

  /// No description provided for @journeyPlatformGapWideSemantics.
  ///
  /// In ko, this message translates to:
  /// **'{platform}, 틈 넓은 곳 {count}곳, 목록 보기'**
  String journeyPlatformGapWideSemantics(String platform, int count);

  /// No description provided for @journeyPlatformGapGradeWide.
  ///
  /// In ko, this message translates to:
  /// **'넓음'**
  String get journeyPlatformGapGradeWide;

  /// No description provided for @journeyPlatformGapGradeNormal.
  ///
  /// In ko, this message translates to:
  /// **'보통'**
  String get journeyPlatformGapGradeNormal;

  /// No description provided for @journeyPlatformGapGradeNarrow.
  ///
  /// In ko, this message translates to:
  /// **'좁음'**
  String get journeyPlatformGapGradeNarrow;

  /// No description provided for @journeyPlatformHeightHigh.
  ///
  /// In ko, this message translates to:
  /// **'높음'**
  String get journeyPlatformHeightHigh;

  /// No description provided for @journeyPlatformHeightNormal.
  ///
  /// In ko, this message translates to:
  /// **'보통'**
  String get journeyPlatformHeightNormal;

  /// No description provided for @journeyPlatformHeightLow.
  ///
  /// In ko, this message translates to:
  /// **'낮음'**
  String get journeyPlatformHeightLow;

  /// No description provided for @journeyPlatformCurveSuffix.
  ///
  /// In ko, this message translates to:
  /// **' · 곡선 승강장'**
  String get journeyPlatformCurveSuffix;

  /// No description provided for @journeyPlatformCurveSemanticSuffix.
  ///
  /// In ko, this message translates to:
  /// **', 곡선 승강장'**
  String get journeyPlatformCurveSemanticSuffix;

  /// No description provided for @journeyPlatformGapRowText.
  ///
  /// In ko, this message translates to:
  /// **'{position} · 틈 {gap} · 높이차 {height}{curve}'**
  String journeyPlatformGapRowText(
    String position,
    String gap,
    String height,
    String curve,
  );

  /// No description provided for @journeyPlatformGapRowSemantics.
  ///
  /// In ko, this message translates to:
  /// **'{position}, 틈 {gap}, 높이차 {height}{curve}'**
  String journeyPlatformGapRowSemantics(
    String position,
    String gap,
    String height,
    String curve,
  );

  /// No description provided for @journeyOutOfStationPassApplied.
  ///
  /// In ko, this message translates to:
  /// **'노외 환승 (기후동행카드 적용)'**
  String get journeyOutOfStationPassApplied;

  /// No description provided for @journeyOutOfStationPlenty.
  ///
  /// In ko, this message translates to:
  /// **'노외 환승 (여유)'**
  String get journeyOutOfStationPlenty;

  /// No description provided for @journeyOutOfStationCaution.
  ///
  /// In ko, this message translates to:
  /// **'노외 환승 (주의)'**
  String get journeyOutOfStationCaution;

  /// No description provided for @journeyOutOfStationExpired.
  ///
  /// In ko, this message translates to:
  /// **'노외 환승 (시간 초과)'**
  String get journeyOutOfStationExpired;

  /// No description provided for @journeyLongTransferBadge.
  ///
  /// In ko, this message translates to:
  /// **'긴 환승'**
  String get journeyLongTransferBadge;

  /// No description provided for @journeyLongTransferWalkBadge.
  ///
  /// In ko, this message translates to:
  /// **'긴 환승 · 도보 {duration}'**
  String journeyLongTransferWalkBadge(String duration);

  /// No description provided for @journeyShareArrival.
  ///
  /// In ko, this message translates to:
  /// **'{time} 도착'**
  String journeyShareArrival(String time);

  /// No description provided for @nearbyUnavailableLive.
  ///
  /// In ko, this message translates to:
  /// **'실시간 정보 없음'**
  String get nearbyUnavailableLive;

  /// No description provided for @nearbyUnavailableLiveHint.
  ///
  /// In ko, this message translates to:
  /// **'(시간표를 확인해 주세요.)'**
  String get nearbyUnavailableLiveHint;

  /// No description provided for @nearbyTimetableUnavailable.
  ///
  /// In ko, this message translates to:
  /// **'시간표 정보 없음'**
  String get nearbyTimetableUnavailable;

  /// No description provided for @nearbyServiceEnded.
  ///
  /// In ko, this message translates to:
  /// **'운행종료'**
  String get nearbyServiceEnded;

  /// No description provided for @nearbyLoadingLabel.
  ///
  /// In ko, this message translates to:
  /// **'불러오는 중'**
  String get nearbyLoadingLabel;

  /// No description provided for @nearbyToggleSelectedSemantics.
  ///
  /// In ko, this message translates to:
  /// **'{label} 선택됨'**
  String nearbyToggleSelectedSemantics(String label);

  /// No description provided for @nearbyToggleSwitchLive.
  ///
  /// In ko, this message translates to:
  /// **'실시간으로 전환'**
  String get nearbyToggleSwitchLive;

  /// No description provided for @nearbyToggleSwitchTimetable.
  ///
  /// In ko, this message translates to:
  /// **'시간표로 전환'**
  String get nearbyToggleSwitchTimetable;

  /// No description provided for @nearbyTimetableFirstTrain.
  ///
  /// In ko, this message translates to:
  /// **'첫차 {time}'**
  String nearbyTimetableFirstTrain(String time);

  /// No description provided for @nearbyFirstTrainSemantics.
  ///
  /// In ko, this message translates to:
  /// **'{direction} 방면, 첫차 {time} 출발'**
  String nearbyFirstTrainSemantics(String direction, String time);

  /// No description provided for @networkMapCanvasSemantics.
  ///
  /// In ko, this message translates to:
  /// **'노선도'**
  String get networkMapCanvasSemantics;

  /// No description provided for @networkMapCanvasHint.
  ///
  /// In ko, this message translates to:
  /// **'역을 눌러 출발, 도착, 역 정보를 선택합니다'**
  String get networkMapCanvasHint;

  /// No description provided for @networkMapDraftPinSemanticSuffix.
  ///
  /// In ko, this message translates to:
  /// **'{role} 지정됨'**
  String networkMapDraftPinSemanticSuffix(String role);

  /// No description provided for @networkMapDraftPinClear.
  ///
  /// In ko, this message translates to:
  /// **'{label} 지우기'**
  String networkMapDraftPinClear(String label);

  /// No description provided for @routeMapLineSelect.
  ///
  /// In ko, this message translates to:
  /// **'노선 선택'**
  String get routeMapLineSelect;

  /// No description provided for @routeMapLineAll.
  ///
  /// In ko, this message translates to:
  /// **'전체 노선'**
  String get routeMapLineAll;

  /// No description provided for @realtimeMotionApproaching.
  ///
  /// In ko, this message translates to:
  /// **'진입'**
  String get realtimeMotionApproaching;

  /// No description provided for @realtimeMotionArrived.
  ///
  /// In ko, this message translates to:
  /// **'도착(정차)'**
  String get realtimeMotionArrived;

  /// No description provided for @realtimeMotionDeparted.
  ///
  /// In ko, this message translates to:
  /// **'출발'**
  String get realtimeMotionDeparted;

  /// No description provided for @realtimeMotionInTransit.
  ///
  /// In ko, this message translates to:
  /// **'운행 중'**
  String get realtimeMotionInTransit;

  /// No description provided for @realtimeDirectionUpInner.
  ///
  /// In ko, this message translates to:
  /// **'내선'**
  String get realtimeDirectionUpInner;

  /// No description provided for @realtimeDirectionUpOuter.
  ///
  /// In ko, this message translates to:
  /// **'외선'**
  String get realtimeDirectionUpOuter;

  /// No description provided for @realtimeDirectionUpbound.
  ///
  /// In ko, this message translates to:
  /// **'상행'**
  String get realtimeDirectionUpbound;

  /// No description provided for @realtimeDirectionDownbound.
  ///
  /// In ko, this message translates to:
  /// **'하행'**
  String get realtimeDirectionDownbound;

  /// No description provided for @realtimeTrainStatusSummary.
  ///
  /// In ko, this message translates to:
  /// **'{station}역 {status}'**
  String realtimeTrainStatusSummary(String station, String status);

  /// No description provided for @realtimeTrainLabel.
  ///
  /// In ko, this message translates to:
  /// **'{line} {trainNo}열차'**
  String realtimeTrainLabel(String line, String trainNo);

  /// No description provided for @realtimeTrainPositionNote.
  ///
  /// In ko, this message translates to:
  /// **'운행 정보 기준 위치'**
  String get realtimeTrainPositionNote;

  /// No description provided for @realtimeCarCongestionTitle.
  ///
  /// In ko, this message translates to:
  /// **'칸별 혼잡도'**
  String get realtimeCarCongestionTitle;

  /// No description provided for @realtimeCarCongestionSemantics.
  ///
  /// In ko, this message translates to:
  /// **'{title} {summary}'**
  String realtimeCarCongestionSemantics(String title, String summary);

  /// No description provided for @realtimeCarLabel.
  ///
  /// In ko, this message translates to:
  /// **'{car}칸'**
  String realtimeCarLabel(String car);

  /// No description provided for @realtimeCongestionRelaxed.
  ///
  /// In ko, this message translates to:
  /// **'여유'**
  String get realtimeCongestionRelaxed;

  /// No description provided for @realtimeCongestionNormal.
  ///
  /// In ko, this message translates to:
  /// **'보통'**
  String get realtimeCongestionNormal;

  /// No description provided for @realtimeCongestionCaution.
  ///
  /// In ko, this message translates to:
  /// **'주의'**
  String get realtimeCongestionCaution;

  /// No description provided for @realtimeCongestionCrowded.
  ///
  /// In ko, this message translates to:
  /// **'혼잡'**
  String get realtimeCongestionCrowded;

  /// No description provided for @realtimeTrainNumberLabel.
  ///
  /// In ko, this message translates to:
  /// **'{trainNo}열차'**
  String realtimeTrainNumberLabel(String trainNo);

  /// No description provided for @favoriteSectionStations.
  ///
  /// In ko, this message translates to:
  /// **'역'**
  String get favoriteSectionStations;

  /// No description provided for @favoriteSectionRoutes.
  ///
  /// In ko, this message translates to:
  /// **'경로'**
  String get favoriteSectionRoutes;

  /// No description provided for @favoriteSectionFacilities.
  ///
  /// In ko, this message translates to:
  /// **'시설'**
  String get favoriteSectionFacilities;

  /// No description provided for @favoriteEmpty.
  ///
  /// In ko, this message translates to:
  /// **'즐겨찾기한 항목이 없습니다.'**
  String get favoriteEmpty;

  /// No description provided for @favoriteSearchStationCta.
  ///
  /// In ko, this message translates to:
  /// **'지하철역 검색하러 가기'**
  String get favoriteSearchStationCta;

  /// No description provided for @favoriteLoadFailedTitle.
  ///
  /// In ko, this message translates to:
  /// **'즐겨찾기를 불러오지 못했어요'**
  String get favoriteLoadFailedTitle;

  /// No description provided for @favoriteLoadFailedBody.
  ///
  /// In ko, this message translates to:
  /// **'잠시 후 다시 불러와 주세요.'**
  String get favoriteLoadFailedBody;

  /// No description provided for @favoriteStationSemanticShort.
  ///
  /// In ko, this message translates to:
  /// **'즐겨찾기 역, {name}'**
  String favoriteStationSemanticShort(String name);

  /// No description provided for @favoriteRouteFromTo.
  ///
  /// In ko, this message translates to:
  /// **'{origin}에서 {destination}까지'**
  String favoriteRouteFromTo(String origin, String destination);

  /// No description provided for @favoriteRouteDelete.
  ///
  /// In ko, this message translates to:
  /// **'즐겨찾기 경로 삭제'**
  String get favoriteRouteDelete;

  /// No description provided for @favoriteRouteSemanticPrefix.
  ///
  /// In ko, this message translates to:
  /// **'즐겨찾기 경로'**
  String get favoriteRouteSemanticPrefix;

  /// No description provided for @favoriteFacilityDelete.
  ///
  /// In ko, this message translates to:
  /// **'즐겨찾기 시설 삭제'**
  String get favoriteFacilityDelete;

  /// No description provided for @favoriteNeedsResearch.
  ///
  /// In ko, this message translates to:
  /// **'다시 검색 필요'**
  String get favoriteNeedsResearch;

  /// No description provided for @routeEtaRealtime.
  ///
  /// In ko, this message translates to:
  /// **'실시간 도착정보'**
  String get routeEtaRealtime;

  /// No description provided for @routeEtaMixed.
  ///
  /// In ko, this message translates to:
  /// **'일부 실시간 도착정보'**
  String get routeEtaMixed;

  /// No description provided for @routeEtaSaved.
  ///
  /// In ko, this message translates to:
  /// **'저장된 데이터 기준'**
  String get routeEtaSaved;

  /// No description provided for @routeEtaChecking.
  ///
  /// In ko, this message translates to:
  /// **'도착 정보를 확인하고 있어요'**
  String get routeEtaChecking;

  /// No description provided for @favoriteMobilityReselect.
  ///
  /// In ko, this message translates to:
  /// **'이동 조건을 다시 선택해 주세요'**
  String get favoriteMobilityReselect;

  /// No description provided for @favoriteRecentCheckMissing.
  ///
  /// In ko, this message translates to:
  /// **'최근 확인일이 아직 없어요'**
  String get favoriteRecentCheckMissing;

  /// No description provided for @favoriteCondition.
  ///
  /// In ko, this message translates to:
  /// **'{mobility} 조건'**
  String favoriteCondition(String mobility);

  /// No description provided for @favoriteFacilitySemantic.
  ///
  /// In ko, this message translates to:
  /// **'즐겨찾기 시설, {name}, {station}, {type}, {status}, {location}, {updated}, {action}'**
  String favoriteFacilitySemantic(
    String name,
    String station,
    String type,
    String status,
    String location,
    String updated,
    String action,
  );

  /// No description provided for @favoriteStationSemanticLine.
  ///
  /// In ko, this message translates to:
  /// **'즐겨찾기 역, {name}, {line}'**
  String favoriteStationSemanticLine(String name, String line);

  /// No description provided for @notificationPermissionDialogTitle.
  ///
  /// In ko, this message translates to:
  /// **'알림 받기'**
  String get notificationPermissionDialogTitle;

  /// No description provided for @notificationPermissionDialogBody.
  ///
  /// In ko, this message translates to:
  /// **'즐겨찾는 역과 경로의 시설 변경, 제보 진행 상황, 최신 안내를 알립니다. 알림은 설정에서 변경합니다.'**
  String get notificationPermissionDialogBody;

  /// No description provided for @notificationPermissionLater.
  ///
  /// In ko, this message translates to:
  /// **'나중에'**
  String get notificationPermissionLater;

  /// No description provided for @notificationPermissionAllow.
  ///
  /// In ko, this message translates to:
  /// **'켜기'**
  String get notificationPermissionAllow;

  /// No description provided for @notificationPermissionGranted.
  ///
  /// In ko, this message translates to:
  /// **'알림이 켜졌어요.'**
  String get notificationPermissionGranted;

  /// No description provided for @notificationPermissionDeniedHint.
  ///
  /// In ko, this message translates to:
  /// **'휴대전화 설정에서 알림을 허용해 주세요.'**
  String get notificationPermissionDeniedHint;

  /// No description provided for @notificationPermissionCheckingShort.
  ///
  /// In ko, this message translates to:
  /// **'확인 중'**
  String get notificationPermissionCheckingShort;

  /// No description provided for @notificationPermissionCheckingLabel.
  ///
  /// In ko, this message translates to:
  /// **'알림 확인 중'**
  String get notificationPermissionCheckingLabel;

  /// No description provided for @notificationPermissionEnable.
  ///
  /// In ko, this message translates to:
  /// **'알림 켜기'**
  String get notificationPermissionEnable;

  /// No description provided for @notificationSettingsSavingSemantics.
  ///
  /// In ko, this message translates to:
  /// **'알림 설정 저장 중'**
  String get notificationSettingsSavingSemantics;

  /// No description provided for @notificationSectionUsage.
  ///
  /// In ko, this message translates to:
  /// **'이용 및 시설 알림'**
  String get notificationSectionUsage;

  /// No description provided for @notificationSectionNotice.
  ///
  /// In ko, this message translates to:
  /// **'공지 및 서비스 안내'**
  String get notificationSectionNotice;

  /// No description provided for @notificationMasterPush.
  ///
  /// In ko, this message translates to:
  /// **'푸시 알림 받기'**
  String get notificationMasterPush;

  /// No description provided for @notificationStationFacilityTitle.
  ///
  /// In ko, this message translates to:
  /// **'역 시설 알림'**
  String get notificationStationFacilityTitle;

  /// No description provided for @notificationStationFacilitySubtitle.
  ///
  /// In ko, this message translates to:
  /// **'즐겨찾는 역의 승강기·리프트 고장·점검'**
  String get notificationStationFacilitySubtitle;

  /// No description provided for @notificationServiceDisruptionTitle.
  ///
  /// In ko, this message translates to:
  /// **'운행 알림'**
  String get notificationServiceDisruptionTitle;

  /// No description provided for @notificationServiceDisruptionSubtitle.
  ///
  /// In ko, this message translates to:
  /// **'즐겨찾는 역·노선의 운행 중단·지연·시위'**
  String get notificationServiceDisruptionSubtitle;

  /// No description provided for @serviceDisruptionAlertChannelName.
  ///
  /// In ko, this message translates to:
  /// **'운행 알림'**
  String get serviceDisruptionAlertChannelName;

  /// No description provided for @serviceDisruptionAlertChannelDescription.
  ///
  /// In ko, this message translates to:
  /// **'즐겨찾는 역·노선의 운행 중단·지연·시위 알림'**
  String get serviceDisruptionAlertChannelDescription;

  /// No description provided for @notificationRouteFacilityTitle.
  ///
  /// In ko, this message translates to:
  /// **'경로 시설 알림'**
  String get notificationRouteFacilityTitle;

  /// No description provided for @notificationRouteFacilitySubtitle.
  ///
  /// In ko, this message translates to:
  /// **'저장한 경로의 환승 편의시설 운행 상태'**
  String get notificationRouteFacilitySubtitle;

  /// No description provided for @notificationDataQualityTitle.
  ///
  /// In ko, this message translates to:
  /// **'최신 안내 알림'**
  String get notificationDataQualityTitle;

  /// No description provided for @notificationDataQualitySubtitle.
  ///
  /// In ko, this message translates to:
  /// **'서비스 점검 및 지하철 운행 공지'**
  String get notificationDataQualitySubtitle;

  /// No description provided for @notificationLoadFailed.
  ///
  /// In ko, this message translates to:
  /// **'알림 설정을 불러오지 못했어요.'**
  String get notificationLoadFailed;

  /// No description provided for @notificationSaveFailed.
  ///
  /// In ko, this message translates to:
  /// **'알림 설정을 저장하지 못했어요.'**
  String get notificationSaveFailed;

  /// No description provided for @notificationDeviceRegistrationFailed.
  ///
  /// In ko, this message translates to:
  /// **'알림을 켜지 못했어요.'**
  String get notificationDeviceRegistrationFailed;

  /// No description provided for @notificationPermissionCheckFailed.
  ///
  /// In ko, this message translates to:
  /// **'알림을 켤 수 있는지 확인하지 못했어요.'**
  String get notificationPermissionCheckFailed;

  /// No description provided for @notificationRegistrationFailureNextAction.
  ///
  /// In ko, this message translates to:
  /// **'휴대전화 알림 설정과 인터넷 연결을 확인한 뒤 다시 시도해 주세요.'**
  String get notificationRegistrationFailureNextAction;

  /// No description provided for @notificationHelpSemantics.
  ///
  /// In ko, this message translates to:
  /// **'도움말, {text}'**
  String notificationHelpSemantics(String text);

  /// No description provided for @notificationSettingsLoadingSemantics.
  ///
  /// In ko, this message translates to:
  /// **'알림 설정 불러오는 중'**
  String get notificationSettingsLoadingSemantics;

  /// No description provided for @notificationSwitchSemantics.
  ///
  /// In ko, this message translates to:
  /// **'{title} {value}'**
  String notificationSwitchSemantics(String title, String value);

  /// No description provided for @inboxTitle.
  ///
  /// In ko, this message translates to:
  /// **'알림'**
  String get inboxTitle;

  /// No description provided for @inboxLoadFailedTitle.
  ///
  /// In ko, this message translates to:
  /// **'알림을 불러오지 못했어요'**
  String get inboxLoadFailedTitle;

  /// No description provided for @inboxLoadFailedSubtitle.
  ///
  /// In ko, this message translates to:
  /// **'잠시 후 다시 시도해 주세요.'**
  String get inboxLoadFailedSubtitle;

  /// No description provided for @inboxFacilityLoadFailed.
  ///
  /// In ko, this message translates to:
  /// **'시설을 불러오지 못했어요'**
  String get inboxFacilityLoadFailed;

  /// No description provided for @inboxReportLoadFailed.
  ///
  /// In ko, this message translates to:
  /// **'제보를 불러오지 못했어요'**
  String get inboxReportLoadFailed;

  /// No description provided for @inboxRetryFacilities.
  ///
  /// In ko, this message translates to:
  /// **'시설 다시 시도'**
  String get inboxRetryFacilities;

  /// No description provided for @inboxRetryReports.
  ///
  /// In ko, this message translates to:
  /// **'제보 다시 시도'**
  String get inboxRetryReports;

  /// No description provided for @inboxEmpty.
  ///
  /// In ko, this message translates to:
  /// **'새 알림이 없습니다'**
  String get inboxEmpty;

  /// No description provided for @inboxKindFacility.
  ///
  /// In ko, this message translates to:
  /// **'시설'**
  String get inboxKindFacility;

  /// No description provided for @inboxKindReport.
  ///
  /// In ko, this message translates to:
  /// **'제보'**
  String get inboxKindReport;

  /// No description provided for @inboxReportNumber.
  ///
  /// In ko, this message translates to:
  /// **'제보 번호 {code}'**
  String inboxReportNumber(String code);

  /// No description provided for @inboxReportLabel.
  ///
  /// In ko, this message translates to:
  /// **'제보 {status}'**
  String inboxReportLabel(String status);

  /// No description provided for @inboxSummaryFacility.
  ///
  /// In ko, this message translates to:
  /// **'시설 알림 {count}건'**
  String inboxSummaryFacility(int count);

  /// No description provided for @inboxSummaryReport.
  ///
  /// In ko, this message translates to:
  /// **'제보 알림 {count}건'**
  String inboxSummaryReport(int count);

  /// No description provided for @inboxReceivedAt.
  ///
  /// In ko, this message translates to:
  /// **'{time} 접수'**
  String inboxReceivedAt(String time);

  /// No description provided for @reportTypeRouteBlocked.
  ///
  /// In ko, this message translates to:
  /// **'경로가 막혔어요'**
  String get reportTypeRouteBlocked;

  /// No description provided for @reportTypeElevatorUnavailable.
  ///
  /// In ko, this message translates to:
  /// **'엘리베이터 이용 불가'**
  String get reportTypeElevatorUnavailable;

  /// No description provided for @reportTypeStairsPresent.
  ///
  /// In ko, this message translates to:
  /// **'계단이 있어요'**
  String get reportTypeStairsPresent;

  /// No description provided for @reportTypeEtaInaccurate.
  ///
  /// In ko, this message translates to:
  /// **'도착 시간이 달라요'**
  String get reportTypeEtaInaccurate;

  /// No description provided for @reportTypeTransferImpossible.
  ///
  /// In ko, this message translates to:
  /// **'환승이 어려워요'**
  String get reportTypeTransferImpossible;

  /// No description provided for @reportTypeLocationWrong.
  ///
  /// In ko, this message translates to:
  /// **'위치가 달라요'**
  String get reportTypeLocationWrong;

  /// No description provided for @reportTypeInformationWrong.
  ///
  /// In ko, this message translates to:
  /// **'정보가 달라요'**
  String get reportTypeInformationWrong;

  /// No description provided for @reportTypeRecovered.
  ///
  /// In ko, this message translates to:
  /// **'다시 정상'**
  String get reportTypeRecovered;

  /// No description provided for @reportStatusSubmitted.
  ///
  /// In ko, this message translates to:
  /// **'접수됨'**
  String get reportStatusSubmitted;

  /// No description provided for @reportStatusUnderReview.
  ///
  /// In ko, this message translates to:
  /// **'확인 중'**
  String get reportStatusUnderReview;

  /// No description provided for @reportStatusAccepted.
  ///
  /// In ko, this message translates to:
  /// **'반영됨'**
  String get reportStatusAccepted;

  /// No description provided for @reportStatusRejected.
  ///
  /// In ko, this message translates to:
  /// **'반려됨'**
  String get reportStatusRejected;

  /// No description provided for @reportStatusDuplicate.
  ///
  /// In ko, this message translates to:
  /// **'중복 제보'**
  String get reportStatusDuplicate;

  /// No description provided for @reportStatusUnknown.
  ///
  /// In ko, this message translates to:
  /// **'접수 상태를 불러오지 못했어요'**
  String get reportStatusUnknown;

  /// No description provided for @reportReceiptPending.
  ///
  /// In ko, this message translates to:
  /// **'발급 전'**
  String get reportReceiptPending;

  /// No description provided for @reportTargetSemantics.
  ///
  /// In ko, this message translates to:
  /// **'{station}, {facility}, {type}, 현재 {status}'**
  String reportTargetSemantics(
    String station,
    String facility,
    String type,
    String status,
  );

  /// No description provided for @facilityReportFailureNextAction.
  ///
  /// In ko, this message translates to:
  /// **'내용을 확인한 뒤 네트워크 상태를 보고 다시 보내 주세요.'**
  String get facilityReportFailureNextAction;

  /// No description provided for @facilityReportReceiptNumber.
  ///
  /// In ko, this message translates to:
  /// **'제보 번호'**
  String get facilityReportReceiptNumber;

  /// No description provided for @facilityReportProgressLabel.
  ///
  /// In ko, this message translates to:
  /// **'진행 상황'**
  String get facilityReportProgressLabel;

  /// No description provided for @facilityReportStatusSemantics.
  ///
  /// In ko, this message translates to:
  /// **'제보 번호 {code}, 현재 상태 {status}'**
  String facilityReportStatusSemantics(String code, String status);

  /// No description provided for @facilityReportRefreshStatus.
  ///
  /// In ko, this message translates to:
  /// **'진행 상황 확인'**
  String get facilityReportRefreshStatus;

  /// No description provided for @facilityReportTypeStateUnavailable.
  ///
  /// In ko, this message translates to:
  /// **'선택 불가'**
  String get facilityReportTypeStateUnavailable;

  /// No description provided for @facilityReportTypeStateSelected.
  ///
  /// In ko, this message translates to:
  /// **'선택됨'**
  String get facilityReportTypeStateSelected;

  /// No description provided for @facilityReportTypeStateSelectable.
  ///
  /// In ko, this message translates to:
  /// **'선택 가능'**
  String get facilityReportTypeStateSelectable;

  /// No description provided for @facilityReportUploadDisclosureTitle.
  ///
  /// In ko, this message translates to:
  /// **'사진 전송 확인'**
  String get facilityReportUploadDisclosureTitle;

  /// No description provided for @facilityReportUploadDisclosurePurpose.
  ///
  /// In ko, this message translates to:
  /// **'사진은 시설 제보 확인에만 사용됩니다.'**
  String get facilityReportUploadDisclosurePurpose;

  /// No description provided for @facilityReportUploadDisclosureScope.
  ///
  /// In ko, this message translates to:
  /// **'제보 내용은 접수 담당자에게 전달되며 앱 사용자에게 공개되지 않습니다.'**
  String get facilityReportUploadDisclosureScope;

  /// No description provided for @facilityReportPhotoAdded.
  ///
  /// In ko, this message translates to:
  /// **'사진 1장 추가됨'**
  String get facilityReportPhotoAdded;

  /// No description provided for @facilityReportSectionTarget.
  ///
  /// In ko, this message translates to:
  /// **'대상'**
  String get facilityReportSectionTarget;

  /// No description provided for @facilityReportQuestionWhat.
  ///
  /// In ko, this message translates to:
  /// **'어떤 일인가요?'**
  String get facilityReportQuestionWhat;

  /// No description provided for @facilityReportSectionDetails.
  ///
  /// In ko, this message translates to:
  /// **'내용 (필수)'**
  String get facilityReportSectionDetails;

  /// No description provided for @facilityReportDescriptionHint.
  ///
  /// In ko, this message translates to:
  /// **'예: 4번 출구 엘리베이터가 멈춰 있어요. (최대 1000자)'**
  String get facilityReportDescriptionHint;

  /// No description provided for @facilityReportPhotoOptional.
  ///
  /// In ko, this message translates to:
  /// **'사진 (선택)'**
  String get facilityReportPhotoOptional;

  /// No description provided for @facilityReportPhotoCount.
  ///
  /// In ko, this message translates to:
  /// **'{count}/1 (최대 1장)'**
  String facilityReportPhotoCount(int count);

  /// No description provided for @facilityReportPhotoAdd.
  ///
  /// In ko, this message translates to:
  /// **'사진 추가'**
  String get facilityReportPhotoAdd;

  /// No description provided for @facilityReportPhotoChange.
  ///
  /// In ko, this message translates to:
  /// **'사진 바꾸기'**
  String get facilityReportPhotoChange;

  /// No description provided for @facilityReportSubmit.
  ///
  /// In ko, this message translates to:
  /// **'보내기'**
  String get facilityReportSubmit;

  /// No description provided for @facilityReportSubmitted.
  ///
  /// In ko, this message translates to:
  /// **'제보 완료'**
  String get facilityReportSubmitted;

  /// No description provided for @facilityReportPhotoConfirmTitle.
  ///
  /// In ko, this message translates to:
  /// **'사진 확인'**
  String get facilityReportPhotoConfirmTitle;

  /// No description provided for @facilityReportPhotoConfirmPrivacy.
  ///
  /// In ko, this message translates to:
  /// **'사진은 제보 내용 확인에만 사용합니다.'**
  String get facilityReportPhotoConfirmPrivacy;

  /// No description provided for @facilityReportPhotoConfirmMasking.
  ///
  /// In ko, this message translates to:
  /// **'얼굴이나 전화번호가 보이면 가려 주세요.'**
  String get facilityReportPhotoConfirmMasking;

  /// No description provided for @facilityReportContinue.
  ///
  /// In ko, this message translates to:
  /// **'계속'**
  String get facilityReportContinue;

  /// No description provided for @facilityReportPhotoAddFailed.
  ///
  /// In ko, this message translates to:
  /// **'사진을 추가하지 못했어요.'**
  String get facilityReportPhotoAddFailed;

  /// No description provided for @facilityReportPhotoReselect.
  ///
  /// In ko, this message translates to:
  /// **'사진을 다시 선택해 주세요.'**
  String get facilityReportPhotoReselect;

  /// No description provided for @facilityReportTakePhoto.
  ///
  /// In ko, this message translates to:
  /// **'사진 찍기'**
  String get facilityReportTakePhoto;

  /// No description provided for @facilityReportPickFromAlbum.
  ///
  /// In ko, this message translates to:
  /// **'앨범에서 선택'**
  String get facilityReportPickFromAlbum;

  /// No description provided for @commonConfirm.
  ///
  /// In ko, this message translates to:
  /// **'확인'**
  String get commonConfirm;

  /// No description provided for @myReportsSectionHeader.
  ///
  /// In ko, this message translates to:
  /// **'접수 내역'**
  String get myReportsSectionHeader;

  /// No description provided for @myReportsLoading.
  ///
  /// In ko, this message translates to:
  /// **'제보 내역 불러오는 중'**
  String get myReportsLoading;

  /// No description provided for @myReportsEmpty.
  ///
  /// In ko, this message translates to:
  /// **'접수한 제보가 없습니다.'**
  String get myReportsEmpty;

  /// No description provided for @myReportsDetailTitle.
  ///
  /// In ko, this message translates to:
  /// **'제보 상세'**
  String get myReportsDetailTitle;

  /// No description provided for @myReportsDetailSemantics.
  ///
  /// In ko, this message translates to:
  /// **'내 제보 상세, {type}, 현재 상태 {status}, 제보 번호 {code}'**
  String myReportsDetailSemantics(String type, String status, String code);

  /// No description provided for @myReportsStatusSection.
  ///
  /// In ko, this message translates to:
  /// **'진행 상태'**
  String get myReportsStatusSection;

  /// No description provided for @myReportsInfoSection.
  ///
  /// In ko, this message translates to:
  /// **'제보 정보'**
  String get myReportsInfoSection;

  /// No description provided for @myReportsReceivedAt.
  ///
  /// In ko, this message translates to:
  /// **'접수 시각'**
  String get myReportsReceivedAt;

  /// No description provided for @myReportsDetailsLabel.
  ///
  /// In ko, this message translates to:
  /// **'제보 내용'**
  String get myReportsDetailsLabel;

  /// No description provided for @facilityReportDescriptionRequired.
  ///
  /// In ko, this message translates to:
  /// **'제보 내용을 입력해 주세요.'**
  String get facilityReportDescriptionRequired;

  /// No description provided for @facilityReportSubmitFailure.
  ///
  /// In ko, this message translates to:
  /// **'제보를 보내지 못했어요.'**
  String get facilityReportSubmitFailure;

  /// No description provided for @facilityReportStatusFailure.
  ///
  /// In ko, this message translates to:
  /// **'제보 진행 상황을 확인하지 못했어요.'**
  String get facilityReportStatusFailure;

  /// No description provided for @facilityReportListFailure.
  ///
  /// In ko, this message translates to:
  /// **'제보 내역을 불러오지 못했어요.'**
  String get facilityReportListFailure;

  /// No description provided for @facilityReportSending.
  ///
  /// In ko, this message translates to:
  /// **'제보 보내는 중'**
  String get facilityReportSending;

  /// No description provided for @facilityReportSent.
  ///
  /// In ko, this message translates to:
  /// **'제보를 보냈어요.'**
  String get facilityReportSent;

  /// No description provided for @facilityReportCheckingStatus.
  ///
  /// In ko, this message translates to:
  /// **'제보 진행 상황 확인 중'**
  String get facilityReportCheckingStatus;

  /// No description provided for @facilityReportStatusChecked.
  ///
  /// In ko, this message translates to:
  /// **'제보 진행 상황을 확인했어요.'**
  String get facilityReportStatusChecked;

  /// No description provided for @trainTypeKtx.
  ///
  /// In ko, this message translates to:
  /// **'KTX'**
  String get trainTypeKtx;

  /// No description provided for @trainTypeKtxSancheon.
  ///
  /// In ko, this message translates to:
  /// **'KTX-산천'**
  String get trainTypeKtxSancheon;

  /// No description provided for @trainTypeItxMaum.
  ///
  /// In ko, this message translates to:
  /// **'ITX-마음'**
  String get trainTypeItxMaum;

  /// No description provided for @trainTypeItxSaemaeul.
  ///
  /// In ko, this message translates to:
  /// **'ITX-새마을'**
  String get trainTypeItxSaemaeul;

  /// No description provided for @trainTypeSaemaeul.
  ///
  /// In ko, this message translates to:
  /// **'새마을호'**
  String get trainTypeSaemaeul;

  /// No description provided for @trainTypeMugunghwa.
  ///
  /// In ko, this message translates to:
  /// **'무궁화호'**
  String get trainTypeMugunghwa;

  /// No description provided for @trainTypeNuriro.
  ///
  /// In ko, this message translates to:
  /// **'누리로'**
  String get trainTypeNuriro;

  /// No description provided for @trainDurationHoursMinutes.
  ///
  /// In ko, this message translates to:
  /// **'{hours}시간 {minutes}분'**
  String trainDurationHoursMinutes(int hours, int minutes);

  /// No description provided for @trainDurationHours.
  ///
  /// In ko, this message translates to:
  /// **'{hours}시간'**
  String trainDurationHours(int hours);

  /// No description provided for @trainDurationMinutes.
  ///
  /// In ko, this message translates to:
  /// **'{minutes}분'**
  String trainDurationMinutes(int minutes);

  /// No description provided for @trainDurationLabel.
  ///
  /// In ko, this message translates to:
  /// **'소요시간 {duration}'**
  String trainDurationLabel(String duration);

  /// No description provided for @trainDurationSemantics.
  ///
  /// In ko, this message translates to:
  /// **'{duration} 소요'**
  String trainDurationSemantics(String duration);

  /// No description provided for @trainSearchTripOneWay.
  ///
  /// In ko, this message translates to:
  /// **'편도'**
  String get trainSearchTripOneWay;

  /// No description provided for @trainSearchTripRoundTrip.
  ///
  /// In ko, this message translates to:
  /// **'왕복'**
  String get trainSearchTripRoundTrip;

  /// No description provided for @trainSearchSectionSchedule.
  ///
  /// In ko, this message translates to:
  /// **'일정 및 열차'**
  String get trainSearchSectionSchedule;

  /// No description provided for @trainSearchOutboundDate.
  ///
  /// In ko, this message translates to:
  /// **'가는 날'**
  String get trainSearchOutboundDate;

  /// No description provided for @trainSearchReturnDate.
  ///
  /// In ko, this message translates to:
  /// **'오는 날'**
  String get trainSearchReturnDate;

  /// No description provided for @trainSearchDepartureDate.
  ///
  /// In ko, this message translates to:
  /// **'출발일'**
  String get trainSearchDepartureDate;

  /// No description provided for @trainSearchDepartureTime.
  ///
  /// In ko, this message translates to:
  /// **'출발 시각'**
  String get trainSearchDepartureTime;

  /// No description provided for @trainSearchTrainType.
  ///
  /// In ko, this message translates to:
  /// **'열차종류'**
  String get trainSearchTrainType;

  /// No description provided for @trainSearchAllTrainTypes.
  ///
  /// In ko, this message translates to:
  /// **'전체 열차'**
  String get trainSearchAllTrainTypes;

  /// No description provided for @trainSearchSubmit.
  ///
  /// In ko, this message translates to:
  /// **'열차 조회'**
  String get trainSearchSubmit;

  /// No description provided for @trainSearchAllHours.
  ///
  /// In ko, this message translates to:
  /// **'전체 시간'**
  String get trainSearchAllHours;

  /// No description provided for @trainSearchDepartureTimeSheetTitle.
  ///
  /// In ko, this message translates to:
  /// **'출발 시각 선택'**
  String get trainSearchDepartureTimeSheetTitle;

  /// No description provided for @trainSearchTrainTypeSheetTitle.
  ///
  /// In ko, this message translates to:
  /// **'열차종류 선택'**
  String get trainSearchTrainTypeSheetTitle;

  /// No description provided for @trainSearchSwapStations.
  ///
  /// In ko, this message translates to:
  /// **'출발역과 도착역 맞바꾸기'**
  String get trainSearchSwapStations;

  /// No description provided for @trainSearchStationRetry.
  ///
  /// In ko, this message translates to:
  /// **'역 다시 조회'**
  String get trainSearchStationRetry;

  /// No description provided for @trainSearchDepartureStationHint.
  ///
  /// In ko, this message translates to:
  /// **'출발역 입력'**
  String get trainSearchDepartureStationHint;

  /// No description provided for @trainSearchArrivalStationHint.
  ///
  /// In ko, this message translates to:
  /// **'도착역 입력'**
  String get trainSearchArrivalStationHint;

  /// No description provided for @trainSearchFareCheck.
  ///
  /// In ko, this message translates to:
  /// **'운임 확인'**
  String get trainSearchFareCheck;

  /// No description provided for @trainSearchFareCheckKorail.
  ///
  /// In ko, this message translates to:
  /// **'코레일에서 확인'**
  String get trainSearchFareCheckKorail;

  /// No description provided for @trainSearchFareCheckKorailSemantics.
  ///
  /// In ko, this message translates to:
  /// **'운임 코레일 확인'**
  String get trainSearchFareCheckKorailSemantics;

  /// No description provided for @trainSearchSelectStationsError.
  ///
  /// In ko, this message translates to:
  /// **'출발역과 도착역을 선택해 주세요.'**
  String get trainSearchSelectStationsError;

  /// No description provided for @trainSearchSameStationError.
  ///
  /// In ko, this message translates to:
  /// **'서로 다른 출발역과 도착역을 선택해 주세요.'**
  String get trainSearchSameStationError;

  /// No description provided for @trainSearchPastDateAdjusted.
  ///
  /// In ko, this message translates to:
  /// **'가는 날이 지나 오늘로 변경했습니다. 날짜를 확인해 주세요.'**
  String get trainSearchPastDateAdjusted;

  /// No description provided for @trainSearchLoading.
  ///
  /// In ko, this message translates to:
  /// **'기차 검색 중'**
  String get trainSearchLoading;

  /// No description provided for @trainSearchEmptyResults.
  ///
  /// In ko, this message translates to:
  /// **'선택한 조건에 운행 열차가 없습니다.'**
  String get trainSearchEmptyResults;

  /// No description provided for @trainSearchOutboundSection.
  ///
  /// In ko, this message translates to:
  /// **'가는 열차'**
  String get trainSearchOutboundSection;

  /// No description provided for @trainSearchInboundSection.
  ///
  /// In ko, this message translates to:
  /// **'오는 열차'**
  String get trainSearchInboundSection;

  /// No description provided for @trainSearchPrevOutboundDate.
  ///
  /// In ko, this message translates to:
  /// **'가는 날 이전 날짜'**
  String get trainSearchPrevOutboundDate;

  /// No description provided for @trainSearchPrevReturnDate.
  ///
  /// In ko, this message translates to:
  /// **'오는 날 이전 날짜'**
  String get trainSearchPrevReturnDate;

  /// No description provided for @trainSearchPrevDate.
  ///
  /// In ko, this message translates to:
  /// **'이전 날짜'**
  String get trainSearchPrevDate;

  /// No description provided for @trainSearchNextOutboundDate.
  ///
  /// In ko, this message translates to:
  /// **'가는 날 다음 날짜'**
  String get trainSearchNextOutboundDate;

  /// No description provided for @trainSearchNextReturnDate.
  ///
  /// In ko, this message translates to:
  /// **'오는 날 다음 날짜'**
  String get trainSearchNextReturnDate;

  /// No description provided for @trainSearchNextDate.
  ///
  /// In ko, this message translates to:
  /// **'다음 날짜'**
  String get trainSearchNextDate;

  /// No description provided for @trainSearchAll.
  ///
  /// In ko, this message translates to:
  /// **'전체'**
  String get trainSearchAll;

  /// No description provided for @trainSearchNoTrainsForFilter.
  ///
  /// In ko, this message translates to:
  /// **'운행 열차가 없습니다.'**
  String get trainSearchNoTrainsForFilter;

  /// No description provided for @trainSearchAdultStandardClass.
  ///
  /// In ko, this message translates to:
  /// **'어른 일반실'**
  String get trainSearchAdultStandardClass;

  /// No description provided for @trainSearchOfficialBooking.
  ///
  /// In ko, this message translates to:
  /// **'공식 예매'**
  String get trainSearchOfficialBooking;

  /// No description provided for @trainSearchBookAction.
  ///
  /// In ko, this message translates to:
  /// **'예매하기'**
  String get trainSearchBookAction;

  /// No description provided for @trainSearchBookingOpenFailed.
  ///
  /// In ko, this message translates to:
  /// **'코레일 예매 페이지를 열 수 없습니다.'**
  String get trainSearchBookingOpenFailed;

  /// No description provided for @trainSearchTrainDetailTitle.
  ///
  /// In ko, this message translates to:
  /// **'열차 상세'**
  String get trainSearchTrainDetailTitle;

  /// No description provided for @trainSearchBookingNotice.
  ///
  /// In ko, this message translates to:
  /// **'코레일 공식 예매 페이지로 이동합니다.'**
  String get trainSearchBookingNotice;

  /// No description provided for @trainSearchBookOnKorail.
  ///
  /// In ko, this message translates to:
  /// **'코레일에서 예매'**
  String get trainSearchBookOnKorail;

  /// No description provided for @trainSearchErrorStationQueryTooShort.
  ///
  /// In ko, this message translates to:
  /// **'역 이름을 두 글자 이상 입력해 주세요.'**
  String get trainSearchErrorStationQueryTooShort;

  /// No description provided for @trainSearchErrorNetwork.
  ///
  /// In ko, this message translates to:
  /// **'인터넷 연결을 확인한 뒤 다시 시도해 주세요.'**
  String get trainSearchErrorNetwork;

  /// No description provided for @trainSearchErrorStationsInvalidResponse.
  ///
  /// In ko, this message translates to:
  /// **'기차역 정보를 확인하지 못했습니다.'**
  String get trainSearchErrorStationsInvalidResponse;

  /// No description provided for @trainSearchErrorTimetableInvalidResponse.
  ///
  /// In ko, this message translates to:
  /// **'기차 시간표 응답을 확인하지 못했습니다.'**
  String get trainSearchErrorTimetableInvalidResponse;

  /// No description provided for @trainSearchErrorRateLimited.
  ///
  /// In ko, this message translates to:
  /// **'요청이 많습니다. 잠시 후 다시 시도해 주세요.'**
  String get trainSearchErrorRateLimited;

  /// No description provided for @trainSearchErrorUnavailable.
  ///
  /// In ko, this message translates to:
  /// **'기차 검색을 일시적으로 사용할 수 없습니다.'**
  String get trainSearchErrorUnavailable;

  /// No description provided for @trainSearchErrorUnsupportedTrainType.
  ///
  /// In ko, this message translates to:
  /// **'지원하지 않는 열차종입니다.'**
  String get trainSearchErrorUnsupportedTrainType;

  /// No description provided for @trainSearchErrorInvalidArgument.
  ///
  /// In ko, this message translates to:
  /// **'검색 조건을 확인해 주세요.'**
  String get trainSearchErrorInvalidArgument;

  /// No description provided for @trainSearchErrorProviderError.
  ///
  /// In ko, this message translates to:
  /// **'기차 정보 제공기관 응답을 처리하지 못했습니다.'**
  String get trainSearchErrorProviderError;

  /// No description provided for @trainSearchErrorNoValidRows.
  ///
  /// In ko, this message translates to:
  /// **'유효한 열차 시간표를 확인하지 못했습니다.'**
  String get trainSearchErrorNoValidRows;

  /// No description provided for @trainSearchErrorInvalidResponse.
  ///
  /// In ko, this message translates to:
  /// **'기차 검색 응답을 확인하지 못했습니다.'**
  String get trainSearchErrorInvalidResponse;

  /// No description provided for @trainSearchHourFrom.
  ///
  /// In ko, this message translates to:
  /// **'{hour}:00 이후'**
  String trainSearchHourFrom(String hour);

  /// No description provided for @trainSearchArrivalNextDay.
  ///
  /// In ko, this message translates to:
  /// **'다음 날 {time}'**
  String trainSearchArrivalNextDay(String time);

  /// No description provided for @trainSearchArrivalDaysLater.
  ///
  /// In ko, this message translates to:
  /// **'{days, plural, other{{days}일 후 {time}}}'**
  String trainSearchArrivalDaysLater(int days, String time);

  /// No description provided for @trainSearchFareWon.
  ///
  /// In ko, this message translates to:
  /// **'{amount}원'**
  String trainSearchFareWon(String amount);

  /// No description provided for @trainSearchAdultOneFare.
  ///
  /// In ko, this message translates to:
  /// **'성인 1인 {fare}'**
  String trainSearchAdultOneFare(String fare);

  /// No description provided for @trainSearchUnavailableNotice.
  ///
  /// In ko, this message translates to:
  /// **'일부 열차종({types})은 제공기관 응답을 받지 못해 결과에서 제외했습니다.'**
  String trainSearchUnavailableNotice(String types);

  /// No description provided for @trainSearchDateChangeSemantics.
  ///
  /// In ko, this message translates to:
  /// **'{label} {date}, 날짜 변경'**
  String trainSearchDateChangeSemantics(String label, String date);

  /// No description provided for @trainSearchTrainCount.
  ///
  /// In ko, this message translates to:
  /// **'{count, plural, other{{count}편}}'**
  String trainSearchTrainCount(int count);

  /// No description provided for @trainSearchSectionAllSemantics.
  ///
  /// In ko, this message translates to:
  /// **'{section} 전체'**
  String trainSearchSectionAllSemantics(String section);

  /// No description provided for @trainSearchSectionTypeSemantics.
  ///
  /// In ko, this message translates to:
  /// **'{section} {trainType}'**
  String trainSearchSectionTypeSemantics(String section, String trainType);

  /// No description provided for @trainSearchFareSemantics.
  ///
  /// In ko, this message translates to:
  /// **'{prefix}{trainType} {trainNumber}, 어른 일반실 {fare}, 열차 상세 보기'**
  String trainSearchFareSemantics(
    String prefix,
    String trainType,
    String trainNumber,
    String fare,
  );

  /// No description provided for @trainSearchBookingSemantics.
  ///
  /// In ko, this message translates to:
  /// **'{prefix}{trainType} {trainNumber}, {time} 출발, 코레일 예매 페이지 열기'**
  String trainSearchBookingSemantics(
    String prefix,
    String trainType,
    String trainNumber,
    String time,
  );

  /// No description provided for @inquirySubjectGeneral.
  ///
  /// In ko, this message translates to:
  /// **'쉬운 지하철 고객지원 문의'**
  String get inquirySubjectGeneral;

  /// No description provided for @inquirySubjectSecurity.
  ///
  /// In ko, this message translates to:
  /// **'쉬운 지하철 보안 문의'**
  String get inquirySubjectSecurity;

  /// No description provided for @inquiryOpeningMail.
  ///
  /// In ko, this message translates to:
  /// **'메일 앱 여는 중'**
  String get inquiryOpeningMail;

  /// No description provided for @inquirySendByMail.
  ///
  /// In ko, this message translates to:
  /// **'메일로 보내기'**
  String get inquirySendByMail;

  /// No description provided for @inquiryKindSectionTitle.
  ///
  /// In ko, this message translates to:
  /// **'문의 유형'**
  String get inquiryKindSectionTitle;

  /// No description provided for @inquiryKindGeneral.
  ///
  /// In ko, this message translates to:
  /// **'일반 문의'**
  String get inquiryKindGeneral;

  /// No description provided for @inquiryKindGeneralDescription.
  ///
  /// In ko, this message translates to:
  /// **'이용 방법, 오류, 건의'**
  String get inquiryKindGeneralDescription;

  /// No description provided for @inquiryKindSecurity.
  ///
  /// In ko, this message translates to:
  /// **'보안 문의'**
  String get inquiryKindSecurity;

  /// No description provided for @inquiryKindSecurityDescription.
  ///
  /// In ko, this message translates to:
  /// **'보안·개인정보 관련'**
  String get inquiryKindSecurityDescription;

  /// No description provided for @inquirySubjectLabel.
  ///
  /// In ko, this message translates to:
  /// **'제목'**
  String get inquirySubjectLabel;

  /// No description provided for @inquiryBodyLabel.
  ///
  /// In ko, this message translates to:
  /// **'내용 *'**
  String get inquiryBodyLabel;

  /// No description provided for @inquiryBodyHint.
  ///
  /// In ko, this message translates to:
  /// **'어떤 도움이 필요한지 적어 주세요.'**
  String get inquiryBodyHint;

  /// No description provided for @inquiryEmailMissingNotice.
  ///
  /// In ko, this message translates to:
  /// **'지금은 문의 메일을 보낼 주소를 확인할 수 없어요. 잠시 후 다시 시도해 주세요.'**
  String get inquiryEmailMissingNotice;

  /// No description provided for @inquiryMailtoHint.
  ///
  /// In ko, this message translates to:
  /// **'보내기를 누르면 메일 앱이 열립니다.'**
  String get inquiryMailtoHint;

  /// No description provided for @inquiryEmailMissingSnack.
  ///
  /// In ko, this message translates to:
  /// **'문의 메일 주소를 확인할 수 없어요.'**
  String get inquiryEmailMissingSnack;

  /// No description provided for @inquirySecurityNoticeTitle.
  ///
  /// In ko, this message translates to:
  /// **'보안 문의 안내'**
  String get inquirySecurityNoticeTitle;

  /// No description provided for @inquirySecurityNoticeContact.
  ///
  /// In ko, this message translates to:
  /// **'앱 보안이나 개인정보가 걱정되면 문의로 알려주세요.'**
  String get inquirySecurityNoticeContact;

  /// No description provided for @inquirySecurityNoticeScope.
  ///
  /// In ko, this message translates to:
  /// **'위치, 제보 사진, 알림, 개인정보 관련 걱정도 함께 보내 주세요.'**
  String get inquirySecurityNoticeScope;

  /// No description provided for @supportDataDeletionEmailSubject.
  ///
  /// In ko, this message translates to:
  /// **'쉬운 지하철 내 정보 삭제 요청'**
  String get supportDataDeletionEmailSubject;

  /// No description provided for @supportDataDeletionEmailAction.
  ///
  /// In ko, this message translates to:
  /// **'이메일 보내기'**
  String get supportDataDeletionEmailAction;

  /// No description provided for @supportInquirySubtitle.
  ///
  /// In ko, this message translates to:
  /// **'이용 중 불편한 점과 의견 접수'**
  String get supportInquirySubtitle;

  /// No description provided for @supportServiceInfoSubtitle.
  ///
  /// In ko, this message translates to:
  /// **'앱 버전, 이용약관, 안내'**
  String get supportServiceInfoSubtitle;

  /// No description provided for @supportGuideSectionTitle.
  ///
  /// In ko, this message translates to:
  /// **'주요 기능 안내'**
  String get supportGuideSectionTitle;

  /// No description provided for @supportGuideMapTitle.
  ///
  /// In ko, this message translates to:
  /// **'노선도와 역 둘러보기'**
  String get supportGuideMapTitle;

  /// No description provided for @supportGuideMapSubtitle.
  ///
  /// In ko, this message translates to:
  /// **'노선도에서 역을 눌러 실시간 도착, 시간표, 출구 위치 확인'**
  String get supportGuideMapSubtitle;

  /// No description provided for @supportGuideRouteTitle.
  ///
  /// In ko, this message translates to:
  /// **'이동 조건 맞춤 길찾기'**
  String get supportGuideRouteTitle;

  /// No description provided for @supportGuideRouteSubtitle.
  ///
  /// In ko, this message translates to:
  /// **'출발역과 도착역, 계단 없이 또는 휠체어 이용 조건으로 경로 검색'**
  String get supportGuideRouteSubtitle;

  /// No description provided for @supportGuideReportTitle.
  ///
  /// In ko, this message translates to:
  /// **'고장 시설 제보하기'**
  String get supportGuideReportTitle;

  /// No description provided for @supportGuideReportSubtitle.
  ///
  /// In ko, this message translates to:
  /// **'고장 난 엘리베이터나 리프트를 역 화면에서 사진과 함께 제보'**
  String get supportGuideReportSubtitle;

  /// No description provided for @supportSectionLinksTitle.
  ///
  /// In ko, this message translates to:
  /// **'문의와 서비스 안내'**
  String get supportSectionLinksTitle;

  /// No description provided for @supportSectionPrivacyTitle.
  ///
  /// In ko, this message translates to:
  /// **'내 정보와 개인정보'**
  String get supportSectionPrivacyTitle;

  /// No description provided for @inquiryMailOpenFailed.
  ///
  /// In ko, this message translates to:
  /// **'메일 앱을 열 수 없어요. 직접 보내 주세요: {email}'**
  String inquiryMailOpenFailed(String email);

  /// No description provided for @inquirySecurityNoticeSemantics.
  ///
  /// In ko, this message translates to:
  /// **'{title}, {contact} {scope}'**
  String inquirySecurityNoticeSemantics(
    String title,
    String contact,
    String scope,
  );

  /// No description provided for @supportLinkOpenFailed.
  ///
  /// In ko, this message translates to:
  /// **'연결할 수 없습니다. 직접 확인해 주세요: {target}'**
  String supportLinkOpenFailed(String target);

  /// No description provided for @userDataDeletionFailed.
  ///
  /// In ko, this message translates to:
  /// **'정보 삭제를 완료하지 못했어요. 잠시 후 다시 시도해 주세요.'**
  String get userDataDeletionFailed;

  /// No description provided for @userDataDeletionRequestTitle.
  ///
  /// In ko, this message translates to:
  /// **'내 정보 삭제 요청'**
  String get userDataDeletionRequestTitle;

  /// No description provided for @userDataDeletionRequestHelper.
  ///
  /// In ko, this message translates to:
  /// **'메일로 삭제를 문의합니다.'**
  String get userDataDeletionRequestHelper;

  /// No description provided for @userDataDeletionRequestSummary.
  ///
  /// In ko, this message translates to:
  /// **'삭제가 필요한 정보와 방법을 지원 메일로 문의합니다.'**
  String get userDataDeletionRequestSummary;

  /// No description provided for @userDataDeletionRequestConfirm.
  ///
  /// In ko, this message translates to:
  /// **'내 정보 삭제 요청 메일을 보낼까요?'**
  String get userDataDeletionRequestConfirm;

  /// No description provided for @userDataDeletionDeviceTitle.
  ///
  /// In ko, this message translates to:
  /// **'이 기기의 앱 정보 삭제'**
  String get userDataDeletionDeviceTitle;

  /// No description provided for @userDataDeletionDeviceHelper.
  ///
  /// In ko, this message translates to:
  /// **'이 기기에서 지울 정보를 확인합니다.'**
  String get userDataDeletionDeviceHelper;

  /// No description provided for @userDataDeletionDeviceSummary.
  ///
  /// In ko, this message translates to:
  /// **'즐겨찾기, 최근 검색, 이동 조건, 화면 설정이 이 기기에서 지워져요.'**
  String get userDataDeletionDeviceSummary;

  /// No description provided for @userDataDeletionDeviceExceptionNote.
  ///
  /// In ko, this message translates to:
  /// **'이미 보낸 시설 제보와 사진은 그대로 남아요.'**
  String get userDataDeletionDeviceExceptionNote;

  /// No description provided for @userDataDeletionDeviceConfirm.
  ///
  /// In ko, this message translates to:
  /// **'이 기기의 즐겨찾기·최근 검색·설정이 지워지고 되돌릴 수 없어요.'**
  String get userDataDeletionDeviceConfirm;

  /// No description provided for @userDataDeletionRemoteTitle.
  ///
  /// In ko, this message translates to:
  /// **'보낸 정보 삭제'**
  String get userDataDeletionRemoteTitle;

  /// No description provided for @userDataDeletionRemoteHelper.
  ///
  /// In ko, this message translates to:
  /// **'보낸 정보 삭제 범위를 확인합니다.'**
  String get userDataDeletionRemoteHelper;

  /// No description provided for @userDataDeletionRemoteSummary.
  ///
  /// In ko, this message translates to:
  /// **'보낸 제보와 사진, 즐겨찾기, 이동 조건이 삭제되거나 익명 처리돼요.'**
  String get userDataDeletionRemoteSummary;

  /// No description provided for @userDataDeletionRemoteConfirm.
  ///
  /// In ko, this message translates to:
  /// **'보낸 정보와 설정이 삭제·익명 처리되고 되돌릴 수 없어요.'**
  String get userDataDeletionRemoteConfirm;

  /// No description provided for @userDataDeletionBothTitle.
  ///
  /// In ko, this message translates to:
  /// **'내 정보 삭제'**
  String get userDataDeletionBothTitle;

  /// No description provided for @userDataDeletionBothHelper.
  ///
  /// In ko, this message translates to:
  /// **'삭제 범위를 확인합니다.'**
  String get userDataDeletionBothHelper;

  /// No description provided for @userDataDeletionBothSummary.
  ///
  /// In ko, this message translates to:
  /// **'이 기기의 즐겨찾기·최근 검색·설정과 보낸 제보·사진이 삭제되거나 익명 처리돼요.'**
  String get userDataDeletionBothSummary;

  /// No description provided for @userDataDeletionBothConfirm.
  ///
  /// In ko, this message translates to:
  /// **'이 기기와 보낸 정보가 삭제·익명 처리되고 되돌릴 수 없어요.'**
  String get userDataDeletionBothConfirm;

  /// No description provided for @userDataDeletionIrreversible.
  ///
  /// In ko, this message translates to:
  /// **'삭제 후에는 되돌릴 수 없어요.'**
  String get userDataDeletionIrreversible;

  /// No description provided for @userDataDeletionDeleting.
  ///
  /// In ko, this message translates to:
  /// **'삭제 중'**
  String get userDataDeletionDeleting;

  /// No description provided for @userDataDeletionCheckBeforeTitle.
  ///
  /// In ko, this message translates to:
  /// **'삭제 전에 확인해 주세요'**
  String get userDataDeletionCheckBeforeTitle;

  /// No description provided for @userDataDeletionConfirmDialogTitle.
  ///
  /// In ko, this message translates to:
  /// **'정말 삭제할까요?'**
  String get userDataDeletionConfirmDialogTitle;

  /// No description provided for @userDataDeletionDeleteAction.
  ///
  /// In ko, this message translates to:
  /// **'삭제'**
  String get userDataDeletionDeleteAction;

  /// No description provided for @userDataDeletionResultTitle.
  ///
  /// In ko, this message translates to:
  /// **'삭제 완료'**
  String get userDataDeletionResultTitle;

  /// No description provided for @userDataDeletionRestart.
  ///
  /// In ko, this message translates to:
  /// **'처음부터 시작'**
  String get userDataDeletionRestart;

  /// No description provided for @userDataDeletionResultHeading.
  ///
  /// In ko, this message translates to:
  /// **'내 정보가 삭제됐어요'**
  String get userDataDeletionResultHeading;

  /// No description provided for @userDataDeletionResultBody.
  ///
  /// In ko, this message translates to:
  /// **'앱이 처음 사용하는 상태로 돌아갑니다.'**
  String get userDataDeletionResultBody;

  /// No description provided for @userDataDeletionGuideSection.
  ///
  /// In ko, this message translates to:
  /// **'이용 안내'**
  String get userDataDeletionGuideSection;

  /// No description provided for @userDataDeletionResultGuide.
  ///
  /// In ko, this message translates to:
  /// **'노선도와 역 정보는 계속 제공합니다'**
  String get userDataDeletionResultGuide;

  /// No description provided for @onboardingStartHeadlinePrefix.
  ///
  /// In ko, this message translates to:
  /// **'빠른 길보다\n'**
  String get onboardingStartHeadlinePrefix;

  /// No description provided for @onboardingStartHeadlineHighlight.
  ///
  /// In ko, this message translates to:
  /// **'갈 수 있는 길'**
  String get onboardingStartHeadlineHighlight;

  /// No description provided for @onboardingStartHeadlineSuffix.
  ///
  /// In ko, this message translates to:
  /// **'을\n안내합니다'**
  String get onboardingStartHeadlineSuffix;

  /// No description provided for @onboardingStartAction.
  ///
  /// In ko, this message translates to:
  /// **'시작하기'**
  String get onboardingStartAction;

  /// No description provided for @onboardingLocationPermission.
  ///
  /// In ko, this message translates to:
  /// **'현재 위치'**
  String get onboardingLocationPermission;

  /// No description provided for @onboardingNotificationPermission.
  ///
  /// In ko, this message translates to:
  /// **'알림'**
  String get onboardingNotificationPermission;

  /// No description provided for @onboardingStartWithDefaults.
  ///
  /// In ko, this message translates to:
  /// **'이대로 시작'**
  String get onboardingStartWithDefaults;

  /// No description provided for @onboardingMobilityQuestion.
  ///
  /// In ko, this message translates to:
  /// **'어떻게 걸으세요?'**
  String get onboardingMobilityQuestion;

  /// No description provided for @onboardingPermissionPrompt.
  ///
  /// In ko, this message translates to:
  /// **'위치와 알림 권한을 설정하세요'**
  String get onboardingPermissionPrompt;

  /// No description provided for @onboardingPermissionPromptLocationOnly.
  ///
  /// In ko, this message translates to:
  /// **'가까운 역을 바로 찾습니다.'**
  String get onboardingPermissionPromptLocationOnly;

  /// No description provided for @onboardingNotificationFailureNextAction.
  ///
  /// In ko, this message translates to:
  /// **'나중에 알림 설정에서 다시 켜세요.'**
  String get onboardingNotificationFailureNextAction;

  /// No description provided for @onboardingLaterAction.
  ///
  /// In ko, this message translates to:
  /// **'나중에 설정'**
  String get onboardingLaterAction;

  /// No description provided for @onboardingBackTooltip.
  ///
  /// In ko, this message translates to:
  /// **'이전 단계'**
  String get onboardingBackTooltip;

  /// No description provided for @attributionTitle.
  ///
  /// In ko, this message translates to:
  /// **'데이터 및 지도 출처'**
  String get attributionTitle;

  /// No description provided for @attributionLoadFailedTitle.
  ///
  /// In ko, this message translates to:
  /// **'자료 제공 정보를 불러오지 못했어요'**
  String get attributionLoadFailedTitle;

  /// No description provided for @attributionLoadFailedSubtitle.
  ///
  /// In ko, this message translates to:
  /// **'앱을 다시 열고, 계속 보이지 않으면 고객지원에 알려 주세요.'**
  String get attributionLoadFailedSubtitle;

  /// No description provided for @attributionInfoTitle.
  ///
  /// In ko, this message translates to:
  /// **'자료 안내'**
  String get attributionInfoTitle;

  /// No description provided for @attributionInfoSubtitle.
  ///
  /// In ko, this message translates to:
  /// **'지도와 길·시설 안내는 공식·공개 자료 기준입니다.'**
  String get attributionInfoSubtitle;

  /// No description provided for @attributionSectionMaps.
  ///
  /// In ko, this message translates to:
  /// **'노선도'**
  String get attributionSectionMaps;

  /// No description provided for @attributionSectionSources.
  ///
  /// In ko, this message translates to:
  /// **'길·시설 안내에 쓰는 자료'**
  String get attributionSectionSources;

  /// No description provided for @attributionMapFallbackName.
  ///
  /// In ko, this message translates to:
  /// **'지도'**
  String get attributionMapFallbackName;

  /// No description provided for @attributionMapSubtitle.
  ///
  /// In ko, this message translates to:
  /// **'쉬운 지하철이 직접 그린 노선도예요.'**
  String get attributionMapSubtitle;

  /// No description provided for @attributionSourceFallbackName.
  ///
  /// In ko, this message translates to:
  /// **'자료'**
  String get attributionSourceFallbackName;

  /// No description provided for @attributionRowAttribution.
  ///
  /// In ko, this message translates to:
  /// **'출처 표기'**
  String get attributionRowAttribution;

  /// No description provided for @attributionRowDate.
  ///
  /// In ko, this message translates to:
  /// **'기준일'**
  String get attributionRowDate;

  /// No description provided for @attributionRowLicense.
  ///
  /// In ko, this message translates to:
  /// **'이용 조건'**
  String get attributionRowLicense;

  /// No description provided for @attributionRowRetrievedAt.
  ///
  /// In ko, this message translates to:
  /// **'자료 받은 날'**
  String get attributionRowRetrievedAt;

  /// No description provided for @attributionRowObservedUpdatedAt.
  ///
  /// In ko, this message translates to:
  /// **'자료 확인일'**
  String get attributionRowObservedUpdatedAt;

  /// No description provided for @attributionRowEvidenceUrl.
  ///
  /// In ko, this message translates to:
  /// **'안내 페이지'**
  String get attributionRowEvidenceUrl;

  /// No description provided for @attributionMapTitle.
  ///
  /// In ko, this message translates to:
  /// **'{name} 노선도'**
  String attributionMapTitle(String name);

  /// No description provided for @noticeRefreshFailed.
  ///
  /// In ko, this message translates to:
  /// **'최신 공지를 불러오지 못했어요. 잠시 후 다시 시도해 주세요.'**
  String get noticeRefreshFailed;

  /// No description provided for @noticeLoadFailedTitle.
  ///
  /// In ko, this message translates to:
  /// **'공지사항을 불러오지 못했어요'**
  String get noticeLoadFailedTitle;

  /// No description provided for @noticeLoadFailedSubtitle.
  ///
  /// In ko, this message translates to:
  /// **'잠시 후 다시 시도해 주세요.'**
  String get noticeLoadFailedSubtitle;

  /// No description provided for @noticeSeverityDisruption.
  ///
  /// In ko, this message translates to:
  /// **'운행 장애'**
  String get noticeSeverityDisruption;

  /// No description provided for @noticeEmpty.
  ///
  /// In ko, this message translates to:
  /// **'지금은 공지사항이 없어요'**
  String get noticeEmpty;

  /// No description provided for @serviceInfoTermsOfService.
  ///
  /// In ko, this message translates to:
  /// **'서비스 이용약관'**
  String get serviceInfoTermsOfService;

  /// No description provided for @serviceInfoPrivacyPolicy.
  ///
  /// In ko, this message translates to:
  /// **'개인정보 처리방침'**
  String get serviceInfoPrivacyPolicy;

  /// No description provided for @serviceInfoLocationTerms.
  ///
  /// In ko, this message translates to:
  /// **'위치정보 이용약관'**
  String get serviceInfoLocationTerms;

  /// No description provided for @serviceInfoDataSources.
  ///
  /// In ko, this message translates to:
  /// **'정보제공처'**
  String get serviceInfoDataSources;

  /// No description provided for @serviceInfoOpenSourceLicenses.
  ///
  /// In ko, this message translates to:
  /// **'오픈 소스 라이선스'**
  String get serviceInfoOpenSourceLicenses;

  /// No description provided for @serviceInfoSectionPolicies.
  ///
  /// In ko, this message translates to:
  /// **'약관 및 정책'**
  String get serviceInfoSectionPolicies;

  /// No description provided for @serviceInfoFreshnessNotice.
  ///
  /// In ko, this message translates to:
  /// **'최신 정보를 확인하려면 인터넷에 연결해 주세요.'**
  String get serviceInfoFreshnessNotice;

  /// No description provided for @serviceInfoDocumentOpenFailed.
  ///
  /// In ko, this message translates to:
  /// **'문서를 열 수 없어요. 잠시 후 다시 시도해 주세요.'**
  String get serviceInfoDocumentOpenFailed;

  /// No description provided for @openSourceLicensesOther.
  ///
  /// In ko, this message translates to:
  /// **'기타'**
  String get openSourceLicensesOther;

  /// No description provided for @openSourceLicensesLoadFailed.
  ///
  /// In ko, this message translates to:
  /// **'오픈 소스 정보를 불러오지 못했어요.'**
  String get openSourceLicensesLoadFailed;

  /// No description provided for @openSourceLicensesEmpty.
  ///
  /// In ko, this message translates to:
  /// **'등록된 오픈 소스 고지가 없어요.'**
  String get openSourceLicensesEmpty;

  /// No description provided for @openSourceLicensesNoticeTitle.
  ///
  /// In ko, this message translates to:
  /// **'OSS Notice | EasySubway'**
  String get openSourceLicensesNoticeTitle;

  /// No description provided for @openSourceLicensesNoticeBody.
  ///
  /// In ko, this message translates to:
  /// **'쉬운 지하철은 아래 오픈 소스 소프트웨어를 사용합니다.'**
  String get openSourceLicensesNoticeBody;

  /// No description provided for @openSourceLicensesCopyright.
  ///
  /// In ko, this message translates to:
  /// **'© 2026 아퀼라 소프트웨어'**
  String get openSourceLicensesCopyright;

  /// No description provided for @transferWalkTimeIntro.
  ///
  /// In ko, this message translates to:
  /// **'내 걸음 속도에 맞는 환승 도보 시간을 선택해 주세요. 선택된 걸음을 반영하여 환승 도보 시간을 안내합니다.'**
  String get transferWalkTimeIntro;

  /// No description provided for @journeyExcludedLinesIntro.
  ///
  /// In ko, this message translates to:
  /// **'길찾기 제외할 노선을 선택하세요. 선택된 노선은 길찾기 시 제외됩니다. (단, 수도권에 한해 제공됩니다.)'**
  String get journeyExcludedLinesIntro;

  /// No description provided for @journeyExcludedLinesExpress.
  ///
  /// In ko, this message translates to:
  /// **'급행열차'**
  String get journeyExcludedLinesExpress;

  /// No description provided for @journeyExcludedLinesLocal.
  ///
  /// In ko, this message translates to:
  /// **'일반열차'**
  String get journeyExcludedLinesLocal;

  /// No description provided for @journeyExcludedLinesExclude.
  ///
  /// In ko, this message translates to:
  /// **'제외하기'**
  String get journeyExcludedLinesExclude;

  /// No description provided for @journeyExcludedLinesUnexclude.
  ///
  /// In ko, this message translates to:
  /// **'제외 해제'**
  String get journeyExcludedLinesUnexclude;

  /// No description provided for @errorReferenceAction.
  ///
  /// In ko, this message translates to:
  /// **'참조 번호'**
  String get errorReferenceAction;

  /// No description provided for @errorReferenceTitle.
  ///
  /// In ko, this message translates to:
  /// **'문의 시 참조 번호'**
  String get errorReferenceTitle;

  /// No description provided for @errorReferenceCopyTooltip.
  ///
  /// In ko, this message translates to:
  /// **'참조 번호 복사'**
  String get errorReferenceCopyTooltip;

  /// No description provided for @errorReferenceCopied.
  ///
  /// In ko, this message translates to:
  /// **'참조 번호를 복사했어요.'**
  String get errorReferenceCopied;

  /// No description provided for @errorInvalidRequest.
  ///
  /// In ko, this message translates to:
  /// **'요청 값을 확인해야 합니다.'**
  String get errorInvalidRequest;

  /// No description provided for @errorResourceNotFound.
  ///
  /// In ko, this message translates to:
  /// **'요청한 리소스를 찾을 수 없습니다.'**
  String get errorResourceNotFound;

  /// No description provided for @errorConflict.
  ///
  /// In ko, this message translates to:
  /// **'요청을 처리할 수 없습니다. 잠시 후 다시 시도해 주세요.'**
  String get errorConflict;

  /// No description provided for @errorUnreadableBody.
  ///
  /// In ko, this message translates to:
  /// **'요청 본문을 확인해야 합니다.'**
  String get errorUnreadableBody;

  /// No description provided for @errorInternalError.
  ///
  /// In ko, this message translates to:
  /// **'일시적인 문제가 발생했어요. 잠시 후 다시 시도해 주세요.'**
  String get errorInternalError;

  /// No description provided for @errorRouteSessionAttestationRejected.
  ///
  /// In ko, this message translates to:
  /// **'ITX 시간표를 불러올 수 없어요'**
  String get errorRouteSessionAttestationRejected;

  /// No description provided for @errorRouteSessionAttestationUnavailable.
  ///
  /// In ko, this message translates to:
  /// **'ITX 시간표를 불러올 수 없어요'**
  String get errorRouteSessionAttestationUnavailable;

  /// No description provided for @errorItxTimetableUnavailable.
  ///
  /// In ko, this message translates to:
  /// **'ITX 시간표를 불러올 수 없어요'**
  String get errorItxTimetableUnavailable;

  /// No description provided for @errorRouteScopeInvalid.
  ///
  /// In ko, this message translates to:
  /// **'지원하지 않는 경로예요'**
  String get errorRouteScopeInvalid;

  /// No description provided for @errorRouteSessionRequired.
  ///
  /// In ko, this message translates to:
  /// **'다시 시도'**
  String get errorRouteSessionRequired;

  /// No description provided for @errorRouteRateLimited.
  ///
  /// In ko, this message translates to:
  /// **'잠시 후 다시 시도'**
  String get errorRouteRateLimited;

  /// No description provided for @errorRouteOriginForbidden.
  ///
  /// In ko, this message translates to:
  /// **'접근이 제한되었어요'**
  String get errorRouteOriginForbidden;

  /// No description provided for @errorFallbackUser.
  ///
  /// In ko, this message translates to:
  /// **'요청을 완료하지 못했어요. 잠시 후 다시 시도해 주세요.'**
  String get errorFallbackUser;

  /// No description provided for @errorFallbackSystem.
  ///
  /// In ko, this message translates to:
  /// **'일시적인 문제가 발생했어요. 잠시 후 다시 시도해 주세요.'**
  String get errorFallbackSystem;

  /// No description provided for @errorFallbackDependency.
  ///
  /// In ko, this message translates to:
  /// **'외부 서비스를 잠시 사용할 수 없어요. 잠시 후 다시 시도해 주세요.'**
  String get errorFallbackDependency;

  /// No description provided for @nextTrainWidgetConfigTitle.
  ///
  /// In ko, this message translates to:
  /// **'위젯 역 선택'**
  String get nextTrainWidgetConfigTitle;

  /// No description provided for @nextTrainWidgetConfigEmpty.
  ///
  /// In ko, this message translates to:
  /// **'시간표가 있는 즐겨찾기 역이 없어요.'**
  String get nextTrainWidgetConfigEmpty;

  /// No description provided for @nextTrainWidgetConfigPrompt.
  ///
  /// In ko, this message translates to:
  /// **'홈 화면에 표시할 역과 노선을 선택해 주세요.'**
  String get nextTrainWidgetConfigPrompt;

  /// No description provided for @nextTrainWidgetConfigFailed.
  ///
  /// In ko, this message translates to:
  /// **'위젯을 설정하지 못했어요.'**
  String get nextTrainWidgetConfigFailed;

  /// No description provided for @nextTrainWidgetStatusUnavailable.
  ///
  /// In ko, this message translates to:
  /// **'시간표를 확인할 수 없어요.'**
  String get nextTrainWidgetStatusUnavailable;

  /// No description provided for @notificationNewBarTitle.
  ///
  /// In ko, this message translates to:
  /// **'새로운 알림이 있어요'**
  String get notificationNewBarTitle;

  /// No description provided for @notificationNewBarAction.
  ///
  /// In ko, this message translates to:
  /// **'알림 보기'**
  String get notificationNewBarAction;

  /// No description provided for @notificationNewBarSemantics.
  ///
  /// In ko, this message translates to:
  /// **'새로운 알림이 있어요, 알림 보기'**
  String get notificationNewBarSemantics;

  /// No description provided for @dateTimeYearMonthDay.
  ///
  /// In ko, this message translates to:
  /// **'{year}년 {month}월 {day}일'**
  String dateTimeYearMonthDay(int year, int month, int day);

  /// No description provided for @dateTimeMonthDayTime.
  ///
  /// In ko, this message translates to:
  /// **'{month}월 {day}일 {hour}:{minute}'**
  String dateTimeMonthDayTime(int month, int day, String hour, String minute);

  /// No description provided for @dateTimeSpokenYearMonthDay.
  ///
  /// In ko, this message translates to:
  /// **'{year}년 {month}월 {day}일'**
  String dateTimeSpokenYearMonthDay(int year, int month, int day);

  /// No description provided for @dateTimeSpokenMonthDay.
  ///
  /// In ko, this message translates to:
  /// **'{month}월 {day}일'**
  String dateTimeSpokenMonthDay(int month, int day);

  /// No description provided for @dateTimeShortMonthDay.
  ///
  /// In ko, this message translates to:
  /// **'{month}. {day}.'**
  String dateTimeShortMonthDay(int month, int day);

  /// No description provided for @dateTimeShortYearMonthDay.
  ///
  /// In ko, this message translates to:
  /// **'{year}. {month}. {day}.'**
  String dateTimeShortYearMonthDay(int year, int month, int day);

  /// No description provided for @clockHourMinute.
  ///
  /// In ko, this message translates to:
  /// **'{period} {hour}:{minute}'**
  String clockHourMinute(String period, int hour, String minute);

  /// No description provided for @spokenClockHourMinute.
  ///
  /// In ko, this message translates to:
  /// **'{period} {hour}시 {minute}분'**
  String spokenClockHourMinute(String period, int hour, int minute);

  /// No description provided for @timePeriodAm.
  ///
  /// In ko, this message translates to:
  /// **'오전'**
  String get timePeriodAm;

  /// No description provided for @timePeriodPm.
  ///
  /// In ko, this message translates to:
  /// **'오후'**
  String get timePeriodPm;

  /// No description provided for @startupLoadingLabel.
  ///
  /// In ko, this message translates to:
  /// **'쉬운 지하철을 불러오는 중'**
  String get startupLoadingLabel;

  /// No description provided for @appVersionBuildOnly.
  ///
  /// In ko, this message translates to:
  /// **'빌드 {build}'**
  String appVersionBuildOnly(String build);

  /// No description provided for @appVersionVersionOnly.
  ///
  /// In ko, this message translates to:
  /// **'앱 버전 {version}'**
  String appVersionVersionOnly(String version);

  /// No description provided for @appVersionVersionAndBuild.
  ///
  /// In ko, this message translates to:
  /// **'앱 버전 {version} · 빌드 {build}'**
  String appVersionVersionAndBuild(String version, String build);

  /// No description provided for @onboardingSaveFailed.
  ///
  /// In ko, this message translates to:
  /// **'설정을 저장하지 못했어요. 다시 시도해 주세요.'**
  String get onboardingSaveFailed;

  /// No description provided for @datapackConsentTitle.
  ///
  /// In ko, this message translates to:
  /// **'새 지하철 데이터'**
  String get datapackConsentTitle;

  /// No description provided for @datapackConsentMessage.
  ///
  /// In ko, this message translates to:
  /// **'{megabytes} 정도의 새 이동 정보가 있어요. 지금 받을까요?'**
  String datapackConsentMessage(String megabytes);

  /// No description provided for @datapackConsentWifi.
  ///
  /// In ko, this message translates to:
  /// **'Wi-Fi에서 자동으로 받기'**
  String get datapackConsentWifi;

  /// No description provided for @datapackConsentNow.
  ///
  /// In ko, this message translates to:
  /// **'지금 받기'**
  String get datapackConsentNow;

  /// No description provided for @datapackConsentFailed.
  ///
  /// In ko, this message translates to:
  /// **'지금 받지 못했어요. Wi-Fi 연결 시 자동으로 받습니다.'**
  String get datapackConsentFailed;

  /// No description provided for @nearbyStationPrevious.
  ///
  /// In ko, this message translates to:
  /// **'이전역 {name}'**
  String nearbyStationPrevious(String name);

  /// No description provided for @nearbyStationCurrent.
  ///
  /// In ko, this message translates to:
  /// **'현재역 {name}'**
  String nearbyStationCurrent(String name);

  /// No description provided for @nearbyStationNext.
  ///
  /// In ko, this message translates to:
  /// **'다음역 {name}'**
  String nearbyStationNext(String name);

  /// No description provided for @nearbyStationDetailSuffix.
  ///
  /// In ko, this message translates to:
  /// **'{label}, 상세 보기'**
  String nearbyStationDetailSuffix(String label);

  /// No description provided for @searchFieldClearTooltip.
  ///
  /// In ko, this message translates to:
  /// **'텍스트 지우기'**
  String get searchFieldClearTooltip;

  /// No description provided for @adLabel.
  ///
  /// In ko, this message translates to:
  /// **'광고'**
  String get adLabel;

  /// No description provided for @adDevPreview.
  ///
  /// In ko, this message translates to:
  /// **'광고 미리보기 (개발용)'**
  String get adDevPreview;

  /// No description provided for @adDevPlaceholder.
  ///
  /// In ko, this message translates to:
  /// **'표준 배너 규격 자리표시 텍스트'**
  String get adDevPlaceholder;

  /// No description provided for @facilityReportPhotoTooLarge.
  ///
  /// In ko, this message translates to:
  /// **'사진이 너무 큽니다. 다른 사진을 선택해 주세요.'**
  String get facilityReportPhotoTooLarge;

  /// No description provided for @favoriteStationSaveFailed.
  ///
  /// In ko, this message translates to:
  /// **'즐겨찾기 역을 저장하지 못했어요.'**
  String get favoriteStationSaveFailed;

  /// No description provided for @favoriteFacilityChangeFailed.
  ///
  /// In ko, this message translates to:
  /// **'즐겨찾기 시설을 바꾸지 못했어요.'**
  String get favoriteFacilityChangeFailed;

  /// No description provided for @searchLocationDisabled.
  ///
  /// In ko, this message translates to:
  /// **'휴대전화의 위치 기능을 켜 주세요. 가까운 역을 찾는 데 필요합니다.'**
  String get searchLocationDisabled;

  /// No description provided for @searchLocationQualityUnavailable.
  ///
  /// In ko, this message translates to:
  /// **'현재 위치 정확도 정보를 확인하지 못했어요. 출발역을 직접 선택해 주세요.'**
  String get searchLocationQualityUnavailable;

  /// No description provided for @searchLocationQualityStale.
  ///
  /// In ko, this message translates to:
  /// **'현재 위치가 오래되어 가까운 역을 정확히 찾기 어려워요. 출발역을 직접 선택해 주세요.'**
  String get searchLocationQualityStale;

  /// No description provided for @searchLocationQualityCoarse.
  ///
  /// In ko, this message translates to:
  /// **'현재 위치 정확도가 낮아 가까운 역을 정확히 찾기 어려워요. 출발역을 직접 선택해 주세요.'**
  String get searchLocationQualityCoarse;

  /// No description provided for @searchLocationQualityMocked.
  ///
  /// In ko, this message translates to:
  /// **'모의 위치는 가까운 역 찾기에 사용할 수 없어요. 출발역을 직접 선택해 주세요.'**
  String get searchLocationQualityMocked;

  /// No description provided for @networkMapRegionChangeLocked.
  ///
  /// In ko, this message translates to:
  /// **'경로를 정한 뒤에는 지역을 바꿀 수 없어요.'**
  String get networkMapRegionChangeLocked;

  /// No description provided for @searchNearbyLoadFailed.
  ///
  /// In ko, this message translates to:
  /// **'주변 역을 불러오지 못했어요.'**
  String get searchNearbyLoadFailed;

  /// No description provided for @apiErrorTimeout.
  ///
  /// In ko, this message translates to:
  /// **'연결 시간이 초과되었습니다. 잠시 후 다시 시도해 주세요.'**
  String get apiErrorTimeout;

  /// No description provided for @apiErrorNetwork.
  ///
  /// In ko, this message translates to:
  /// **'인터넷 연결을 확인하지 못했어요. 연결 상태를 확인해 주세요.'**
  String get apiErrorNetwork;

  /// No description provided for @apiErrorRequestFailed.
  ///
  /// In ko, this message translates to:
  /// **'요청을 완료하지 못했어요. 잠시 후 다시 시도해 주세요.'**
  String get apiErrorRequestFailed;

  /// No description provided for @apiErrorResponseTooLarge.
  ///
  /// In ko, this message translates to:
  /// **'받은 정보가 너무 커서 처리하지 못했어요.'**
  String get apiErrorResponseTooLarge;

  /// No description provided for @apiErrorResponseUnreadable.
  ///
  /// In ko, this message translates to:
  /// **'받은 정보를 읽지 못했어요. 잠시 후 다시 시도해 주세요.'**
  String get apiErrorResponseUnreadable;

  /// No description provided for @apiErrorRedirect.
  ///
  /// In ko, this message translates to:
  /// **'리다이렉트 응답은 허용되지 않습니다.'**
  String get apiErrorRedirect;

  /// No description provided for @apiErrorInvalidPath.
  ///
  /// In ko, this message translates to:
  /// **'허용되지 않은 요청 경로입니다.'**
  String get apiErrorInvalidPath;

  /// No description provided for @apiErrorInvalidTarget.
  ///
  /// In ko, this message translates to:
  /// **'허용되지 않은 요청 대상입니다.'**
  String get apiErrorInvalidTarget;

  /// No description provided for @apiErrorUnsafeUrl.
  ///
  /// In ko, this message translates to:
  /// **'안전하지 않은 연결 주소입니다.'**
  String get apiErrorUnsafeUrl;

  /// No description provided for @apiErrorHttpsRequired.
  ///
  /// In ko, this message translates to:
  /// **'HTTPS 연결이 필요합니다.'**
  String get apiErrorHttpsRequired;

  /// No description provided for @realtimeInfoUnavailable.
  ///
  /// In ko, this message translates to:
  /// **'실시간 정보를 불러오지 못했어요.'**
  String get realtimeInfoUnavailable;

  /// No description provided for @realtimeInfoNetworkRequired.
  ///
  /// In ko, this message translates to:
  /// **'실시간 정보는 네트워크 연결 후 표시됩니다.'**
  String get realtimeInfoNetworkRequired;

  /// No description provided for @realtimeTrainPositionUnavailable.
  ///
  /// In ko, this message translates to:
  /// **'실시간 열차 위치를 불러오지 못했어요.'**
  String get realtimeTrainPositionUnavailable;

  /// No description provided for @realtimeCarCongestionUnavailable.
  ///
  /// In ko, this message translates to:
  /// **'칸별 혼잡도를 불러오지 못했어요.'**
  String get realtimeCarCongestionUnavailable;

  /// No description provided for @stationLineSelectSemantics.
  ///
  /// In ko, this message translates to:
  /// **'{line} 선택'**
  String stationLineSelectSemantics(String line);

  /// No description provided for @routeDraftOriginUndecided.
  ///
  /// In ko, this message translates to:
  /// **'출발 미정'**
  String get routeDraftOriginUndecided;

  /// No description provided for @routeDraftOriginStation.
  ///
  /// In ko, this message translates to:
  /// **'출발 {station}'**
  String routeDraftOriginStation(String station);

  /// No description provided for @routeDraftDestinationUndecided.
  ///
  /// In ko, this message translates to:
  /// **'도착 미정'**
  String get routeDraftDestinationUndecided;

  /// No description provided for @routeDraftDestinationStation.
  ///
  /// In ko, this message translates to:
  /// **'도착 {station}'**
  String routeDraftDestinationStation(String station);

  /// No description provided for @routeDraftWaypointUndecided.
  ///
  /// In ko, this message translates to:
  /// **'경유 미정'**
  String get routeDraftWaypointUndecided;

  /// No description provided for @routeDraftWaypointStation.
  ///
  /// In ko, this message translates to:
  /// **'경유 {station}'**
  String routeDraftWaypointStation(String station);

  /// No description provided for @getOffAlarmPermissionDenied.
  ///
  /// In ko, this message translates to:
  /// **'휴대전화 알림 권한을 허용해 주세요.'**
  String get getOffAlarmPermissionDenied;

  /// No description provided for @getOffAlarmInexactNotice.
  ///
  /// In ko, this message translates to:
  /// **'정확 알람 권한이 없어 알림 시각에 오차가 생깁니다.'**
  String get getOffAlarmInexactNotice;

  /// No description provided for @getOffAlarmChannelDescription.
  ///
  /// In ko, this message translates to:
  /// **'도착·환승역 하차 시각을 알려줍니다.'**
  String get getOffAlarmChannelDescription;

  /// No description provided for @getOffAlarmDestinationTitle.
  ///
  /// In ko, this message translates to:
  /// **'곧 {station} 도착'**
  String getOffAlarmDestinationTitle(String station);

  /// No description provided for @getOffAlarmTransferTitle.
  ///
  /// In ko, this message translates to:
  /// **'곧 {station} 환승'**
  String getOffAlarmTransferTitle(String station);

  /// No description provided for @getOffAlarmDestinationBody.
  ///
  /// In ko, this message translates to:
  /// **'내릴 준비를 하세요.'**
  String get getOffAlarmDestinationBody;

  /// No description provided for @getOffAlarmTransferBody.
  ///
  /// In ko, this message translates to:
  /// **'환승할 준비를 하세요.'**
  String get getOffAlarmTransferBody;

  /// No description provided for @routeMapBasemapLoadFailed.
  ///
  /// In ko, this message translates to:
  /// **'노선도 배경 이미지를 불러오지 못했어요.'**
  String get routeMapBasemapLoadFailed;

  /// No description provided for @routeMapLineHighlightLoadFailed.
  ///
  /// In ko, this message translates to:
  /// **'선택한 노선 강조 표시를 불러오지 못했어요.'**
  String get routeMapLineHighlightLoadFailed;

  /// No description provided for @journeyErrorInvalidJourneyRequest.
  ///
  /// In ko, this message translates to:
  /// **'출발역·도착역과 이동 조건을 확인해 주세요.'**
  String get journeyErrorInvalidJourneyRequest;

  /// No description provided for @journeyErrorStationNotFound.
  ///
  /// In ko, this message translates to:
  /// **'선택한 역 정보를 찾을 수 없어요.'**
  String get journeyErrorStationNotFound;

  /// No description provided for @journeyErrorRouteNotFound.
  ///
  /// In ko, this message translates to:
  /// **'현재 조건에 맞는 경로가 없어요.'**
  String get journeyErrorRouteNotFound;

  /// No description provided for @journeyErrorRoutingBundleUnavailable.
  ///
  /// In ko, this message translates to:
  /// **'경로 데이터를 준비하지 못했어요.'**
  String get journeyErrorRoutingBundleUnavailable;

  /// No description provided for @journeyErrorRoutingBundleStale.
  ///
  /// In ko, this message translates to:
  /// **'최신 경로 데이터를 확인할 수 없어요.'**
  String get journeyErrorRoutingBundleStale;

  /// No description provided for @journeyErrorTimetableUnavailable.
  ///
  /// In ko, this message translates to:
  /// **'시간표를 확인할 수 없어요.'**
  String get journeyErrorTimetableUnavailable;

  /// No description provided for @journeyErrorTimetableStale.
  ///
  /// In ko, this message translates to:
  /// **'최신 시간표를 확인할 수 없어요.'**
  String get journeyErrorTimetableStale;

  /// No description provided for @journeyErrorRealtimeRequiredUnavailable.
  ///
  /// In ko, this message translates to:
  /// **'필요한 실시간 정보를 확인할 수 없어요.'**
  String get journeyErrorRealtimeRequiredUnavailable;

  /// No description provided for @journeyErrorRoutingIdentityMismatch.
  ///
  /// In ko, this message translates to:
  /// **'경로 데이터 확인 중 문제가 발생했어요.'**
  String get journeyErrorRoutingIdentityMismatch;

  /// No description provided for @journeyErrorFacilityStatusUnavailable.
  ///
  /// In ko, this message translates to:
  /// **'시설 가동 정보를 확인할 수 없어요.'**
  String get journeyErrorFacilityStatusUnavailable;

  /// No description provided for @journeyErrorRouteServiceUnavailable.
  ///
  /// In ko, this message translates to:
  /// **'경로를 불러오지 못했어요. 잠시 후 다시 검색해 주세요.'**
  String get journeyErrorRouteServiceUnavailable;

  /// No description provided for @journeyErrorJourneySearchTimeout.
  ///
  /// In ko, this message translates to:
  /// **'경로 검색 시간이 초과되었어요. 다시 검색해 주세요.'**
  String get journeyErrorJourneySearchTimeout;

  /// No description provided for @journeyErrorRouteSessionRequired.
  ///
  /// In ko, this message translates to:
  /// **'경로 검색 인증이 만료되었어요.'**
  String get journeyErrorRouteSessionRequired;

  /// No description provided for @journeyErrorRouteRateLimited.
  ///
  /// In ko, this message translates to:
  /// **'요청이 많아요. 잠시 후 다시 검색해 주세요.'**
  String get journeyErrorRouteRateLimited;

  /// No description provided for @journeyErrorInvalidStationTimetableRequest.
  ///
  /// In ko, this message translates to:
  /// **'역과 노선, 조회 조건을 확인해 주세요.'**
  String get journeyErrorInvalidStationTimetableRequest;

  /// No description provided for @journeyErrorStationLineNotFound.
  ///
  /// In ko, this message translates to:
  /// **'선택한 역의 노선 정보를 찾을 수 없어요.'**
  String get journeyErrorStationLineNotFound;

  /// No description provided for @journeyErrorTimetableNotCovered.
  ///
  /// In ko, this message translates to:
  /// **'선택한 역의 노선 시간표가 아직 준비되지 않았어요.'**
  String get journeyErrorTimetableNotCovered;

  /// No description provided for @journeyErrorTimetableIdentityMismatch.
  ///
  /// In ko, this message translates to:
  /// **'시간표 데이터 확인 중 문제가 발생했어요.'**
  String get journeyErrorTimetableIdentityMismatch;

  /// No description provided for @journeyErrorInvalidTemporalQuery.
  ///
  /// In ko, this message translates to:
  /// **'시간 조건을 확인해 주세요.'**
  String get journeyErrorInvalidTemporalQuery;

  /// No description provided for @journeyErrorTemporalWindowTooLarge.
  ///
  /// In ko, this message translates to:
  /// **'검색 시간 범위를 줄여 주세요.'**
  String get journeyErrorTemporalWindowTooLarge;

  /// No description provided for @journeyErrorNoServiceInDepartureWindow.
  ///
  /// In ko, this message translates to:
  /// **'선택한 시간대에 운행 정보가 없어요.'**
  String get journeyErrorNoServiceInDepartureWindow;

  /// No description provided for @journeyErrorNoRouteArrivingByDeadline.
  ///
  /// In ko, this message translates to:
  /// **'도착 시간까지 갈 수 있는 경로가 없어요.'**
  String get journeyErrorNoRouteArrivingByDeadline;

  /// No description provided for @journeyErrorNoLastConnection.
  ///
  /// In ko, this message translates to:
  /// **'현재 조건에서 이용할 수 있는 막차 연결이 없어요.'**
  String get journeyErrorNoLastConnection;

  /// No description provided for @journeyErrorRealtimeNotApplicableToTemporalQuery.
  ///
  /// In ko, this message translates to:
  /// **'선택한 시간에는 실시간 정보를 적용할 수 없어요.'**
  String get journeyErrorRealtimeNotApplicableToTemporalQuery;

  /// No description provided for @journeyErrorTemporalQueryTooComplex.
  ///
  /// In ko, this message translates to:
  /// **'검색 시간 범위를 줄여 주세요.'**
  String get journeyErrorTemporalQueryTooComplex;

  /// No description provided for @journeyErrorRaptorFrontierCapacityExceeded.
  ///
  /// In ko, this message translates to:
  /// **'경로 후보를 안전하게 계산하지 못했어요.'**
  String get journeyErrorRaptorFrontierCapacityExceeded;

  /// No description provided for @journeyErrorJourneyProfileTimeout.
  ///
  /// In ko, this message translates to:
  /// **'시간대 경로 검색 시간이 초과되었어요. 다시 검색해 주세요.'**
  String get journeyErrorJourneyProfileTimeout;

  /// No description provided for @journeyErrorInvalidJourneySessionRequest.
  ///
  /// In ko, this message translates to:
  /// **'경로 검색 인증 요청을 확인할 수 없어요.'**
  String get journeyErrorInvalidJourneySessionRequest;

  /// No description provided for @journeyErrorRouteSessionAttestationRejected.
  ///
  /// In ko, this message translates to:
  /// **'기기 인증을 확인하지 못했어요.'**
  String get journeyErrorRouteSessionAttestationRejected;

  /// No description provided for @journeyErrorRouteSessionAttestationUnavailable.
  ///
  /// In ko, this message translates to:
  /// **'기기 인증 서비스를 지금 사용할 수 없어요.'**
  String get journeyErrorRouteSessionAttestationUnavailable;

  /// No description provided for @stationFacilityDetailFloorLabel.
  ///
  /// In ko, this message translates to:
  /// **'층수'**
  String get stationFacilityDetailFloorLabel;

  /// No description provided for @stationFacilityDetailExitLabel.
  ///
  /// In ko, this message translates to:
  /// **'연결 출구'**
  String get stationFacilityDetailExitLabel;

  /// No description provided for @stationFacilityDetailStatusLabel.
  ///
  /// In ko, this message translates to:
  /// **'운행 상태'**
  String get stationFacilityDetailStatusLabel;

  /// No description provided for @stationFacilityDetailReportButton.
  ///
  /// In ko, this message translates to:
  /// **'고장 제보'**
  String get stationFacilityDetailReportButton;

  /// No description provided for @stationFacilityFavoriteAdd.
  ///
  /// In ko, this message translates to:
  /// **'즐겨찾는 시설 추가'**
  String get stationFacilityFavoriteAdd;

  /// No description provided for @stationFacilityFavoriteRemove.
  ///
  /// In ko, this message translates to:
  /// **'즐겨찾는 시설 해제'**
  String get stationFacilityFavoriteRemove;

  /// No description provided for @stationFacilityFavoriteAdded.
  ///
  /// In ko, this message translates to:
  /// **'즐겨찾는 시설에 저장했습니다.'**
  String get stationFacilityFavoriteAdded;

  /// No description provided for @stationFacilityFavoriteRemoved.
  ///
  /// In ko, this message translates to:
  /// **'즐겨찾는 시설에서 해제했습니다.'**
  String get stationFacilityFavoriteRemoved;

  /// No description provided for @stationFacilityDetailOpenHint.
  ///
  /// In ko, this message translates to:
  /// **'세부 위치 확인 및 고장 제보'**
  String get stationFacilityDetailOpenHint;

  /// No description provided for @stationExitElevatorAlert.
  ///
  /// In ko, this message translates to:
  /// **'출구 승강기 주의: {status}'**
  String stationExitElevatorAlert(String status);

  /// No description provided for @networkMapZoomInSemantics.
  ///
  /// In ko, this message translates to:
  /// **'노선도 확대'**
  String get networkMapZoomInSemantics;

  /// No description provided for @networkMapZoomOutSemantics.
  ///
  /// In ko, this message translates to:
  /// **'노선도 축소'**
  String get networkMapZoomOutSemantics;

  /// No description provided for @journeyDepartureSheetArriveBy.
  ///
  /// In ko, this message translates to:
  /// **'도착 시각'**
  String get journeyDepartureSheetArriveBy;

  /// No description provided for @journeyArrivalWord.
  ///
  /// In ko, this message translates to:
  /// **'도착'**
  String get journeyArrivalWord;

  /// No description provided for @journeyArrivalAtLabel.
  ///
  /// In ko, this message translates to:
  /// **'{day} {time} 도착'**
  String journeyArrivalAtLabel(String day, String time);

  /// No description provided for @journeyMobilityPresetBarSemantics.
  ///
  /// In ko, this message translates to:
  /// **'이동 유형 빠른 전환'**
  String get journeyMobilityPresetBarSemantics;

  /// No description provided for @networkMapStationListTitle.
  ///
  /// In ko, this message translates to:
  /// **'노선별 역 목록'**
  String get networkMapStationListTitle;

  /// No description provided for @networkMapStationListButtonTooltip.
  ///
  /// In ko, this message translates to:
  /// **'노선별 역 목록 열기'**
  String get networkMapStationListButtonTooltip;

  /// No description provided for @networkMapStationListTransferSummary.
  ///
  /// In ko, this message translates to:
  /// **'환승: {lines}'**
  String networkMapStationListTransferSummary(String lines);

  /// No description provided for @networkMapStationListSingleLine.
  ///
  /// In ko, this message translates to:
  /// **'단독 역'**
  String get networkMapStationListSingleLine;

  /// No description provided for @networkMapStationListEmpty.
  ///
  /// In ko, this message translates to:
  /// **'표시할 역이 없습니다.'**
  String get networkMapStationListEmpty;

  /// No description provided for @notificationSettingsLocalOnlyNoticeTitle.
  ///
  /// In ko, this message translates to:
  /// **'기기 알림만 사용해요'**
  String get notificationSettingsLocalOnlyNoticeTitle;

  /// No description provided for @notificationSettingsLocalOnlyNoticeBody.
  ///
  /// In ko, this message translates to:
  /// **'별도 회원가입 없이 기기에서 하차 알림 등 로컬 알림만 제공해요.'**
  String get notificationSettingsLocalOnlyNoticeBody;

  /// No description provided for @realtimeExpressBadgeShort.
  ///
  /// In ko, this message translates to:
  /// **'급'**
  String get realtimeExpressBadgeShort;

  /// No description provided for @settingsThemeMode.
  ///
  /// In ko, this message translates to:
  /// **'화면 테마'**
  String get settingsThemeMode;

  /// No description provided for @settingsThemeModeSystem.
  ///
  /// In ko, this message translates to:
  /// **'시스템'**
  String get settingsThemeModeSystem;

  /// No description provided for @settingsThemeModeLight.
  ///
  /// In ko, this message translates to:
  /// **'라이트'**
  String get settingsThemeModeLight;

  /// No description provided for @settingsThemeModeDark.
  ///
  /// In ko, this message translates to:
  /// **'다크'**
  String get settingsThemeModeDark;

  /// No description provided for @settingsThemeModeSystemDetail.
  ///
  /// In ko, this message translates to:
  /// **'기기 설정 따름'**
  String get settingsThemeModeSystemDetail;

  /// No description provided for @settingsThemeModeLightDetail.
  ///
  /// In ko, this message translates to:
  /// **'밝은 화면'**
  String get settingsThemeModeLightDetail;

  /// No description provided for @settingsThemeModeDarkDetail.
  ///
  /// In ko, this message translates to:
  /// **'어두운 화면'**
  String get settingsThemeModeDarkDetail;

  /// No description provided for @journeyOptionLowestFare.
  ///
  /// In ko, this message translates to:
  /// **'최소운임'**
  String get journeyOptionLowestFare;

  /// No description provided for @journeyOptionExcludeExpress.
  ///
  /// In ko, this message translates to:
  /// **'급행 제외'**
  String get journeyOptionExcludeExpress;

  /// No description provided for @journeyOptionExcludeLines.
  ///
  /// In ko, this message translates to:
  /// **'제외 노선'**
  String get journeyOptionExcludeLines;

  /// No description provided for @journeyOptionExcludeLinesSingle.
  ///
  /// In ko, this message translates to:
  /// **'{line} 제외'**
  String journeyOptionExcludeLinesSingle(String line);

  /// No description provided for @journeyOptionExcludeLinesCount.
  ///
  /// In ko, this message translates to:
  /// **'{line} 외 {count}개 제외'**
  String journeyOptionExcludeLinesCount(String line, int count);

  /// No description provided for @journeyOptionReset.
  ///
  /// In ko, this message translates to:
  /// **'초기화'**
  String get journeyOptionReset;

  /// No description provided for @journeyRouteOptionsSemantics.
  ///
  /// In ko, this message translates to:
  /// **'경로 조건'**
  String get journeyRouteOptionsSemantics;

  /// No description provided for @journeyCandidateFareDiffPlus.
  ///
  /// In ko, this message translates to:
  /// **'+{amount}원'**
  String journeyCandidateFareDiffPlus(String amount);

  /// No description provided for @journeyCandidateOptionLabel.
  ///
  /// In ko, this message translates to:
  /// **'경로 {index}'**
  String journeyCandidateOptionLabel(int index);

  /// No description provided for @journeyActionAdjustOptions.
  ///
  /// In ko, this message translates to:
  /// **'제외 노선 변경'**
  String get journeyActionAdjustOptions;

  /// No description provided for @journeyLastTrainImminentTitle.
  ///
  /// In ko, this message translates to:
  /// **'막차 임박'**
  String get journeyLastTrainImminentTitle;

  /// No description provided for @journeyLastTrainImminentBodyMinutes.
  ///
  /// In ko, this message translates to:
  /// **'{clock} 마지막 출발 · {minutes}분 남음'**
  String journeyLastTrainImminentBodyMinutes(String clock, int minutes);

  /// No description provided for @journeyLastTrainImminentBodyNow.
  ///
  /// In ko, this message translates to:
  /// **'{clock} 마지막 출발 · 곧 출발'**
  String journeyLastTrainImminentBodyNow(String clock);

  /// No description provided for @journeyLastTrainImminentSemanticsMinutes.
  ///
  /// In ko, this message translates to:
  /// **'막차 임박. {spokenClock} 마지막 출발, {minutes}분 남음'**
  String journeyLastTrainImminentSemanticsMinutes(
    String spokenClock,
    int minutes,
  );

  /// No description provided for @journeyLastTrainImminentSemanticsNow.
  ///
  /// In ko, this message translates to:
  /// **'막차 임박. {spokenClock} 마지막 출발, 곧 출발'**
  String journeyLastTrainImminentSemanticsNow(String spokenClock);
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
