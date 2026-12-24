import 'package:clock/clock.dart';

import '../../../core/l10n/l10n.dart';

const _nearbyLocationMaxAge = Duration(minutes: 5);
const _nearbyLocationMaxAccuracyMeters = 500.0;
final _koLocationL10n = lookupAppLocalizations(const Locale('ko'));

enum LocationPermissionPrecision { precise, approximate, unknown }

enum CurrentLocationQualityStatus {
  freshPrecise,
  unavailable,
  stale,
  coarse,
  mocked,
}

class CurrentLocation {
  const CurrentLocation({
    required this.latitude,
    required this.longitude,
    this.accuracyMeters,
    this.measuredAt,
    this.provider = 'unknown',
    this.isMocked = false,
    this.permissionPrecision = LocationPermissionPrecision.unknown,
  });

  final double latitude;
  final double longitude;
  final double? accuracyMeters;
  final DateTime? measuredAt;
  final String provider;
  final bool isMocked;
  final LocationPermissionPrecision permissionPrecision;

  CurrentLocationQualityStatus qualityStatus({
    DateTime? now,
    Duration maxAge = _nearbyLocationMaxAge,
    double maxAccuracyMeters = _nearbyLocationMaxAccuracyMeters,
  }) {
    if (isMocked) {
      return CurrentLocationQualityStatus.mocked;
    }
    final measuredAt = this.measuredAt;
    final accuracyMeters = this.accuracyMeters;
    if (measuredAt == null || accuracyMeters == null) {
      return CurrentLocationQualityStatus.unavailable;
    }
    final age = (now ?? clock.now()).difference(measuredAt);
    if (age > maxAge || age.isNegative) {
      return CurrentLocationQualityStatus.stale;
    }
    if (permissionPrecision == LocationPermissionPrecision.approximate ||
        accuracyMeters > maxAccuracyMeters) {
      return CurrentLocationQualityStatus.coarse;
    }
    return CurrentLocationQualityStatus.freshPrecise;
  }

  bool canUseForNearbySearch({DateTime? now}) {
    return qualityStatus(now: now) == CurrentLocationQualityStatus.freshPrecise;
  }

  String? nearbySearchBlockedMessage({DateTime? now}) =>
      nearbySearchBlockedMessageOf(_koLocationL10n, now: now);

  String? nearbySearchBlockedMessageOf(AppLocalizations l10n, {DateTime? now}) {
    return switch (qualityStatus(now: now)) {
      CurrentLocationQualityStatus.freshPrecise => null,
      CurrentLocationQualityStatus.unavailable =>
        l10n.searchLocationQualityUnavailable,
      CurrentLocationQualityStatus.stale => l10n.searchLocationQualityStale,
      CurrentLocationQualityStatus.coarse => l10n.searchLocationQualityCoarse,
      CurrentLocationQualityStatus.mocked => l10n.searchLocationQualityMocked,
    };
  }
}
