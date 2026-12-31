import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import '../../../accessible_design.dart';
import '../../../app/app_components.dart';
import '../../../core/l10n/app_locale_preference.dart';
import '../../../core/l10n/app_localization_foundation.dart';
import '../../../core/l10n/l10n.dart';
import '../../../core/ui/app_svg_icon.dart';
import '../../../core/ui/subway_tile_group.dart';
import '../../../design_tokens.dart';
import '../../../mobile_error_reporter.dart';

/// 앱 표시 언어 선택 화면.
///
/// 설정 > 앱 설정 > 언어에서 진입하며, 시스템 언어 따르기와 지원 언어 4종
/// (한국어·English·日本語·中文 简体)을 라디오 선택 목록으로 보여 준다. 선택 즉시
/// 앱 전체 로케일이 바뀌고 저장 실패 시 이전 언어로 되돌린다.
class AppLanguageScreen extends StatelessWidget {
  const AppLanguageScreen({required this.controller, super.key});

  final AppLocaleController controller;

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      key: const Key('languageSettingsScreen'),
      backgroundColor: EasySubwayPalette.of(context).scaffoldSurface,
      appBar: easySubwayPageAppBar(
        context,
        key: const Key('languageSettingsAppBar'),
        title: context.l10n.languageScreenTitle,
        dividerKey: const Key('languageSettingsHeaderDivider'),
        backButtonKey: const Key('languageSettingsBackButton'),
      ),
      body: SafeArea(
        child: ListenableBuilder(
          listenable: controller,
          builder: (context, _) {
            final l10n = context.l10n;
            final selectedMode = controller.mode;
            return ListView(
              padding: const EdgeInsets.only(bottom: 24),
              children: [
                Padding(
                  padding: const EdgeInsets.fromLTRB(
                    EasySubwaySpacing.lg,
                    EasySubwaySpacing.lg,
                    EasySubwaySpacing.lg,
                    0,
                  ),
                  child: SubwayTileGroup(
                    children: [
                      _LanguageOptionTile(
                        key: const Key('languageOption-system'),
                        title: l10n.languageFollowSystem,
                        subtitle:
                            '${l10n.languageFollowSystemDescription}\n'
                            '${l10n.languageCurrentResolved(_resolvedNativeName(l10n, controller.resolvedLocale))}',
                        selected: selectedMode == AppLocaleMode.system,
                        onTap: () => _selectMode(context, AppLocaleMode.system),
                      ),
                      _LanguageOptionTile(
                        key: const Key('languageOption-ko'),
                        title: l10n.languageNativeKorean,
                        selected: selectedMode == AppLocaleMode.korean,
                        onTap: () => _selectMode(context, AppLocaleMode.korean),
                      ),
                      _LanguageOptionTile(
                        key: const Key('languageOption-en'),
                        title: l10n.languageNativeEnglish,
                        selected: selectedMode == AppLocaleMode.english,
                        onTap: () =>
                            _selectMode(context, AppLocaleMode.english),
                      ),
                      _LanguageOptionTile(
                        key: const Key('languageOption-ja'),
                        title: l10n.languageNativeJapanese,
                        selected: selectedMode == AppLocaleMode.japanese,
                        onTap: () =>
                            _selectMode(context, AppLocaleMode.japanese),
                      ),
                      _LanguageOptionTile(
                        key: const Key('languageOption-zh'),
                        title: l10n.languageNativeChineseSimplified,
                        selected:
                            selectedMode == AppLocaleMode.chineseSimplified,
                        onTap: () => _selectMode(
                          context,
                          AppLocaleMode.chineseSimplified,
                        ),
                      ),
                    ],
                  ),
                ),
              ],
            );
          },
        ),
      ),
    );
  }

  static String _resolvedNativeName(
    AppLocalizations l10n,
    SupportedAppLocale locale,
  ) {
    return switch (locale) {
      SupportedAppLocale.ko => l10n.languageNativeKorean,
      SupportedAppLocale.en => l10n.languageNativeEnglish,
      SupportedAppLocale.ja => l10n.languageNativeJapanese,
      SupportedAppLocale.zh => l10n.languageNativeChineseSimplified,
    };
  }

  Future<void> _selectMode(BuildContext context, AppLocaleMode mode) async {
    try {
      await controller.setMode(mode);
    } catch (error, stackTrace) {
      reportMobileError(error, stackTrace, context: '앱 언어 설정 저장 중 예외가 발생했습니다.');
      if (!context.mounted) {
        return;
      }
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(content: Text(l10nOf(context).languageSaveFailed)),
      );
    }
  }
}

class _LanguageOptionTile extends StatelessWidget {
  const _LanguageOptionTile({
    required this.title,
    required this.selected,
    required this.onTap,
    this.subtitle,
    super.key,
  });

  final String title;
  final String? subtitle;
  final bool selected;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final palette = EasySubwayPalette.of(context);
    final subtitle = this.subtitle;
    final semanticLabel = subtitle == null ? title : '$title, $subtitle';
    return Semantics(
      button: true,
      selected: selected,
      inMutuallyExclusiveGroup: true,
      label: semanticLabel,
      onTap: onTap,
      child: ExcludeSemantics(
        child: Material(
          color: Colors.transparent,
          child: InkWell(
            onTap: () {
              unawaited(HapticFeedback.selectionClick());
              onTap();
            },
            splashColor: Colors.transparent,
            highlightColor: Colors.transparent,
            splashFactory: NoSplash.splashFactory,
            child: ConstrainedBox(
              constraints: const BoxConstraints(
                minHeight: EasySubwayTouchTarget.general,
              ),
              child: Padding(
                padding: const EdgeInsets.symmetric(
                  horizontal: EasySubwaySpacing.lg,
                  vertical: EasySubwaySpacing.md,
                ),
                child: Row(
                  children: [
                    Expanded(
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        mainAxisSize: MainAxisSize.min,
                        children: [
                          Text(
                            title,
                            style: TextStyle(
                              fontSize: EasySubwayTypography.body,
                              fontWeight: selected
                                  ? EasySubwayFontWeight.emphasis
                                  : EasySubwayFontWeight.regular,
                              color: palette.contentPrimary,
                              height: 1.3,
                            ),
                          ),
                          if (subtitle != null && subtitle.isNotEmpty) ...[
                            const SizedBox(height: 2),
                            Text(
                              subtitle,
                              style: TextStyle(
                                fontSize: EasySubwayTypography.label,
                                fontWeight: EasySubwayFontWeight.regular,
                                color: palette.contentSecondary,
                                height: 1.35,
                              ),
                            ),
                          ],
                        ],
                      ),
                    ),
                    if (selected) ...[
                      const SizedBox(width: EasySubwaySpacing.md),
                      AppSvgIcon.tabler(
                        'check',
                        size: 20,
                        color: palette.interactionPrimary,
                      ),
                    ],
                  ],
                ),
              ),
            ),
          ),
        ),
      ),
    );
  }
}
