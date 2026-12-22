part of 'station_detail_body.dart';

/// 상용 지하철 서비스와 같은 역정보 섹션.
///
/// 1. 시설정보 2열 태그 (승강장, 화장실, 내리는 문, 반대편 연결)
/// 2. 구분선 아래 편의시설·교통약자 시설 2열 묶음
///
/// 태그와 묶음 모두 원천이 설치를 확인한 항목만 그린다. 미설치로 확인된 유형과
/// 설치 여부를 모르는 유형은 그리지 않으며, 표시할 항목이 없으면 묶음 제목과
/// 구역 제목까지 뺀다. 묶음은 읽기 전용이고, 개별 시설 상세는 `그 밖의 시설`
/// 카드에서 연다.
class _StationInfoSection extends StatelessWidget {
  const _StationInfoSection({required this.content});

  final _StationInfoContent content;

  static const _insideGateKeywords = _stationInfoInsideGateKeywords;
  static const _outsideGateKeywords = _stationInfoOutsideGateKeywords;
  static const _doorRules = [
    _TagRule(['왼쪽'], '왼쪽'),
    _TagRule(['오른쪽'], '오른쪽'),
    _TagRule(['양쪽', '좌우'], '양쪽'),
  ];
  static const _platformRules = [
    _TagRule(['단선'], '한쪽'),
    _TagRule(['복선'], '복선'),
    _TagRule(['섬식'], '중앙'),
    _TagRule(['상대식'], '양쪽'),
  ];
  static const _crossPlatformRules = [
    _TagRule(['이동불가', '횡단불가'], '이동 불가능'),
    _TagRule(['횡단가능', '반대편연결', '반대편이동가능'], '이동 가능'),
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

  /// 설치 시설 요약에 표시하는 편의시설 이름과 아이콘 순서.
  static const _amenitySummaryKinds = [
    _FacilityKind(
      label: '환승주차장',
      assetPath: 'assets/icons/tabler/parking.svg',
      types: ['PARKING'],
      keywords: ['주차장'],
      matchesDescription: true,
    ),
    _FacilityKind(
      label: '자전거보관소',
      assetPath: 'assets/icons/tabler/bike.svg',
      types: ['BICYCLE', 'BICYCLE_RACK'],
      keywords: ['자전거'],
      matchesDescription: true,
    ),
    _FacilityKind(
      label: '무인민원발급기',
      assetPath: 'assets/icons/tabler/file-search.svg',
      types: ['DOCUMENT_MACHINE', 'MINWON_KIOSK'],
      keywords: ['무인민원발급기'],
    ),
    _FacilityKind(
      label: '고객안내센터',
      assetPath: 'assets/icons/tabler/headset.svg',
      types: ['CUSTOMER_CENTER', 'STATION_OFFICE'],
      keywords: ['고객안내센터', '고객센터', '역무실'],
    ),
    _FacilityKind(
      label: '관광안내소',
      assetPath: 'assets/icons/tabler/compass.svg',
      types: ['TOURIST_CENTER', 'TOURIST_INFORMATION'],
      keywords: ['관광안내소'],
    ),
    _FacilityKind(
      label: '기차표예매소',
      assetPath: 'assets/icons/tabler/receipt.svg',
      types: ['TRAIN_OFFICE'],
      keywords: ['기차표예매소'],
    ),
    _FacilityKind(
      label: '만남의장소',
      assetPath: 'assets/icons/tabler/flag.svg',
      types: ['MEETING_POINT', 'MEETING_AREA'],
      keywords: ['만남의장소', '만남의 장소'],
    ),
    _FacilityKind(
      label: '문화공간',
      assetPath: 'assets/icons/tabler/building.svg',
      types: ['CULTURE_SPACE', 'CULTURE_SPOT'],
      keywords: ['문화공간'],
    ),
  ];

  /// 참조 앱의 `교통약자 시설` 묶음과 같은 순서·이름·아이콘.
  static const _accessibleSummaryKinds = [
    _FacilityKind(
      label: '장애인화장실',
      assetPath: 'assets/icons/diabled_toilet.svg',
      types: ['ACCESSIBLE_TOILET'],
      keywords: ['장애인화장실', '장애인 화장실'],
    ),
    _FacilityKind(
      label: '엘리베이터',
      assetPath: 'assets/icons/elevator.svg',
      types: ['ELEVATOR'],
      keywords: ['엘리베이터'],
      absenceType: 'ELEVATOR',
    ),
    _FacilityKind(
      label: '수유실',
      assetPath: 'assets/icons/nursing.svg',
      types: ['NURSING_ROOM'],
      keywords: ['수유실'],
    ),
    _FacilityKind(
      label: '휠체어 리프트',
      assetPath: 'assets/icons/wheelchair_lift.svg',
      types: ['WHEELCHAIR_LIFT'],
      keywords: ['리프트'],
      absenceType: 'WHEELCHAIR_LIFT',
    ),
  ];

  /// 이 역에서 표시할 시설정보 내용을 만든다.
  static _StationInfoContent contentOf({
    required StationDetail station,
    required List<StationFacilityInfo> facilities,
    StationPlatformInfo platformInfo = const StationPlatformInfo(),
  }) {
    final tags = _facilityTags(facilities, platformInfo);
    final firstByType = <String, StationFacilityInfo>{};
    for (final facility in facilities) {
      firstByType.putIfAbsent(facility.type, () => facility);
    }
    final absentTypes = station.confirmedAbsentFacilityTypes;
    List<Widget> itemsOf(List<_FacilityKind> kinds) => [
      for (final kind in kinds)
        if (kind.knowledgeOf(
              kind.findInstalled(facilities, firstByType),
              absentTypes,
            ) ==
            _FacilityKnowledge.exists)
          _FacilityTagItem(
            key: Key('stationFacilitySummaryItem-${kind.label}'),
            assetPath: kind.assetPath,
            label: kind.label,
          ),
    ];
    final summaryGroups = <_StationInfoSummaryGroup>[
      for (final (title, kinds) in [
        ('편의시설', _amenitySummaryKinds),
        ('교통약자 시설', _accessibleSummaryKinds),
      ])
        if (itemsOf(kinds) case final items when items.isNotEmpty)
          _StationInfoSummaryGroup(title: title, items: items),
    ];
    return _StationInfoContent(tags: tags, summaryGroups: summaryGroups);
  }

  /// 요약 목록에 넣지 않은 개별 시설. 탭하면 시설 상세를 연다.
  static List<StationFacilityInfo> extraFacilitiesOf({
    required List<StationFacilityInfo> facilities,
  }) {
    return [
      for (final facility in facilities)
        if (facility.type != 'PLATFORM') facility,
    ];
  }

  static const int _toiletInsideBit = 1 << 0;
  static const int _toiletOutsideBit = 1 << 1;
  static const int _toiletBothBits = _toiletInsideBit | _toiletOutsideBit;

  static List<Widget> _facilityTags(
    List<StationFacilityInfo> facilities,
    StationPlatformInfo platformInfo,
  ) {
    String? platformTag;
    String? doorTag;
    String? crossPlatformTag;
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
          _toiletBothBits => '개찰구 안/밖',
          _toiletInsideBit => '개찰구 안',
          _toiletOutsideBit => '개찰구 밖',
          _ => null,
        };

    final doorAsset = switch (doorTag) {
      '왼쪽' => 'assets/icons/station_door_left.svg',
      '양쪽' => 'assets/icons/station_door_both.svg',
      _ => 'assets/icons/station_door_right.svg',
    };
    final tags = [
      (
        'assets/icons/station_platform.svg',
        '승강장',
        platformTag,
        platformTag == null ? null : '플랫폼 승강장 $platformTag',
      ),
      (doorAsset, '내리는 문', doorTag, null),
      ('assets/icons/station_restroom.svg', '화장실', toiletTag, null),
      (
        crossPlatformTag == '이동 불가능'
            ? 'assets/icons/station_opposite_blocked.svg'
            : 'assets/icons/station_opposite.svg',
        '반대편',
        crossPlatformTag,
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

  static String? _platformTagFromInfo(StationPlatformInfo info) {
    return switch (info.platformType.trim()) {
      '상대식' || '양쪽' => '양쪽',
      '섬식' || '중앙' => '중앙',
      '단선' || '한쪽' => '한쪽',
      '복선' => '복선',
      final value when value.isNotEmpty => _matchRules(
        value.toLowerCase(),
        _platformRules,
      ),
      _ => null,
    };
  }

  static String? _doorTagFromInfo(StationPlatformInfo info) {
    return switch (info.unloadDoor.trim().toUpperCase()) {
      'LEFT' || '왼쪽' => '왼쪽',
      'RIGHT' || '오른쪽' => '오른쪽',
      'BOTH' || '양쪽' || '좌우' => '양쪽',
      _ => null,
    };
  }

  static String? _crossPlatformTagFromInfo(StationPlatformInfo info) {
    return switch (info.oppositeCrossing.trim().toUpperCase()) {
      'Y' || 'YES' || 'TRUE' => '이동 가능',
      'N' || 'NO' || 'FALSE' => '이동 불가능',
      _ => null,
    };
  }

  static String? _toiletTagFromInfo(StationPlatformInfo info) {
    return switch (info.toiletGate.trim().toUpperCase()) {
      'INSIDE' || 'IN' || '내' => '개찰구 안',
      'OUTSIDE' || 'OUT' || '외' => '개찰구 밖',
      'BOTH' || 'IN_OUT' || '내외' => '개찰구 안/밖',
      _ => null,
    };
  }

  static String? _matchRules(String text, List<_TagRule> rules) {
    String? matched;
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
    final hasTags = content.tags.isNotEmpty;
    final hasSummary = content.summaryGroups.isNotEmpty;
    return Column(
      key: const Key('stationInfoSection'),
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        const _StationDetailSectionTitle(title: '시설정보'),
        if (hasTags) ...[
          const SizedBox(height: EasySubwaySpacing.lg),
          _FacilityTagGrid(items: content.tags),
        ],
        if (hasSummary) ...[
          if (hasTags) ...[
            const SizedBox(height: 18),
            const Divider(
              height: 1,
              thickness: 1,
              color: EasySubwayAccessibleColors.borderSubtle,
            ),
            const SizedBox(height: 14),
          ] else
            const SizedBox(height: EasySubwaySpacing.md),
          Column(
            key: const Key('stationFacilitySummary'),
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              for (final (index, group) in content.summaryGroups.indexed) ...[
                if (index > 0) ...[
                  const SizedBox(height: 18),
                  const Divider(
                    height: 1,
                    thickness: 1,
                    color: EasySubwayAccessibleColors.borderSubtle,
                  ),
                  const SizedBox(height: 14),
                ],
                _StationDetailSectionTitle(title: group.title),
                const SizedBox(height: 12),
                _FacilityTagGrid(items: group.items),
              ],
            ],
          ),
        ],
      ],
    );
  }
}

class _StationInfoContent {
  const _StationInfoContent({required this.tags, required this.summaryGroups});

  final List<Widget> tags;
  final List<_StationInfoSummaryGroup> summaryGroups;

  bool get isEmpty => tags.isEmpty && summaryGroups.isEmpty;
}

class _StationInfoSummaryGroup {
  const _StationInfoSummaryGroup({required this.title, required this.items});

  final String title;
  final List<Widget> items;
}

/// 시설 유형 하나에 대해 이 역이 아는 상태.
/// 설치 기록이 있으면 항상 [exists]이고, 기록이 없을 때만 원천이 없다고
/// 확인한 유형이 [confirmedAbsent]가 된다. 그 밖에는 모르는 값이라 목록에 넣지 않는다.
enum _FacilityKnowledge { exists, confirmedAbsent, unknown }

/// 원천 시설 목록에서 한 유형을 찾는 규칙과 그 칸의 표시 정보.
class _FacilityKind {
  const _FacilityKind({
    required this.label,
    required this.assetPath,
    required this.types,
    required this.keywords,
    this.matchesDescription = false,
    this.absenceType,
  });

  final String label;
  final String assetPath;
  final List<String> types;
  final List<String> keywords;
  final bool matchesDescription;

  /// 원천이 NOT_EXISTS로 확인할 수 있는 유형 코드. 확인 수단이 없으면 null.
  final String? absenceType;

  StationFacilityInfo? findInstalled(
    List<StationFacilityInfo> facilities,
    Map<String, StationFacilityInfo> firstByType,
  ) {
    for (final type in types) {
      final direct = firstByType[type];
      if (direct != null) {
        return direct;
      }
    }
    for (final facility in facilities) {
      if (_matchesKeywordFallback(facility)) {
        return facility;
      }
    }
    return null;
  }

  bool _matchesKeywordFallback(StationFacilityInfo facility) =>
      !_StationInfoSection._explicitFacilityTypes.contains(facility.type) &&
      keywords.any(
        (keyword) =>
            facility.name.contains(keyword) ||
            (matchesDescription && facility.description.contains(keyword)),
      );

  _FacilityKnowledge knowledgeOf(
    StationFacilityInfo? installed,
    Set<String> absentTypes,
  ) {
    if (installed != null) return _FacilityKnowledge.exists;
    return absentTypes.contains(absenceType)
        ? _FacilityKnowledge.confirmedAbsent
        : _FacilityKnowledge.unknown;
  }
}

/// 소문자로 바꾼 설명에 [keywords] 중 하나가 있으면 [tag]를 붙이는 규칙.
class _TagRule {
  const _TagRule(this.keywords, this.tag);

  final List<String> keywords;
  final String tag;

  bool matches(String text) => keywords.any(text.contains);
}

class _FacilityTagItem extends StatelessWidget {
  const _FacilityTagItem({
    super.key,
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
    // 상용 지하철 서비스처럼 `승강장 중앙` 한 줄 글자로 쓴다. 값을 상자로 감싸지 않는다.
    return Semantics(
      container: true,
      label: announcement ?? text,
      excludeSemantics: true,
      child: Row(
        children: [
          _FacilityIconCircle(
            child: AppSvgIcon(
              assetPath,
              size: 18,
              color: EasySubwayAccessibleColors.secondaryText,
            ),
          ),
          const SizedBox(width: EasySubwaySpacing.md),
          Flexible(
            child: Text(
              text,
              style: const TextStyle(
                fontSize: 13,
                fontWeight: EasySubwayFontWeight.regular,
                color: EasySubwayAccessibleColors.secondaryText,
              ),
            ),
          ),
        ],
      ),
    );
  }
}

class _FacilityIconCircle extends StatelessWidget {
  const _FacilityIconCircle({required this.child});

  final Widget child;

  @override
  Widget build(BuildContext context) {
    return Container(
      width: 25,
      height: 25,
      alignment: Alignment.center,
      decoration: const ShapeDecoration(
        shape: CircleBorder(
          side: BorderSide(color: EasySubwayAccessibleColors.secondaryText),
        ),
      ),
      child: child,
    );
  }
}

/// 시설정보 태그를 2열로 놓는다. 큰 글씨 배율에서는 한 칸씩 놓는다.
class _FacilityTagGrid extends StatelessWidget {
  const _FacilityTagGrid({required this.items});

  final List<Widget> items;

  @override
  Widget build(BuildContext context) {
    final stackSingleColumn = MediaQuery.textScalerOf(context).scale(14) > 22;
    if (stackSingleColumn) {
      return Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          for (var index = 0; index < items.length; index++) ...[
            if (index > 0) const SizedBox(height: 18),
            items[index],
          ],
        ],
      );
    }
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        for (var index = 0; index < items.length; index += 2) ...[
          if (index > 0) const SizedBox(height: 18),
          Row(
            children: [
              Expanded(child: items[index]),
              const SizedBox(width: 6),
              Expanded(
                child: index + 1 < items.length
                    ? items[index + 1]
                    : const SizedBox.shrink(),
              ),
            ],
          ),
        ],
      ],
    );
  }
}
