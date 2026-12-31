part of 'app_settings_screen.dart';

class _AppSettingsSectionHeader extends StatelessWidget {
  const _AppSettingsSectionHeader({required this.title});

  final String title;

  @override
  Widget build(BuildContext context) {
    return SubwaySettingsSectionHeader(
      boxKey: Key('settingsSectionHeader-$title'),
      title: title,
    );
  }
}

class _MobilityHeroBlock extends StatelessWidget {
  const _MobilityHeroBlock({
    required this.preset,
    required this.walkingPace,
    required this.facilityConstraint,
    required this.onWalkingPaceSelected,
    required this.onFacilityConstraintSelected,
    required this.onOpenMobilityProfile,
  });

  final MobilityPreset preset;
  final WalkingPace walkingPace;
  final FacilityConstraint facilityConstraint;
  final ValueChanged<WalkingPace> onWalkingPaceSelected;
  final ValueChanged<FacilityConstraint> onFacilityConstraintSelected;
  final VoidCallback onOpenMobilityProfile;

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    final textTheme = Theme.of(context).textTheme;
    final summaryName = _summaryTitle(
      l10n,
      preset,
      walkingPace,
      facilityConstraint,
    );
    final stackSegments = MediaQuery.textScalerOf(context).scale(13.5) > 22;

    return Padding(
      padding: const EdgeInsets.symmetric(horizontal: EasySubwaySpacing.lg),
      child: DecoratedBox(
        key: const Key('settingsHeroBlock-mobility'),
        decoration: ShapeDecoration(
          color: EasySubwayPalette.of(context).surface,
          shape: RoundedRectangleBorder(
            borderRadius: const BorderRadius.all(
              Radius.circular(EasySubwayRadius.card),
            ),
            side: BorderSide(color: EasySubwayPalette.of(context).line),
          ),
        ),
        child: Padding(
          padding: const EdgeInsets.fromLTRB(16, 12, 16, 14),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text(
                l10n.mobilityCondition,
                style: textTheme.labelLarge?.copyWith(
                  fontWeight: EasySubwayFontWeight.regular,
                  color: EasySubwayPalette.of(context).secondaryText,
                  fontSize: EasySubwayTypography.label,
                ),
              ),
              const SizedBox(height: 4),
              Semantics(
                button: true,
                label: summaryName,
                onTap: onOpenMobilityProfile,
                child: ExcludeSemantics(
                  child: Material(
                    type: MaterialType.transparency,
                    child: InkWell(
                      key: const Key('mobilityProfileButton'),
                      onTap: onOpenMobilityProfile,
                      borderRadius: BorderRadius.circular(
                        EasySubwayRadius.control,
                      ),
                      child: ConstrainedBox(
                        constraints: const BoxConstraints(
                          minHeight: EasySubwayTouchTarget.iconOnly,
                        ),
                        child: Row(
                          children: [
                            DecoratedBox(
                              decoration: ShapeDecoration(
                                color: EasySubwayPalette.of(
                                  context,
                                ).surfaceBrandChrome,
                                shape: const RoundedRectangleBorder(
                                  borderRadius: BorderRadius.all(
                                    Radius.circular(EasySubwayRadius.control),
                                  ),
                                ),
                              ),
                              child: Padding(
                                padding: const EdgeInsets.all(8),
                                child: AppSvgIcon.tabler(
                                  _heroSvgIcon(
                                    preset,
                                    walkingPace,
                                    facilityConstraint,
                                  ),
                                  size: 20,
                                  color: EasySubwayPalette.of(context).primary,
                                ),
                              ),
                            ),
                            const SizedBox(width: 12),
                            Expanded(
                              child: Column(
                                crossAxisAlignment: CrossAxisAlignment.start,
                                children: [
                                  Text(
                                    summaryName,
                                    style: textTheme.titleMedium?.copyWith(
                                      fontWeight: EasySubwayFontWeight.emphasis,
                                      color: EasySubwayPalette.of(context).text,
                                      fontSize: EasySubwayTypography.section,
                                      height: 1.2,
                                    ),
                                  ),
                                  const SizedBox(height: 3),
                                  Text(
                                    _summarySubtitle(
                                      l10n,
                                      walkingPace,
                                      facilityConstraint,
                                    ),
                                    style: textTheme.bodySmall?.copyWith(
                                      color: EasySubwayPalette.of(
                                        context,
                                      ).mutedText,
                                      fontSize: EasySubwayTypography.caption,
                                      height: 1.25,
                                    ),
                                  ),
                                ],
                              ),
                            ),
                            const SizedBox(width: 8),
                            AppSvgIcon.tabler(
                              'chevron-right',
                              size: 20,
                              color: EasySubwayPalette.of(context).disclosure,
                            ),
                          ],
                        ),
                      ),
                    ),
                  ),
                ),
              ),
              Divider(
                height: 14,
                thickness: 1,
                color: EasySubwayPalette.of(context).line,
              ),
              Text(
                l10n.mobilityWalkingSpeed,
                style: textTheme.labelLarge?.copyWith(
                  fontWeight: EasySubwayFontWeight.regular,
                  color: EasySubwayPalette.of(context).secondaryText,
                  fontSize: EasySubwayTypography.label,
                ),
              ),
              const SizedBox(height: 3),
              _SegmentButtonGroup(
                stackVertically: stackSegments,
                children: [
                  _SegmentButton(
                    buttonKey: const Key('walkingSpeedSegment-slow'),
                    title: l10n.mobilityPaceSlow,
                    subtitle: '3.5km/h',
                    selected: walkingPace == WalkingPace.slow,
                    allowShrink: !stackSegments,
                    onTap: () => onWalkingPaceSelected(WalkingPace.slow),
                  ),
                  _SegmentButton(
                    buttonKey: const Key('walkingSpeedSegment-standard'),
                    title: l10n.mobilityPaceStandard,
                    subtitle: '4.5km/h',
                    selected: walkingPace == WalkingPace.standard,
                    allowShrink: !stackSegments,
                    onTap: () => onWalkingPaceSelected(WalkingPace.standard),
                  ),
                  _SegmentButton(
                    buttonKey: const Key('walkingSpeedSegment-fast'),
                    title: l10n.mobilityPaceFast,
                    subtitle: '6.0km/h',
                    selected: walkingPace == WalkingPace.fast,
                    allowShrink: !stackSegments,
                    onTap: () => onWalkingPaceSelected(WalkingPace.fast),
                  ),
                ],
              ),
              const SizedBox(height: 4),
              Divider(
                height: 12,
                thickness: 1,
                color: EasySubwayPalette.of(context).line,
              ),
              const SizedBox(height: 2),
              Text(
                l10n.mobilityConvenience,
                style: textTheme.labelLarge?.copyWith(
                  fontWeight: EasySubwayFontWeight.regular,
                  color: EasySubwayPalette.of(context).secondaryText,
                  fontSize: EasySubwayTypography.label,
                ),
              ),
              const SizedBox(height: 4),
              _SegmentButtonGroup(
                stackVertically: stackSegments,
                children: [
                  _SegmentButton(
                    buttonKey: const Key('facilitySegment-standard'),
                    title: l10n.mobilityFacilityStandard,
                    subtitle: l10n.mobilityFacilityStandardDetail,
                    selected: facilityConstraint == FacilityConstraint.none,
                    allowShrink: !stackSegments,
                    onTap: () =>
                        onFacilityConstraintSelected(FacilityConstraint.none),
                  ),
                  _SegmentButton(
                    buttonKey: const Key('facilitySegment-noStairs'),
                    title: l10n.mobilityFacilityNoStairs,
                    subtitle: l10n.mobilityFacilityNoStairsDetail,
                    selected: facilityConstraint == FacilityConstraint.noStairs,
                    allowShrink: !stackSegments,
                    onTap: () => onFacilityConstraintSelected(
                      FacilityConstraint.noStairs,
                    ),
                  ),
                  _SegmentButton(
                    buttonKey: const Key('facilitySegment-stepFree'),
                    title: l10n.mobilityFacilityStepFree,
                    subtitle: l10n.mobilityFacilityStepFreeDetail,
                    selected:
                        facilityConstraint == FacilityConstraint.elevatorOnly,
                    allowShrink: !stackSegments,
                    onTap: () => onFacilityConstraintSelected(
                      FacilityConstraint.elevatorOnly,
                    ),
                  ),
                ],
              ),
            ],
          ),
        ),
      ),
    );
  }

  static String _summaryTitle(
    AppLocalizations l10n,
    MobilityPreset preset,
    WalkingPace pace,
    FacilityConstraint constraint,
  ) {
    if (constraint == FacilityConstraint.none) {
      return switch (pace) {
        WalkingPace.slow => l10n.mobilityPresetSlowShort,
        WalkingPace.standard => l10n.mobilityPaceStandard,
        WalkingPace.fast => l10n.mobilityPaceFast,
      };
    }
    return localizedMobilityPresetDisplayName(l10n, preset);
  }

  static String _heroSvgIcon(
    MobilityPreset preset,
    WalkingPace pace,
    FacilityConstraint constraint,
  ) {
    if (constraint == FacilityConstraint.none) {
      return walkingPaceSvgIcon(pace);
    }
    return facilityConstraintSvgIcon(constraint);
  }

  static String _summarySubtitle(
    AppLocalizations l10n,
    WalkingPace pace,
    FacilityConstraint constraint,
  ) {
    final paceText =
        '${localizedWalkingPaceDisplayName(l10n, pace)} (${walkingPaceSpeedLabel(pace)})';
    final facilityText =
        '${localizedFacilityConstraintDisplayName(l10n, constraint)} (${localizedFacilityConstraintDescription(l10n, constraint)})';
    return _keepWordsWhole('$paceText · $facilityText');
  }

  /// 줄바꿈은 어절 사이 공백에서만 일어나게 단어 안에 WORD JOINER를 둔다.
  /// 큰 글자에서 `계단 포`/`함)`처럼 단어 중간이 끊기는 것을 막는다.
  static String _keepWordsWhole(String text) =>
      text.split(' ').map((word) => word.split('').join('\u2060')).join(' ');
}

class _SegmentButtonGroup extends StatelessWidget {
  const _SegmentButtonGroup({
    required this.stackVertically,
    required this.children,
  });

  final bool stackVertically;
  final List<Widget> children;

  @override
  Widget build(BuildContext context) {
    final inner = stackVertically
        ? Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              for (var i = 0; i < children.length; i++) ...[
                if (i > 0) const SizedBox(height: 2),
                children[i],
              ],
            ],
          )
        : Row(
            children: [
              for (var i = 0; i < children.length; i++) ...[
                if (i > 0) const SizedBox(width: 2),
                Expanded(child: children[i]),
              ],
            ],
          );

    return DecoratedBox(
      decoration: ShapeDecoration(
        color: EasySubwayPalette.of(context).surfaceSubtle,
        shape: RoundedRectangleBorder(
          borderRadius: BorderRadius.circular(EasySubwayRadius.control),
          side: BorderSide(color: EasySubwayPalette.of(context).borderSubtle),
        ),
      ),
      child: Padding(padding: const EdgeInsets.all(2), child: inner),
    );
  }
}

class _SegmentButton extends StatelessWidget {
  const _SegmentButton({
    required this.buttonKey,
    required this.title,
    required this.subtitle,
    required this.selected,
    this.allowShrink = true,
    required this.onTap,
  });

  final Key buttonKey;
  final String title;
  final String subtitle;
  final bool selected;
  final bool allowShrink;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final textTheme = Theme.of(context).textTheme;
    final foreground = selected
        ? EasySubwayPalette.of(context).interactionOnBrand
        : EasySubwayPalette.of(context).contentSecondary;

    final semanticLabel = '$title, $subtitle';
    final label = Text(
      title,
      textAlign: TextAlign.center,
      maxLines: allowShrink ? 1 : 2,
      overflow: TextOverflow.ellipsis,
      style: textTheme.bodyMedium?.copyWith(
        color: foreground,
        fontWeight: selected
            ? EasySubwayFontWeight.emphasis
            : EasySubwayFontWeight.regular,
        fontSize: EasySubwayTypography.label,
        height: 1.2,
      ),
    );
    return Semantics(
      button: true,
      selected: selected,
      label: semanticLabel,
      onTap: onTap,
      child: ExcludeSemantics(
        child: Material(
          key: buttonKey,
          color: selected
              ? EasySubwayPalette.of(context).surfaceDefault
              : Colors.transparent,
          borderRadius: BorderRadius.circular(EasySubwayRadius.control - 2),
          child: InkWell(
            splashFactory: NoSplash.splashFactory,
            highlightColor: Colors.transparent,
            hoverColor: Colors.transparent,
            onTap: () {
              unawaited(HapticFeedback.selectionClick());
              onTap();
            },
            borderRadius: BorderRadius.circular(EasySubwayRadius.control - 2),
            child: DecoratedBox(
              decoration: ShapeDecoration(
                shape: RoundedRectangleBorder(
                  borderRadius: BorderRadius.circular(
                    EasySubwayRadius.control - 2,
                  ),
                  side: selected
                      ? BorderSide(
                          color: EasySubwayPalette.of(
                            context,
                          ).interactionSecondaryBorder,
                        )
                      : BorderSide.none,
                ),
              ),
              child: ConstrainedBox(
                constraints: const BoxConstraints(minHeight: 48),
                child: Padding(
                  padding: const EdgeInsets.symmetric(
                    horizontal: 8,
                    vertical: 8,
                  ),
                  child: Center(
                    child: allowShrink
                        ? FittedBox(fit: BoxFit.scaleDown, child: label)
                        : label,
                  ),
                ),
              ),
            ),
          ),
        ),
      ),
    );
  }
}

class _AppSettingsSection extends StatelessWidget {
  const _AppSettingsSection({
    required this.title,
    required this.children,
    super.key,
  });

  final String title;
  final List<Widget> children;

  @override
  Widget build(BuildContext context) {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        _AppSettingsSectionHeader(title: title),
        Padding(
          padding: const EdgeInsets.symmetric(horizontal: EasySubwaySpacing.lg),
          child: SubwayTileGroup(children: children),
        ),
      ],
    );
  }
}

class _AppSettingsActionTile extends StatelessWidget {
  const _AppSettingsActionTile({
    required this.svgIconName,
    required this.title,
    required this.onTap,
    this.subtitle,
    super.key,
  });

  final String svgIconName;
  final String title;
  final String? subtitle;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final subtitle = this.subtitle;
    final semanticLabel = subtitle == null || subtitle.isEmpty
        ? title
        : '$title, $subtitle';
    return Semantics(
      button: true,
      label: semanticLabel,
      onTap: onTap,
      child: ExcludeSemantics(
        child: SubwayTile(
          leadingIconName: svgIconName,
          leadingColor: EasySubwayPalette.of(context).contentSecondary,
          title: title,
          subtitle: subtitle,
          onTap: onTap,
        ),
      ),
    );
  }
}

class _LanguageSettingsActionTile extends StatelessWidget {
  const _LanguageSettingsActionTile({
    required this.controller,
    required this.onTap,
    super.key,
  });

  final AppLocaleController controller;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    return ListenableBuilder(
      listenable: controller,
      builder: (context, _) {
        final l10n = context.l10n;
        final resolved = controller.resolvedLocale;
        final nativeName = switch (resolved) {
          SupportedAppLocale.ko => l10n.languageNativeKorean,
          SupportedAppLocale.en => l10n.languageNativeEnglish,
          SupportedAppLocale.ja => l10n.languageNativeJapanese,
          SupportedAppLocale.zh => l10n.languageNativeChineseSimplified,
        };
        final summary = controller.mode == AppLocaleMode.system
            ? l10n.languageSummaryFollowSystem(nativeName)
            : nativeName;
        return _AppSettingsActionTile(
          svgIconName: 'compass',
          title: l10n.settingsLanguage,
          subtitle: summary,
          onTap: onTap,
        );
      },
    );
  }
}

class _AppSettingsPreferenceTile extends StatelessWidget {
  const _AppSettingsPreferenceTile({
    required this.svgIconName,
    required this.title,
    required this.enabled,
    required this.onChanged,
    super.key,
  });

  final String svgIconName;
  final String title;
  final bool enabled;
  final ValueChanged<bool> onChanged;

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    final value = enabled ? l10n.settingsOn : l10n.settingsOff;
    final action = enabled ? l10n.settingsTurnOff : l10n.settingsTurnOn;
    final semanticLabel = l10n.settingsToggleSemantics(title, value, action);
    return Semantics(
      label: semanticLabel,
      toggled: enabled,
      onTap: () => onChanged(!enabled),
      child: ExcludeSemantics(
        child: SubwayTile(
          leadingIconName: svgIconName,
          leadingColor: EasySubwayPalette.of(context).contentSecondary,
          title: title,
          showChevron: false,
          onTap: () => onChanged(!enabled),
          trailing: SubwaySwitch(value: enabled, onChanged: onChanged),
        ),
      ),
    );
  }
}

class _ThemeModeSettingsTile extends StatelessWidget {
  const _ThemeModeSettingsTile({
    required this.themeMode,
    required this.onChanged,
    super.key,
  });

  final AppThemeMode themeMode;
  final ValueChanged<AppThemeMode> onChanged;

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    final palette = EasySubwayPalette.of(context);
    final stackSegments = MediaQuery.textScalerOf(context).scale(13.5) > 22;
    return Padding(
      padding: const EdgeInsets.fromLTRB(16, 12, 16, 14),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            children: [
              AppSvgIcon.tabler(
                'adjustments-horizontal',
                size: 20,
                color: palette.contentSecondary,
              ),
              const SizedBox(width: 12),
              Expanded(
                child: Text(
                  l10n.settingsThemeMode,
                  style: Theme.of(context).textTheme.bodyLarge?.copyWith(
                    color: palette.text,
                    fontWeight: EasySubwayFontWeight.regular,
                  ),
                ),
              ),
            ],
          ),
          const SizedBox(height: 10),
          _SegmentButtonGroup(
            stackVertically: stackSegments,
            children: [
              _SegmentButton(
                buttonKey: const Key('themeModeSegment-system'),
                title: l10n.settingsThemeModeSystem,
                subtitle: l10n.settingsThemeModeSystemDetail,
                selected: themeMode == AppThemeMode.system,
                allowShrink: !stackSegments,
                onTap: () => onChanged(AppThemeMode.system),
              ),
              _SegmentButton(
                buttonKey: const Key('themeModeSegment-light'),
                title: l10n.settingsThemeModeLight,
                subtitle: l10n.settingsThemeModeLightDetail,
                selected: themeMode == AppThemeMode.light,
                allowShrink: !stackSegments,
                onTap: () => onChanged(AppThemeMode.light),
              ),
              _SegmentButton(
                buttonKey: const Key('themeModeSegment-dark'),
                title: l10n.settingsThemeModeDark,
                subtitle: l10n.settingsThemeModeDarkDetail,
                selected: themeMode == AppThemeMode.dark,
                allowShrink: !stackSegments,
                onTap: () => onChanged(AppThemeMode.dark),
              ),
            ],
          ),
        ],
      ),
    );
  }
}
