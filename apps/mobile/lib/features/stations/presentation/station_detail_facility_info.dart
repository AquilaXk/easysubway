part of 'station_detail_body.dart';

/// 상용 지하철 서비스와 같은 역정보 섹션.
///
/// 1. 시설정보 2열 그리드 (승강장, 화장실, 내리는 문, 반대편 연결)
/// 2. 교통약자 시설 2열 그리드 (장애인화장실, 엘리베이터, 수유실, 휠체어 리프트)
/// 3. 편의시설 2열 그리드 (자전거보관소, 환승주차장, 유실물센터, 물품보관소)
///
/// 모든 묶음은 원천이 확인한 칸만 그린다. 모르는 값은 `-`나 없음으로 그리지 않고
/// 칸을 빼며, 칸이 하나도 없는 묶음은 제목까지 뺀다.
class _StationInfoSection extends StatelessWidget {
  const _StationInfoSection({required this.groups});

  final List<_StationInfoGroup> groups;

  static const _insideGateKeywords = _stationInfoInsideGateKeywords;
  static const _outsideGateKeywords = _stationInfoOutsideGateKeywords;
  static const _doorRules = [
    _TagRule(['왼쪽'], '왼쪽'),
    _TagRule(['오른쪽'], '오른쪽'),
  ];
  static const _platformRules = [
    _TagRule(['단선'], '단선'),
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
  };
  static const _amenityKinds = [
    _FacilityKind(
      svgIconName: 'bike',
      label: '자전거보관소',
      types: ['BICYCLE', 'BICYCLE_RACK'],
      keywords: ['자전거'],
      matchesDescription: true,
    ),
    _FacilityKind(
      svgIconName: 'parking',
      label: '환승주차장',
      types: ['PARKING'],
      keywords: ['주차장'],
      matchesDescription: true,
    ),
    _FacilityKind(
      svgIconName: 'search',
      label: '유실물센터',
      types: ['LOST_ITEM', 'LOST_AND_FOUND'],
      keywords: ['유실물'],
      matchesDescription: true,
    ),
    _FacilityKind(
      svgIconName: 'archive',
      label: '물품보관소',
      types: ['LOCKER', 'STORAGE'],
      keywords: ['물품보관', '보관함'],
      matchesDescription: true,
    ),
  ];
  static const _accessibleKinds = [
    _FacilityKind(
      svgIconName: 'wheelchair',
      label: '장애인화장실',
      types: ['ACCESSIBLE_TOILET'],
      fallbackTypes: ['TOILET'],
      keywords: ['장애인화장실', '장애인 화장실'],
    ),
    _FacilityKind(
      svgIconName: 'elevator',
      label: '엘리베이터',
      types: ['ELEVATOR'],
      keywords: ['엘리베이터'],
      absenceType: 'ELEVATOR',
    ),
    _FacilityKind(
      svgIconName: 'baby-carriage',
      label: '수유실',
      types: ['NURSING_ROOM'],
      keywords: ['수유실'],
    ),
    _FacilityKind(
      svgIconName: 'accessible',
      label: '휠체어 리프트',
      types: ['WHEELCHAIR_LIFT'],
      keywords: ['리프트'],
      absenceType: 'WHEELCHAIR_LIFT',
    ),
  ];

  /// 화면에 그릴 칸이 있는 묶음만 돌려준다. 구역을 그릴지는 이 목록이 정한다.
  static List<_StationInfoGroup> groupsOf({
    required StationDetail station,
    required List<StationFacilityInfo> facilities,
    required Future<void> Function(FacilityReportTarget target)
    onOpenFacilityReport,
    StationPlatformInfo platformInfo = const StationPlatformInfo(),
  }) {
    final absentTypes = station.confirmedAbsentFacilityTypes;
    final firstByType = <String, StationFacilityInfo>{};
    for (final facility in facilities) {
      firstByType.putIfAbsent(facility.type, () => facility);
    }
    // 참조 앱과 같은 순서로 시설정보 격자 → 교통약자 시설 → 편의시설을 둔다.
    // 교통약자 시설은 접근성을 위해 시설정보 바로 뒤에 둔다.
    return [
      _facilityInfoGroup(facilities, platformInfo),
      _StationInfoGroup(
        title: '교통약자 시설',
        items: _knownItems(
          _accessibleKinds,
          facilities,
          firstByType,
          absentTypes,
          (kind, installed, isAvailable) => _AccessibleFacilityItem(
            key: installed == null
                ? null
                : Key('stationFacilityDetailButton-${installed.id}'),
            svgIconName: kind.svgIconName,
            label: kind.label,
            isAvailable: isAvailable,
            station: station,
            facility: installed,
            onOpenFacilityReport: onOpenFacilityReport,
          ),
        ),
      ),
      _StationInfoGroup(
        title: '편의시설',
        items: _knownItems(
          _amenityKinds,
          facilities,
          firstByType,
          absentTypes,
          (kind, installed, isAvailable) => _AmenityGridItem(
            key: installed == null
                ? null
                : Key('stationFacilityDetailButton-${installed.id}'),
            svgIconName: kind.svgIconName,
            label: kind.label,
            isAvailable: isAvailable,
            station: station,
            facility: installed,
            onOpenFacilityReport: onOpenFacilityReport,
          ),
        ),
      ),
    ].where((group) => group.items.isNotEmpty).toList();
  }

  /// 요약 그리드가 대표 항목으로 보여 주지 않은 시설. 큰 카드를 반복하지 않고
  /// 출구·안내 아래 압축 목록으로 이어 준다.
  static List<StationFacilityInfo> extraFacilitiesOf({
    required List<StationFacilityInfo> facilities,
  }) {
    final firstByType = <String, StationFacilityInfo>{};
    for (final facility in facilities) {
      firstByType.putIfAbsent(facility.type, () => facility);
    }
    final representedIds = <String>{};
    for (final kind in [..._accessibleKinds, ..._amenityKinds]) {
      final installed = kind.findInstalled(facilities, firstByType);
      if (installed != null) {
        representedIds.add(installed.id);
      }
    }
    return [
      for (final facility in facilities)
        if (!representedIds.contains(facility.id) &&
            facility.type != 'PLATFORM')
          facility,
    ];
  }

  /// 유형마다 시설이 있는지, 없다고 확인됐는지, 모르는지를 읽어
  /// 아는 유형만 [build]로 그린다.
  static List<Widget> _knownItems(
    List<_FacilityKind> kinds,
    List<StationFacilityInfo> facilities,
    Map<String, StationFacilityInfo> firstByType,
    Set<String> absentTypes,
    Widget Function(
      _FacilityKind kind,
      StationFacilityInfo? installed,
      bool isAvailable,
    )
    build,
  ) {
    final items = <Widget>[];
    for (final kind in kinds) {
      final installed = kind.findInstalled(facilities, firstByType);
      final knowledge = kind.knowledgeOf(installed, absentTypes);
      if (knowledge != _FacilityKnowledge.unknown) {
        items.add(
          build(kind, installed, knowledge == _FacilityKnowledge.exists),
        );
      }
    }
    return items;
  }

  static const int _toiletInsideBit = 1 << 0;
  static const int _toiletOutsideBit = 1 << 1;
  static const int _toiletBothBits = _toiletInsideBit | _toiletOutsideBit;

  static _StationInfoGroup _facilityInfoGroup(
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

    final tags = [
      ('assets/icons/station_platform.svg', '승강장', platformTag),
      ('assets/icons/station_restroom.svg', '화장실', toiletTag),
      (
        doorTag == '왼쪽'
            ? 'assets/icons/station_door_left.svg'
            : 'assets/icons/station_door_right.svg',
        '내리는 문',
        doorTag,
      ),
      (
        crossPlatformTag == '이동 불가능'
            ? 'assets/icons/station_opposite_blocked.svg'
            : 'assets/icons/station_opposite.svg',
        '반대편',
        crossPlatformTag,
      ),
    ];
    return _StationInfoGroup(
      title: '',
      items: [
        for (final (assetPath, label, tag) in tags)
          if (tag != null)
            _FacilityTagItem(assetPath: assetPath, label: label, tag: tag),
      ],
    );
  }

  static String? _platformTagFromInfo(StationPlatformInfo info) {
    return switch (info.platformType.trim()) {
      '상대식' || '양쪽' => '양쪽',
      '섬식' || '중앙' => '중앙',
      '단선' => '단선',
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
    return Column(
      key: const Key('stationInfoSection'),
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        const _StationDetailSectionTitle(title: '시설정보'),
        const SizedBox(height: EasySubwaySpacing.md),
        for (final (index, group) in groups.indexed) ...[
          if (index > 0)
            const Divider(
              height: EasySubwaySpacing.xl,
              color: EasySubwayAccessibleColors.borderSubtle,
            ),
          group,
        ],
      ],
    );
  }
}

/// 시설 유형 하나에 대해 이 역이 아는 상태.
/// 설치 기록이 있으면 항상 [exists]이고, 기록이 없을 때만 원천이 없다고
/// 확인한 유형이 [confirmedAbsent]가 된다. 그 밖에는 모르는 값이라 칸을 그리지 않는다.
enum _FacilityKnowledge { exists, confirmedAbsent, unknown }

/// 원천 시설 목록에서 한 유형을 찾는 규칙과 그 칸의 표시 정보.
class _FacilityKind {
  const _FacilityKind({
    required this.svgIconName,
    required this.label,
    required this.types,
    required this.keywords,
    this.fallbackTypes = const [],
    this.matchesDescription = false,
    this.absenceType,
  });

  final String svgIconName;
  final String label;
  final List<String> types;
  final List<String> keywords;
  final List<String> fallbackTypes;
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
      (!_StationInfoSection._explicitFacilityTypes.contains(facility.type) ||
          fallbackTypes.contains(facility.type)) &&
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
    required this.assetPath,
    required this.label,
    required this.tag,
  });

  final String assetPath;
  final String label;
  final String tag;

  @override
  Widget build(BuildContext context) {
    // 상용 지하철 서비스처럼 `승강장 중앙` 한 줄 글자로 쓴다. 값을 상자로 감싸지 않는다.
    return Semantics(
      container: true,
      label: '$label $tag',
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
              '$label $tag',
              style: const TextStyle(
                fontSize: 15,
                fontWeight: EasySubwayFontWeight.regular,
                color: EasySubwayAccessibleColors.text,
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
      width: 26,
      height: 26,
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

void _openFacilityDetailFromGrid(
  BuildContext context, {
  required StationDetail station,
  required StationFacilityInfo facility,
  required Future<void> Function(FacilityReportTarget) onOpenFacilityReport,
}) {
  unawaited(
    Navigator.of(context).push(
      MaterialPageRoute<void>(
        builder: (_) => FacilityDetailScreen(
          station: station,
          facility: facility,
          onReportTap: () {
            unawaited(
              onOpenFacilityReport(
                FacilityReportTarget.fromStationFacility(
                  station: station,
                  facility: facility,
                ),
              ),
            );
          },
        ),
      ),
    ),
  );
}

class _AmenityGridItem extends StatelessWidget {
  const _AmenityGridItem({
    super.key,
    required this.svgIconName,
    required this.label,
    required this.isAvailable,
    required this.station,
    required this.facility,
    required this.onOpenFacilityReport,
  });

  final String svgIconName;
  final String label;
  final bool isAvailable;
  final StationDetail station;
  final StationFacilityInfo? facility;
  final Future<void> Function(FacilityReportTarget) onOpenFacilityReport;

  @override
  Widget build(BuildContext context) {
    final installed = facility;
    final tappable = isAvailable && installed != null;
    final attentionTitle = installed?.needsAttention == true
        ? installed!.statusTitle
        : null;
    final content = _FacilityAvailabilityLabel(
      svgIconName: svgIconName,
      label: label,
      isAvailable: isAvailable,
      attentionTitle: attentionTitle,
      attentionColor:
          installed?.statusPresentation.severity ==
              FacilityStatusSeverity.blocked
          ? EasySubwayAccessibleColors.red
          : EasySubwayAccessibleColors.amber,
    );
    void openDetail() => _openFacilityDetailFromGrid(
      context,
      station: station,
      facility: installed!,
      onOpenFacilityReport: onOpenFacilityReport,
    );

    return Semantics(
      container: true,
      label:
          '$label ${isAvailable ? '있음' : '없음'}'
          '${attentionTitle == null ? '' : ', $attentionTitle'}',
      button: tappable,
      onTap: tappable ? openDetail : null,
      excludeSemantics: true,
      child: tappable
          ? InkWell(
              onTap: openDetail,
              borderRadius: BorderRadius.circular(EasySubwayRadius.control),
              child: ConstrainedBox(
                constraints: const BoxConstraints(minWidth: 48, minHeight: 48),
                child: Padding(
                  padding: const EdgeInsets.symmetric(
                    vertical: 4,
                    horizontal: 2,
                  ),
                  child: Align(
                    alignment: Alignment.centerLeft,
                    widthFactor: 1,
                    child: content,
                  ),
                ),
              ),
            )
          : Padding(
              padding: const EdgeInsets.symmetric(vertical: 4),
              child: content,
            ),
    );
  }
}

class _AccessibleFacilityItem extends StatelessWidget {
  const _AccessibleFacilityItem({
    super.key,
    required this.svgIconName,
    required this.label,
    required this.isAvailable,
    required this.station,
    required this.facility,
    required this.onOpenFacilityReport,
  });

  final String svgIconName;
  final String label;
  final bool isAvailable;
  final StationDetail station;
  final StationFacilityInfo? facility;
  final Future<void> Function(FacilityReportTarget) onOpenFacilityReport;

  @override
  Widget build(BuildContext context) {
    final installed = facility;
    final tappable = isAvailable && installed != null;
    final attentionTitle = installed?.needsAttention == true
        ? installed!.statusTitle
        : null;
    final content = _FacilityAvailabilityLabel(
      svgIconName: svgIconName,
      label: label,
      isAvailable: isAvailable,
      activeIconColor: EasySubwayAccessibleColors.primary,
      attentionTitle: attentionTitle,
      attentionColor:
          installed?.statusPresentation.severity ==
              FacilityStatusSeverity.blocked
          ? EasySubwayAccessibleColors.red
          : EasySubwayAccessibleColors.amber,
    );
    void openDetail() => _openFacilityDetailFromGrid(
      context,
      station: station,
      facility: installed!,
      onOpenFacilityReport: onOpenFacilityReport,
    );

    return Semantics(
      container: true,
      label:
          '$label ${isAvailable ? '있음' : '없음'}'
          '${attentionTitle == null ? '' : ', $attentionTitle'}',
      button: tappable,
      onTap: tappable ? openDetail : null,
      excludeSemantics: true,
      child: tappable
          ? InkWell(
              onTap: openDetail,
              borderRadius: BorderRadius.circular(EasySubwayRadius.control),
              child: ConstrainedBox(
                constraints: const BoxConstraints(minWidth: 48, minHeight: 48),
                child: Padding(
                  padding: const EdgeInsets.symmetric(
                    vertical: 4,
                    horizontal: 2,
                  ),
                  child: Align(
                    alignment: Alignment.centerLeft,
                    widthFactor: 1,
                    child: content,
                  ),
                ),
              ),
            )
          : Padding(
              padding: const EdgeInsets.symmetric(vertical: 4),
              child: content,
            ),
    );
  }
}

/// 역정보 한 묶음. 기본 배율에서는 두 칸, 큰 글씨 배율에서는 한 칸씩 놓는다.
class _StationInfoGroup extends StatelessWidget {
  const _StationInfoGroup({required this.title, required this.items});

  final String title;
  final List<Widget> items;

  @override
  Widget build(BuildContext context) {
    final stackSingleColumn = MediaQuery.textScalerOf(context).scale(14) > 22;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        if (title.isNotEmpty)
          Text(
            title,
            style: const TextStyle(
              fontSize: 17,
              fontWeight: EasySubwayFontWeight.emphasis,
              color: EasySubwayAccessibleColors.text,
              height: 1.25,
            ),
          ),
        if (stackSingleColumn)
          for (final item in items) ...[
            const SizedBox(height: EasySubwaySpacing.md),
            item,
          ]
        else
          for (var index = 0; index < items.length; index += 2) ...[
            const SizedBox(height: EasySubwaySpacing.md),
            Row(
              children: [
                Expanded(child: items[index]),
                const SizedBox(width: EasySubwaySpacing.md),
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

class _FacilityAvailabilityLabel extends StatelessWidget {
  const _FacilityAvailabilityLabel({
    required this.svgIconName,
    required this.label,
    required this.isAvailable,
    this.activeIconColor = EasySubwayAccessibleColors.text,
    this.attentionTitle,
    this.attentionColor = EasySubwayAccessibleColors.red,
  });

  final String svgIconName;
  final String label;
  final bool isAvailable;
  final Color activeIconColor;
  final String? attentionTitle;
  final Color attentionColor;

  @override
  Widget build(BuildContext context) {
    final status = attentionTitle;
    return Column(
      mainAxisSize: MainAxisSize.min,
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Row(
          mainAxisSize: MainAxisSize.min,
          children: [
            _FacilityIconCircle(
              child: isAvailable
                  ? AppSvgIcon.tabler(
                      svgIconName,
                      size: 18,
                      color: activeIconColor,
                    )
                  : _DisabledIconWithSlash(
                      child: AppSvgIcon.tabler(
                        svgIconName,
                        size: 18,
                        color: EasySubwayAccessibleColors.mutedText,
                      ),
                    ),
            ),
            const SizedBox(width: EasySubwaySpacing.md),
            Flexible(
              child: ExcludeSemantics(
                child: Text(
                  label,
                  style: TextStyle(
                    fontSize: 15,
                    fontWeight: EasySubwayFontWeight.regular,
                    color: isAvailable
                        ? EasySubwayAccessibleColors.text
                        : EasySubwayAccessibleColors.mutedText,
                  ),
                ),
              ),
            ),
          ],
        ),
        if (status != null)
          Padding(
            padding: const EdgeInsets.only(left: 28, top: 2),
            child: ExcludeSemantics(
              child: Text(
                status,
                style: TextStyle(
                  fontSize: 12,
                  fontWeight: EasySubwayFontWeight.regular,
                  color: attentionColor,
                  height: 1.25,
                ),
              ),
            ),
          ),
      ],
    );
  }
}
