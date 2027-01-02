import '../../../../core/format/date_time_labels.dart';
import '../../../../core/l10n/l10n.dart';
import '../../domain/journey_profile_models.dart';

export '../../domain/journey_profile_models.dart'
    show
        JourneyLastConnectionCheckStatus,
        JourneyLastConnectionInfo,
        JourneyLastTrainScheduleBasis,
        resolveJourneyLastTrainScheduleBasis;

final _koL10n = lookupAppLocalizations(const Locale('ko'));

/// 막차 경고 임계치 초기 기본값(조정 가능).
///
/// 초기값(30분/10분)은 기존 앱 설정을 유지한 조정 가능한 기본치이며,
/// 운영 데이터나 환경 설정에 따라 [JourneyLastTrainWarningConfig]로 재정의할 수 있다.
const Duration journeyLastTrainTightThreshold = Duration(minutes: 30);
const Duration journeyLastTrainCriticalThreshold = Duration(minutes: 10);

/// 막차 조회 시각(`calculatedAt`) 기준 신선도 허용 상한 초기 기본값(조정 가능).
const Duration journeyLastTrainMaxFreshnessAge = Duration(minutes: 10);

/// 기존 상수 별칭(호환 유지).
const Duration journeyLastTrainImminentThreshold =
    journeyLastTrainTightThreshold;
const Duration journeyLastTrainUrgentThreshold =
    journeyLastTrainCriticalThreshold;

/// 막차 경고 임계치·신선도 조정 설정.
class JourneyLastTrainWarningConfig {
  const JourneyLastTrainWarningConfig({
    this.tightThreshold = journeyLastTrainTightThreshold,
    this.criticalThreshold = journeyLastTrainCriticalThreshold,
    this.maxFreshnessAge = journeyLastTrainMaxFreshnessAge,
  });

  static const defaults = JourneyLastTrainWarningConfig();

  /// 여유([JourneyLastTrainWarningTier.normal])와 촉박([JourneyLastTrainWarningTier.tight]) 경계.
  final Duration tightThreshold;

  /// 촉박([JourneyLastTrainWarningTier.tight])과 긴급([JourneyLastTrainWarningTier.critical]) 경계.
  final Duration criticalThreshold;

  /// 막차 조회 결과의 신선도 허용 상한.
  final Duration maxFreshnessAge;
}

/// 막차 경고 4단계 모델.
///
/// - [normal]: 확인된 최신 막차 기준 여유 있음(배지·배너 미표시).
/// - [tight]: 임박 구간(목록·요약 인라인 배지 표시, 상세 상단 배너 미표시).
/// - [critical]: 긴급 구간(목록 인라인 배지 + 상세 상단 배너 표시).
/// - [uncertain]: 데이터 신선도 부족 또는 기준 불명(정상·위험과 섞지 않고 별도 안내).
enum JourneyLastTrainWarningTier { normal, tight, critical, uncertain }

/// [JourneyLastTrainWarningTier.uncertain] 분류 사유.
enum JourneyLastTrainUncertaintyReason {
  /// 응답 유효 시각 만료 또는 계산 시각 경과로 데이터 신선도 부족.
  staleData,

  /// 운행일 또는 시간표 기준을 확인할 수 없음.
  unknownBasis,

  /// 심야 확인 대상이지만 막차 정보를 확보하지 못함.
  lastConnectionUnavailable,
}

/// 기존 2단계 호환 열거형. 신규 코드는 [JourneyLastTrainWarningTier]를 사용한다.
enum JourneyLastTrainUrgency { warning, urgent }

/// 시간표 기준([JourneyLastTrainScheduleBasis])의 로컬라이즈 문구를 반환한다.
String journeyLastTrainScheduleBasisLabel(
  JourneyLastTrainScheduleBasis basis, {
  AppLocalizations? l10n,
}) {
  final t = l10n ?? _koL10n;
  return switch (basis) {
    JourneyLastTrainScheduleBasis.regularOnly =>
      t.journeyLastTrainScheduleBasisRegularOnly,
    JourneyLastTrainScheduleBasis.holidayVerified =>
      t.journeyLastTrainScheduleBasisHolidayVerified,
    JourneyLastTrainScheduleBasis.specialOverride =>
      t.journeyLastTrainScheduleBasisSpecialOverride,
  };
}

/// 경로 목록 인라인 배지와 상세 상단 배너에 쓰이는 막차 경고 평가 결과.
class JourneyLastTrainWarning {
  const JourneyLastTrainWarning._({
    required this.tier,
    required this.scheduleBasis,
    required this.scheduleBasisLabel,
    required this.latestFeasibleDeparture,
    required this.remainingMinutes,
    required this.uncertaintyReason,
    required this.badgeLabel,
    required this.title,
    required this.body,
    required this.semanticsLabel,
  });

  final JourneyLastTrainWarningTier tier;
  final JourneyLastTrainScheduleBasis? scheduleBasis;
  final String? scheduleBasisLabel;
  final DateTime? latestFeasibleDeparture;
  final int? remainingMinutes;
  final JourneyLastTrainUncertaintyReason? uncertaintyReason;
  final String? badgeLabel;
  final String title;
  final String body;
  final String semanticsLabel;

  /// 기존 2단계 호환 매핑. `tight`는 warning, `critical`은 urgent, 그 외는 null이다.
  JourneyLastTrainUrgency? get urgency => switch (tier) {
    JourneyLastTrainWarningTier.tight => JourneyLastTrainUrgency.warning,
    JourneyLastTrainWarningTier.critical => JourneyLastTrainUrgency.urgent,
    JourneyLastTrainWarningTier.normal ||
    JourneyLastTrainWarningTier.uncertain => null,
  };

  bool get isWarning => tier != JourneyLastTrainWarningTier.normal;

  /// 목록 인라인 배지 노출 여부(`tight`/`critical`/`uncertain`).
  bool get showsInlineBadge => tier != JourneyLastTrainWarningTier.normal;

  /// 상세 상단 배너 노출 여부(`critical`/`uncertain`에서만 노출).
  bool get showsDetailBanner =>
      tier == JourneyLastTrainWarningTier.critical ||
      tier == JourneyLastTrainWarningTier.uncertain;
}

JourneyLastTrainWarning _buildUncertainWarning({
  required JourneyLastTrainUncertaintyReason reason,
  required JourneyLastTrainScheduleBasis? scheduleBasis,
  required DateTime? latestFeasibleDeparture,
  required AppLocalizations l10n,
}) {
  final title = l10n.journeyLastTrainUncertainTitle;
  final body = switch (reason) {
    JourneyLastTrainUncertaintyReason.staleData =>
      l10n.journeyLastTrainUncertainBodyStale,
    JourneyLastTrainUncertaintyReason.unknownBasis =>
      l10n.journeyLastTrainUncertainBodyUnknownBasis,
    JourneyLastTrainUncertaintyReason.lastConnectionUnavailable =>
      l10n.journeyLastTrainUncertainBodyUnavailable,
  };
  final basisLabel = scheduleBasis == null
      ? null
      : journeyLastTrainScheduleBasisLabel(scheduleBasis, l10n: l10n);
  final semanticsParts = <String>[title, body, ?basisLabel];
  return JourneyLastTrainWarning._(
    tier: JourneyLastTrainWarningTier.uncertain,
    scheduleBasis: scheduleBasis,
    scheduleBasisLabel: basisLabel,
    latestFeasibleDeparture: latestFeasibleDeparture,
    remainingMinutes: null,
    uncertaintyReason: reason,
    badgeLabel: l10n.journeyLastTrainBadgeUncertain,
    title: title,
    body: body,
    semanticsLabel: semanticsParts.join('. '),
  );
}

bool _isStaleLastConnection(
  JourneyLastConnectionInfo info,
  DateTime observedAt,
  JourneyLastTrainWarningConfig config,
) {
  if (info.validUntil != null && !info.validUntil!.isAfter(observedAt)) {
    return true;
  }
  if (info.calculatedAt != null &&
      observedAt.isAfter(info.calculatedAt!) &&
      observedAt.difference(info.calculatedAt!) > config.maxFreshnessAge) {
    return true;
  }
  return false;
}

/// 전체 경로 막차 정보([lastConnection])와 기준 시각([referenceTime])을 비교해
/// 4단계 경고([JourneyLastTrainWarningTier])와 시간표 기준([JourneyLastTrainScheduleBasis])을 평가한다.
///
/// - 주간 등 막차 확인 대상이 아니거나([JourneyLastConnectionCheckStatus.notApplicable]),
///   보조 조회가 진행 중([JourneyLastConnectionCheckStatus.pending])이거나,
///   선택한 경로가 막차 이후(다음 날 첫차 등)이거나,
///   이미 막차 출발 시각을 지났으면 null을 반환한다.
/// - 데이터 신선도 부족·운행 기준 불명·심야 조회 불가는 정상([JourneyLastTrainWarningTier.normal])이나
///   위험([JourneyLastTrainWarningTier.tight]/[JourneyLastTrainWarningTier.critical])에 섞지 않고
///   [JourneyLastTrainWarningTier.uncertain]으로 분리한다.
JourneyLastTrainWarning? evaluateJourneyLastTrainWarning({
  required JourneyLastConnectionInfo? lastConnection,
  required DateTime referenceTime,
  required DateTime selectedJourneyDeparture,
  required String responseServiceDate,
  DateTime? observedAt,
  JourneyLastConnectionCheckStatus? checkStatus,
  JourneyLastTrainScheduleBasis? scheduleBasis,
  JourneyLastTrainWarningConfig config = JourneyLastTrainWarningConfig.defaults,
  AppLocalizations? l10n,
}) {
  if (config.criticalThreshold > config.tightThreshold) {
    throw ArgumentError('criticalThreshold must not exceed tightThreshold');
  }
  final t = l10n ?? _koL10n;
  final effectiveStatus =
      checkStatus ??
      (lastConnection != null
          ? JourneyLastConnectionCheckStatus.verified
          : JourneyLastConnectionCheckStatus.notApplicable);
  final freshnessClock = observedAt ?? referenceTime;

  if (effectiveStatus == JourneyLastConnectionCheckStatus.notApplicable ||
      effectiveStatus == JourneyLastConnectionCheckStatus.pending) {
    return null;
  }

  if (effectiveStatus == JourneyLastConnectionCheckStatus.unavailable ||
      lastConnection == null) {
    final resolvedBasis =
        scheduleBasis ??
        resolveJourneyLastTrainScheduleBasis(serviceDate: responseServiceDate);
    return _buildUncertainWarning(
      reason: JourneyLastTrainUncertaintyReason.lastConnectionUnavailable,
      scheduleBasis: resolvedBasis,
      latestFeasibleDeparture: null,
      l10n: t,
    );
  }

  final latest = lastConnection.latestFeasibleDeparture;
  if (selectedJourneyDeparture.isAfter(latest)) {
    return null;
  }

  if (lastConnection.serviceDate != responseServiceDate) {
    return _buildUncertainWarning(
      reason: JourneyLastTrainUncertaintyReason.unknownBasis,
      scheduleBasis: null,
      latestFeasibleDeparture: null,
      l10n: t,
    );
  }

  final resolvedBasis =
      scheduleBasis ??
      lastConnection.scheduleBasis ??
      resolveJourneyLastTrainScheduleBasis(serviceDate: responseServiceDate);

  if (_isStaleLastConnection(lastConnection, freshnessClock, config)) {
    return _buildUncertainWarning(
      reason: JourneyLastTrainUncertaintyReason.staleData,
      scheduleBasis: resolvedBasis,
      latestFeasibleDeparture: latest,
      l10n: t,
    );
  }

  if (resolvedBasis == null) {
    return _buildUncertainWarning(
      reason: JourneyLastTrainUncertaintyReason.unknownBasis,
      scheduleBasis: null,
      latestFeasibleDeparture: latest,
      l10n: t,
    );
  }

  final remaining = latest.difference(referenceTime);
  if (remaining.isNegative) {
    return null;
  }

  final remainingMinutes = remaining.inMinutes;
  final basisLabel = journeyLastTrainScheduleBasisLabel(resolvedBasis, l10n: t);
  final clockText = kstTime(latest);
  final spokenClock = kstSpokenClockOf(t, latest);

  if (remaining > config.tightThreshold) {
    final body = t.journeyLastTrainImminentBodyMinutes(
      clockText,
      remainingMinutes,
    );
    return JourneyLastTrainWarning._(
      tier: JourneyLastTrainWarningTier.normal,
      scheduleBasis: resolvedBasis,
      scheduleBasisLabel: basisLabel,
      latestFeasibleDeparture: latest,
      remainingMinutes: remainingMinutes,
      uncertaintyReason: null,
      badgeLabel: null,
      title: t.journeyLastTrainImminentTitle,
      body: body,
      semanticsLabel: '$body, $basisLabel',
    );
  }

  final tier = remaining <= config.criticalThreshold
      ? JourneyLastTrainWarningTier.critical
      : JourneyLastTrainWarningTier.tight;
  final title = t.journeyLastTrainImminentTitle;
  final body = remainingMinutes <= 0
      ? t.journeyLastTrainImminentBodyNow(clockText)
      : t.journeyLastTrainImminentBodyMinutes(clockText, remainingMinutes);
  final baseSemantics = remainingMinutes <= 0
      ? t.journeyLastTrainImminentSemanticsNow(spokenClock)
      : t.journeyLastTrainImminentSemanticsMinutes(
          spokenClock,
          remainingMinutes,
        );
  final badgeLabel = switch (tier) {
    JourneyLastTrainWarningTier.tight =>
      t.journeyLastTrainBadgeTightMinutes(remainingMinutes),
    JourneyLastTrainWarningTier.critical =>
      remainingMinutes <= 0
          ? t.journeyLastTrainBadgeCriticalNow
          : t.journeyLastTrainBadgeCriticalMinutes(remainingMinutes),
    JourneyLastTrainWarningTier.normal ||
    JourneyLastTrainWarningTier.uncertain => null,
  };

  return JourneyLastTrainWarning._(
    tier: tier,
    scheduleBasis: resolvedBasis,
    scheduleBasisLabel: basisLabel,
    latestFeasibleDeparture: latest,
    remainingMinutes: remainingMinutes,
    uncertaintyReason: null,
    badgeLabel: badgeLabel,
    title: title,
    body: body,
    semanticsLabel: '$baseSemantics. $basisLabel',
  );
}
