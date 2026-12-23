part of 'station_detail_body.dart';

/// 상용 지하철 서비스와 같은 역정보 섹션.
///
/// 1. 시설정보 2열 태그 (승강장, 화장실, 내리는 문, 반대편 연결)
/// 2. 편의시설 2열 아이콘 목록 (고객안내센터, 엘리베이터, 에스컬레이터 등)
/// 3. 교통약자정보 아이콘·라벨·값 표
///
/// 미설치로 확인된 유형과 설치 여부를 모르는 유형은 그리지 않으며, 표시할
/// 항목이 없으면 묶음 제목까지 뺀다. 상세 위치가 있는 유형은 항목을 눌러
/// 시설 상세나 유형별 목록으로 들어간다.
class _StationInfoSection extends StatelessWidget {
  const _StationInfoSection({
    required this.content,
    required this.station,
    required this.onOpenFacilityReport,
  });

  final _StationInfoContent content;
  final StationDetail station;
  final Future<void> Function(FacilityReportTarget) onOpenFacilityReport;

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

  /// 참조 앱 홈의 `편의시설` 순서·이름·아이콘.
  static const _amenityKinds = [
    _FacilityKind(
      label: '고객안내센터',
      assetPath: 'assets/icons/tabler/info-circle.svg',
      types: ['CUSTOMER_CENTER', 'STATION_OFFICE'],
      keywords: ['고객안내센터', '고객센터', '역무실'],
    ),
    _FacilityKind(
      label: '엘리베이터',
      assetPath: 'assets/icons/elevator.svg',
      types: ['ELEVATOR'],
      keywords: ['엘리베이터', '승강기'],
    ),
    _FacilityKind(
      label: '에스컬레이터',
      assetPath: 'assets/icons/escalator.svg',
      types: ['ESCALATOR'],
      keywords: ['에스컬레이터'],
    ),
    _FacilityKind(
      label: '자전거보관소',
      assetPath: 'assets/icons/tabler/bike.svg',
      types: ['BICYCLE', 'BICYCLE_RACK'],
      keywords: ['자전거'],
      matchesDescription: true,
    ),
    _FacilityKind(
      label: '휠체어 리프트',
      assetPath: 'assets/icons/wheelchair_lift.svg',
      types: ['WHEELCHAIR_LIFT'],
      keywords: ['리프트'],
    ),
    _FacilityKind(
      label: '경사로',
      assetPath: 'assets/icons/wheelchair_lift.svg',
      types: ['RAMP'],
      keywords: ['경사로', '램프'],
    ),
    _FacilityKind(
      label: '만남의장소',
      assetPath: 'assets/icons/meeting_point.svg',
      types: ['MEETING_POINT', 'MEETING_AREA'],
      keywords: ['만남의장소', '만남의 장소'],
    ),
    _FacilityKind(
      label: '문화공간',
      assetPath: 'assets/icons/culture_space.svg',
      types: ['CULTURE_SPACE', 'CULTURE_SPOT'],
      keywords: ['문화공간'],
    ),
    _FacilityKind(
      label: '민원발급기',
      assetPath: 'assets/icons/kiosk.svg',
      types: ['DOCUMENT_MACHINE', 'MINWON_KIOSK'],
      keywords: ['무인민원발급기', '민원발급기'],
    ),
    _FacilityKind(
      label: '환승주차장',
      assetPath: 'assets/icons/tabler/parking.svg',
      types: ['PARKING'],
      keywords: ['주차장'],
      matchesDescription: true,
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
      label: '유실물센터',
      assetPath: 'assets/icons/lost_item.svg',
      types: ['LOST_ITEM', 'LOST_AND_FOUND'],
      keywords: ['유실물'],
    ),
    _FacilityKind(
      label: '물품보관소',
      assetPath: 'assets/icons/tabler/archive.svg',
      types: ['LOCKER', 'STORAGE'],
      keywords: ['물품보관', '물품 보관'],
    ),
  ];

  /// 참조 앱 `교통약자정보` 표에 두는 유형과 순서.
  static const _accessibleKinds = [
    _FacilityKind(
      label: '장애인 화장실',
      assetPath: 'assets/icons/diabled_toilet.svg',
      types: ['ACCESSIBLE_TOILET'],
      keywords: ['장애인화장실', '장애인 화장실'],
    ),
    _FacilityKind(
      label: '수유시설',
      assetPath: 'assets/icons/nursing.svg',
      types: ['NURSING_ROOM'],
      keywords: ['수유실', '수유시설'],
    ),
    _FacilityKind(
      label: '휠체어 리프트',
      assetPath: 'assets/icons/wheelchair_lift.svg',
      types: ['WHEELCHAIR_LIFT'],
      keywords: ['리프트'],
    ),
    _FacilityKind(
      label: '휠체어 충전',
      assetPath: 'assets/icons/charge.svg',
      types: ['WHEELCHAIR_CHARGER', 'CHARGER', 'CHARGE'],
      keywords: ['충전'],
    ),
  ];

  /// 이 역에서 표시할 시설정보 내용을 만든다.
  static _StationInfoContent contentOf({
    required StationDetail station,
    required List<StationFacilityInfo> facilities,
    StationPlatformInfo platformInfo = const StationPlatformInfo(),
  }) {
    final tags = _facilityTags(facilities, platformInfo);
    return _StationInfoContent(
      tags: tags,
      amenities: _entriesOf(_amenityKinds, facilities),
      accessibility: _entriesOf(_accessibleKinds, facilities),
    );
  }

  static List<_FacilityEntry> _entriesOf(
    List<_FacilityKind> kinds,
    List<StationFacilityInfo> facilities,
  ) {
    return [
      for (final kind in kinds)
        if (kind.findAll(facilities) case final matched when matched.isNotEmpty)
          _FacilityEntry(kind: kind, facilities: matched),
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
    final hasAmenities = content.amenities.isNotEmpty;
    return Column(
      key: const Key('stationInfoSection'),
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        if (hasTags) ...[
          const _StationDetailSectionTitle(title: '시설정보'),
          const SizedBox(height: EasySubwaySpacing.lg),
          _FacilityTagGrid(items: content.tags),
        ],
        if (hasAmenities) ...[
          if (hasTags) const SizedBox(height: 26),
          const _StationDetailSectionTitle(title: '편의시설'),
          const SizedBox(height: 6),
          _FacilitySummaryGrid(
            entries: content.amenities,
            station: station,
            onOpenFacilityReport: onOpenFacilityReport,
          ),
        ],
      ],
    );
  }
}

class _StationAccessibilitySection extends StatelessWidget {
  const _StationAccessibilitySection({
    required this.entries,
    required this.station,
    required this.onOpenFacilityReport,
  });

  final List<_FacilityEntry> entries;
  final StationDetail station;
  final Future<void> Function(FacilityReportTarget) onOpenFacilityReport;

  @override
  Widget build(BuildContext context) {
    return Column(
      key: const Key('stationAccessibilitySection'),
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        const _StationDetailSectionTitle(title: '교통약자정보'),
        const SizedBox(height: 6),
        for (var index = 0; index < entries.length; index++) ...[
          _AccessibilityInfoRow(
            entry: entries[index],
            station: station,
            onOpenFacilityReport: onOpenFacilityReport,
          ),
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
  const _AccessibilityInfoRow({
    required this.entry,
    required this.station,
    required this.onOpenFacilityReport,
  });

  final _FacilityEntry entry;
  final StationDetail station;
  final Future<void> Function(FacilityReportTarget) onOpenFacilityReport;

  @override
  Widget build(BuildContext context) {
    final colors = EasySubwayPalette.of(context);
    final attention = entry.attentionFacility;
    final severity = entry.primary.statusPresentation.severity;
    var valueColor = colors.text;
    if (severity == FacilityStatusSeverity.blocked) {
      valueColor = colors.danger;
    } else if (severity == FacilityStatusSeverity.caution) {
      valueColor = colors.warn;
    }
    final labelColor = attention == null ? colors.secondaryText : valueColor;
    final value = attention != null
        ? attention.statusTitle
        : entry.primary.accessibilitySummaryValue;
    final hasDetail = entry.hasDetail;
    final stacked = MediaQuery.textScalerOf(context).scale(14) > 20;
    final label = Text(
      entry.kind.label,
      style: Theme.of(context).textTheme.bodyMedium?.copyWith(
        fontSize: 15,
        color: labelColor,
        height: 1.3,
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
    final icon = AppSvgIcon(
      entry.kind.assetPath,
      size: 22,
      color: attention == null ? colors.secondaryText : valueColor,
    );
    final row = Padding(
      padding: EdgeInsets.symmetric(vertical: stacked ? 12 : 15),
      child: stacked
          ? Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Row(
                  children: [
                    SizedBox(width: 24, height: 24, child: Center(child: icon)),
                    const SizedBox(width: 12),
                    Expanded(child: label),
                  ],
                ),
                const SizedBox(height: 4),
                Padding(
                  padding: const EdgeInsets.only(left: 36),
                  child: valueText,
                ),
              ],
            )
          : Row(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                SizedBox(width: 24, height: 24, child: Center(child: icon)),
                const SizedBox(width: 12),
                SizedBox(width: 104, child: label),
                const SizedBox(width: 12),
                Expanded(child: valueText),
              ],
            ),
    );
    final semanticLabel = [
      entry.kind.label,
      value,
      if (hasDetail) '시설 상세 보기',
    ].join(', ');
    return Semantics(
      key: Key('stationAccessibilityItem-${entry.kind.label}'),
      container: true,
      button: hasDetail,
      label: semanticLabel,
      onTap: hasDetail
          ? () => _openFacilityEntry(
              context,
              entry: entry,
              station: station,
              onOpenFacilityReport: onOpenFacilityReport,
            )
          : null,
      excludeSemantics: true,
      child: hasDetail
          ? Material(
              color: colors.surface,
              child: InkWell(
                onTap: () => _openFacilityEntry(
                  context,
                  entry: entry,
                  station: station,
                  onOpenFacilityReport: onOpenFacilityReport,
                ),
                child: row,
              ),
            )
          : row,
    );
  }
}

void _openFacilityEntry(
  BuildContext context, {
  required _FacilityEntry entry,
  required StationDetail station,
  required Future<void> Function(FacilityReportTarget) onOpenFacilityReport,
}) {
  final detailed = entry.detailedFacilities;
  if (detailed.isEmpty) {
    return;
  }
  if (detailed.length == 1) {
    final facility = detailed.single;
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
    return;
  }
  unawaited(
    Navigator.of(context).push(
      MaterialPageRoute<void>(
        builder: (_) => StationFacilityListScreen(
          station: station,
          title: entry.kind.label,
          facilities: detailed,
          onOpenFacilityReport: onOpenFacilityReport,
        ),
      ),
    ),
  );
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

  bool get isEmpty => !hasFacilityInfo && !hasAccessibility;
}

class _FacilityEntry {
  const _FacilityEntry({required this.kind, required this.facilities});

  final _FacilityKind kind;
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

  List<StationFacilityInfo> get detailedFacilities {
    final detailed = [
      for (final facility in facilities)
        if (facility.hasDetail) facility,
    ];
    detailed.sort(compareFacilityNaturalOrder);
    return detailed;
  }

  bool get hasDetail => detailedFacilities.isNotEmpty;
}

/// 원천 시설 목록에서 한 유형의 시설을 찾는 규칙과 그 칸의 표시 정보.
class _FacilityKind {
  const _FacilityKind({
    required this.label,
    required this.assetPath,
    required this.types,
    required this.keywords,
    this.matchesDescription = false,
  });

  final String label;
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
  final String tag;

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
      container: true,
      label: announcement ?? text,
      excludeSemantics: true,
      child: Row(
        children: [
          SizedBox(
            width: 24,
            height: 24,
            child: Center(
              child: AppSvgIcon(
                assetPath,
                size: 22,
                color: EasySubwayPalette.of(context).secondaryText,
              ),
            ),
          ),
          const SizedBox(width: 12),
          Flexible(
            child: Text(
              text,
              style: TextStyle(
                fontSize: 13,
                fontWeight: EasySubwayFontWeight.regular,
                color: EasySubwayPalette.of(context).secondaryText,
              ),
            ),
          ),
        ],
      ),
    );
  }
}

class _FacilitySummaryItem extends StatelessWidget {
  const _FacilitySummaryItem({
    super.key,
    required this.entry,
    required this.station,
    required this.onOpenFacilityReport,
  });

  final _FacilityEntry entry;
  final StationDetail station;
  final Future<void> Function(FacilityReportTarget) onOpenFacilityReport;

  @override
  Widget build(BuildContext context) {
    final colors = EasySubwayPalette.of(context);
    final attention = entry.attentionFacility;
    final severity = entry.primary.statusPresentation.severity;
    Color? attentionColor;
    if (attention != null) {
      attentionColor = severity == FacilityStatusSeverity.blocked
          ? colors.danger
          : colors.warn;
    }
    final hasDetail = entry.hasDetail;
    final content = ConstrainedBox(
      constraints: const BoxConstraints(minHeight: 48),
      child: Padding(
        padding: const EdgeInsets.symmetric(vertical: 4),
        child: Row(
          crossAxisAlignment: attention == null
              ? CrossAxisAlignment.center
              : CrossAxisAlignment.start,
          children: [
            Padding(
              padding: EdgeInsets.only(top: attention == null ? 0 : 2),
              child: SizedBox(
                width: 24,
                height: 24,
                child: Center(
                  child: AppSvgIcon(
                    entry.kind.assetPath,
                    size: 22,
                    color: attentionColor ?? colors.secondaryText,
                  ),
                ),
              ),
            ),
            const SizedBox(width: 12),
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                mainAxisSize: MainAxisSize.min,
                children: [
                  Text(
                    entry.kind.label,
                    style: TextStyle(
                      fontSize: 13,
                      fontWeight: EasySubwayFontWeight.regular,
                      color: attentionColor ?? colors.secondaryText,
                      height: 1.3,
                    ),
                  ),
                  if (attention != null) ...[
                    const SizedBox(height: 2),
                    Text(
                      attention.statusTitle,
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
      ),
    );
    void openDetail() => _openFacilityEntry(
      context,
      entry: entry,
      station: station,
      onOpenFacilityReport: onOpenFacilityReport,
    );
    final labelParts = [
      entry.kind.label,
      if (attention != null) attention.statusTitle,
      if (hasDetail) '시설 상세 보기',
    ];
    return Semantics(
      container: true,
      button: hasDetail,
      label: labelParts.join(', '),
      onTap: hasDetail ? openDetail : null,
      excludeSemantics: true,
      child: hasDetail
          ? InkWell(
              onTap: openDetail,
              borderRadius: BorderRadius.circular(EasySubwayRadius.control),
              child: content,
            )
          : content,
    );
  }
}

class _FacilitySummaryGrid extends StatelessWidget {
  const _FacilitySummaryGrid({
    required this.entries,
    required this.station,
    required this.onOpenFacilityReport,
  });

  final List<_FacilityEntry> entries;
  final StationDetail station;
  final Future<void> Function(FacilityReportTarget) onOpenFacilityReport;

  @override
  Widget build(BuildContext context) {
    final stackSingleColumn = MediaQuery.textScalerOf(context).scale(14) > 20;
    Widget item(_FacilityEntry entry) => _FacilitySummaryItem(
      key: Key('stationFacilitySummaryItem-${entry.kind.label}'),
      entry: entry,
      station: station,
      onOpenFacilityReport: onOpenFacilityReport,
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
            if (index > 0) const SizedBox(height: 14),
            items[index],
          ],
        ],
      );
    }
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        for (var index = 0; index < items.length; index += 2) ...[
          if (index > 0) const SizedBox(height: 14),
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
      ],
    );
  }
}
