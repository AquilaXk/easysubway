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
    final textTheme = Theme.of(context).textTheme;
    final summaryName = _summaryTitle(preset, walkingPace, facilityConstraint);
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
                '이동 조건',
                style: textTheme.labelLarge?.copyWith(
                  fontWeight: EasySubwayFontWeight.regular,
                  color: EasySubwayPalette.of(context).secondaryText,
                  fontSize: 11.5,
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
                                      fontSize: 16,
                                      height: 1.2,
                                    ),
                                  ),
                                  const SizedBox(height: 3),
                                  Text(
                                    _summarySubtitle(
                                      walkingPace,
                                      facilityConstraint,
                                    ),
                                    style: textTheme.bodySmall?.copyWith(
                                      color: EasySubwayPalette.of(
                                        context,
                                      ).mutedText,
                                      fontSize: 12,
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
                '걷는 속도',
                style: textTheme.labelLarge?.copyWith(
                  fontWeight: EasySubwayFontWeight.regular,
                  color: EasySubwayPalette.of(context).secondaryText,
                  fontSize: 11.5,
                ),
              ),
              const SizedBox(height: 3),
              _SegmentButtonGroup(
                stackVertically: stackSegments,
                children: [
                  _SegmentButton(
                    buttonKey: const Key('walkingSpeedSegment-slow'),
                    title: '느린 걸음',
                    subtitle: '3.5km/h',
                    selected: walkingPace == WalkingPace.slow,
                    allowShrink: !stackSegments,
                    onTap: () => onWalkingPaceSelected(WalkingPace.slow),
                  ),
                  _SegmentButton(
                    buttonKey: const Key('walkingSpeedSegment-standard'),
                    title: '보통 걸음',
                    subtitle: '4.5km/h',
                    selected: walkingPace == WalkingPace.standard,
                    allowShrink: !stackSegments,
                    onTap: () => onWalkingPaceSelected(WalkingPace.standard),
                  ),
                  _SegmentButton(
                    buttonKey: const Key('walkingSpeedSegment-fast'),
                    title: '빠른 걸음',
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
                '이동 편의',
                style: textTheme.labelLarge?.copyWith(
                  fontWeight: EasySubwayFontWeight.regular,
                  color: EasySubwayPalette.of(context).secondaryText,
                  fontSize: 11.5,
                ),
              ),
              const SizedBox(height: 4),
              _SegmentButtonGroup(
                stackVertically: stackSegments,
                children: [
                  _SegmentButton(
                    buttonKey: const Key('facilitySegment-standard'),
                    title: '일반',
                    subtitle: '계단 포함',
                    selected: facilityConstraint == FacilityConstraint.none,
                    allowShrink: !stackSegments,
                    onTap: () =>
                        onFacilityConstraintSelected(FacilityConstraint.none),
                  ),
                  _SegmentButton(
                    buttonKey: const Key('facilitySegment-noStairs'),
                    title: '계단 없이',
                    subtitle: '에스컬레이터·승강기',
                    selected: facilityConstraint == FacilityConstraint.noStairs,
                    allowShrink: !stackSegments,
                    onTap: () => onFacilityConstraintSelected(
                      FacilityConstraint.noStairs,
                    ),
                  ),
                  _SegmentButton(
                    buttonKey: const Key('facilitySegment-stepFree'),
                    title: '휠체어·유모차',
                    subtitle: '승강기 전용',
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
    MobilityPreset preset,
    WalkingPace pace,
    FacilityConstraint constraint,
  ) {
    if (constraint == FacilityConstraint.none) {
      return switch (pace) {
        WalkingPace.slow => '천천히',
        WalkingPace.standard => '보통 걸음',
        WalkingPace.fast => '빠른 걸음',
      };
    }
    return mobilityPresetDisplayName(preset);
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
    WalkingPace pace,
    FacilityConstraint constraint,
  ) {
    final paceText =
        '${walkingPaceDisplayName(pace)} (${walkingPaceSpeedLabel(pace)})';
    final facilityText =
        '${facilityConstraintDisplayName(constraint)} (${facilityConstraintDescription(constraint)})';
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
        fontSize: 13.5,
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
    super.key,
  });

  final String svgIconName;
  final String title;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    return Semantics(
      button: true,
      label: title,
      onTap: onTap,
      child: ExcludeSemantics(
        child: SubwayTile(
          leadingIconName: svgIconName,
          leadingColor: EasySubwayPalette.of(context).contentSecondary,
          title: title,
          onTap: onTap,
        ),
      ),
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
    final value = enabled ? '켜짐' : '꺼짐';
    final action = enabled ? '끄기' : '켜기';
    final semanticLabel = '$title, $value, 두 번 탭해 $action';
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
