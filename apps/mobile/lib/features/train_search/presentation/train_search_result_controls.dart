part of 'train_search_screen.dart';

extension _TrainSearchResultControls on _TrainSearchScreenState {
  Widget _dayStepperButton({
    required Key buttonKey,
    required String iconName,
    required String label,
    required bool enabled,
    required bool highContrast,
    required Color borderColor,
    required VoidCallback onTap,
  }) {
    final iconColor = enabled
        ? EasySubwayPalette.of(context).contentPrimary
        : (highContrast
              ? EasySubwayPalette.of(context).highContrastSecondary
              : EasySubwayPalette.of(context).contentMuted);
    final circleBgColor = enabled
        ? EasySubwayPalette.of(context).surfaceDefault
        : EasySubwayPalette.of(context).surfaceSubtle;
    final circleBorderColor = enabled
        ? borderColor
        : (highContrast
              ? EasySubwayPalette.of(context).highContrastSecondary
              : EasySubwayPalette.of(context).borderSubtle);

    return Semantics(
      button: true,
      enabled: enabled,
      label: label,
      onTap: enabled ? onTap : null,
      child: ExcludeSemantics(
        child: InkWell(
          key: buttonKey,
          onTap: enabled ? onTap : null,
          customBorder: const CircleBorder(),
          splashColor: Colors.transparent,
          highlightColor: Colors.transparent,
          splashFactory: NoSplash.splashFactory,
          child: SizedBox(
            width: EasySubwayTouchTarget.iconOnly,
            height: EasySubwayTouchTarget.iconOnly,
            child: Center(
              widthFactor: 1,
              heightFactor: 1,
              child: DecoratedBox(
                decoration: ShapeDecoration(
                  color: circleBgColor,
                  shape: CircleBorder(
                    side: BorderSide(
                      color: circleBorderColor,
                      width: highContrast ? 1.5 : 1,
                    ),
                  ),
                ),
                child: Padding(
                  padding: const EdgeInsets.all(7),
                  child: AppSvgIcon.tabler(
                    iconName,
                    size: 18,
                    color: iconColor,
                  ),
                ),
              ),
            ),
          ),
        ),
      ),
    );
  }

  Widget _trainTypeFilterChip({
    required String label,
    required String semanticsLabel,
    required bool isSelected,
    required bool highContrast,
    required VoidCallback onTap,
  }) {
    final selectedFill = _trainEmphasisColor(
      highContrast: highContrast,
      colors: EasySubwayPalette.of(context),
    );
    final unselectedBorder = highContrast
        ? EasySubwayPalette.of(context).highContrastText
        : EasySubwayPalette.of(context).borderSubtle;
    return Semantics(
      button: true,
      selected: isSelected,
      label: semanticsLabel,
      onTap: onTap,
      child: ExcludeSemantics(
        child: InkWell(
          onTap: onTap,
          splashColor: Colors.transparent,
          highlightColor: Colors.transparent,
          splashFactory: NoSplash.splashFactory,
          borderRadius: BorderRadius.circular(EasySubwayRadius.control),
          child: ConstrainedBox(
            constraints: const BoxConstraints(
              minWidth: EasySubwayTouchTarget.iconOnly,
              minHeight: EasySubwayTouchTarget.iconOnly,
            ),
            child: Center(
              widthFactor: 1,
              heightFactor: 1,
              child: DecoratedBox(
                decoration: ShapeDecoration(
                  color: isSelected
                      ? selectedFill
                      : EasySubwayPalette.of(context).surfaceDefault,
                  shape: RoundedRectangleBorder(
                    borderRadius: BorderRadius.circular(
                      EasySubwayRadius.control,
                    ),
                    side: BorderSide(
                      color: isSelected ? selectedFill : unselectedBorder,
                      width: highContrast ? 1.5 : 1,
                    ),
                  ),
                ),
                child: Padding(
                  padding: const EdgeInsets.symmetric(
                    horizontal: 10,
                    vertical: 7,
                  ),
                  child: Text(
                    label,
                    style: TextStyle(
                      fontSize: EasySubwayTypography.label,
                      fontWeight: isSelected
                          ? EasySubwayFontWeight.emphasis
                          : EasySubwayFontWeight.regular,
                      color: isSelected
                          ? EasySubwayPalette.of(context).onPrimary
                          : EasySubwayPalette.of(context).contentSecondary,
                    ),
                  ),
                ),
              ),
            ),
          ),
        ),
      ),
    );
  }

  Widget _trainTypeBadge(TrainJourney journey, {required bool highContrast}) {
    final highSpeed = _isHighSpeedTrain(journey.trainType);
    final bgColor = highSpeed
        ? _trainEmphasisColor(
            highContrast: highContrast,
            colors: EasySubwayPalette.of(context),
          )
        : (highContrast
              ? EasySubwayPalette.of(context).surfaceDefault
              : EasySubwayPalette.of(context).surfaceBrandChrome);
    final fgColor = highSpeed
        ? EasySubwayPalette.of(context).onPrimary
        : (highContrast
              ? EasySubwayPalette.of(context).highContrastText
              : EasySubwayPalette.of(context).interactionOnBrand);
    final borderSide = highSpeed
        ? BorderSide.none
        : BorderSide(
            color: highContrast
                ? EasySubwayPalette.of(context).highContrastText
                : EasySubwayPalette.of(context).interactionSecondaryBorder,
            width: highContrast ? 1.5 : 1,
          );

    return DecoratedBox(
      decoration: ShapeDecoration(
        color: bgColor,
        shape: RoundedRectangleBorder(
          borderRadius: BorderRadius.circular(EasySubwayRadius.control),
          side: borderSide,
        ),
      ),
      child: Padding(
        padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 3),
        child: Row(
          mainAxisSize: MainAxisSize.min,
          children: [
            AppSvgIcon.tabler('train', size: 14, color: fgColor),
            const SizedBox(width: 4),
            Flexible(
              child: Text(
                journey.trainType.labelOf(context.l10n),
                overflow: TextOverflow.ellipsis,
                style: TextStyle(
                  color: fgColor,
                  fontSize: EasySubwayTypography.label,
                  fontWeight: EasySubwayFontWeight.emphasis,
                  height: 1.2,
                ),
              ),
            ),
          ],
        ),
      ),
    );
  }
}
