import '../../../core/l10n/l10n.dart';

enum FacilityStatusSeverity { blocked, caution, needsInfo, normal }

class FacilityStatusPresentation {
  const FacilityStatusPresentation({
    required this.severity,
    required this.severityLabel,
    required this.statusTitle,
    required this.nextActionLabel,
    required this.nextActionDescription,
    required this.priority,
  });

  final FacilityStatusSeverity severity;
  final String severityLabel;
  final String statusTitle;
  final String nextActionLabel;
  final String nextActionDescription;
  final int priority;

  bool get needsAttention => severity != FacilityStatusSeverity.normal;
}

FacilityStatusPresentation _presentation(
  AppLocalizations l10n,
  FacilityStatusSeverity severity, {
  required String statusTitle,
}) {
  return switch (severity) {
    FacilityStatusSeverity.blocked => FacilityStatusPresentation(
      severity: FacilityStatusSeverity.blocked,
      severityLabel: l10n.facilityStatusBlockedLabel,
      statusTitle: statusTitle,
      nextActionLabel: l10n.facilityStatusBlockedAction,
      nextActionDescription: l10n.facilityStatusBlockedDescription,
      priority: 10,
    ),
    FacilityStatusSeverity.caution => FacilityStatusPresentation(
      severity: FacilityStatusSeverity.caution,
      severityLabel: l10n.facilityStatusCautionLabel,
      statusTitle: statusTitle,
      nextActionLabel: l10n.facilityStatusCautionAction,
      nextActionDescription: l10n.facilityStatusCautionDescription,
      priority: 20,
    ),
    FacilityStatusSeverity.needsInfo => FacilityStatusPresentation(
      severity: FacilityStatusSeverity.normal,
      severityLabel: '',
      statusTitle: '',
      nextActionLabel: l10n.facilityStatusReportAction,
      nextActionDescription: l10n.facilityStatusReportDescription,
      priority: 40,
    ),
    FacilityStatusSeverity.normal => FacilityStatusPresentation(
      severity: FacilityStatusSeverity.normal,
      severityLabel: l10n.facilityStatusNormalLabel,
      statusTitle: statusTitle,
      nextActionLabel: l10n.facilityStatusReportAction,
      nextActionDescription: l10n.facilityStatusReportDescription,
      priority: 40,
    ),
  };
}

FacilityStatusPresentation facilityStatusPresentation(
  String status, [
  AppLocalizations? l10n,
]) {
  final labels = l10n ?? lookupAppLocalizations(const Locale('ko'));
  final normalized = status.trim().toUpperCase();
  return switch (normalized) {
    'BROKEN' || 'OUT_OF_SERVICE' || 'UNAVAILABLE' => _presentation(
      labels,
      FacilityStatusSeverity.blocked,
      statusTitle: labels.facilityStatusBrokenShort,
    ),
    'CLOSED' => _presentation(
      labels,
      FacilityStatusSeverity.blocked,
      statusTitle: labels.facilityStatusClosed,
    ),
    'UNDER_CONSTRUCTION' || 'CONSTRUCTION' => _presentation(
      labels,
      FacilityStatusSeverity.caution,
      statusTitle: labels.facilityStatusUnderConstruction,
    ),
    'USER_REPORTED' => _presentation(
      labels,
      FacilityStatusSeverity.caution,
      statusTitle: labels.facilityStatusUserReported,
    ),
    'NORMAL' ||
    'ADMIN_VERIFIED' ||
    'AVAILABLE' ||
    'IN_SERVICE' ||
    'OPERATING' ||
    'OPEN' => _presentation(
      labels,
      FacilityStatusSeverity.normal,
      statusTitle: labels.facilityStatusNormalLabel,
    ),
    _ => _presentation(
      labels,
      FacilityStatusSeverity.needsInfo,
      statusTitle: '',
    ),
  };
}

String buildFacilityAttentionSummary(
  Iterable<String> statuses, [
  AppLocalizations? l10n,
]) {
  final labels = l10n ?? lookupAppLocalizations(const Locale('ko'));
  final counts = _attentionCounts(statuses);
  if (counts.isEmpty) {
    return '';
  }
  return counts.entries
      .map(
        (entry) => labels.facilityAttentionSummaryItem(
          _presentation(labels, entry.key, statusTitle: '').severityLabel,
          entry.value,
        ),
      )
      .join(', ');
}

String buildFacilityAttentionSemanticLabel(
  Iterable<String> statuses, [
  AppLocalizations? l10n,
]) {
  final labels = l10n ?? lookupAppLocalizations(const Locale('ko'));
  final counts = _attentionCounts(statuses);
  if (counts.isEmpty) {
    return '';
  }
  final summary = counts.entries
      .map(
        (entry) => labels.facilityAttentionSummaryItem(
          _presentation(labels, entry.key, statusTitle: '').severityLabel,
          entry.value,
        ),
      )
      .join(', ');
  return labels.facilityAttentionSemanticPrefix(summary);
}

String facilityStatusDisplayLabel({
  required String statusLabel,
  required String severityLabel,
}) {
  if (_statusLabelIncludesSeverity(statusLabel, severityLabel)) {
    return statusLabel;
  }
  return '$severityLabel, $statusLabel';
}

String facilityStatusSemanticLabel({
  required String statusLabel,
  required String severityLabel,
}) {
  if (_statusLabelIncludesSeverity(statusLabel, severityLabel)) {
    return statusLabel;
  }
  return '$statusLabel, $severityLabel';
}

/// 대소문자·앞뒤 공백 차이만 다른 표시 라벨을 같은 상태로 본다.
bool _statusLabelIncludesSeverity(String statusLabel, String severityLabel) {
  final status = statusLabel.trim().toLowerCase();
  final severity = severityLabel.trim().toLowerCase();
  return status == severity || status.contains(severity);
}

Map<FacilityStatusSeverity, int> _attentionCounts(Iterable<String> statuses) {
  final counts = <FacilityStatusSeverity, int>{};
  for (final status in statuses) {
    final presentation = facilityStatusPresentation(status);
    if (!presentation.needsAttention) {
      continue;
    }
    counts[presentation.severity] = (counts[presentation.severity] ?? 0) + 1;
  }
  return {
    for (final severity in const [
      FacilityStatusSeverity.blocked,
      FacilityStatusSeverity.caution,
    ])
      if (counts[severity] != null) severity: counts[severity]!,
  };
}

/// 공공데이터/운영기관 원천의 raw 영문·시스템 식별자(ELEVATOR 2 등)를
/// 역 상세 시설 안내용 한국어 표준 명칭으로 정규화한다.
final _exitElevatorNamePattern = RegExp(
  r'^(\d+(?:[,\·]\s*\d+)*)\s*번\s*출구\s*(?:엘리베이터|승강기)(?:\s*\(?(\d+)호기\)?)?$',
);
final _exitNumberSeparatorPattern = RegExp(r'[,·]\s*');
final _elevatorUnitPattern = RegExp(
  r'(?:ELEVATOR|elevator|승강기|호기)\s*#?\s*(\d+)',
);
final _directionLabelPattern = RegExp(
  r'(?:(\d+호선)\s+)?([가-힣a-zA-Z0-9]+)\s+(?:방향|방면)',
);
final _descExitNumberPattern = RegExp(r'(\d+(?:[,\·]\s*\d+)*)\s*번\s*출구');
final _descSlashExitNumberPattern = RegExp(
  r'(\d+)\s*번\s*[/·]\s*(\d+)\s*번\s*(?:출입구|출구)',
);
final _installedCountPattern = RegExp(r'(\d+)대\s*설치');
final _escalatorUnitPattern = RegExp(
  r'(?:ESCALATOR|escalator|에스컬레이터|호기)\s*#?\s*(\d+)',
);
final _liftUnitPattern = RegExp(r'(?:LIFT|lift|리프트|호기)\s*#?\s*(\d+)');
final _basementFloorPattern = RegExp(r'^B(\d+)$');
final _aboveGroundFloorPattern = RegExp(r'^(\d+)F$');

final _facilityWhitespacePattern = RegExp(r'\s+');
final _facilityCommaPattern = RegExp(r'\s*,+\s*');
final _facilityOpeningParenPattern = RegExp(r'\(\s+');
final _facilityExitNumberPattern = RegExp(r'(\d+)\s*번\s*(출입구|출구)');
final _facilityClosingParenPattern = RegExp(r'\)\s*(?=[^\s,.)])');
final _facilityFloorParenPrefixPattern = RegExp(
  r'([^\s(\[])\s*(?=\((?:B\d+|\d+(?:\.\d+)?F|\d+층|지하\s*\d+층|지상\s*\d+층)\))',
);
final _facilityLineNumberPattern = RegExp(
  r'(\d+호선|수인분당선|신분당선|경의중앙선|경춘선|공항철도|김포골드라인|우이신설선|신림선|서해선)\s*(?=[가-힣])',
);
final _facilityTransferPassagePattern = RegExp(r'(환승통로)\s*(?=[가-힣])');
final _facilityTransferBeforeGatePattern = RegExp(r'(환승)(?=표 내는 곳)');
final _facilityPlatformNumberPattern = RegExp(r'(승강장)\s*(\d+)');
final _facilityPlatformSubBoundaryPattern = RegExp(
  r'(승강장)(?=(?:상선|하선|지하연결통로))',
);
final _facilityTrackDirectionNumberPattern = RegExp(r'(상선|하선)(?=\d)');
// `표 내는 곳 내부`의 `내부`는 쪼개지 않고 `내` 뒤에 다른 말이 올 때만 띄운다.
final _facilityTicketGateSpacedPattern = RegExp(
  r'(표 내는 곳 내(?!부)|표 내는 곳)\s*(?=[가-힣])',
);
final _facilityComplexNounBoundaryPattern = RegExp(
  r'(상가층|대합실|운임구역)(?=\d+호선|\d+층|\d+번|중앙|수유실|고객안내센터|고객센터|화장실|엘리베이터|에스컬레이터|계단|통로|안내|표|진입\s*후|시점|입구|출입문|좌측|우측|내(?=[)\s,.]|$))',
);
final _facilityGateActionBoundaryPattern = RegExp(
  r'(개집표구|비상게이트)(?=진입\s*후|통과\s*후)',
);
final _facilityActionAfterPattern = RegExp(r'(진입|통과)후');
final _facilityActionAfterSuffixPattern = RegExp(r'(진입 후|통과 후)(?=[가-힣])');
final _facilityExitBeforeSidePattern = RegExp(r'(나가기)(전)(?=(?:좌측|우측))');
final _facilityCenterBoundaryPattern = RegExp(r'(중앙)(?=표|\d+번)');
final _facilityTransferCenterPattern = RegExp(r'(버스환승센터)(?=중앙)');
final _facilityFreePassagePattern = RegExp(r'(자유통로)(?=\d+번|(?:상행|하행))');
// `북측환승통로`, `동쪽표내는곳`, `자유통로하행표`, `내부하행`, `북부역사이동통로`처럼
// 방향·구조 명사가 붙어 있는 원천 설명을 읽기 단위로 띄운다.
final _facilitySideTransferPassagePattern = RegExp(r'(북측|남측|동측|서측)(?=환승통로)');
final _facilityGateSidePattern = RegExp(r'(동쪽|서쪽|남쪽|북쪽)(?=표)');
final _facilityDirectionBeforeGatePattern = RegExp(r'(상행|하행)(?=표)');
final _facilityInteriorDirectionPattern = RegExp(r'(내부)(?=(?:상행|하행))');
final _facilityStationBuildingPassagePattern = RegExp(
  r'(북부|남부|동부|서부)역사(?=이동통로)',
);
final _facilityConcoursePassagePattern = RegExp(r'(맞이방)(?=통로|화장실|\d+번)');
final _facilityPassageDirectionPattern = RegExp(r'(통로)(?=[가-힣]+역\s*방향|입구)');
final _facilitySubBoundaryPattern = RegExp(
  r'(입구(?=전기실)|역무실(?=벽)|계단(?=하부)|하부와(?=자전거))',
);
final _facilityDeviceUnitNumberPattern = RegExp(r'(엘리베이터|에스컬레이터|리프트)(?=\d)');
final _facilityElevatorAbbrevPattern = RegExp(r'(E/[SV])(?=(?:#?\d|[가-힣]))');
final _facilityLandmarkSidePattern = RegExp(
  r'(고객안내센터|안내부스|수유실|화장실|출입문|출입구|출구)(?=(?:좌측|우측|맞은편|광장|하단부|상단입구|중심|중앙|입구|통로))',
);
// 단일 _facilityNounsPattern 교대식에서 `출입구`가 먼저 소비되면 뒤따르는
// `에스컬레이터`·`엘리베이터`가 분리되지 않으므로 별도 규칙으로 뗀다.
final _facilityExitDevicePattern = RegExp(r'(출입구|출구)(?=(?:에스컬레이터|엘리베이터))');
final _facilitySideWallPattern = RegExp(r'(좌측|우측)(?=벽면)');
final _facilityApproxDistancePattern = RegExp(r'(약\d+[mM])(?=[가-힣])');
final _facilityDirectionPrefixPattern = RegExp(r'([^\s(\[])\s*(방면|방향)');
final _facilityDirectionSuffixPattern = RegExp(
  r'(방면|방향)\s*(?!에서|으로|(?:로|에|의|은|는)(?:[\s,.]|$))(?=[가-힣A-Za-z0-9])',
);
final _facilityNounsPattern = RegExp(
  r'([^\s(\[])\s*(계단|엘리베이터|에스컬레이터|화장실|승강장|대합실|개찰구|출입구|출입문|표내는곳|맞이방)',
);
// 역명이 `앞`으로 끝나는 `한대앞 방면`·`동묘앞역`과 `북부역사이동통로`의 `역사`는
// 쪼개지 않는다.
final _facilitySideWordsPattern = RegExp(
  r'([^\s(\[])\s*((?<!역)사이|뒤|옆|근처|중간|안쪽|맞은편|앞(?!\s*(?:방면|방향|역)))',
);
final _facilitySideDirectionPattern = RegExp(
  r'([^\s(\[좌우])(?=(?:좌측|우측)(?:[\s,.()]|$|벽면|방향))',
);
final _facilityAnchoredSuffixPattern = RegExp(r'(출입구|출구|계단)\s*(쪽|측)');
final _facilityAfterSaiPattern = RegExp(r'(?<!역)사이\s*(?![에은는의로다])(?=[가-힣])');
// `옆판교역`, `안쪽양재시민의숲역`처럼 조사가 아닌 말이 바로 붙을 때만 띄운다.
final _facilitySideWordSuffixPattern = RegExp(r'(안쪽|옆)(?![에은는의로다으])(?=[가-힣])');

/// 원천 시설 설명의 붙은 경계를 표시용으로만 띄어 쓴다.
///
/// `(B1)표내는곳안쪽`, `(B3)판교역방향`, `화장실옆판교역`처럼 전국 원천이
/// 붙여 쓴 문구를 화면에 그릴 때 읽기 쉽게 정리한다. 원천 `description` 값은
/// 바꾸지 않고, 앞 규칙이 만든 공백 위에 다른 규칙이 다시 적용되도록 안정될
/// 때까지 반복한다. `양재시민의숲역`·`한대앞` 같은 역명은 쪼개지 않는다.
String normalizeFacilityDescriptionSpacing(String label) {
  var value = label
      .replaceAll('표내는곳내', '표 내는 곳 내')
      .replaceAll('표내는곳', '표 내는 곳')
      .replaceAll('표내는 곳', '표 내는 곳')
      .replaceAll(_facilityWhitespacePattern, ' ')
      .trim();
  for (var pass = 0; pass < 4; pass++) {
    final next = _applyFacilityDescriptionSpacing(value);
    if (next == value) {
      break;
    }
    value = next;
  }
  return value.replaceAll(_facilityWhitespacePattern, ' ').trim();
}

String _applyFacilityDescriptionSpacing(String label) {
  var value = label;
  value = value.replaceAllMapped(_facilityCommaPattern, (match) => ', ');
  value = value.replaceAll(_facilityOpeningParenPattern, '(');
  value = value.replaceAllMapped(
    _facilityExitNumberPattern,
    (match) => '${match[1]}번 ${match[2]}',
  );
  value = value.replaceAllMapped(_facilityClosingParenPattern, (match) => ') ');
  value = value.replaceAllMapped(
    _facilityFloorParenPrefixPattern,
    (match) => '${match[1]} ',
  );
  value = value.replaceAllMapped(
    _facilityLineNumberPattern,
    (match) => '${match[1]} ',
  );
  value = value.replaceAllMapped(
    _facilityTransferPassagePattern,
    (match) => '${match[1]} ',
  );
  value = value.replaceAllMapped(
    _facilityTransferBeforeGatePattern,
    (match) => '${match[1]} ',
  );
  value = value.replaceAllMapped(
    _facilityPlatformNumberPattern,
    (match) => '${match[1]} ${match[2]}',
  );
  value = value.replaceAllMapped(
    _facilityPlatformSubBoundaryPattern,
    (match) => '${match[1]} ',
  );
  value = value.replaceAllMapped(
    _facilityTrackDirectionNumberPattern,
    (match) => '${match[1]} ',
  );
  value = value.replaceAllMapped(
    _facilityTicketGateSpacedPattern,
    (match) => '${match[1]} ',
  );
  value = value.replaceAllMapped(
    _facilityComplexNounBoundaryPattern,
    (match) => '${match[1]} ',
  );
  value = value.replaceAllMapped(
    _facilityGateActionBoundaryPattern,
    (match) => '${match[1]} ',
  );
  value = value.replaceAllMapped(
    _facilityActionAfterPattern,
    (match) => '${match[1]} 후',
  );
  value = value.replaceAllMapped(
    _facilityActionAfterSuffixPattern,
    (match) => '${match[1]} ',
  );
  value = value.replaceAllMapped(
    _facilityExitBeforeSidePattern,
    (match) => '${match[1]} ${match[2]} ',
  );
  value = value.replaceAllMapped(
    _facilityCenterBoundaryPattern,
    (match) => '${match[1]} ',
  );
  value = value.replaceAllMapped(
    _facilityTransferCenterPattern,
    (match) => '${match[1]} ',
  );
  value = value.replaceAllMapped(
    _facilityFreePassagePattern,
    (match) => '${match[1]} ',
  );
  value = value.replaceAllMapped(
    _facilitySideTransferPassagePattern,
    (match) => '${match[1]} ',
  );
  value = value.replaceAllMapped(
    _facilityGateSidePattern,
    (match) => '${match[1]} ',
  );
  value = value.replaceAllMapped(
    _facilityDirectionBeforeGatePattern,
    (match) => '${match[1]} ',
  );
  value = value.replaceAllMapped(
    _facilityInteriorDirectionPattern,
    (match) => '${match[1]} ',
  );
  value = value.replaceAllMapped(
    _facilityStationBuildingPassagePattern,
    (match) => '${match[1]} 역사 ',
  );
  value = value.replaceAllMapped(
    _facilityConcoursePassagePattern,
    (match) => '${match[1]} ',
  );
  value = value.replaceAllMapped(
    _facilityPassageDirectionPattern,
    (match) => '${match[1]} ',
  );
  value = value.replaceAllMapped(
    _facilitySubBoundaryPattern,
    (match) => '${match[1]} ',
  );
  value = value.replaceAllMapped(
    _facilityDeviceUnitNumberPattern,
    (match) => '${match[1]} ',
  );
  value = value.replaceAllMapped(
    _facilityElevatorAbbrevPattern,
    (match) => '${match[1]} ',
  );
  value = value.replaceAllMapped(
    _facilityLandmarkSidePattern,
    (match) => '${match[1]} ',
  );
  value = value.replaceAllMapped(
    _facilityExitDevicePattern,
    (match) => '${match[1]} ',
  );
  value = value.replaceAllMapped(
    _facilitySideWallPattern,
    (match) => '${match[1]} ',
  );
  value = value.replaceAllMapped(
    _facilityApproxDistancePattern,
    (match) => '${match[1]} ',
  );
  value = value.replaceAllMapped(
    _facilityDirectionPrefixPattern,
    (match) => '${match[1]} ${match[2]}',
  );
  value = value.replaceAllMapped(
    _facilityDirectionSuffixPattern,
    (match) => '${match[1]} ',
  );
  value = value.replaceAllMapped(
    _facilityNounsPattern,
    (match) => '${match[1]} ${match[2]}',
  );
  value = value.replaceAllMapped(
    _facilitySideWordsPattern,
    (match) => '${match[1]} ${match[2]}',
  );
  value = value.replaceAllMapped(
    _facilitySideDirectionPattern,
    (match) => '${match[1]} ',
  );
  value = value.replaceAllMapped(
    _facilitySideWordSuffixPattern,
    (match) => '${match[1]} ',
  );
  value = value.replaceAllMapped(
    _facilityAnchoredSuffixPattern,
    (match) => '${match[1]} ${match[2]}',
  );
  value = value.replaceAllMapped(_facilityAfterSaiPattern, (match) => '사이 ');
  return value;
}

String formatFacilityDisplayName({
  required String name,
  required String type,
  String description = '',
  String floorFrom = '',
  String floorTo = '',
  AppLocalizations? l10n,
}) {
  final labels = l10n ?? lookupAppLocalizations(const Locale('ko'));
  final cleanName = name.trim();
  final cleanDesc = description.trim();
  final upperType = type.trim().toUpperCase();

  // 이미 충분히 정제된 구체적 한국어 명칭(출구·환승·승강장 등 포함 및 raw 영문 식별자 부재)은 원형을 보존한다.
  // 1. 이미 정제된 한국어 출구 표기 (예: '1번 출구 엘리베이터', '2번 출구 승강기')
  final exitElevatorMatch = _exitElevatorNamePattern.firstMatch(cleanName);
  if (exitElevatorMatch != null) {
    final exitNum = exitElevatorMatch
        .group(1)!
        .replaceAll(_exitNumberSeparatorPattern, ', ');
    final unitNum = exitElevatorMatch.group(2);
    return unitNum != null
        ? labels.facilityNameExitElevatorWithUnit(exitNum, unitNum)
        : labels.facilityNameExitElevator(exitNum);
  }

  final hasRawEnglishId =
      cleanName.toUpperCase().contains('ELEVATOR') ||
      cleanName.toUpperCase().contains('ESCALATOR') ||
      cleanName.toUpperCase().contains('LIFT');
  final hasKoreanContext =
      cleanName.contains('출구') ||
      cleanName.contains('승강장') ||
      cleanName.contains('환승') ||
      cleanName.contains('대합실') ||
      cleanName.contains('통로');

  if (!hasRawEnglishId && hasKoreanContext && !cleanName.contains('설치 정보')) {
    return cleanName;
  }

  final isElevator =
      upperType == 'ELEVATOR' ||
      cleanName.toUpperCase().contains('ELEVATOR') ||
      cleanName.contains('엘리베이터') ||
      cleanName.contains('승강기');

  if (isElevator) {
    // 2. 호기 번호 추출 (예: '상록수역 ELEVATOR 2' -> 2)
    final unitMatch = _elevatorUnitPattern.firstMatch(cleanName);
    final unitNumber = unitMatch?.group(1);

    // 3. 역사 상세 설명(description)에서 방면/출구/동선 추출
    if (cleanDesc.isNotEmpty) {
      // (a) 방면/방향 (예: '한대앞방향', '반월방향', '총신대입구방면')
      final normalizedDesc = normalizeFacilityDescriptionSpacing(cleanDesc);
      final dirMatch = _directionLabelPattern.firstMatch(normalizedDesc);
      final directionName = dirMatch?.group(2);
      if (dirMatch != null &&
          directionName != null &&
          directionName != '출입구' &&
          directionName != '출구') {
        final lineNumber = dirMatch.group(1);
        final dir = lineNumber == null
            ? directionName
            : '$lineNumber $directionName';
        if (unitNumber != null) {
          return labels.facilityNameDirectionElevatorWithUnit(dir, unitNumber);
        }
        return labels.facilityNameDirectionElevator(dir);
      }

      // (b) 출구 번호 (예: '9,10번출구사이', '4번/5번출입구방향', '1번출구 앞')
      final slashExitMatch = _descSlashExitNumberPattern.firstMatch(
        normalizedDesc,
      );
      if (slashExitMatch != null) {
        final exitNum =
            '${slashExitMatch.group(1)}, ${slashExitMatch.group(2)}';
        if (unitNumber != null) {
          return labels.facilityNameExitElevatorWithUnit(exitNum, unitNumber);
        }
        return labels.facilityNameExitElevator(exitNum);
      }
      final descExitMatch = _descExitNumberPattern.firstMatch(cleanDesc);
      if (descExitMatch != null) {
        final exitNum = descExitMatch
            .group(1)!
            .replaceAll(_exitNumberSeparatorPattern, ', ');
        if (unitNumber != null) {
          return labels.facilityNameExitElevatorWithUnit(exitNum, unitNumber);
        }
        return labels.facilityNameExitElevator(exitNum);
      }

      // (c) 층간 동선 (지상 ↔ 대합실 등)
      if (cleanDesc.contains('지상') && cleanDesc.contains('대합실')) {
        if (unitNumber != null) {
          return labels.facilityNameStreetToConcourseElevatorWithUnit(
            unitNumber,
          );
        }
        return labels.facilityNameStreetToConcourseElevator;
      }
      if (cleanDesc.contains('대합실') && cleanDesc.contains('승강장')) {
        if (unitNumber != null) {
          return labels.facilityNameConcourseToPlatformElevatorWithUnit(
            unitNumber,
          );
        }
        return labels.facilityNameConcourseToPlatformElevator;
      }
    }

    // (d) 층 정보(floorFrom, floorTo) 기반 동선
    final fFrom = _formatFloor(floorFrom, labels);
    final fTo = _formatFloor(floorTo, labels);
    if (fFrom.isNotEmpty && fTo.isNotEmpty) {
      if (unitNumber != null) {
        return labels.facilityNameElevatorUnitWithFloors(
          unitNumber,
          fFrom,
          fTo,
        );
      }
      return labels.facilityNameElevatorWithFloors(fFrom, fTo);
    }

    // 4. '설치 정보'로 끝나는 공공데이터 메타 (예: '까치울역 엘리베이터 설치 정보')
    if (cleanName.contains('설치 정보')) {
      final countMatch = _installedCountPattern.firstMatch(cleanDesc);
      if (countMatch != null) {
        return labels.facilityNameStationElevatorCount(countMatch.group(1)!);
      }
      return labels.facilityNameStationElevator;
    }

    // 5. 호기 번호만 확인되는 경우
    if (unitNumber != null) {
      return labels.facilityNameElevatorUnit(unitNumber);
    }

    // 6. raw ELEVATOR 단어 제거
    if (cleanName.toUpperCase().contains('ELEVATOR')) {
      return labels.facilityNameStationElevator;
    }

    if (cleanName.isNotEmpty) {
      return cleanName;
    }
    return labels.facilityNameElevator;
  }

  // 에스컬레이터
  if (upperType == 'ESCALATOR' ||
      cleanName.toUpperCase().contains('ESCALATOR')) {
    final unitMatch = _escalatorUnitPattern.firstMatch(cleanName);
    if (unitMatch != null) {
      return labels.facilityNameEscalatorUnit(unitMatch.group(1)!);
    }
    return cleanName.isNotEmpty ? cleanName : labels.facilityNameEscalator;
  }

  // 휠체어 리프트
  if (upperType == 'WHEELCHAIR_LIFT' ||
      cleanName.toUpperCase().contains('LIFT')) {
    final unitMatch = _liftUnitPattern.firstMatch(cleanName);
    if (unitMatch != null) {
      return labels.facilityNameWheelchairLiftUnit(unitMatch.group(1)!);
    }
    final normalizedName = cleanName.replaceAll('휠체어리프트', '휠체어 리프트');
    return normalizedName.isNotEmpty
        ? normalizedName
        : labels.facilityNameWheelchairLift;
  }

  return cleanName.isNotEmpty ? cleanName : labels.facilityNameFacility;
}

String _formatFloor(String floor, AppLocalizations labels) {
  final clean = floor.trim().toUpperCase();
  final bMatch = _basementFloorPattern.firstMatch(clean);
  if (bMatch != null) {
    return labels.facilityFloorBasement(bMatch.group(1)!);
  }
  final fMatch = _aboveGroundFloorPattern.firstMatch(clean);
  if (fMatch != null) {
    return labels.facilityFloorGround(fMatch.group(1)!);
  }
  return floor.trim();
}
