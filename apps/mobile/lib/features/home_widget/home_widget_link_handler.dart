import 'dart:async';

import 'package:flutter/material.dart';

import '../../core/navigation/app_deep_link.dart';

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
    final deepLink = sanitizeAppDeepLink(uri);
    if (deepLink == null) {
      return;
    }
    switch (deepLink) {
      case JourneySearchDeepLink(
        :final originStationId,
        :final destinationStationId,
      ):
        widget.onJourneyDeepLink?.call(
          JourneyDeepLinkRequest(
            originStationId: originStationId,
            destinationStationId: destinationStationId,
          ),
        );
      case StationDetailDeepLink(:final stationId):
        final navigator = widget.navigatorKey.currentState;
        if (navigator == null) {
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
}

JourneyDeepLinkRequest? journeyDeepLinkFromUri(Uri? uri) {
  return switch (sanitizeAppDeepLink(uri)) {
    JourneySearchDeepLink(
      :final originStationId,
      :final destinationStationId,
    ) =>
      JourneyDeepLinkRequest(
        originStationId: originStationId,
        destinationStationId: destinationStationId,
      ),
    StationDetailDeepLink() || null => null,
  };
}

String? stationIdFromHomeWidgetUri(Uri? uri) {
  return switch (sanitizeAppDeepLink(uri)) {
    StationDetailDeepLink(:final stationId) => stationId,
    JourneySearchDeepLink() || null => null,
  };
}
