import 'package:flutter/widgets.dart';

import 'app_dependencies.dart';

/// Zero-dependency [InheritedWidget] exposing [AppDependencies] down the widget
/// tree without prop-drilling repository references through shell widgets.
class AppDependenciesScope extends InheritedWidget {
  const AppDependenciesScope({
    required this.dependencies,
    required super.child,
    super.key,
  });

  final AppDependencies dependencies;

  static AppDependencies? maybeOf(BuildContext context) {
    return context
        .dependOnInheritedWidgetOfExactType<AppDependenciesScope>()
        ?.dependencies;
  }

  static AppDependencies of(BuildContext context) {
    final dependencies = maybeOf(context);
    if (dependencies == null) {
      throw StateError(
        'AppDependenciesScope not found in widget tree. '
        'Wrap the subtree with AppDependenciesScope.',
      );
    }
    return dependencies;
  }

  @override
  bool updateShouldNotify(AppDependenciesScope oldWidget) {
    return !identical(dependencies, oldWidget.dependencies);
  }
}
