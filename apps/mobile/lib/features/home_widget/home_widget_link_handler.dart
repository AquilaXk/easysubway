import 'dart:async';

import 'package:flutter/material.dart';

class JourneyDeepLinkRequest {
  const JourneyDeepLinkRequest({
    required this.originStationId,
    required this.destinationStationId,
  });

  final String originStationId;
  final String destinationStationId;
}

class HomeWidgetLinkHandler extends StatefulWidget {
  const HomeWidgetLinkHandler({
    required this.clicks,
    required this.navigatorKey,
    required this.stationDetailBuilder,
    required this.child,
    this.onJourneyDeepLink,
    super.key,
  });

  final Stream<Uri?> clicks;
  final GlobalKey<NavigatorState> navigatorKey;
  final Widget Function(String stationId) stationDetailBuilder;
  final void Function(JourneyDeepLinkRequest request)? onJourneyDeepLink;
  final Widget child;

  @override
  State<HomeWidgetLinkHandler> createState() => _HomeWidgetLinkHandlerState();
}

class _HomeWidgetLinkHandlerState extends State<HomeWidgetLinkHandler> {
  StreamSubscription<Uri?>? _subscription;

  @override
  void initState() {
    super.initState();
    _subscription = widget.clicks.listen(_open);
  }

  @override
  void dispose() {
    unawaited(_subscription?.cancel());
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => widget.child;

  void _open(Uri? uri) {
    final journeyRequest = journeyDeepLinkFromUri(uri);
    if (journeyRequest != null) {
      widget.onJourneyDeepLink?.call(journeyRequest);
      return;
    }
    final stationId = stationIdFromHomeWidgetUri(uri);
    final navigator = widget.navigatorKey.currentState;
    if (stationId == null || navigator == null) {
      return;
    }
    unawaited(
      navigator.push<void>(
        MaterialPageRoute<void>(
          builder: (_) => widget.stationDetailBuilder(stationId),
        ),
      ),
    );
  }
}

final RegExp _homeWidgetIdentifierPattern = RegExp(r'^[A-Za-z0-9._:-]{1,64}$');

JourneyDeepLinkRequest? journeyDeepLinkFromUri(Uri? uri) {
  if (uri == null ||
      uri.scheme != 'easysubway' ||
      uri.host != 'journey' ||
      (uri.path.isNotEmpty && uri.path != '/') ||
      uri.userInfo.isNotEmpty ||
      uri.hasPort ||
      uri.hasFragment) {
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
      !_homeWidgetIdentifierPattern.hasMatch(origin) ||
      !_homeWidgetIdentifierPattern.hasMatch(dest) ||
      origin == dest) {
    return null;
  }
  return JourneyDeepLinkRequest(
    originStationId: origin,
    destinationStationId: dest,
  );
}

String? stationIdFromHomeWidgetUri(Uri? uri) {
  if (uri == null ||
      uri.scheme != 'easysubway' ||
      uri.host != 'station' ||
      uri.path != '/detail' ||
      uri.userInfo.isNotEmpty ||
      uri.hasPort ||
      uri.hasFragment) {
    return null;
  }
  final query = uri.queryParameters;
  for (final key in query.keys) {
    if (key != 'stationId' && key != 'lineId') {
      return null;
    }
  }
  final stationId = query['stationId']?.trim();
  if (stationId == null || !_homeWidgetIdentifierPattern.hasMatch(stationId)) {
    return null;
  }
  final lineId = query['lineId']?.trim();
  if (lineId != null &&
      lineId.isNotEmpty &&
      !_homeWidgetIdentifierPattern.hasMatch(lineId)) {
    return null;
  }
  return stationId;
}
