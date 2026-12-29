import '../../../../core/l10n/l10n.dart';

/// 출발역 실시간 엘리베이터 고장 안내 코드(backend `JourneyCandidate.Accessibility`).
const String journeyReasonOriginElevatorOutOfService =
    'ORIGIN_ELEVATOR_OUT_OF_SERVICE';

/// 환승역 실시간 엘리베이터 고장 안내 코드(backend `JourneyCandidate.Accessibility`).
const String journeyReasonTransferElevatorOutOfService =
    'TRANSFER_ELEVATOR_OUT_OF_SERVICE';

/// 도착역 실시간 엘리베이터 고장 안내 코드(backend `JourneyCandidate.Accessibility`).
const String journeyReasonDestinationElevatorOutOfService =
    'DESTINATION_ELEVATOR_OUT_OF_SERVICE';

enum JourneyElevatorOutageScope {
  origin,
  transfer,
  destination,
  both,
  originTransfer,
  transferDestination,
  all,
}

/// 경로 출발·환승·도착역 실시간 엘리베이터 점검 안내.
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

/// 서버 `journey.accessibility.reasonCodes`에 담긴 출발·환승·도착역 실시간 엘리베이터
/// 고장 코드를 사용자 안내로 바꾼다. 해당 코드가 없으면 `null`을 반환한다.
JourneyElevatorOutageNotice? journeyElevatorOutageNotice(
  List<String> reasonCodes, {
  AppLocalizations? l10n,
}) {
  final originOut = reasonCodes.contains(
    journeyReasonOriginElevatorOutOfService,
  );
  final transferOut = reasonCodes.contains(
    journeyReasonTransferElevatorOutOfService,
  );
  final destinationOut = reasonCodes.contains(
    journeyReasonDestinationElevatorOutOfService,
  );
  if (!originOut && !transferOut && !destinationOut) {
    return null;
  }
  final t = l10n ?? lookupAppLocalizations(const Locale('ko'));
  final (scope, title) = switch ((originOut, transferOut, destinationOut)) {
    (true, true, true) => (
      JourneyElevatorOutageScope.all,
      t.journeyElevatorOutageAllTitle,
    ),
    (true, true, false) => (
      JourneyElevatorOutageScope.originTransfer,
      t.journeyElevatorOutageOriginTransferTitle,
    ),
    (false, true, true) => (
      JourneyElevatorOutageScope.transferDestination,
      t.journeyElevatorOutageTransferDestinationTitle,
    ),
    (true, false, true) => (
      JourneyElevatorOutageScope.both,
      t.journeyElevatorOutageBothTitle,
    ),
    (true, false, false) => (
      JourneyElevatorOutageScope.origin,
      t.journeyElevatorOutageOriginTitle,
    ),
    (false, true, false) => (
      JourneyElevatorOutageScope.transfer,
      t.journeyElevatorOutageTransferTitle,
    ),
    (false, false, true) => (
      JourneyElevatorOutageScope.destination,
      t.journeyElevatorOutageDestinationTitle,
    ),
    (false, false, false) => throw StateError('unreachable'),
  };
  return JourneyElevatorOutageNotice._(
    scope: scope,
    title: title,
    body: t.journeyElevatorOutageBody,
  );
}
