import '../../../core/l10n/l10n.dart';
import 'train_search_scope_policy.dart';

class TrainStation {
  const TrainStation({required this.id, required this.name});

  final String id;
  final String name;

  @override
  bool operator ==(Object other) =>
      other is TrainStation && other.id == id && other.name == name;

  @override
  int get hashCode => Object.hash(id, name);
}

class TrainJourney {
  const TrainJourney({
    required this.trainNumber,
    required this.trainType,
    required this.departureStationId,
    required this.departureStationName,
    required this.departureAt,
    required this.arrivalStationId,
    required this.arrivalStationName,
    required this.arrivalAt,
    required this.durationMinutes,
    required this.adultFareWon,
  });

  final String trainNumber;
  final TrainSearchTrainType trainType;
  final String departureStationId;
  final String departureStationName;
  final DateTime departureAt;
  final String arrivalStationId;
  final String arrivalStationName;
  final DateTime arrivalAt;
  final int durationMinutes;
  final int adultFareWon;
}

class TrainSearchCriteria {
  const TrainSearchCriteria({
    required this.departure,
    required this.arrival,
    required this.departureDate,
    this.returnDate,
    this.trainType,
  });

  final TrainStation departure;
  final TrainStation arrival;
  final DateTime departureDate;
  final DateTime? returnDate;
  final TrainSearchTrainType? trainType;

  bool get isRoundTrip => returnDate != null;
}

class TrainSearchResult {
  const TrainSearchResult({
    required this.observedAt,
    required this.outbound,
    required this.inbound,
    this.unavailableTrainTypes = const [],
  });

  final DateTime observedAt;
  final List<TrainJourney> outbound;
  final List<TrainJourney> inbound;
  final List<TrainSearchTrainType> unavailableTrainTypes;
}

enum TrainSearchFailureKind {
  invalidArgument,
  unsupportedTrainType,
  rateLimited,
  providerError,
  noValidRows,
  unavailable,
  network,
  invalidResponse,
}

enum TrainSearchErrorMessage {
  stationQueryTooShort,
  network,
  stationsInvalidResponse,
  timetableInvalidResponse,
  rateLimited,
  unavailable,
  unsupportedTrainType,
  invalidArgument,
  providerError,
  noValidRows,
  invalidResponse,
}

class TrainSearchException implements Exception {
  const TrainSearchException(this.kind, this.message, {this.messageKey});

  final TrainSearchFailureKind kind;
  final String message;
  final TrainSearchErrorMessage? messageKey;

  String messageOf(AppLocalizations l10n) {
    final key = messageKey ?? _defaultMessageKey;
    return switch (key) {
      TrainSearchErrorMessage.stationQueryTooShort =>
        l10n.trainSearchErrorStationQueryTooShort,
      TrainSearchErrorMessage.network => l10n.trainSearchErrorNetwork,
      TrainSearchErrorMessage.stationsInvalidResponse =>
        l10n.trainSearchErrorStationsInvalidResponse,
      TrainSearchErrorMessage.timetableInvalidResponse =>
        l10n.trainSearchErrorTimetableInvalidResponse,
      TrainSearchErrorMessage.rateLimited => l10n.trainSearchErrorRateLimited,
      TrainSearchErrorMessage.unavailable => l10n.trainSearchErrorUnavailable,
      TrainSearchErrorMessage.unsupportedTrainType =>
        l10n.trainSearchErrorUnsupportedTrainType,
      TrainSearchErrorMessage.invalidArgument =>
        l10n.trainSearchErrorInvalidArgument,
      TrainSearchErrorMessage.providerError =>
        l10n.trainSearchErrorProviderError,
      TrainSearchErrorMessage.noValidRows => l10n.trainSearchErrorNoValidRows,
      TrainSearchErrorMessage.invalidResponse =>
        l10n.trainSearchErrorInvalidResponse,
    };
  }

  TrainSearchErrorMessage get _defaultMessageKey => switch (kind) {
    TrainSearchFailureKind.invalidArgument =>
      TrainSearchErrorMessage.invalidArgument,
    TrainSearchFailureKind.unsupportedTrainType =>
      TrainSearchErrorMessage.unsupportedTrainType,
    TrainSearchFailureKind.rateLimited => TrainSearchErrorMessage.rateLimited,
    TrainSearchFailureKind.providerError =>
      TrainSearchErrorMessage.providerError,
    TrainSearchFailureKind.noValidRows => TrainSearchErrorMessage.noValidRows,
    TrainSearchFailureKind.unavailable => TrainSearchErrorMessage.unavailable,
    TrainSearchFailureKind.network => TrainSearchErrorMessage.network,
    TrainSearchFailureKind.invalidResponse =>
      TrainSearchErrorMessage.invalidResponse,
  };

  @override
  String toString() => message;
}

abstract interface class TrainSearchRepository {
  Future<List<TrainStation>> stations(
    String query, {
    TrainSearchTrainType? type,
  });

  Future<TrainSearchResult> search(TrainSearchCriteria criteria);
}
