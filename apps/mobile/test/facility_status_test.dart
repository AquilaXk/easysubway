import 'package:easysubway_mobile/core/l10n/l10n.dart';
import 'package:easysubway_mobile/features/stations/domain/facility_status.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  test('시설 상태 매핑은 severity, 우선순위와 쉬운 문구를 보존한다', () {
    final blocked = facilityStatusPresentation('BROKEN');
    final caution = facilityStatusPresentation('UNDER_CONSTRUCTION');
    final needsInfo = facilityStatusPresentation('NEEDS_CHECK');
    final unknown = facilityStatusPresentation('UNKNOWN');
    final normal = facilityStatusPresentation('OPERATING');

    expect(FacilityStatusSeverity.values, [
      FacilityStatusSeverity.blocked,
      FacilityStatusSeverity.caution,
      FacilityStatusSeverity.needsInfo,
      FacilityStatusSeverity.normal,
    ]);
    expect(
      (
        blocked.severity,
        blocked.priority,
        blocked.severityLabel,
        blocked.statusTitle,
      ),
      (FacilityStatusSeverity.blocked, 10, '고장', '고장'),
    );
    expect(
      (
        caution.severity,
        caution.priority,
        caution.severityLabel,
        caution.statusTitle,
      ),
      (FacilityStatusSeverity.caution, 20, '공사·점검', '점검 중'),
    );
    expect(
      facilityStatusPresentation(
        'UNDER_CONSTRUCTION',
        lookupAppLocalizations(const Locale('en')),
      ).statusTitle,
      'Under maintenance',
    );
    expect(
      facilityStatusPresentation(
        'UNDER_CONSTRUCTION',
        lookupAppLocalizations(const Locale('ja')),
      ).statusTitle,
      '点検中',
    );
    expect(
      facilityStatusPresentation(
        'UNDER_CONSTRUCTION',
        lookupAppLocalizations(const Locale('zh')),
      ).statusTitle,
      '检修中',
    );
    expect(
      (needsInfo.severity, needsInfo.priority, needsInfo.statusTitle),
      (FacilityStatusSeverity.normal, 40, ''),
    );
    expect(
      (unknown.severity, unknown.priority, unknown.statusTitle),
      (FacilityStatusSeverity.normal, 40, ''),
    );
    expect(
      (
        normal.severity,
        normal.priority,
        normal.severityLabel,
        normal.statusTitle,
      ),
      (FacilityStatusSeverity.normal, 40, '정상', '정상'),
    );
  });

  test('시설 상태 summary와 semantic 문구는 severity 순서와 접근성 의미를 보존한다', () {
    const statuses = ['NEEDS_CHECK', 'BROKEN', 'UNDER_CONSTRUCTION', 'UNKNOWN'];

    expect(buildFacilityAttentionSummary(statuses), '고장 1개, 공사·점검 1개');
    expect(
      buildFacilityAttentionSemanticLabel(statuses),
      '시설 상태: 고장 1개, 공사·점검 1개',
    );
    expect(buildFacilityAttentionSummary(const ['OPEN']), '');
    expect(buildFacilityAttentionSemanticLabel(const ['OPEN']), '');
  });

  test('시설 상태 표시와 semantic 문구는 동일 라벨 중복을 만들지 않는다', () {
    expect(
      facilityStatusDisplayLabel(statusLabel: '정상', severityLabel: '정상'),
      '정상',
    );
    expect(
      facilityStatusDisplayLabel(statusLabel: '점검 중', severityLabel: '주의'),
      '주의, 점검 중',
    );
    expect(
      facilityStatusSemanticLabel(statusLabel: '점검 중', severityLabel: '주의'),
      '점검 중, 주의',
    );
    expect(
      facilityStatusDisplayLabel(statusLabel: '정상 운행', severityLabel: '정상'),
      '정상 운행',
    );
    expect(
      facilityStatusSemanticLabel(statusLabel: '정상 운행', severityLabel: '정상'),
      '정상 운행',
    );
    expect(
      facilityStatusDisplayLabel(
        statusLabel: 'Operating normally',
        severityLabel: 'Normal',
      ),
      'Operating normally',
    );
    expect(
      facilityStatusSemanticLabel(
        statusLabel: 'Operating normally',
        severityLabel: 'Normal',
      ),
      'Operating normally',
    );
  });

  test('formatFacilityDisplayName은 raw 영문 식별자를 한국어 친화 명칭으로 정규화한다', () {
    // 1. 상록수역 ELEVATOR 2 (사용자 구체 지적 사례)
    expect(
      formatFacilityDisplayName(
        name: '상록수역 ELEVATOR 2',
        type: 'ELEVATOR',
        description: '(1층)표내는곳내한대앞방향계단옆',
      ),
      '한대앞 방면 엘리베이터 2호기',
    );

    // 2. 상록수역 반월 방면 엘리베이터
    expect(
      formatFacilityDisplayName(
        name: '상록수역 ELEVATOR 1',
        type: 'ELEVATOR',
        description: '(1층)표내는곳내반월방향계단옆',
      ),
      '반월 방면 엘리베이터 1호기',
    );

    // 3. 층간 이동 정보가 있는 경우
    expect(
      formatFacilityDisplayName(
        name: 'ELEVATOR 3',
        type: 'ELEVATOR',
        floorFrom: 'B1',
        floorTo: '1F',
      ),
      '엘리베이터 3호기 (지하 1층 ↔ 지상 1층)',
    );

    // 4. 출구 번호가 포함된 경우
    expect(
      formatFacilityDisplayName(
        name: 'ELEVATOR 1',
        type: 'ELEVATOR',
        description: '2번 출구 앞',
      ),
      '2번 출구 엘리베이터 (1호기)',
    );

    // 5. 이미 잘 정제된 명칭은 원형 보존
    expect(
      formatFacilityDisplayName(name: '1번 출구 엘리베이터', type: 'ELEVATOR'),
      '1번 출구 엘리베이터',
    );
    expect(
      formatFacilityDisplayName(name: '1,2번 출구 엘리베이터', type: 'ELEVATOR'),
      '1, 2번 출구 엘리베이터',
    );

    // 6. 층간 동선 (지상 ↔ 대합실, 대합실 ↔ 승강장)
    expect(
      formatFacilityDisplayName(
        name: 'ELEVATOR 2',
        type: 'ELEVATOR',
        description: '지상 대합실 연결',
      ),
      '엘리베이터 2호기 (지상 ↔ 대합실)',
    );
    expect(
      formatFacilityDisplayName(
        name: 'ELEVATOR 2',
        type: 'ELEVATOR',
        description: '대합실 승강장 연결',
      ),
      '엘리베이터 2호기 (대합실 ↔ 승강장)',
    );

    // 7. 설치 정보 및 대수
    expect(
      formatFacilityDisplayName(
        name: '엘리베이터 설치 정보',
        type: 'ELEVATOR',
        description: '3대 설치 운영',
      ),
      '역내 엘리베이터 (3대 설치)',
    );

    // 8. 호기 번호 단독 및 raw ELEVATOR 단독
    expect(
      formatFacilityDisplayName(name: '승강기 5호기', type: 'ELEVATOR'),
      '엘리베이터 5호기',
    );
    expect(
      formatFacilityDisplayName(
        name: '인덕원역 ELEVATOR 1',
        type: 'ELEVATOR',
        description: '(B1)4번/5번출입구방향',
      ),
      '4, 5번 출구 엘리베이터 (1호기)',
    );
    expect(
      formatFacilityDisplayName(
        name: 'ELEVATOR',
        type: 'ELEVATOR',
        description: '한대앞방향',
      ),
      '한대앞 방면 엘리베이터',
    );
    expect(
      formatFacilityDisplayName(
        name: 'ELEVATOR',
        type: 'ELEVATOR',
        description: '(B1)4번/5번출입구방향',
      ),
      '4, 5번 출구 엘리베이터',
    );
    expect(
      formatFacilityDisplayName(name: 'ELEVATOR', type: 'ELEVATOR'),
      '역사 엘리베이터',
    );
    expect(formatFacilityDisplayName(name: '특수승강기', type: 'ELEVATOR'), '특수승강기');

    // 9. 에스컬레이터 호기 및 기본 명칭
    expect(
      formatFacilityDisplayName(name: 'ESCALATOR 1', type: 'ESCALATOR'),
      '에스컬레이터 1호기',
    );
    expect(
      formatFacilityDisplayName(name: '외부 에스컬레이터', type: 'ESCALATOR'),
      '외부 에스컬레이터',
    );

    // 10. 휠체어 리프트 호기 및 기본 명칭
    expect(
      formatFacilityDisplayName(name: 'LIFT 1', type: 'WHEELCHAIR_LIFT'),
      '휠체어 리프트 1호기',
    );
    expect(
      formatFacilityDisplayName(name: '계단 리프트', type: 'WHEELCHAIR_LIFT'),
      '계단 리프트',
    );
    expect(
      formatFacilityDisplayName(
        name: '교대역 휠체어리프트 설치 정보',
        type: 'WHEELCHAIR_LIFT',
      ),
      '교대역 휠체어 리프트 설치 정보',
    );

    // 11. 비표준 층 정보 포맷
    expect(
      formatFacilityDisplayName(
        name: 'ELEVATOR 1',
        type: 'ELEVATOR',
        floorFrom: 'M1',
        floorTo: 'M2',
      ),
      '엘리베이터 1호기 (M1 ↔ M2)',
    );

    // 12. 호선명과 역 방면이 붙어 있는 원천 설명
    expect(
      formatFacilityDisplayName(
        name: '강남역 ELEVATOR 7',
        type: 'ELEVATOR',
        description: '(B2)2호선교대방향승강장4-4출입문근처,(B3)환승통로교대방면근처',
      ),
      '2호선 교대 방면 엘리베이터 7호기',
    );

    // 13. 표내는곳·화장실옆·양재시민의숲역이 붙은 원천 설명
    expect(
      formatFacilityDisplayName(
        name: '청계산입구역 ELEVATOR 2',
        type: 'ELEVATOR',
        description: '(B1)표내는곳안쪽화장실옆(B3)판교역방향승강장3-1출입문앞',
      ),
      '판교역 방면 엘리베이터 2호기',
    );
    expect(
      formatFacilityDisplayName(
        name: '청계산입구역 ELEVATOR 3',
        type: 'ELEVATOR',
        description:
            '(B1)표내는곳안쪽양재시민의숲역방향에스컬레이터'
            '(B3)양재시민의숲역방향승강장4-4출입문앞',
      ),
      '양재시민의숲역 방면 엘리베이터 3호기',
    );
  });

  test('normalizeFacilityDescriptionSpacing은 붙은 경계만 띄고 정상 문구는 유지한다', () {
    const cases = {
      '(B1)표내는곳안쪽화장실옆(B3)판교역방향승강장3-1출입문앞':
          '(B1) 표 내는 곳 안쪽 화장실 옆 (B3) 판교역 방향 승강장 3-1 출입문 앞',
      '(B1)표내는곳안쪽양재시민의숲역방향에스컬레이터(B3)양재시민의숲역방향승강장4-4출입문앞':
          '(B1) 표 내는 곳 안쪽 양재시민의숲역 방향 에스컬레이터 (B3) 양재시민의숲역 방향 승강장 4-4 출입문 앞',
      '표내는곳안쪽화장실옆판교역방향': '표 내는 곳 안쪽 화장실 옆 판교역 방향',
      '9, 10번 출구 사이': '9, 10번 출구 사이',
      '한대앞 방면': '한대앞 방면',
      '양재시민의숲역 방향 승강장 4-4 출입문 앞': '양재시민의숲역 방향 승강장 4-4 출입문 앞',
      '대합실 수유실 옆': '대합실 수유실 옆',
      '1번 출구 앞': '1번 출구 앞',
      '2호선 교대 방면 엘리베이터 7호기': '2호선 교대 방면 엘리베이터 7호기',
      '현장 안내와 다르면 시설 제보로 알려 주세요.': '현장 안내와 다르면 시설 제보로 알려 주세요.',
      // 번들 데이터팩(nationwide.sqlite.gz) 실측 잔여 붙음 경계 회귀 사례
      '(2층)-5번출입구에스컬레이터뒤쪽': '(2층) -5번 출입구 에스컬레이터 뒤쪽',
      '(1F)개집표구진입후오이도,인천방향E/S근처': '(1F) 개집표구 진입 후 오이도, 인천 방향 E/S 근처',
      '(1F)1번/2번출입구사이엘리베이터(B1)버스환승센터중앙1번/2번출입구방향':
          '(1F) 1번/2번 출입구 사이 엘리베이터 (B1) 버스환승센터 중앙 1번/2번 출입구 방향',
      '(B1)6번,7번출입구사이(B2)수인분당선정자역방향환승통로표내는곳앞(B3)E/V#5호기옆':
          '(B1) 6번, 7번 출입구 사이 (B2) 수인분당선 정자역 방향 환승통로 표 내는 곳 앞 (B3) E/V #5호기 옆',
      '(B1)상록수역방향승강장지하연결통로(1F)상록수역방향승강장4-2출입문앞':
          '(B1) 상록수역 방향 승강장 지하연결통로 (1F) 상록수역 방향 승강장 4-2 출입문 앞',
      '(B3)7호선학동방향승강장(B4)신분당선신사/신논현방향승강장상선1-2,하선6-3출입문앞':
          '(B3) 7호선 학동 방향 승강장 (B4) 신분당선 신사/신논현 방향 승강장 상선 1-2, 하선 6-3 출입문 앞',
      '(B3)7호선반포방향승강장(B4)신분당선환승표내는곳신사/신논현방향승강장':
          '(B3) 7호선 반포 방향 승강장 (B4) 신분당선 환승 표 내는 곳 신사/신논현 방향 승강장',
      '(1F)7번출입구근처(B1)7번출입구하단부(B3)고객안내센터맞은편':
          '(1F) 7번 출입구 근처 (B1) 7번 출입구 하단부 (B3) 고객안내센터 맞은편',
      '(B1) 표 내는 곳 안쪽 엘리베이터2호기 앞': '(B1) 표 내는 곳 안쪽 엘리베이터 2호기 앞',
      '대합실1층 (1,2,7,8번 출입구쪽),표 내는 곳 외부':
          '대합실 1층 (1, 2, 7, 8번 출입구 쪽), 표 내는 곳 외부',
      '1,2번출구쪽 비상게이트통과후 약4M전방': '1, 2번 출구 쪽 비상게이트 통과 후 약4M 전방',
      'B1대합실 5번출구방향 초입 우측벽면(이디야임대상가 옆)': 'B1 대합실 5번 출구 방향 초입 우측 벽면(이디야임대상가 옆)',
      '지하 1층 1번출입구 나가기전좌측방향': '지하 1층 1번 출입구 나가기 전 좌측 방향',
      '지하1층 대합실(게이트 통과후 오른쪽 구역무실 옆 벽면)': '지하1층 대합실(게이트 통과 후 오른쪽 구역무실 옆 벽면)',
      '(2F)고잔역방향승강장5-4출입문앞(1F)맞이방통로고잔역방향(기존계단철거)':
          '(2F) 고잔역 방향 승강장 5-4 출입문 앞 (1F) 맞이방 통로 고잔역 방향(기존 계단철거)',
      '3,4,5번출구중심': '3, 4, 5번 출구 중심',
      '돌곶이 방면1-1': '돌곶이 방면 1-1',
      // 여는 괄호 뒤 공백 오삽입, 조사 분리 오작동, 중복 쉼표, 잔여 붙음 경계 회귀 사례
      '(중간층)남쪽 맞이방 방향 > (1F)5번 출입구 앞': '(중간층) 남쪽 맞이방 방향 > (1F) 5번 출입구 앞',
      '(대합실 지하1층 역무실 맞은편)': '(대합실 지하1층 역무실 맞은편)',
      '1번출구측(대합실내)': '1번 출구 측(대합실 내)',
      '대합실(화장실 측)': '대합실(화장실 측)',
      '1,2번 출구 사이(중간계단)': '1, 2번 출구 사이(중간 계단)',
      '지하1층 가 대합실( 6,7번출입구 아래)': '지하1층 가 대합실(6, 7번 출입구 아래)',
      '(2층) 대합실 게이트에서 우측방향으로 15m': '(2층) 대합실 게이트에서 우측 방향으로 15m',
      '대합실 지하1층 1번출입구 방향에서우측 코너': '대합실 지하1층 1번 출입구 방향에서 우측 코너',
      '5,,6번 출구 와 7,8번 출구 사이': '5, 6번 출구 와 7, 8번 출구 사이',
      '(1F)1번출입구옆(2F)대합실입구': '(1F) 1번 출입구 옆 (2F) 대합실 입구',
      '(1F)2번출입구근처(B1)대합실출입문앞': '(1F) 2번 출입구 근처 (B1) 대합실 출입문 앞',
      '(1F)6번출입구옆(B1)동빙고방향대합실우측': '(1F) 6번 출입구 옆 (B1) 동빙고 방향 대합실 우측',
      '(1층)안산역방향승강장3-4출입문앞(2층)대합실2번출구방향':
          '(1층) 안산역 방향 승강장 3-4 출입문 앞 (2층) 대합실 2번 출구 방향',
      '(1F)6번출입구(B1)맞이방5번출입구옆,화장실통로입구전기실옆':
          '(1F) 6번 출입구 (B1) 맞이방 5번 출입구 옆, 화장실 통로 입구 전기실 옆',
      '(2F)중앙역방향5-3출입문앞(1F)고객맞이방화장실옆':
          '(2F) 중앙역 방향 5-3 출입문 앞 (1F) 고객 맞이방 화장실 옆',
      '(B1)북쪽맞이방1번출구옆': '(B1) 북쪽 맞이방 1번 출구 옆',
      '(B2)표내는곳내청계산입구방면(상행)우측(B3)정자방면(하행)승강장5-4출입문맞은편':
          '(B2) 표 내는 곳 내 청계산입구 방면(상행) 우측 (B3) 정자 방면(하행) 승강장 5-4 출입문 맞은편',
      '(B3)P/A화장실맞은편(B4)강남방향2-1출입문앞': '(B3) P/A 화장실 맞은편 (B4) 강남 방향 2-1 출입문 앞',
      '1,2번출입구중앙': '1, 2번 출입구 중앙',
      'B2층 화장실입구 오른편': 'B2층 화장실 입구 오른편',
      '14번출구에서 오른쪽으로 역무실벽': '14번 출구에서 오른쪽으로 역무실 벽',
      '대합실 1층 토니모리좌측': '대합실 1층 토니모리 좌측',
      '(1층)1번출구계단하부와자전거거치대사이(2층)자유통로1번출구상단입구':
          '(1층) 1번 출구 계단 하부와 자전거거치대 사이 (2층) 자유통로 1번 출구 상단입구',
      // 내부·역사이동통로·북측환승통로 오분리와 표내는 곳 띄어쓰기 회귀 사례
      '대합실 2층 역무실쪽(1,2번출입구쪽), 표 내는 곳 내부': '대합실 2층 역무실쪽(1, 2번 출입구 쪽), 표 내는 곳 내부',
      '(B2) 표내는곳 내부, 승강장 하선방향': '(B2) 표 내는 곳 내부, 승강장 하선 방향',
      '(B1) 표내는 곳 내 엘리베이터 앞, 3번 출구 방향': '(B1) 표 내는 곳 내 엘리베이터 앞, 3번 출구 방향',
      '(3F)동쪽표내는곳내부하행에스컬레이터앞': '(3F) 동쪽 표 내는 곳 내부 하행 에스컬레이터 앞',
      '(1층)신길온천역방향승강장4-3출입문앞(2층)자유통로하행표내는곳내':
          '(1층) 신길온천역 방향 승강장 4-3 출입문 앞 (2층) 자유통로 하행 표 내는 곳 내',
      '1번 출구 북측환승통로': '1번 출구 북측 환승통로',
      '(2F)북부역사이동통로(1F)구안산선승강장': '(2F) 북부 역사 이동통로 (1F) 구안산선 승강장',
    };
    for (final entry in cases.entries) {
      expect(
        normalizeFacilityDescriptionSpacing(entry.key),
        entry.value,
        reason: entry.key,
      );
    }
  });
}
