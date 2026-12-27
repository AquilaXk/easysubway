// Safety bound: caps incoming deep-link URI length before parsing query params.
const int maxAppDeepLinkLength = 512;

final RegExp _deepLinkIdentifierPattern = RegExp(r'^[A-Za-z0-9._:-]{1,64}$');

/// Typed, allowlist-sanitized deep-link targets supported by the app.
sealed class AppDeepLink {
  const AppDeepLink();
}

final class StationDetailDeepLink extends AppDeepLink {
  const StationDetailDeepLink({required this.stationId, this.lineId});

  final String stationId;
  final String? lineId;
}

final class JourneySearchDeepLink extends AppDeepLink {
  const JourneySearchDeepLink({
    required this.originStationId,
    required this.destinationStationId,
  });

  final String originStationId;
  final String destinationStationId;
}

/// Single authoritative allowlist sanitizer for all `easysubway://` deep links.
///
/// Rejects oversized URIs, unexpected schemes/hosts/paths, authority info,
/// ports, fragments, unknown query parameters, and malformed identifiers.
AppDeepLink? sanitizeAppDeepLink(Uri? uri) {
  if (uri == null ||
      uri.toString().length > maxAppDeepLinkLength ||
      uri.scheme != 'easysubway' ||
      uri.userInfo.isNotEmpty ||
      uri.hasPort ||
      uri.hasFragment) {
    return null;
  }
  return switch (uri.host) {
    'journey' => _parseJourneyDeepLink(uri),
    'station' => _parseStationDetailDeepLink(uri),
    _ => null,
  };
}

JourneySearchDeepLink? _parseJourneyDeepLink(Uri uri) {
  if (uri.path.isNotEmpty && uri.path != '/') {
    return null;
  }
  final query = uri.queryParameters;
  for (final key in query.keys) {
    if (key != 'origin' && key != 'dest') {
      return null;
    }
  }
  final origin = query['origin']?.trim();
  final dest = query['dest']?.trim();
  if (origin == null ||
      dest == null ||
      !_deepLinkIdentifierPattern.hasMatch(origin) ||
      !_deepLinkIdentifierPattern.hasMatch(dest) ||
      origin == dest) {
    return null;
  }
  return JourneySearchDeepLink(
    originStationId: origin,
    destinationStationId: dest,
  );
}

StationDetailDeepLink? _parseStationDetailDeepLink(Uri uri) {
  if (uri.path != '/detail') {
    return null;
  }
  final query = uri.queryParameters;
  for (final key in query.keys) {
    if (key != 'stationId' && key != 'lineId') {
      return null;
    }
  }
  final stationId = query['stationId']?.trim();
  if (stationId == null || !_deepLinkIdentifierPattern.hasMatch(stationId)) {
    return null;
  }
  final rawLineId = query['lineId']?.trim();
  final lineId = (rawLineId != null && rawLineId.isNotEmpty) ? rawLineId : null;
  if (lineId != null && !_deepLinkIdentifierPattern.hasMatch(lineId)) {
    return null;
  }
  return StationDetailDeepLink(stationId: stationId, lineId: lineId);
}
