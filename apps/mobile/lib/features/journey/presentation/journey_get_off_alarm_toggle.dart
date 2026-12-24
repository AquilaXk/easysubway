import 'package:flutter/material.dart';

import '../../../accessible_design.dart';
import '../../../core/l10n/l10n.dart';
import '../../../core/ui/app_svg_icon.dart';
import '../../get_off_alarm/get_off_alarm_controller.dart';
import '../../get_off_alarm/get_off_alarm_policy.dart';
import '../../get_off_alarm/get_off_alarm_scheduler.dart';
import '../../get_off_alarm/get_off_alarm_subscription.dart';
import '../application/journey_get_off_alarm_binding.dart';
import '../application/journey_search_controller.dart';

typedef JourneyStationNameResolver = Future<String> Function(String stationId);

typedef JourneyStationNamesResolver =
    Future<Map<String, String>> Function(Set<String> stationIds);

JourneyAlarmSubscriptionIdentity journeyAlarmIdentityForSnapshot(
  JourneySelectedSnapshot snapshot,
) {
  final identity = JourneySelectedIdentity.fromSnapshot(snapshot);
  return JourneyAlarmSubscriptionIdentity(
    contractVersion: identity.contractVersion,
    requestId: identity.requestId,
    queryId: identity.queryId,
    journeyId: identity.journeyId,
    calculatedAt: identity.calculatedAt,
    validUntil: identity.validUntil,
    effectiveDepartureTime: identity.effectiveDepartureTime,
    serviceDate: identity.serviceDate,
    serviceTimezone: identity.serviceTimezone,
    sourceIdentity: identity.sourceIdentity,
    requestPolicy: identity.requestPolicy,
  );
}

/// 선택한 Journey V3 후보만 하차 알림으로 결속하는 접근 가능한 토글.
class JourneyGetOffAlarmToggle extends StatefulWidget {
  const JourneyGetOffAlarmToggle({
    required this.snapshot,
    required this.controller,
    required this.stationNameResolver,
    this.stationNamesResolver,
    this.now = DateTime.now,
    super.key,
  });

  final JourneySelectedSnapshot snapshot;
  final GetOffAlarmPort controller;
  final JourneyStationNameResolver stationNameResolver;
  final JourneyStationNamesResolver? stationNamesResolver;
  final DateTime Function() now;

  @override
  State<JourneyGetOffAlarmToggle> createState() =>
      _JourneyGetOffAlarmToggleState();
}

class _JourneyGetOffAlarmToggleState extends State<JourneyGetOffAlarmToggle> {
  bool _busy = false;
  String? _error;
  int _generation = 0;

  JourneyAlarmSubscriptionIdentity get _identity =>
      journeyAlarmIdentityForSnapshot(widget.snapshot);

  bool get _enabled =>
      widget.controller.state.enabled &&
      widget.controller.state.activeJourneyIdentity == _identity;

  @override
  void initState() {
    super.initState();
    widget.controller.addListener(_controllerChanged);
  }

  @override
  void didUpdateWidget(covariant JourneyGetOffAlarmToggle oldWidget) {
    super.didUpdateWidget(oldWidget);
    final controllerChanged = oldWidget.controller != widget.controller;
    if (controllerChanged) {
      oldWidget.controller.removeListener(_controllerChanged);
      widget.controller.addListener(_controllerChanged);
    }
    if (controllerChanged ||
        journeyAlarmIdentityForSnapshot(oldWidget.snapshot) != _identity) {
      _generation++;
      _busy = false;
      _error = null;
    }
  }

  @override
  void dispose() {
    _generation++;
    widget.controller.removeListener(_controllerChanged);
    super.dispose();
  }

  void _controllerChanged() {
    if (mounted) setState(() {});
  }

  Future<void> _toggle(bool enabled) async {
    if (_busy) return;
    final l10n = context.l10n;
    final snapshot = widget.snapshot;
    final controller = widget.controller;
    final stationNameResolver = widget.stationNameResolver;
    final currentTime = widget.now();
    final generation = ++_generation;
    setState(() {
      _busy = true;
      _error = null;
    });
    if (!enabled) {
      try {
        await controller.disable();
        _finish(generation);
      } on Object {
        _finish(generation, error: l10n.journeyAlarmDisableFailed);
      }
      return;
    }

    final JourneyGetOffAlarmBinding binding;
    try {
      binding = JourneyGetOffAlarmBinding.fromSnapshot(
        snapshot,
        now: currentTime,
      );
    } on JourneyAlarmBindingException {
      _finish(generation, error: l10n.journeyAlarmCannotEnable);
      return;
    }

    final stops = <GetOffAlarmStop>[];
    try {
      final batchResolver = widget.stationNamesResolver;
      final Map<String, String>? resolvedNames = batchResolver == null
          ? null
          : await batchResolver({
              for (final input in binding.stops) input.stationId,
            });
      for (final input in binding.stops) {
        final stationName =
            (resolvedNames == null
                    ? await stationNameResolver(input.stationId)
                    : resolvedNames[input.stationId] ?? '')
                .trim();
        if (!_isCurrent(generation)) return;
        if (stationName.isEmpty || stationName == input.stationId) {
          _finish(generation, error: l10n.journeyAlarmStationNameUnavailable);
          return;
        }
        stops.add(
          GetOffAlarmStop(
            stationId: input.stationId,
            stationName: stationName,
            arrivalAt: input.arrivalAt,
            kind: switch (input.kind) {
              JourneyAlarmStopKind.transfer => GetOffAlarmKind.transfer,
              JourneyAlarmStopKind.destination => GetOffAlarmKind.destination,
            },
          ),
        );
      }
    } on Object {
      _finish(generation, error: l10n.journeyAlarmStationNameUnavailable);
      return;
    }
    if (!_isCurrent(generation)) return;

    try {
      final identity = journeyAlarmIdentityForSnapshot(snapshot);
      final activeIdentity = controller.state.activeJourneyIdentity;
      if (activeIdentity != null && activeIdentity != identity) {
        await controller.disable();
        if (!_isCurrent(generation)) return;
      }
      await controller.enableJourney(
        identity: identity,
        stops: stops,
        transferAlarmEnabled: true,
      );
      if (!_isCurrent(generation)) {
        await controller.disableJourneyIfActive(identity);
        return;
      }
      _finish(generation);
    } on Object {
      _finish(generation, error: l10n.journeyAlarmEnableFailed);
    }
  }

  bool _isCurrent(int generation) => mounted && generation == _generation;

  void _finish(int generation, {String? error}) {
    if (!_isCurrent(generation)) return;
    setState(() {
      _busy = false;
      _error = error;
    });
  }

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    final enabled = _enabled;
    final state = widget.controller.state;
    final notice = _localizedNotice(
      enabled ? state.inexactNotice : state.permissionNotice,
      l10n,
    );
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Semantics(
          container: true,
          selected: enabled,
          child: SwitchListTile(
            key: const Key('journey-get-off-alarm-toggle'),
            contentPadding: EdgeInsets.zero,
            secondary: AppSvgIcon.tabler(
              enabled ? 'bell-ringing' : 'bell',
              size: 22,
              color: enabled
                  ? EasySubwayPalette.of(context).interactionPrimary
                  : EasySubwayPalette.of(context).contentSecondary,
            ),
            title: Text(l10n.journeyAlarmTitle),
            subtitle: _busy ? Text(l10n.journeyAlarmPreparing) : null,
            value: enabled,
            onChanged: _busy ? null : _toggle,
          ),
        ),
        if (_error case final error?)
          Semantics(
            liveRegion: true,
            child: Text(
              error,
              key: const Key('journey-get-off-alarm-error'),
              style: TextStyle(color: Theme.of(context).colorScheme.error),
            ),
          ),
        if (notice case final notice?)
          Semantics(
            key: const Key('journey-get-off-alarm-notice'),
            container: true,
            liveRegion: true,
            child: Padding(
              padding: const EdgeInsets.only(top: 4),
              child: Text(notice),
            ),
          ),
      ],
    );
  }
}

String? _localizedNotice(String? notice, AppLocalizations l10n) {
  if (notice == null) {
    return null;
  }
  if (notice == GetOffAlarmController.notificationPermissionDeniedNotice) {
    return l10n.getOffAlarmPermissionDenied;
  }
  if (notice == GetOffAlarmPolicyDefaults.inexactNoticeKo) {
    return l10n.getOffAlarmInexactNotice;
  }
  return notice;
}
