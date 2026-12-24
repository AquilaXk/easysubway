import 'dart:async';

import 'package:flutter/material.dart';

import '../l10n/l10n.dart';
import 'data_pack_update_state.dart';

class DataPackMeteredConsentGate extends StatefulWidget {
  const DataPackMeteredConsentGate({
    required this.stateRepository,
    required this.child,
    this.onAccept,
    this.recheckAfter,
    super.key,
  });

  final DataPackUpdateStateRepository? stateRepository;
  final Future<void> Function()? onAccept;
  final Future<void>? recheckAfter;
  final Widget child;

  @override
  State<DataPackMeteredConsentGate> createState() =>
      _DataPackMeteredConsentGateState();
}

class _DataPackMeteredConsentGateState
    extends State<DataPackMeteredConsentGate> {
  bool _shown = false;
  bool _checking = false;
  bool _checkAgainAfterCurrent = false;
  Future<void>? _watchedRecheckAfter;

  @override
  void initState() {
    super.initState();
    _scheduleCheck();
    _watchRecheckAfter();
  }

  @override
  void didUpdateWidget(DataPackMeteredConsentGate oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.stateRepository != widget.stateRepository) {
      _shown = false;
      _scheduleCheck();
    }
    if (oldWidget.recheckAfter != widget.recheckAfter) {
      _watchRecheckAfter();
    }
  }

  @override
  Widget build(BuildContext context) => widget.child;

  void _scheduleCheck() {
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (mounted) {
        unawaited(_showIfNeeded());
      }
    });
  }

  void _watchRecheckAfter() {
    final recheckAfter = widget.recheckAfter;
    _watchedRecheckAfter = recheckAfter;
    if (recheckAfter == null) {
      return;
    }
    unawaited(
      recheckAfter.whenComplete(() {
        if (mounted && identical(_watchedRecheckAfter, recheckAfter)) {
          unawaited(_showIfNeeded());
        }
      }),
    );
  }

  Future<void> _showIfNeeded() async {
    if (_shown) {
      return;
    }
    if (_checking) {
      _checkAgainAfterCurrent = true;
      return;
    }
    final repository = widget.stateRepository;
    if (repository == null) {
      return;
    }
    _checking = true;
    final DataPackUpdatePolicyState state;
    try {
      state = await repository.readPolicyState();
    } finally {
      _checking = false;
    }
    if (_checkAgainAfterCurrent) {
      _checkAgainAfterCurrent = false;
      _scheduleCheck();
    }
    if (!mounted || _shown) {
      return;
    }
    final bytes = state.pendingConsentBytes;
    if (bytes == null) {
      return;
    }
    _shown = true;
    final l10n = context.l10n;
    final accepted = await showDialog<bool>(
      context: context,
      builder: (context) => AlertDialog(
        title: Text(l10n.datapackConsentTitle),
        content: Text(l10n.datapackConsentMessage(_formatMegabytes(bytes))),
        actions: [
          TextButton(
            onPressed: () => Navigator.of(context).pop(false),
            child: Text(l10n.datapackConsentWifi),
          ),
          FilledButton(
            onPressed: () => Navigator.of(context).pop(true),
            child: Text(l10n.datapackConsentNow),
          ),
        ],
      ),
    );
    if (accepted == true) {
      await widget.onAccept?.call();
      await _notifyIfAcceptFailed(repository);
    }
  }

  // 동의한 다운로드가 이번 시도에서 실패로 남았으면 행동 안내만 띄운다.
  // 실패 상세는 노출하지 않고, Wi-Fi 자동 재개는 pendingConsent 유지로 보장된다.
  Future<void> _notifyIfAcceptFailed(
    DataPackUpdateStateRepository repository,
  ) async {
    final DataPackUpdatePolicyState state;
    try {
      state = await repository.readPolicyState();
    } on Object {
      return;
    }
    if (!mounted || state.lastFailureReason == null) {
      return;
    }
    ScaffoldMessenger.maybeOf(context)?.showSnackBar(
      SnackBar(content: Text(context.l10n.datapackConsentFailed)),
    );
  }
}

String _formatMegabytes(int bytes) {
  final megabytes = (bytes / (1024 * 1024)).ceil().clamp(1, 9999);
  return '${megabytes}MB';
}
