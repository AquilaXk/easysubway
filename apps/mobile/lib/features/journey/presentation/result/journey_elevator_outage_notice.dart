import 'dart:ui' show Locale;

import '../../../../generated/l10n/app_localizations.dart';

/// 출발역 실시간 엘리베이터 고장 안내 코드(backend `JourneyCandidate.Accessibility`).
const String journeyReasonOriginElevatorOutOfService =
    'ORIGIN_ELEVATOR_OUT_OF_SERVICE';

/// 도착역 실시간 엘리베이터 고장 안내 코드(backend `JourneyCandidate.Accessibility`).
const String journeyReasonDestinationElevatorOutOfService =
    'DESTINATION_ELEVATOR_OUT_OF_SERVICE';

enum JourneyElevatorOutageScope { origin, destination, both }

/// 경로 출발·도착역 실시간 엘리베이터 점검 안내.
class JourneyElevatorOutageNotice {
  const JourneyElevatorOutageNotice._({
    required this.scope,
    required this.title,
    required this.body,
  });

  final JourneyElevatorOutageScope scope;
  final String title;
  final String body;

  String get semanticsLabel => '$title. $body';
}

/// 서버 `journey.accessibility.reasonCodes`에 담긴 출발·도착역 실시간 엘리베이터
/// 고장 코드를 사용자 안내로 바꾼다. 해당 코드가 없으면 `null`을 반환한다.
JourneyElevatorOutageNotice? journeyElevatorOutageNotice(
  List<String> reasonCodes, {
  AppLocalizations? l10n,
}) {
  final originOut = reasonCodes.contains(
    journeyReasonOriginElevatorOutOfService,
  );
  final destinationOut = reasonCodes.contains(
    journeyReasonDestinationElevatorOutOfService,
  );
  if (!originOut && !destinationOut) {
    return null;
  }
  final t = l10n ?? lookupAppLocalizations(const Locale('ko'));
  if (originOut && destinationOut) {
    return JourneyElevatorOutageNotice._(
      scope: JourneyElevatorOutageScope.both,
      title: t.journeyElevatorOutageBothTitle,
      body: t.journeyElevatorOutageBody,
    );
  }
  if (originOut) {
    return JourneyElevatorOutageNotice._(
      scope: JourneyElevatorOutageScope.origin,
      title: t.journeyElevatorOutageOriginTitle,
      body: t.journeyElevatorOutageBody,
    );
  }
  return JourneyElevatorOutageNotice._(
    scope: JourneyElevatorOutageScope.destination,
    title: t.journeyElevatorOutageDestinationTitle,
    body: t.journeyElevatorOutageBody,
  );
}
