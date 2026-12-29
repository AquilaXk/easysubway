part of 'station_detail_body.dart';

/// 시설정보 섹션.
///
/// 1. 시설정보 제목
/// 2. 2열 태그 4개 (승강장, 내리는 문, 화장실, 반대편)
/// 3. 구분선
/// 4. 설치 시설 쉼표 나열 목록 (고장·점검 중 등 주의 상태만 이름 뒤에 표시)
///
/// 미설치로 확인된 유형과 설치 여부를 모르는 유형은 그리지 않으며, 표시할
/// 항목이 없으면 섹션 제목까지 뺀다. 시설 항목은 정적 목록이고 별도 상세
/// 화면이나 탭 동작을 두지 않는다.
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

  /// 시설정보 쉼표 나열 목록의 참조 순서·유형.
  static const _summaryKinds = [
    _FacilityKind(
      labelKey: _FacilityLabel.elevator,
      types: ['ELEVATOR'],
      keywords: ['엘리베이터', '승강기'],
    ),
    _FacilityKind(
      labelKey: _FacilityLabel.transferParking,
      types: ['PARKING'],
      keywords: ['주차장'],
      matchesDescription: true,
    ),
    _FacilityKind(
      labelKey: _FacilityLabel.bicycleStorage,
      types: ['BICYCLE', 'BICYCLE_RACK'],
      keywords: ['자전거'],
      matchesDescription: true,
    ),
    _FacilityKind(
      labelKey: _FacilityLabel.documentKiosk,
      types: ['DOCUMENT_MACHINE', 'MINWON_KIOSK'],
      keywords: ['무인민원발급기', '민원발급기'],
    ),
    _FacilityKind(
      labelKey: _FacilityLabel.customerInfoCenter,
      types: ['CUSTOMER_CENTER', 'STATION_OFFICE'],
      keywords: ['고객안내센터', '고객센터', '역무실'],
    ),
    _FacilityKind(
      labelKey: _FacilityLabel.wheelchair,
      types: ['WHEELCHAIR_LIFT'],
      keywords: ['리프트'],
    ),
    _FacilityKind(
      labelKey: _FacilityLabel.touristCenter,
      types: ['TOURIST_CENTER', 'TOURIST_INFORMATION'],
      keywords: ['관광안내소'],
    ),
    _FacilityKind(
      labelKey: _FacilityLabel.trainOffice,
      types: ['TRAIN_OFFICE'],
      keywords: ['기차표예매소'],
    ),
    _FacilityKind(
      labelKey: _FacilityLabel.meetingPoint,
      types: ['MEETING_POINT', 'MEETING_AREA'],
      keywords: ['만남의장소', '만남의 장소'],
    ),
    _FacilityKind(
      labelKey: _FacilityLabel.cultureSpace,
      types: ['CULTURE_SPACE', 'CULTURE_SPOT'],
      keywords: ['문화공간'],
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
      summaryEntries: _entriesOf(_summaryKinds, facilities, l10n),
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
    final hasSummary = content.summaryEntries.isNotEmpty;
    return Column(
      key: const Key('stationInfoSection'),
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        _StationDetailSectionTitle(title: l10n.stationInfoFacilityTitle),
        if (hasTags) ...[
          const SizedBox(height: 13),
          _FacilityTagGrid(items: content.tags),
        ],
        if (hasSummary) ...[
          if (hasTags) ...[
            const SizedBox(height: 16),
            Divider(
              key: const Key('stationFacilityDivider'),
              height: 1,
              thickness: 1,
              color: EasySubwayPalette.of(context).line,
            ),
            const SizedBox(height: 14),
          ] else
            const SizedBox(height: 12),
          _FacilitySummaryList(entries: content.summaryEntries),
        ],
      ],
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
  const _StationInfoContent({required this.tags, required this.summaryEntries});

  final List<Widget> tags;
  final List<_FacilityEntry> summaryEntries;

  bool get hasFacilityInfo => tags.isNotEmpty || summaryEntries.isNotEmpty;
}

class _FacilityEntry {
  const _FacilityEntry({required this.label, required this.facilities});

  final String label;
  final List<StationFacilityInfo> facilities;

  StationFacilityInfo? get attentionFacility {
    StationFacilityInfo? selected;
    for (final facility in facilities) {
      if (!facility.needsAttention) {
        continue;
      }
      if (selected == null ||
          facility.statusPriority < selected.statusPriority) {
        selected = facility;
      }
    }
    return selected;
  }
}

/// 원천 시설 목록에서 한 유형의 시설을 찾는 규칙과 표시 라벨 키.
class _FacilityKind {
  const _FacilityKind({
    required this.labelKey,
    required this.types,
    required this.keywords,
    this.matchesDescription = false,
  });

  final _FacilityLabel labelKey;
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
