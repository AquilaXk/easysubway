import 'package:flutter/material.dart';

import '../../accessible_design.dart';
import '../../app/app_components.dart';
import '../../core/l10n/l10n.dart';
import '../../core/ui/app_svg_icon.dart';
import 'next_train_widget_repository.dart';

typedef LoadWidgetSelections = Future<List<WidgetStationSelection>> Function();
typedef ConfigureWidget =
    Future<void> Function(WidgetStationSelection selection);

class NextTrainWidgetConfigurationScreen extends StatefulWidget {
  const NextTrainWidgetConfigurationScreen({
    required this.loadSelections,
    required this.configure,
    super.key,
  });

  final LoadWidgetSelections loadSelections;
  final ConfigureWidget configure;

  @override
  State<NextTrainWidgetConfigurationScreen> createState() =>
      _NextTrainWidgetConfigurationScreenState();
}

class _NextTrainWidgetConfigurationScreenState
    extends State<NextTrainWidgetConfigurationScreen> {
  late final Future<List<WidgetStationSelection>> _selections = widget
      .loadSelections();
  bool _submitting = false;
  String? _error;

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    return Scaffold(
      appBar: easySubwayPageAppBar(
        context,
        key: const Key('nextTrainWidgetConfigurationAppBar'),
        title: l10n.nextTrainWidgetConfigTitle,
        backButtonKey: const Key('nextTrainWidgetConfigurationBackButton'),
      ),
      body: FutureBuilder<List<WidgetStationSelection>>(
        future: _selections,
        builder: (context, snapshot) {
          if (snapshot.connectionState != ConnectionState.done) {
            return const Center(child: CircularProgressIndicator());
          }
          final selections = snapshot.data ?? const [];
          if (snapshot.hasError || selections.isEmpty) {
            return Center(
              child: Padding(
                padding: const EdgeInsets.all(24),
                child: Text(l10n.nextTrainWidgetConfigEmpty),
              ),
            );
          }
          return ListView(
            padding: const EdgeInsets.all(16),
            children: [
              Text(l10n.nextTrainWidgetConfigPrompt),
              const SizedBox(height: 12),
              for (final selection in selections)
                ListTile(
                  enabled: !_submitting,
                  title: Text(selection.stationDisplayNameOf(context.l10n)),
                  subtitle: Text(selection.lineDisplayNameOf(context.l10n)),
                  trailing: AppSvgIcon.tabler(
                    'chevron-right',
                    size: 20,
                    color: EasySubwayPalette.of(context).disclosure,
                  ),
                  onTap: () => _configure(selection),
                ),
              if (_error != null)
                Padding(
                  padding: const EdgeInsets.all(16),
                  child: Text(_error!),
                ),
            ],
          );
        },
      ),
    );
  }

  Future<void> _configure(WidgetStationSelection selection) async {
    setState(() {
      _submitting = true;
      _error = null;
    });
    try {
      await widget.configure(selection);
    } on Object {
      if (mounted) {
        setState(() {
          _submitting = false;
          _error = l10nOf(context).nextTrainWidgetConfigFailed;
        });
      }
    }
  }
}
