import '../l10n/l10n.dart';

final _koApiErrorL10n = lookupAppLocalizations(const Locale('ko'));

class ApiException implements Exception {
  const ApiException(
    this.message, {
    this.statusCode,
    this.path,
    this.cause,
    this.causeStackTrace,
  });

  final String message;
  final int? statusCode;
  final String? path;
  final Object? cause;
  final StackTrace? causeStackTrace;

  String messageOf(AppLocalizations l10n) {
    final ko = _koApiErrorL10n;
    if (message == ko.apiErrorTimeout) return l10n.apiErrorTimeout;
    if (message == ko.apiErrorNetwork) return l10n.apiErrorNetwork;
    if (message == ko.apiErrorRequestFailed) return l10n.apiErrorRequestFailed;
    if (message == ko.apiErrorResponseTooLarge) {
      return l10n.apiErrorResponseTooLarge;
    }
    if (message == ko.apiErrorResponseUnreadable) {
      return l10n.apiErrorResponseUnreadable;
    }
    if (message == ko.apiErrorRedirect) return l10n.apiErrorRedirect;
    if (message == ko.apiErrorInvalidPath) return l10n.apiErrorInvalidPath;
    if (message == ko.apiErrorInvalidTarget) return l10n.apiErrorInvalidTarget;
    if (message == ko.apiErrorUnsafeUrl) return l10n.apiErrorUnsafeUrl;
    if (message == ko.apiErrorHttpsRequired) return l10n.apiErrorHttpsRequired;
    return message;
  }

  @override
  String toString() {
    final parts = <String>[message];
    if (statusCode != null) {
      parts.add('status=$statusCode');
    }
    if (path != null && path!.isNotEmpty) {
      parts.add('path=$path');
    }
    return parts.join(' ');
  }
}
