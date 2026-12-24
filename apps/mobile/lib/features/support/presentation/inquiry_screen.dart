import 'dart:async';

import 'package:flutter/material.dart';

import '../../../accessible_design.dart';
import '../../../app/app_components.dart';
import '../../../core/l10n/l10n.dart';
import '../../../core/ui/app_svg_icon.dart';
import '../../../core/ui/subway_tile_group.dart';
import '../../../design_tokens.dart';
import '../../../mobile_error_reporter.dart';
import '../support_access.dart';

enum InquiryKind { general, security }

class InquiryScreen extends StatefulWidget {
  const InquiryScreen({
    required this.accessInfo,
    required this.launcher,
    super.key,
  });

  final SupportAccessInfo accessInfo;
  final SupportAccessLauncher launcher;

  @override
  State<InquiryScreen> createState() => _InquiryScreenState();
}

class _InquiryScreenState extends State<InquiryScreen> {
  InquiryKind _kind = InquiryKind.general;
  final _subjectController = TextEditingController();
  final _bodyController = TextEditingController();
  bool _isSending = false;

  @override
  void dispose() {
    _subjectController.dispose();
    _bodyController.dispose();
    super.dispose();
  }

  String _defaultSubjectOf(AppLocalizations l10n) {
    return switch (_kind) {
      InquiryKind.general => l10n.inquirySubjectGeneral,
      InquiryKind.security => l10n.inquirySubjectSecurity,
    };
  }

  String get _targetEmail {
    return switch (_kind) {
      InquiryKind.general => widget.accessInfo.supportEmail,
      InquiryKind.security => widget.accessInfo.securityEmail,
    };
  }

  bool get _canSend {
    final email = _targetEmail.trim();
    final body = _bodyController.text.trim();
    return email.isNotEmpty && body.isNotEmpty && !_isSending;
  }

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    final textTheme = Theme.of(context).textTheme;
    final targetEmailMissing = _targetEmail.trim().isEmpty;

    return Scaffold(
      key: const Key('inquiryScreen'),
      backgroundColor: EasySubwayPalette.of(context).surface,
      appBar: easySubwayPageAppBar(
        context,
        key: const Key('inquiryAppBar'),
        title: l10n.settingsInquiry,
        backButtonKey: const Key('inquiryBackButton'),
        dividerKey: const Key('inquiryHeaderDivider'),
      ),
      bottomNavigationBar: Padding(
        padding: easySubwayBottomActionInsets(context),
        child: FilledButton(
          key: const Key('inquirySendButton'),
          onPressed: _canSend ? () => unawaited(_sendInquiry()) : null,
          child: Text(
            _isSending ? l10n.inquiryOpeningMail : l10n.inquirySendByMail,
          ),
        ),
      ),
      body: SafeArea(
        child: SingleChildScrollView(
          padding: const EdgeInsets.only(bottom: 32),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              _InquirySection(
                title: l10n.inquiryKindSectionTitle,
                children: [
                  Padding(
                    padding: const EdgeInsets.symmetric(
                      horizontal: EasySubwaySpacing.lg,
                      vertical: EasySubwaySpacing.sm,
                    ),
                    child: SubwayTileGroup(
                      children: [
                        _InquiryKindTile(
                          key: const Key('inquiryKindGeneral'),
                          title: l10n.inquiryKindGeneral,
                          subtitle: l10n.inquiryKindGeneralDescription,
                          selected: _kind == InquiryKind.general,
                          onTap: () =>
                              setState(() => _kind = InquiryKind.general),
                        ),
                        _InquiryKindTile(
                          key: const Key('inquiryKindSecurity'),
                          title: l10n.inquiryKindSecurity,
                          subtitle: l10n.inquiryKindSecurityDescription,
                          selected: _kind == InquiryKind.security,
                          onTap: () =>
                              setState(() => _kind = InquiryKind.security),
                        ),
                      ],
                    ),
                  ),
                ],
              ),
              if (_kind == InquiryKind.security) const _InquirySecurityNotice(),
              _InquirySection(
                title: l10n.inquirySubjectLabel,
                children: [
                  ColoredBox(
                    color: EasySubwayPalette.of(context).surface,
                    child: Padding(
                      padding: const EdgeInsets.fromLTRB(20, 12, 20, 16),
                      child: TextField(
                        key: const Key('inquirySubjectField'),
                        controller: _subjectController,
                        textInputAction: TextInputAction.next,
                        style: textTheme.bodyLarge?.copyWith(
                          color: EasySubwayPalette.of(context).text,
                          height: 1.35,
                        ),
                        decoration: InputDecoration(
                          hintText: _defaultSubjectOf(l10n),
                          hintStyle: textTheme.bodyLarge?.copyWith(
                            color: EasySubwayPalette.of(context).mutedText,
                            height: 1.35,
                          ),
                          border: OutlineInputBorder(
                            borderRadius: BorderRadius.circular(
                              EasySubwayRadius.control,
                            ),
                            borderSide: BorderSide(
                              color: EasySubwayPalette.of(context).line,
                            ),
                          ),
                          enabledBorder: OutlineInputBorder(
                            borderRadius: BorderRadius.circular(
                              EasySubwayRadius.control,
                            ),
                            borderSide: BorderSide(
                              color: EasySubwayPalette.of(context).line,
                            ),
                          ),
                          focusedBorder: OutlineInputBorder(
                            borderRadius: BorderRadius.circular(
                              EasySubwayRadius.control,
                            ),
                            borderSide: BorderSide(
                              color: EasySubwayPalette.of(context).primary,
                              width: 1.5,
                            ),
                          ),
                        ),
                      ),
                    ),
                  ),
                ],
              ),
              _InquirySection(
                title: l10n.inquiryBodyLabel,
                children: [
                  ColoredBox(
                    color: EasySubwayPalette.of(context).surface,
                    child: Padding(
                      padding: const EdgeInsets.fromLTRB(20, 12, 20, 16),
                      child: TextField(
                        key: const Key('inquiryBodyField'),
                        controller: _bodyController,
                        minLines: 6,
                        maxLines: 12,
                        onChanged: (_) => setState(() {}),
                        style: textTheme.bodyLarge?.copyWith(
                          color: EasySubwayPalette.of(context).text,
                          height: 1.35,
                        ),
                        decoration: InputDecoration(
                          hintText: l10n.inquiryBodyHint,
                          hintStyle: textTheme.bodyLarge?.copyWith(
                            color: EasySubwayPalette.of(context).mutedText,
                            height: 1.35,
                          ),
                          alignLabelWithHint: true,
                          border: OutlineInputBorder(
                            borderRadius: BorderRadius.circular(
                              EasySubwayRadius.control,
                            ),
                            borderSide: BorderSide(
                              color: EasySubwayPalette.of(context).line,
                            ),
                          ),
                          enabledBorder: OutlineInputBorder(
                            borderRadius: BorderRadius.circular(
                              EasySubwayRadius.control,
                            ),
                            borderSide: BorderSide(
                              color: EasySubwayPalette.of(context).line,
                            ),
                          ),
                          focusedBorder: OutlineInputBorder(
                            borderRadius: BorderRadius.circular(
                              EasySubwayRadius.control,
                            ),
                            borderSide: BorderSide(
                              color: EasySubwayPalette.of(context).primary,
                              width: 1.5,
                            ),
                          ),
                        ),
                      ),
                    ),
                  ),
                ],
              ),
              Padding(
                padding: const EdgeInsets.fromLTRB(20, 12, 20, 0),
                child: Text(
                  targetEmailMissing
                      ? l10n.inquiryEmailMissingNotice
                      : l10n.inquiryMailtoHint,
                  key: Key(
                    targetEmailMissing
                        ? 'inquiryEmailMissingNotice'
                        : 'inquiryMailtoHint',
                  ),
                  style: textTheme.bodyMedium?.copyWith(
                    color: EasySubwayPalette.of(context).mutedText,
                    height: 1.35,
                  ),
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }

  Future<void> _sendInquiry() async {
    final l10n = context.l10n;
    final email = _targetEmail.trim();
    final subject = _subjectController.text.trim().isEmpty
        ? _defaultSubjectOf(l10n)
        : _subjectController.text.trim();
    final body = _bodyController.text.trim();
    final uri = buildSupportMailtoUri(
      email: email,
      subject: subject,
      body: body,
    );
    if (uri == null) {
      if (!mounted) {
        return;
      }
      ScaffoldMessenger.of(
        context,
      ).showSnackBar(SnackBar(content: Text(l10n.inquiryEmailMissingSnack)));
      return;
    }

    setState(() => _isSending = true);
    var opened = false;
    try {
      opened = await widget.launcher.open(uri);
    } catch (error, stackTrace) {
      reportMobileError(error, stackTrace, context: '문의 메일 앱 실행 중 예외가 발생했습니다.');
    } finally {
      if (mounted) {
        setState(() => _isSending = false);
      }
    }

    if (!mounted || opened) {
      return;
    }
    ScaffoldMessenger.of(
      context,
    ).showSnackBar(SnackBar(content: Text(l10n.inquiryMailOpenFailed(email))));
  }
}

class _InquirySection extends StatelessWidget {
  const _InquirySection({required this.title, required this.children});

  final String title;
  final List<Widget> children;

  @override
  Widget build(BuildContext context) {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        ColoredBox(
          color: EasySubwayPalette.of(context).scaffoldSurface,
          child: SizedBox(
            width: double.infinity,
            child: Padding(
              padding: const EdgeInsets.fromLTRB(20, 12, 20, 10),
              child: Semantics(
                header: true,
                child: Text(
                  title,
                  style: Theme.of(context).textTheme.bodyMedium?.copyWith(
                    color: EasySubwayPalette.of(context).secondaryText,
                    fontWeight: EasySubwayFontWeight.emphasis,
                    height: 1.25,
                  ),
                ),
              ),
            ),
          ),
        ),
        ...children,
      ],
    );
  }
}

class _InquiryKindTile extends StatelessWidget {
  const _InquiryKindTile({
    required this.title,
    required this.subtitle,
    required this.selected,
    required this.onTap,
    super.key,
  });

  final String title;
  final String subtitle;
  final bool selected;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final selectedSuffix = selected
        ? ', ${context.l10n.facilityReportTypeStateSelected}'
        : '';
    return Semantics(
      button: true,
      selected: selected,
      label: '$title, $subtitle$selectedSuffix',
      onTap: onTap,
      child: ExcludeSemantics(
        child: ListTile(
          onTap: onTap,
          minVerticalPadding: 12,
          contentPadding: const EdgeInsets.symmetric(horizontal: 20),
          tileColor: EasySubwayPalette.of(context).surface,
          title: Text(
            title,
            style: Theme.of(context).textTheme.bodyLarge?.copyWith(
              color: EasySubwayPalette.of(context).text,
              height: 1.25,
            ),
          ),
          subtitle: Text(
            subtitle,
            style: Theme.of(context).textTheme.bodyMedium?.copyWith(
              color: EasySubwayPalette.of(context).mutedText,
              height: 1.3,
            ),
          ),
          trailing: AppSvgIcon.tabler(
            selected ? 'circle-dot' : 'circle',
            size: 22,
            color: selected
                ? EasySubwayPalette.of(context).brand
                : EasySubwayPalette.of(context).disclosure,
          ),
        ),
      ),
    );
  }
}

class _InquirySecurityNotice extends StatelessWidget {
  const _InquirySecurityNotice();

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    final textTheme = Theme.of(context).textTheme;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        ColoredBox(
          color: EasySubwayPalette.of(context).scaffoldSurface,
          child: SizedBox(
            width: double.infinity,
            child: Padding(
              padding: const EdgeInsets.fromLTRB(20, 12, 20, 10),
              child: Semantics(
                header: true,
                child: Text(
                  l10n.inquirySecurityNoticeTitle,
                  style: textTheme.bodyMedium?.copyWith(
                    color: EasySubwayPalette.of(context).secondaryText,
                    fontWeight: EasySubwayFontWeight.emphasis,
                    height: 1.25,
                  ),
                ),
              ),
            ),
          ),
        ),
        Semantics(
          key: const Key('securityContactNotice'),
          container: true,
          label: l10n.inquirySecurityNoticeSemantics(
            l10n.inquirySecurityNoticeTitle,
            l10n.inquirySecurityNoticeContact,
            l10n.inquirySecurityNoticeScope,
          ),
          child: ExcludeSemantics(
            child: ColoredBox(
              color: EasySubwayPalette.of(context).surface,
              child: Padding(
                padding: const EdgeInsets.fromLTRB(20, 16, 20, 18),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    _InquiryNoticeBullet(
                      text: l10n.inquirySecurityNoticeContact,
                    ),
                    const SizedBox(height: 10),
                    _InquiryNoticeBullet(text: l10n.inquirySecurityNoticeScope),
                  ],
                ),
              ),
            ),
          ),
        ),
      ],
    );
  }
}

class _InquiryNoticeBullet extends StatelessWidget {
  const _InquiryNoticeBullet({required this.text});

  final String text;

  @override
  Widget build(BuildContext context) {
    return Row(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Padding(
          padding: const EdgeInsets.only(top: 9),
          child: Container(
            width: 5,
            height: 5,
            decoration: ShapeDecoration(
              color: EasySubwayPalette.of(context).secondaryText,
              shape: const CircleBorder(),
            ),
          ),
        ),
        const SizedBox(width: 10),
        Expanded(
          child: Text(
            text,
            style: Theme.of(context).textTheme.bodyLarge?.copyWith(
              color: EasySubwayPalette.of(context).text,
              height: 1.35,
            ),
          ),
        ),
      ],
    );
  }
}
