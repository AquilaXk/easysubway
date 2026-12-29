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

- 판정: Journey V3 길찾기 환승 도보 시간은 고정값이 아니라 방향별 노선쌍 공식 데이터다. 공식 실측 소요시간(`seoul-metro-transfer-car-door-duration`, 공공데이터포털 15098252)이 있는 방향은 실측 시간을 하한으로 우선하고, 없으면 공식 거리(`seoul-metro-transfer-distance-duration`, 부산 `current-busan-transfer-metrics.json`)를 걸음 속도로 나눠 산출한다. 둘 다 없는 방향은 검증 전용 스캔(`requireVerifiedJourneyDistance=true`)에서 `FLAG_VERIFIED_WITH_MEASUREMENT` 조건을 통과하지 못해 Fail-Closed로 제외된다(`RaptorAccessTransitions.java:622-637`).
- 비해당 경로 및 고정 폴백 상수 구분:
  - `InternalStationRoutePlanner.java:41-85, 181-186, 280, 299`는 단일 역 내부 노드 이동 전용이며 `isInternalMovementEdge`(`L181-186`)에서 `TRANSFER`·`IN_STATION_TRANSFER`·`OUT_OF_STATION_TRANSFER`·`LEGACY_TRANSFER`를 명시 제외한다. `walkingPace`를 받지 않고 `RouteEdge.estimatedSeconds()`를 합산하며 `backend/src/main` 내 실호출자도 없다.
  - `RouteTimetableRaptorPlanner.java:48-50`의 고정 상수(`TRANSFER_DURATION_SECONDS = 360`, `TRANSFER_DISTANCE_METERS = 260`)는 `RaptorAccessTransitions.java:424-428, 579-595`(`addDefaultIfEmpty`)가 동선 근거 없는 방향에 `verificationStatus="MISSING"` 비검증 후보를 채울 때만 쓰이며 검증 전용 스캔에서는 절대 선택되지 않는다.
- 산출 경로: `tools/datapack/lib/nationwide-candidate-transfers.mjs:35`(실측 우선 병합) → `:260`(규칙·경로 행) → `tools/datapack/lib/bundle-edge-provenance.mjs:37` → 서버 번들 `network_edges` → `RouteBundleSqliteAccessibilityLoader.java:37, 68-100, 346-402`(`L369-370` `measuredDurationPrimary`) → `RaptorAccessTransitions.java:355-439, 498-550`(`L548`) → `RouteTimetableRaptorPlanner.java:213-284` → `ProfileWalkTimeCalculator.java:8-22, 70-128` → `JourneyCandidate.java:355-357` → `JourneySearchResponseMapper.java:133-141` → 모바일 `journey_result_view_model.dart:14-42`(요약 카드 `journey_result_widgets.dart:356-361`, 대안 카드 `journey_candidate_cards.dart:161-164, 257-265`, 타임라인 `journey_search_detail_sections.dart:333-355`).
- 공식(`ProfileWalkTimeCalculator.java:70-128`): 실측 하한은 걸음 속도 4,320 m/h(1.2 m/s) 이상이면 실측 초, 느리면 `ceil(실측 × 4320 / 속도)`. 실측 우선 방향은 `max(실측 하한, ceil(거리 × 3600 / 속도))`, 거리만 있는 방향은 `ceil(거리 × 3600 / 속도)`. 무단차(STEP_FREE)는 +60초. 걸음 속도는 SLOW 3,500 / STANDARD 4,500 / FAST 6,000 m/h(`JourneyRequest.java:131-145`). 긴 환승 기준은 360초(`ProfileWalkTimeCalculator.java:15`, `journey_result_view_model.dart:14`).
- 대표 검증값(실측 원문 `current-seoul-measured-transfer-metrics.json` + 거리 원문 `current-transfer-topology-metrics.json`, STANDARD 4,500 m/h): 강남 2→신분당 305초(214m, SLOW 377, 무단차 365), 고속터미널 7→9 533초(314m, SLOW 658, 무단차 593), 3→9 201초(155m, SLOW 249), 3→7 246초(169m, SLOW 304), 서울역 1→4 214초(159m, SLOW 265), 4→1 220초(159m, SLOW 272), 1→공항 956초(309m, SLOW 1,180, 무단차 1,016), 4→공항 921초(224m, SLOW 1,137), 노원 4→7 500초(278m, SLOW 618), 종로3가 1→5 426초(312m, SLOW 526), 교대 2→3 60초(실측 57초·75m 거리 우선, SLOW 78, FAST 57).
- 검증 테스트: [@test: backend/src/test/java/com/easysubway/route/domain/ProfileWalkTimeCalculatorTest.java], [@test: backend/src/test/java/com/easysubway/route/application/service/PlatformBoundaryJourneyTest.java], [@test: backend/src/test/java/com/easysubway/journey/bundle/RouteBundleSqliteAccessibilityLoaderMeasuredTransferTest.java], [@test: backend/src/test/java/com/easysubway/route/application/service/JourneyProfileOracleAccessInputsTest.java], [@test: tools/datapack/build-seoul-measured-transfer-metrics.test.mjs], [@test: apps/mobile/test/features/journey/presentation/result/journey_long_transfer_walk_test.dart].
- 후속·미확인(데이터 부재):
  - fixture 297방향 중 35방향(14역; 서울역 10, 연신내 5, 신설동 4, 수서·논현·신사·청량리·왕십리 각 2, 김포공항·불광·오금·모란·까치산·신내 각 1)은 공식 실측 지표가 없어 거리 기준으로 산출된다.
  - 최신 후보 팩(releaseSequence 252)은 역방향 유도 거리(`DERIVED_RECIPROCAL`) 방향을 UNVERIFIED·경로 행 없음으로 두어(`nationwide-candidate-transfers.mjs:325-327`, `bundle-edge-provenance.mjs:37`) 검증 전용 스캔에서 제외한다(388규칙 중 245 VERIFIED, 143 UNVERIFIED). 강남 신분당→2, 고속터미널 9→3·9→7, 서울역 공항→1·4 등이 해당하므로 다음 번들 전에 방향별 공식 거리 확보 또는 정책 결정이 필요하다.
  - 수도권·부산(12방향) 외 대구·대전·광주 권역의 공식 환승 거리·실측 시간 원천은 레포에 없다.
  - fixture 디코더는 `sourceId` 열이 없어 `measuredDurationPrimary=false`로 읽으므로(`CapitalRealDerivedFixture.java:164-169`) 실측 우선 SQLite→RAPTOR→바이너리 인덱스 E2E 검증은 `RouteBundleSqliteAccessibilityLoaderMeasuredTransferTest.java`와 `PlatformBoundaryJourneyTest.java:214`가 담당한다.
