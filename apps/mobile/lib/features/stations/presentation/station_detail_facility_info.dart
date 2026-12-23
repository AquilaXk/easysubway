part of 'station_detail_body.dart';

/// 상용 지하철 서비스와 같은 역정보 섹션.
///
/// 1. 시설정보 2열 태그 (승강장, 화장실, 내리는 문, 반대편 연결)
/// 2. 편의시설 2열 아이콘 목록 (참조 앱 실화면에서 확인한 유형만)
/// 3. 교통약자정보 아이콘·라벨·값 표
///
/// 미설치로 확인된 유형과 설치 여부를 모르는 유형은 그리지 않으며, 표시할
/// 항목이 없으면 묶음 제목까지 뺀다. 참조 앱처럼 시설 항목은 정적 목록이고
/// 별도 상세 화면이나 탭 동작을 두지 않는다.
class _StationInfoSection extends StatelessWidget {
  const _StationInfoSection({required this.content});

  final _StationInfoContent content;

  static const _insideGateKeywords = _stationInfoInsideGateKeywords;
  static const _outsideGateKeywords = _stationInfoOutsideGateKeywords;
  static const _doorRules = [
    _TagRule(['왼쪽'], _TagCode.doorLeft),
    _TagRule(['오른쪽'], _TagCode.doorRight),
    _TagRule(['양쪽', '좌우'], _TagCode.bothSides),
  ];
  static const _platformRules = [
    _TagRule(['단선'], _TagCode.platformOneSide),
    _TagRule(['복선'], _TagCode.platformDoubleTrack),
    _TagRule(['섬식'], _TagCode.platformCenter),
    _TagRule(['상대식'], _TagCode.bothSides),
  ];
  static const _crossPlatformRules = [
    _TagRule(['이동불가', '횡단불가'], _TagCode.crossBlocked),
    _TagRule(['횡단가능', '반대편연결', '반대편이동가능'], _TagCode.crossConnected),
  ];
  static const _explicitFacilityTypes = {
    'BICYCLE',
    'BICYCLE_RACK',
    'PARKING',
    'LOST_ITEM',
    'LOST_AND_FOUND',
    'LOCKER',
    'STORAGE',
    'ACCESSIBLE_TOILET',
    'TOILET',
    'ELEVATOR',
    'ESCALATOR',
    'NURSING_ROOM',
    'WHEELCHAIR_LIFT',
    'RAMP',
    'PLATFORM',
    'CUSTOMER_CENTER',
    'STATION_OFFICE',
    'WHEELCHAIR_CHARGER',
    'CHARGER',
    'CHARGE',
    'DOCUMENT_MACHINE',
    'MINWON_KIOSK',
    'TOURIST_CENTER',
    'TOURIST_INFORMATION',
    'TRAIN_OFFICE',
    'MEETING_POINT',
    'MEETING_AREA',
    'CULTURE_SPACE',
    'CULTURE_SPOT',
  };

  /// 참조 앱 홈의 `편의시설` 순서·이름·아이콘.
  ///
  /// 참조 앱 실화면에서 확인한 유형만 둔다. 강남역에서 확인한 7종에 더해
  /// 인덕원역에서 `환승주차장`이 표시되는 것을 확인해 포함했다. 에스컬레이터,
  /// 경사로, 관광안내소, 기차표예매소, 유실물센터, 물품보관소는 넣지 않는다.
  static const _amenityKinds = [
    _FacilityKind(
      labelKey: _FacilityLabel.customerInfoCenter,
      assetPath: 'assets/icons/tabler/info-circle.svg',
      types: ['CUSTOMER_CENTER', 'STATION_OFFICE'],
      keywords: ['고객안내센터', '고객센터', '역무실'],
    ),
    _FacilityKind(
      labelKey: _FacilityLabel.elevator,
      assetPath: 'assets/icons/elevator.svg',
      types: ['ELEVATOR'],
      keywords: ['엘리베이터', '승강기'],
    ),
    _FacilityKind(
      labelKey: _FacilityLabel.transferParking,
      assetPath: 'assets/icons/tabler/parking.svg',
      types: ['PARKING'],
      keywords: ['주차장'],
      matchesDescription: true,
    ),
    _FacilityKind(
      labelKey: _FacilityLabel.bicycleStorage,
      assetPath: 'assets/icons/tabler/bike.svg',
      types: ['BICYCLE', 'BICYCLE_RACK'],
      keywords: ['자전거'],
      matchesDescription: true,
    ),
    _FacilityKind(
      labelKey: _FacilityLabel.wheelchairLift,
      assetPath: 'assets/icons/wheelchair_lift.svg',
      types: ['WHEELCHAIR_LIFT'],
      keywords: ['리프트'],
    ),
    _FacilityKind(
      labelKey: _FacilityLabel.meetingPoint,
      assetPath: 'assets/icons/meeting_point.svg',
      types: ['MEETING_POINT', 'MEETING_AREA'],
      keywords: ['만남의장소', '만남의 장소'],
    ),
    _FacilityKind(
      labelKey: _FacilityLabel.cultureSpace,
      assetPath: 'assets/icons/culture_space.svg',
      types: ['CULTURE_SPACE', 'CULTURE_SPOT'],
      keywords: ['문화공간'],
    ),
    _FacilityKind(
      labelKey: _FacilityLabel.documentKiosk,
      assetPath: 'assets/icons/kiosk.svg',
      types: ['DOCUMENT_MACHINE', 'MINWON_KIOSK'],
      keywords: ['무인민원발급기', '민원발급기'],
    ),
  ];

  /// 참조 앱 `교통약자정보` 표에 두는 유형과 순서.
  static const _accessibleKinds = [
    _FacilityKind(
      labelKey: _FacilityLabel.accessibleToilet,
      assetPath: 'assets/icons/diabled_toilet.svg',
      types: ['ACCESSIBLE_TOILET'],
      keywords: ['장애인화장실', '장애인 화장실'],
    ),
    _FacilityKind(
      labelKey: _FacilityLabel.nursingFacility,
      assetPath: 'assets/icons/nursing.svg',
      types: ['NURSING_ROOM'],
      keywords: ['수유실', '수유시설'],
    ),
    _FacilityKind(
      labelKey: _FacilityLabel.wheelchairCharging,
      assetPath: 'assets/icons/charge.svg',
      types: ['WHEELCHAIR_CHARGER', 'CHARGER', 'CHARGE'],
      keywords: ['충전'],
    ),
    _FacilityKind(
      labelKey: _FacilityLabel.wheelchairLift,
      assetPath: 'assets/icons/wheelchair_lift_accessible.svg',
      types: ['WHEELCHAIR_LIFT'],
      keywords: ['리프트'],
    ),
  ];

  /// 이 역에서 표시할 시설정보 내용을 만든다.
  static _StationInfoContent contentOf({
    required StationDetail station,
    required List<StationFacilityInfo> facilities,
    required AppLocalizations l10n,
    StationPlatformInfo platformInfo = const StationPlatformInfo(),
  }) {
    final tags = _facilityTags(facilities, platformInfo, l10n);
    return _StationInfoContent(
      tags: tags,
      amenities: _entriesOf(_amenityKinds, facilities, l10n),
      accessibility: _entriesOf(_accessibleKinds, facilities, l10n),
    );
  }

  static List<_FacilityEntry> _entriesOf(
    List<_FacilityKind> kinds,
    List<StationFacilityInfo> facilities,
    AppLocalizations l10n,
  ) {
    return [
      for (final kind in kinds)
        if (kind.findAll(facilities) case final matched when matched.isNotEmpty)
          _FacilityEntry(
            kind: kind,
            label: _facilityLabelOf(l10n, kind.labelKey),
            facilities: matched,
          ),
    ];
  }

  static const int _toiletInsideBit = 1 << 0;
  static const int _toiletOutsideBit = 1 << 1;
  static const int _toiletBothBits = _toiletInsideBit | _toiletOutsideBit;

  static List<Widget> _facilityTags(
    List<StationFacilityInfo> facilities,
    StationPlatformInfo platformInfo,
    AppLocalizations l10n,
  ) {
    _TagCode? platformTag;
    _TagCode? doorTag;
    _TagCode? crossPlatformTag;
    var toiletGateMask = 0;

    void applyFacilityRules(StationFacilityInfo facility) {
      final text = '${facility.name} ${facility.description}'.toLowerCase();
      final compactText = text.replaceAll(' ', '');
      platformTag = _matchRules(text, _platformRules) ?? platformTag;
      doorTag = _matchRules(text, _doorRules) ?? doorTag;
      crossPlatformTag =
          _matchRules(compactText, _crossPlatformRules) ?? crossPlatformTag;
    }

    for (final facility in facilities) {
      if (facility.type != 'PLATFORM') {
        applyFacilityRules(facility);
      }
      if (_isToilet(facility)) {
        final toiletText =
            '${facility.name} ${facility.description} ${facility.floorFrom}'
                .toLowerCase();
        if ((toiletGateMask & _toiletInsideBit) == 0 &&
            _containsAnyKeyword(toiletText, _insideGateKeywords)) {
          toiletGateMask |= _toiletInsideBit;
        }
        if ((toiletGateMask & _toiletOutsideBit) == 0 &&
            _containsAnyKeyword(toiletText, _outsideGateKeywords)) {
          toiletGateMask |= _toiletOutsideBit;
        }
      }
    }
    for (final facility in facilities) {
      if (facility.type == 'PLATFORM') {
        applyFacilityRules(facility);
      }
    }

    // 정본 팩 `station_lines.platform_info` 값이 있으면 시설 설명 키워드보다
    // 우선한다. 값이 없는 항목만 기존 시설 행 기반 판정으로 채운다.
    platformTag = _platformTagFromInfo(platformInfo) ?? platformTag;
    doorTag = _doorTagFromInfo(platformInfo) ?? doorTag;
    crossPlatformTag =
        _crossPlatformTagFromInfo(platformInfo) ?? crossPlatformTag;

    final toiletTag =
        _toiletTagFromInfo(platformInfo) ??
        switch (toiletGateMask) {
          _toiletBothBits => _TagCode.toiletBoth,
          _toiletInsideBit => _TagCode.toiletInside,
          _toiletOutsideBit => _TagCode.toiletOutside,
          _ => null,
        };

    final currentDoor = doorTag;
    final doorAsset = switch (currentDoor) {
      _TagCode.doorLeft => 'assets/icons/station_door_left.svg',
      _TagCode.bothSides => 'assets/icons/station_door_both.svg',
      _ => 'assets/icons/station_door_right.svg',
    };
    final resolvedPlatform = platformTag;
    final resolvedDoor = doorTag;
    final resolvedToilet = toiletTag;
    final resolvedCross = crossPlatformTag;
    final platformLabel = resolvedPlatform == null
        ? null
        : _tagLabel(l10n, resolvedPlatform);
    final doorLabel = resolvedDoor == null
        ? null
        : _tagLabel(l10n, resolvedDoor);
    final toiletLabel = resolvedToilet == null
        ? null
        : _tagLabel(l10n, resolvedToilet);
    final crossLabel = resolvedCross == null
        ? null
        : _tagLabel(l10n, resolvedCross);
    final tags = <(String, String, String?, String?)>[
      (
        'assets/icons/station_platform.svg',
        l10n.stationTagPlatform,
        platformLabel,
        platformLabel == null
            ? null
            : l10n.stationTagPlatformSemantics(platformLabel),
      ),
      (doorAsset, l10n.stationTagDoor, doorLabel, null),
      (
        'assets/icons/station_restroom.svg',
        l10n.facilityTypeToilet,
        toiletLabel,
        null,
      ),
      (
        resolvedCross == _TagCode.crossBlocked
            ? 'assets/icons/station_opposite_blocked.svg'
            : 'assets/icons/station_opposite.svg',
        l10n.stationTagOpposite,
        crossLabel,
        null,
      ),
    ];
    return [
      for (final (assetPath, label, tag, announcement) in tags)
        if (tag != null)
          _FacilityTagItem(
            assetPath: assetPath,
            label: label,
            tag: tag,
            announcement: announcement,
          ),
    ];
  }

  static _TagCode? _platformTagFromInfo(StationPlatformInfo info) {
    return switch (info.platformType.trim()) {
      '상대식' || '양쪽' => _TagCode.bothSides,
      '섬식' || '중앙' => _TagCode.platformCenter,
      '단선' || '한쪽' => _TagCode.platformOneSide,
      '복선' => _TagCode.platformDoubleTrack,
      final value when value.isNotEmpty => _matchRules(
        value.toLowerCase(),
        _platformRules,
      ),
      _ => null,
    };
  }

  static _TagCode? _doorTagFromInfo(StationPlatformInfo info) {
    return switch (info.unloadDoor.trim().toUpperCase()) {
      'LEFT' || '왼쪽' => _TagCode.doorLeft,
      'RIGHT' || '오른쪽' => _TagCode.doorRight,
      'BOTH' || '양쪽' || '좌우' => _TagCode.bothSides,
      _ => null,
    };
  }

  static _TagCode? _crossPlatformTagFromInfo(StationPlatformInfo info) {
    return switch (info.oppositeCrossing.trim().toUpperCase()) {
      'Y' || 'YES' || 'TRUE' => _TagCode.crossConnected,
      'N' || 'NO' || 'FALSE' => _TagCode.crossBlocked,
      _ => null,
    };
  }

  static _TagCode? _toiletTagFromInfo(StationPlatformInfo info) {
    return switch (info.toiletGate.trim().toUpperCase()) {
      'INSIDE' || 'IN' || '내' => _TagCode.toiletInside,
      'OUTSIDE' || 'OUT' || '외' => _TagCode.toiletOutside,
      'BOTH' || 'IN_OUT' || '내외' => _TagCode.toiletBoth,
      _ => null,
    };
  }

  static _TagCode? _matchRules(String text, List<_TagRule> rules) {
    _TagCode? matched;
    for (final rule in rules) {
      if (rule.matches(text)) {
        matched = rule.tag;
      }
    }
    return matched;
  }

  static bool _containsAnyKeyword(String text, List<String> keywords) {
    for (final keyword in keywords) {
      if (text.contains(keyword)) {
        return true;
      }
    }
    return false;
  }

  static bool _isToilet(StationFacilityInfo f) =>
      f.type == 'TOILET' ||
      f.type == 'ACCESSIBLE_TOILET' ||
      (!_explicitFacilityTypes.contains(f.type) && f.name.contains('화장실'));

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    final hasTags = content.tags.isNotEmpty;
    final hasAmenities = content.amenities.isNotEmpty;
    return Column(
      key: const Key('stationInfoSection'),
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        if (hasTags) ...[
          _StationDetailSectionTitle(title: l10n.stationInfoFacilityTitle),
          const SizedBox(height: 13),
          _FacilityTagGrid(items: content.tags),
        ],
        if (hasAmenities) ...[
          if (hasTags) const SizedBox(height: 28),
          _StationDetailSectionTitle(title: l10n.stationInfoAmenitiesTitle),
          const SizedBox(height: 13),
          _FacilitySummaryGrid(entries: content.amenities),
        ],
      ],
    );
  }
}

class _StationAccessibilitySection extends StatelessWidget {
  const _StationAccessibilitySection({required this.entries});

  final List<_FacilityEntry> entries;

  @override
  Widget build(BuildContext context) {
    return Column(
      key: const Key('stationAccessibilitySection'),
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        _StationDetailSectionTitle(
          title: context.l10n.stationInfoAccessibilityTitle,
        ),
        const SizedBox(height: 16),
        for (var index = 0; index < entries.length; index++) ...[
          _AccessibilityInfoRow(entry: entries[index]),
          if (index < entries.length - 1)
            Divider(
              height: 1,
              thickness: 1,
              color: EasySubwayPalette.of(context).line,
            ),
        ],
      ],
    );
  }
}

class _AccessibilityInfoRow extends StatelessWidget {
  const _AccessibilityInfoRow({required this.entry});

  final _FacilityEntry entry;

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    final colors = EasySubwayPalette.of(context);
    final attention = entry.attentionFacility;
    final severity = entry.primary.statusPresentationOf(l10n).severity;
    var valueColor = colors.text;
    if (severity == FacilityStatusSeverity.blocked) {
      valueColor = colors.danger;
    } else if (severity == FacilityStatusSeverity.caution) {
      valueColor = colors.warn;
    }
    final labelColor = attention == null ? colors.secondaryText : valueColor;
    final value = attention != null
        ? attention.statusTitleOf(l10n)
        : entry.primary.accessibilitySummaryValueOf(l10n);
    final stacked = MediaQuery.textScalerOf(context).scale(14) > 20;
    final label = Text(
      entry.label,
      style: Theme.of(context).textTheme.bodyMedium?.copyWith(
        fontSize: 15,
        color: labelColor,
        height: 1.3,
        letterSpacing: 0,
      ),
    );
    final valueText = Text(
      keepWordsWholeIfSpaced(value),
      style: Theme.of(context).textTheme.bodyLarge?.copyWith(
        fontSize: 15,
        color: valueColor,
        height: 1.35,
      ),
    );
    final icon = _FacilityIconSlot(
      assetPath: entry.kind.assetPath,
      color: attention == null ? colors.secondaryText : valueColor,
    );
    final row = Padding(
      padding: const EdgeInsets.symmetric(vertical: 12),
      child: stacked
          ? Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Row(
                  children: [
                    icon,
                    const SizedBox(width: 12),
                    Expanded(child: label),
                  ],
                ),
                const SizedBox(height: 4),
                Padding(
                  padding: const EdgeInsets.only(left: 32),
                  child: valueText,
                ),
              ],
            )
          : Row(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                icon,
                const SizedBox(width: 12),
                SizedBox(width: 106, child: label),
                Expanded(child: valueText),
              ],
            ),
    );
    final semanticLabel = l10n.stationInfoFacilityAccessibilitySemantic(
      entry.label,
      value,
    );
    return Semantics(
      key: Key('stationAccessibilityItem-${entry.label}'),
      container: true,
      label: semanticLabel,
      excludeSemantics: true,
      child: row,
    );
  }
}

/// 참조 앱 실측처럼 20dp 칸 가운데에 22dp 아이콘을 그린다.
class _FacilityIconSlot extends StatelessWidget {
  const _FacilityIconSlot({required this.assetPath, required this.color});

  final String assetPath;
  final Color color;

  @override
  Widget build(BuildContext context) {
    return SizedBox(
      width: 20,
      height: 20,
      child: OverflowBox(
        minWidth: 22,
        maxWidth: 22,
        minHeight: 22,
        maxHeight: 22,
        child: AppSvgIcon(assetPath, size: 22, color: color),
      ),
    );
  }
}

class _StationInfoContent {
  const _StationInfoContent({
    required this.tags,
    required this.amenities,
    required this.accessibility,
  });

  final List<Widget> tags;
  final List<_FacilityEntry> amenities;
  final List<_FacilityEntry> accessibility;

  bool get hasFacilityInfo => tags.isNotEmpty || amenities.isNotEmpty;

  bool get hasAccessibility => accessibility.isNotEmpty;
}

class _FacilityEntry {
  const _FacilityEntry({
    required this.kind,
    required this.label,
    required this.facilities,
  });

  final _FacilityKind kind;
  final String label;
  final List<StationFacilityInfo> facilities;

  StationFacilityInfo? get attentionFacility {
    for (final facility in facilities) {
      if (facility.needsAttention) {
        return facility;
      }
    }
    return null;
  }

  StationFacilityInfo get primary => attentionFacility ?? facilities.first;
}

/// 원천 시설 목록에서 한 유형의 시설을 찾는 규칙과 그 칸의 표시 정보.
class _FacilityKind {
  const _FacilityKind({
    required this.labelKey,
    required this.assetPath,
    required this.types,
    required this.keywords,
    this.matchesDescription = false,
  });

  final _FacilityLabel labelKey;
  final String assetPath;
  final List<String> types;
  final List<String> keywords;
  final bool matchesDescription;

  List<StationFacilityInfo> findAll(List<StationFacilityInfo> facilities) {
    final direct = [
      for (final facility in facilities)
        if (types.contains(facility.type)) facility,
    ];
    final matched = direct.isNotEmpty
        ? direct
        : [
            for (final facility in facilities)
              if (_matchesKeywordFallback(facility)) facility,
          ];
    if (matched.length > 1) {
      matched.sort(compareFacilityNaturalOrder);
    }
    return matched;
  }

  bool _matchesKeywordFallback(StationFacilityInfo facility) =>
      !_StationInfoSection._explicitFacilityTypes.contains(facility.type) &&
      keywords.any(
        (keyword) =>
            facility.name.contains(keyword) ||
            (matchesDescription && facility.description.contains(keyword)),
      );
}

/// 소문자로 바꾼 설명에 [keywords] 중 하나가 있으면 [tag]를 붙이는 규칙.
class _TagRule {
  const _TagRule(this.keywords, this.tag);

  final List<String> keywords;
  final _TagCode tag;

  bool matches(String text) => keywords.any(text.contains);
}

class _FacilityTagItem extends StatelessWidget {
  const _FacilityTagItem({
    required this.assetPath,
    required this.label,
    this.tag,
    this.announcement,
  });

  final String assetPath;
  final String label;
  final String? tag;
  final String? announcement;

  @override
  Widget build(BuildContext context) {
    final text = tag == null ? label : '$label $tag';
    // 상용 지하철 서비스처럼 `승강장 양쪽` 한 줄 글자로 쓴다. 값을 상자로 감싸지 않는다.
    return Semantics(
      key: Key('stationFacilityTagItem-$text'),
      container: true,
      label: announcement ?? text,
      excludeSemantics: true,
      child: ConstrainedBox(
        constraints: const BoxConstraints(minHeight: 35),
        child: Row(
          crossAxisAlignment: CrossAxisAlignment.center,
          children: [
            _FacilityIconSlot(
              assetPath: assetPath,
              color: EasySubwayPalette.of(context).secondaryText,
            ),
            const SizedBox(width: 12),
            Flexible(
              child: Text(
                text,
                style: TextStyle(
                  fontSize: 15,
                  fontWeight: EasySubwayFontWeight.regular,
                  color: EasySubwayPalette.of(context).secondaryText,
                  height: 1.3,
                ),
              ),
            ),
          ],
        ),
      ),
    );
  }
}

class _FacilitySummaryItem extends StatelessWidget {
  const _FacilitySummaryItem({super.key, required this.entry});

  final _FacilityEntry entry;

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    final colors = EasySubwayPalette.of(context);
    final attention = entry.attentionFacility;
    final severity = entry.primary.statusPresentationOf(l10n).severity;
    Color? attentionColor;
    if (attention != null) {
      attentionColor = severity == FacilityStatusSeverity.blocked
          ? colors.danger
          : colors.warn;
    }
    final content = ConstrainedBox(
      constraints: const BoxConstraints(minHeight: 34),
      child: Row(
        crossAxisAlignment: attention == null
            ? CrossAxisAlignment.center
            : CrossAxisAlignment.start,
        children: [
          Padding(
            padding: EdgeInsets.only(top: attention == null ? 0 : 2),
            child: _FacilityIconSlot(
              assetPath: entry.kind.assetPath,
              color: attentionColor ?? colors.secondaryText,
            ),
          ),
          const SizedBox(width: 12),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              mainAxisSize: MainAxisSize.min,
              children: [
                Text(
                  entry.label,
                  style: TextStyle(
                    fontSize: 15,
                    fontWeight: EasySubwayFontWeight.regular,
                    color: attentionColor ?? colors.secondaryText,
                    height: 1.3,
                  ),
                ),
                if (attention != null) ...[
                  const SizedBox(height: 2),
                  Text(
                    attention.statusTitleOf(l10n),
                    style: TextStyle(
                      fontSize: 11,
                      fontWeight: EasySubwayFontWeight.emphasis,
                      color: attentionColor,
                      height: 1.25,
                    ),
                  ),
                ],
              ],
            ),
          ),
        ],
      ),
    );
    final labelParts = [
      entry.label,
      if (attention != null) attention.statusTitleOf(l10n),
    ];
    return Semantics(
      container: true,
      label: labelParts.join(', '),
      excludeSemantics: true,
      child: content,
    );
  }
}

class _FacilitySummaryGrid extends StatelessWidget {
  const _FacilitySummaryGrid({required this.entries});

  final List<_FacilityEntry> entries;

  @override
  Widget build(BuildContext context) {
    final stackSingleColumn = MediaQuery.textScalerOf(context).scale(14) > 20;
    Widget item(_FacilityEntry entry) => _FacilitySummaryItem(
      key: Key('stationFacilitySummaryItem-${entry.label}'),
      entry: entry,
    );
    if (stackSingleColumn) {
      return Column(
        key: const Key('stationFacilitySummary'),
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [for (final entry in entries) item(entry)],
      );
    }
    return Column(
      key: const Key('stationFacilitySummary'),
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        for (var index = 0; index < entries.length; index += 2)
          Row(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Expanded(child: item(entries[index])),
              const SizedBox(width: 8),
              Expanded(
                child: index + 1 < entries.length
                    ? item(entries[index + 1])
                    : const SizedBox.shrink(),
              ),
            ],
          ),
      ],
    );
  }
}

/// 시설정보 태그를 2열로 놓는다. 큰 글씨 배율에서는 한 칸씩 놓는다.
class _FacilityTagGrid extends StatelessWidget {
  const _FacilityTagGrid({required this.items});

  final List<Widget> items;

  @override
  Widget build(BuildContext context) {
    final stackSingleColumn = MediaQuery.textScalerOf(context).scale(14) > 20;
    if (stackSingleColumn) {
      return Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          for (var index = 0; index < items.length; index++) ...[
            if (index > 0) const SizedBox(height: 4),
            items[index],
          ],
        ],
      );
    }
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        for (var index = 0; index < items.length; index += 2)
          Row(
            children: [
              Expanded(child: items[index]),
              const SizedBox(width: 8),
              Expanded(
                child: index + 1 < items.length
                    ? items[index + 1]
                    : const SizedBox.shrink(),
              ),
            ],
          ),
      ],
    );
  }
}

enum _TagCode {
  doorLeft,
  doorRight,
  bothSides,
  platformCenter,
  platformOneSide,
  platformDoubleTrack,
  crossConnected,
  crossBlocked,
  toiletInside,
  toiletOutside,
  toiletBoth,
}

enum _FacilityLabel {
  customerInfoCenter,
  elevator,
  transferParking,
  bicycleStorage,
  wheelchairLift,
  meetingPoint,
  cultureSpace,
  documentKiosk,
  accessibleToilet,
  nursingFacility,
  wheelchairCharging,
}

String _tagLabel(AppLocalizations l10n, _TagCode code) {
  return switch (code) {
    _TagCode.doorLeft => l10n.stationTagSideLeft,
    _TagCode.doorRight => l10n.stationTagSideRight,
    _TagCode.bothSides => l10n.stationTagBothSides,
    _TagCode.platformCenter => l10n.stationTagPlatformCenter,
    _TagCode.platformOneSide => l10n.stationTagPlatformOneSide,
    _TagCode.platformDoubleTrack => l10n.stationTagPlatformDoubleTrack,
    _TagCode.crossConnected => l10n.stationTagCrossConnected,
    _TagCode.crossBlocked => l10n.stationTagCrossBlocked,
    _TagCode.toiletInside => l10n.stationTagToiletInside,
    _TagCode.toiletOutside => l10n.stationTagToiletOutside,
    _TagCode.toiletBoth => l10n.stationTagToiletBoth,
  };
}

String _facilityLabelOf(AppLocalizations l10n, _FacilityLabel label) {
  return switch (label) {
    _FacilityLabel.customerInfoCenter => l10n.facilityLabelCustomerInfoCenter,
    _FacilityLabel.elevator => l10n.facilityNameElevator,
    _FacilityLabel.transferParking => l10n.facilityLabelTransferParking,
    _FacilityLabel.bicycleStorage => l10n.facilityLabelBicycleStorage,
    _FacilityLabel.wheelchairLift => l10n.facilityNameWheelchairLift,
    _FacilityLabel.meetingPoint => l10n.facilityLabelMeetingPoint,
    _FacilityLabel.cultureSpace => l10n.facilityLabelCultureSpace,
    _FacilityLabel.documentKiosk => l10n.facilityLabelDocumentKiosk,
    _FacilityLabel.accessibleToilet => l10n.facilityTypeAccessibleToilet,
    _FacilityLabel.nursingFacility => l10n.facilityLabelNursingFacility,
    _FacilityLabel.wheelchairCharging => l10n.facilityLabelWheelchairCharging,
  };
}
