import '../../../../core/format/date_time_labels.dart';
import '../../../../core/l10n/l10n.dart';
import '../../domain/journey_profile_models.dart';

final _koL10n = lookupAppLocalizations(const Locale('ko'));

/// 막차 임박 경고 임계값(30분).
/// 백엔드 역방향 막차 대안 탐색 창(`JourneyRaptorPruningInventoryV1.PROFILE_ALTERNATIVE_WINDOW_SECONDS = 1800`)과
/// 심야 배차 간격(10~20분)·승강장 이동 여유를 근거로 30분 이내를 임박으로 판단한다.
const Duration journeyLastTrainImminentThreshold = Duration(minutes: 30);

/// 막차 긴급(위험 톤) 임계값(10분).
/// 백엔드 안전 환승 여유 상한(`JourneyFrontierPolicyV1.creditedSafety`, 600초)을 근거로 한다.
const Duration journeyLastTrainUrgentThreshold = Duration(minutes: 10);

enum JourneyLastTrainUrgency { warning, urgent }

/// 경로 결과 상단에 표시할 막차 임박 경고 표시 값.
class JourneyLastTrainWarning {
  const JourneyLastTrainWarning._({
    required this.latestFeasibleDeparture,
    required this.remainingMinutes,
    required this.urgency,
    required this.title,
    required this.body,
    required this.semanticsLabel,
  });

  final DateTime latestFeasibleDeparture;
  final int remainingMinutes;
  final JourneyLastTrainUrgency urgency;
  final String title;
  final String body;
  final String semanticsLabel;
}

/// 전체 경로 막차 정보([lastConnection])와 기준 시각([referenceTime])을 비교해
/// 막차 임박 여부를 판정한다.
///
/// 막차 정보가 없거나 운행일이 다르거나 선택한 경로가 막차 이후(예: 다음 날 첫차)이거나
/// 이미 막차 출발 시각을 지났거나 30분 초과로 여유가 있으면 null을 반환해
/// 잘못된 경고를 띄우지 않는다.
JourneyLastTrainWarning? evaluateJourneyLastTrainWarning({
  required JourneyLastConnectionInfo? lastConnection,
  required DateTime referenceTime,
  required DateTime selectedJourneyDeparture,
  required String responseServiceDate,
  AppLocalizations? l10n,
}) {
  if (lastConnection == null) return null;
  if (lastConnection.serviceDate != responseServiceDate) return null;
  final latest = lastConnection.latestFeasibleDeparture;
  if (selectedJourneyDeparture.isAfter(latest)) return null;
  final remaining = latest.difference(referenceTime);
  if (remaining.isNegative || remaining > journeyLastTrainImminentThreshold) {
    return null;
  }
  final remainingMinutes = remaining.inMinutes;
  final urgency = remaining <= journeyLastTrainUrgentThreshold
      ? JourneyLastTrainUrgency.urgent
      : JourneyLastTrainUrgency.warning;
  final t = l10n ?? _koL10n;
  final clockText = kstTime(latest);
  final spokenClock = kstSpokenClockOf(t, latest);
  final title = t.journeyLastTrainImminentTitle;
  final body = remainingMinutes <= 0
      ? t.journeyLastTrainImminentBodyNow(clockText)
      : t.journeyLastTrainImminentBodyMinutes(clockText, remainingMinutes);
  final semanticsLabel = remainingMinutes <= 0
      ? t.journeyLastTrainImminentSemanticsNow(spokenClock)
      : t.journeyLastTrainImminentSemanticsMinutes(
          spokenClock,
          remainingMinutes,
        );
  return JourneyLastTrainWarning._(
    latestFeasibleDeparture: latest,
    remainingMinutes: remainingMinutes,
    urgency: urgency,
    title: title,
    body: body,
    semanticsLabel: semanticsLabel,
  );
}
