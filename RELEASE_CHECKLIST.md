# EasySubway Release Checklist

출시 판정은 push CI 필수 체크 통과, 태그(`vX.Y.Z`) push, 릴리즈 노트 기록으로 남긴다.
자동 검증을 대신하는 게이트 상태 JSON은 두지 않는다. 아래 수동 항목은 릴리즈 담당자가 확인하고 릴리즈 노트에 결과·증거 링크를 적는다.

## 1. 자동 안전장치 확인 (릴리즈 전 필수)

- [ ] 기본 브랜치 push CI 전종이 success다.
- [ ] 데이터팩 발행 체인과 production receipt가 최신 후보·release sequence로 성공했다.
- [ ] `npm run check:contracts`와 계약·경계 검사가 success다.
- [ ] 모바일 AAB 16KB page size 검사와 versionCode 단조 증가 검사가 success다.
- [ ] 홈 위젯(다음 열차) 회귀 게이트(`tools/mobile/run-home-widget-regression-gate.sh`)가 success다.
- [ ] 릴리즈 서명 메타데이터·checksum·THIRD_PARTY_NOTICES가 릴리즈 산출물에 포함됐다.
- [ ] 공개 문구가 `release/product-gates/production-datapack-scope.json`과 `release/product-gates/forbidden-release-claims.json` 검사를 통과했다.
- [ ] 스토어 개인정보·제출 문구 일관성 테스트가 success다.

## 2. 릴리즈 태그와 릴리즈 노트

- [ ] `apps/mobile/pubspec.yaml` versionName·versionCode와 태그가 일치한다.
- [ ] `vX.Y.Z` 태그를 push하고 draft 릴리즈 산출물(AAB, SHA256SUMS, THIRD_PARTY_NOTICES)을 확인한다.
- [ ] 릴리즈 노트에 기준 Git SHA, CI 전종 결과, 데이터팩 release sequence·receipt, 이 체크리스트 완료 여부를 기록한다.
- [ ] draft 릴리즈를 검토 후 공개한다.

## 3. 서버 배포

- [ ] 배포는 Git 릴리즈와 이미지 sha 기록을 기준으로 한다.
- [ ] 배포 대상 image digest와 Git SHA가 릴리즈 기록과 일치한다.
- [ ] readiness·post-deploy smoke·rollback 절차를 확인한다.
- [ ] 전 기능 확인 전 테스트 배포를 하지 않는다.

## 4. Play Console·테스터·스토어 (수동)

Play Console 실물 화면을 기준으로 확인하고, 확인한 항목은 확인 날짜(YYYY-MM-DD)를 릴리즈 노트에 적는다. 확인하지 못한 항목은 미확인으로 기록한다.

- [ ] Play Console 계정 유형·신원 확인·2단계 인증·최소 권한 사용자를 확인했다.
- [ ] Play App Signing 등록, upload key·app signing key SHA-256 fingerprint, upload key 백업을 확인했다.
- [ ] 최신 Play 업로드 versionCode보다 큰 versionCode를 사용하고 실패한 RC versionCode를 재사용하지 않았다.
- [ ] Play Console에서 테스터 12명·14일 연속 opt-in 충족 여부와 production access 신청 상태를 확인하고 확인 날짜를 기록했다.
- [ ] Play Console Data safety 설문·개인정보처리방침 URL·앱 도움말·공개 정책 페이지 일치를 확인하고 확인 날짜를 기록했다.
- [ ] Play Console 메인 스토어 등록정보(listing)·스크린샷 세트·태블릿/대형 화면 이미지·콘텐츠 등급·대상 사용자·광고 포함 여부를 확인하고 확인 날짜를 기록했다.
- [ ] Play Console pre-launch report·Android vitals·스토어 미리보기 화면을 확인하고 확인 날짜를 기록했다.
- [ ] 스토어 문구가 실제 앱 화면과 기능 범위를 넘어 주장하지 않는다.

## 5. 기기·접근성 QA (수동)

- [ ] exact current RC Play-installed 빌드의 installer provenance·서명·manifest identity를 확인했다.
- [ ] 16KB page size 기기에서 앱 시작·데이터팩 설치·역 검색·경로 검색·시설 신고를 확인했다.
- [ ] TalkBack 읽기 순서·큰 글씨(150~200%)·작은 화면·고대비·터치 영역을 확인했다.
- [ ] Journey V3 접근성 안내와 배지가 실기기에서 정상 표시되고 TalkBack·큰 글씨에서 읽히는지 확인했다.
- [ ] route 정확도·접근성 회귀·실시간 제공기관 커버리지·경로 그래프 커버리지·Journey V3 계약 검증(OpenAPI·모바일 클라이언트 드리프트·N-1 호환성)을 최신 출시 후보 기준으로 확인했다.
- [ ] Journey V3 경로 검색은 서버 전용으로 동작하고 오프라인 시 추정 경로로 대체하지 않으며, 오프라인 데이터팩(역 검색·상세·노선도·시간표)에 실시간 payload가 없음을 확인했다.
- [ ] 노선도 성능·메모리·복구와 네트워크 오류·서버 오류·업로드 실패 복구를 확인했다.
- [ ] 오프라인·손상 데이터팩 시 이전 팩 유지와 앱 재시작 복구를 확인했다.

## 6. 보안·운영·복구 리허설 (수동)

- [ ] production-like 환경에서 abuse·penetration rehearsal를 수행하고 critical/high finding 0건 또는 승인된 예외를 기록했다.
- [ ] PostgreSQL 백업·복구 리허설과 시설 신고 사진·데이터팩 원천/매니페스트 복구 점검을 수행했다.
- [ ] 운영 관측성 대시보드·알림 경로·runbook·첫 대응 owner를 확인했다.
- [ ] 고객지원 수신함·데이터 삭제·장애 공지·비상 데이터팩 대응 절차를 점검했다.
- [ ] 배포 rollback·canary 중단·staged rollout 절차와 데이터팩·서버 경로 번들 동시 롤백 런북(`contracts/release/datapack-server-bundle-rollback-runbook.json`)을 확인했다.

## 7. 공개 후 관찰

- [ ] 공개 후 2시간·24시간·7일·30일 관찰 창의 owner와 점검 일정을 정했다.
- [ ] Play 심사 상태·crash/ANR·고객지원 문의·Rollback/데이터 오류 대응 결과를 기록했다.
