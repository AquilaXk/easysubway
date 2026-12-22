import 'package:flutter/widgets.dart';

import '../core/l10n/app_locale_preference.dart';

typedef AppLocaleHostBuilder =
    Widget Function(BuildContext context, AppLocaleController controller);

/// 앱 루트에서 로케일 컨트롤러를 소유하고, 시스템 로케일 변경을 감지해
/// `system` 모드일 때 즉시 재해석한다.
class AppLocaleHost extends StatefulWidget {
  const AppLocaleHost({
    required this.builder,
    this.store,
    this.initialMode = AppLocaleMode.system,
    this.controller,
    this.systemLocalesProvider,
    super.key,
  });

  final AppLocaleHostBuilder builder;
  final AppLocalePreferenceStore? store;
  final AppLocaleMode initialMode;
  final AppLocaleController? controller;
  final List<Locale> Function()? systemLocalesProvider;

  @override
  State<AppLocaleHost> createState() => _AppLocaleHostState();
}

class _AppLocaleHostState extends State<AppLocaleHost>
    with WidgetsBindingObserver {
  late final AppLocaleController _controller;
  late final bool _ownsController;

  @override
  void initState() {
    super.initState();
    final provided = widget.controller;
    _ownsController = provided == null;
    _controller =
        provided ??
        AppLocaleController(
          store:
              widget.store ??
              MemoryAppLocalePreferenceStore(widget.initialMode),
          initialMode: widget.initialMode,
          systemLocalesProvider: widget.systemLocalesProvider,
        );
    WidgetsBinding.instance.addObserver(this);
  }

  @override
  void didChangeLocales(List<Locale>? locales) {
    _controller.handleSystemLocalesChanged();
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    if (_ownsController) {
      _controller.dispose();
    }
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    return AppLocaleScope(
      controller: _controller,
      child: ListenableBuilder(
        listenable: _controller,
        builder: (context, _) => widget.builder(context, _controller),
      ),
    );
  }
}
