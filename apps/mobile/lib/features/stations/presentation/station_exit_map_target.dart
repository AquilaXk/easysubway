import '../../../core/external/kakao_map_launcher.dart';
import '../../../core/l10n/l10n.dart';
import '../domain/station_models.dart';

final class StationExitMapTarget {
  const StationExitMapTarget({
    required this.target,
    required this.usesStationFallback,
  });

  final KakaoMapTarget target;
  final bool usesStationFallback;
}

StationExitMapTarget? stationExitMapTarget({
  required StationDetail station,
  required StationExitInfo exit,
  AppLocalizations? l10n,
}) {
  final labels = l10n ?? lookupAppLocalizations(const Locale('ko'));
  final stationDisplayName = station.displayNameOf(labels);
  final exitLatitude = exit.latitude;
  final exitLongitude = exit.longitude;
  if (exitLatitude != null && exitLongitude != null) {
    return StationExitMapTarget(
      target: KakaoMapTarget(
        label: '$stationDisplayName ${exit.displayNameOf(labels)}',
        latitude: exitLatitude,
        longitude: exitLongitude,
      ),
      usesStationFallback: false,
    );
  }

  final stationLatitude = station.latitude;
  final stationLongitude = station.longitude;
  if (stationLatitude == null || stationLongitude == null) {
    return null;
  }
  return StationExitMapTarget(
    target: KakaoMapTarget(
      label: stationDisplayName,
      latitude: stationLatitude,
      longitude: stationLongitude,
    ),
    usesStationFallback: true,
  );
}
