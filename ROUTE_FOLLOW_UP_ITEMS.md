# Route 후속 항목 목록

릴리즈 필수 확인 항목은 `RELEASE_CHECKLIST.md`로 옮겼다. 이 문서는 기존 route 준비 목록에서 남은 하위 이슈 29건을 한 곳에 남긴 후속 목록이다. 이 목록을 위한 상태 JSON이나 게이트 파일은 두지 않는다.

| 이슈 | 영역 |
| --- | --- |
| #1210 | 계약 게이트 |
| #1230 | 모바일 사용자 문구·접근성 배지 |
| #1392 | 모바일 사용자 문구 |
| #1393 | 계약·테스트 게이트 |
| #1394 | 데이터 접근성 커버리지 |
| #1395 | 계약·테스트 게이트 |
| #1396 | 모바일 사용자 문구 |
| #1397 | 계약·테스트 게이트 |
| #1398 | 모바일 사용자 문구 |
| #1399 | 데이터 접근성 커버리지 |
| #1400 | 데이터 접근성 커버리지 |
| #1401 | 백엔드 경로 계획 |
| #1402 | 백엔드 경로 계획 |
| #1403 | 계약·테스트 게이트 |
| #1404 | 백엔드 경로 계획 |
| #1405 | 백엔드 경로 계획 |
| #1406 | 데이터 접근성 커버리지 |
| #1407 | 계약·테스트 게이트 |
| #1408 | 백엔드 경로 계획 |
| #1409 | 모바일 사용자 문구 |
| #1410 | 모바일 사용자 문구 |
| #1411 | 데이터 접근성 커버리지 |
| #1412 | 백엔드 경로 계획 |
| #1413 | 백엔드 경로 계획 |
| #1415 | 오프라인 데이터팩 |
| #1417 | 계약·테스트 게이트 |
| #1418 | 데이터팩 발행 |
| #1620 | 백엔드 경로 계획 |
| #1621 | 실시간 오버레이 |

## 환승 도보 시간 산출 근거 (2026-12-29)

- 판정: 길찾기 환승 도보 시간은 고정값이 아니라 방향별 노선쌍 데이터다. 공식 실측 소요시간(`seoul-metro-transfer-car-door-duration`)이 있는 방향은 실측 시간을 하한으로 우선하고, 없으면 공식 거리(`seoul-metro-transfer-distance-duration`)를 걸음 속도로 나눠 산출한다. 둘 다 없는 방향은 검증 전용 스캔에서 전환 후보가 아니다.
- 경로: `tools/datapack/lib/nationwide-candidate-transfers.mjs:35`(실측 우선 병합) → `:260`(규칙·경로 행) → 서버 번들 `network_edges` → `RouteBundleSqliteAccessibilityLoader.java:346-400`(L369-370 `measuredDurationPrimary`) → `RaptorAccessTransitions.java:354-440`·`:497-549` → `RouteTimetableRaptorPlanner.java:213-233` → `ProfileWalkTimeCalculator.java:100-128` → `JourneyCandidate.java:355` → `JourneySearchResponseMapper.java:133-137` → 모바일 `journey_result_view_model.dart:14-41`.
- 공식(`ProfileWalkTimeCalculator.java:70-128`): 실측 하한은 걸음 속도 4,320 m/h 이상이면 실측 초, 느리면 `ceil(실측 × 4320 / 속도)`. 실측 우선 방향은 `max(실측 하한, ceil(거리 × 3600 / 속도))`, 거리만 있는 방향은 `ceil(거리 × 3600 / 속도)`. 무단차는 +60초. 걸음 속도는 SLOW 3,500 / STANDARD 4,500 / FAST 6,000 m/h(`JourneyRequest.java:131-145`). 긴 환승 기준은 360초(`ProfileWalkTimeCalculator.java:15`, `journey_result_view_model.dart:14`).
- 대표 검증값(릴리스 125 fixture와 실측 지표 원문에서 계산, STANDARD 4,500 m/h): 강남 2↔신분당 305초(214m, SLOW 377, 무단차 365), 고속터미널 7↔9 533초(314m, SLOW 658), 3↔9 201초(155m), 3↔7 246초(169m), 서울역 1→4 214초(159m), 4→1 220초, 1→공항 956초(309m), 4→공항 921초(224m).
- 후속: fixture 297방향 중 35방향(14역; 서울역 10, 연신내 5, 신설동 4, 수서·논현·신사·청량리·왕십리 각 2, 김포공항·불광·오금·모란·까치산·신내 각 1)은 실측 지표가 없어 거리 기준으로 산출된다. 최신 후보 팩(releaseSequence 252)은 역방향 유도 거리(`DERIVED_RECIPROCAL`) 방향을 UNVERIFIED·경로 행 없음으로 두어(`nationwide-candidate-transfers.mjs:325-327`, `bundle-edge-provenance.mjs:37`) 검증 전용 스캔에서 제외한다(388규칙 중 245 VERIFIED, 143 UNVERIFIED). 강남 신분당→2, 고속터미널 9→3·9→7, 서울역 공항→1·4 등이 해당하므로 다음 번들 전에 방향별 공식 거리 확보 또는 정책 결정이 필요하다. fixture 디코더는 `sourceId` 열이 없어 `measuredDurationPrimary=false`로 읽으므로(`CapitalRealDerivedFixture.java:164-168`) 실측 우선 검증은 `PlatformBoundaryJourneyTest.java:215`와 `ProfileWalkTimeCalculatorTest.java:98-130`이 담당한다.
