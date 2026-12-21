import assert from "node:assert/strict";
import { mkdtemp, mkdir, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";

import {
  buildPrivacyConsistencyEvidence,
  stripHtmlComments,
} from "./build-privacy-consistency-evidence.mjs";

test("stripHtmlComments는 중첩·분할된 HTML 주석과 닫히지 않은 주석 꼬리까지 반복 제거해 <!-- 잔재를 남기지 않는다", () => {
  assert.equal(
    stripHtmlComments("공개 문구 <!-- 내부 메모 --> 끝"),
    "공개 문구  끝",
  );
  assert.equal(
    stripHtmlComments("앞 <!<!-- inner -->-- 숨겨진 문구 --> 뒤"),
    "앞  뒤",
  );
  assert.equal(
    stripHtmlComments("앞 <!<!--- a --->-<!-- b -->- 숨겨진 문구 --> 뒤"),
    "앞  뒤",
  );
  assert.equal(
    stripHtmlComments("앞 <!<!-- inner -->-- 닫히지 않은 주석 꼬리"),
    "앞 ",
  );
});

test("buildPrivacyConsistencyEvidence는 중첩 HTML 주석 안에만 남은 anchor를 렌더링된 본문으로 오인하지 않는다", async () => {
  const repoRoot = await mkdtemp(path.join(tmpdir(), "easysubway-privacy-nested-comment-"));
  await mkdir(path.join(repoRoot, "apps/mobile/release"), { recursive: true });
  await mkdir(path.join(repoRoot, "backend/src/main/resources/templates/legal"), { recursive: true });

  const inventory = {
    googlePlayDataSafetyRequiredFields: ["collected"],
    routeV2GatewayRateLimit: {
      keys: [{ persistedToDatabase: false, includedInAccessLog: false }],
    },
    embeddedMapPreview: {
      provider: "kakao-map",
      loadTrigger: "station_exit_section_visible",
      currentLocationShared: false,
      serverStored: false,
      tracking: false,
      googlePlayLocationClassification: { included: false },
    },
    dataTypes: [
      {
        id: "route_v2_gateway_abuse_rate_limit_state",
        googlePlayDataSafety: {
          dataType: "app_activity",
          collected: false,
          required: false,
          optional: false,
          deletionSupported: false,
          processedEphemerally: false,
        },
      },
      {
        id: "route_v2_itx_integrity",
        backendStoredFields: ["tokenSha256", "nonceSha256"],
        backendNeverPersistedOrLogged: [
          "rawIntegrityToken",
          "rawClientNonce",
          "integrityPayloadOrVerdict",
        ],
        googlePlayProcessing: { sharedOnward: false },
        googleProcessingMayBeLinkedToSignedInAccountOrDevice: true,
        googlePlayDataSafety: {
          dataType: "device_id",
          collected: false,
          required: false,
          optional: false,
          deletionSupported: false,
        },
      },
      {
        id: "precise_location",
        userInitiatedSharingException: {
          applies: true,
          consoleThirdPartySharingDeclared: false,
        },
        googlePlayDataSafety: {
          dataType: "precise_location",
          collected: false,
          required: false,
          optional: false,
          deletionSupported: false,
        },
      },
    ],
  };

  const playForm = {
    dataSafetyDeclarations: {
      answerMatrix: [],
    },
  };

  // "접속 IP 주소(이진 표현)"가 중첩 주석(<!<!-- inner -->-- ... -->) 내부에만 존재할 때
  // 단일 패스 치환은 바깥 주석을 남겨 anchor가 본문에 존재하는 것처럼 통과시키는 결함이 있었다.
  const policyHtml = [
    "<p>접속 IP 주소를 메모리에서 요청 횟수 계산용 키로만 처리 이 키 값은 DB나 접속 로그에 저장하지 않습니다</p>",
    "<!<!-- inner -->-- 접속 IP 주소(이진 표현) -->",
    "<p>서비스 서버는 Google이 발급한 무결성 확인 결과 원본, 임의 값 원본, 세션 인증값 원본을 저장하지 않습니다 임의 값의 해시와 사용 시각·만료 시각을 논리적으로 2분 동안 저장합니다 만료된 행은 이후 새 세션을 발급할 때 함께 물리 삭제하며 별도 고정 주기 삭제는 쓰지 않습니다</p>",
    "<p>출구 정보가 표시되면 카카오맵 미리보기를 자동으로 불러오며 공개 역·출구 좌표와 지도 화면 범위를 카카오에 전달하지만 현재 위치는 사용하지 않습니다 출구 도보 길안내를 명시적으로 누르면 쉬운 지하철 서버에 저장하지 않습니다</p>",
    "<p>Google의 검증 응답 내용을 DB에 저장하거나 로그에 남기지 않으며 Google Play Integrity</p>",
  ].join("\n");

  await writeFile(
    path.join(repoRoot, "apps/mobile/release/store-privacy-inventory.json"),
    `${JSON.stringify(inventory, null, 2)}\n`,
  );
  await writeFile(
    path.join(repoRoot, "apps/mobile/release/play-store-submission-content.json"),
    `${JSON.stringify(playForm, null, 2)}\n`,
  );
  await writeFile(
    path.join(repoRoot, "backend/src/main/resources/templates/legal/privacy.html"),
    policyHtml,
  );

  const evidence = buildPrivacyConsistencyEvidence({
    candidate: {
      phase: "CANDIDATE",
      issue: 2056,
      releaseCandidateIdentity: {
        gitSha: "a".repeat(40),
        appVersionName: "1.0.4",
        versionCode: "10005",
      },
    },
    repoRoot,
    generatedAt: "2026-10-14T00:00:00.000Z",
  });

  const gatewayBoundary = evidence.policyBoundaryConsistency.boundaries.find(
    (item) => item.id === "gateway_shared_memory_non_persistence",
  );
  assert.ok(gatewayBoundary);
  assert.deepEqual(gatewayBoundary.missingAnchors, ["접속 IP 주소(이진 표현)"]);
  assert.equal(gatewayBoundary.consistent, false);
  assert.equal(evidence.policyBoundaryConsistency.consistent, false);
  assert.equal(evidence.status, "BLOCKED_PRIVACY_CONSISTENCY");
});

test("buildPrivacyConsistencyEvidence는 additionalGooglePlayDataSafety와 미수집 항목을 정확히 판정하고 실제 모순은 차단한다", () => {
  const evidence = buildPrivacyConsistencyEvidence({
    candidate: {
      phase: "CANDIDATE",
      issue: 2056,
      releaseCandidateIdentity: {
        gitSha: "b".repeat(40),
        appVersionName: "1.0.7",
        versionCode: "10007",
      },
    },
    repoRoot: process.cwd(),
    generatedAt: "2026-12-21T00:00:00.000Z",
  });

  // 1) 현행 privacy.html과 4개 정책 경계는 모두 일치해야 한다.
  assert.equal(evidence.policyBoundaryConsistency.consistent, true);
  assert.equal(evidence.checks.inventoryPolicyConsistent, "SATISFIED");

  // 2) Crashlytics additionalGooglePlayDataSafety와 미수집 Location 항목은 거짓 양성 모순이 없어야 한다.
  const contradictions = evidence.answerMatrixConsistency.contradictions;
  assert.equal(
    contradictions.some((item) => item.dataType === "Location"),
    false,
    "uncollected Location items must not produce aggregate flag contradictions",
  );
  assert.equal(
    contradictions.some((item) => item.code === "inventory_data_type_mismatch"),
    false,
    "additionalGooglePlayDataSafety entries must resolve without dataType mismatch",
  );

  // 3) Personal info는 Journey V3 mobility_profile 수집 선언으로 일치하고, 폼에
  // 아직 연결되지 않은 실제 수집 항목(게이트웨이 rate limit·Journey V3 세션 무결성)은
  // fail-closed로 차단 유지되어야 한다.
  assert.equal(
    contradictions.some((item) => item.dataType === "Personal info"),
    false,
  );
  assert.equal(
    contradictions.some(
      (item) =>
        item.code === "uncovered_collected_data"
        && item.detail === "route_v2_gateway_abuse_rate_limit_state",
    ),
    true,
  );
  assert.equal(
    contradictions.some(
      (item) =>
        item.code === "uncovered_collected_data"
        && item.detail === "route_v2_itx_integrity",
    ),
    true,
  );
  assert.equal(evidence.checks.inventoryFormConsistent, "FAILED");
  assert.equal(evidence.status, "BLOCKED_PRIVACY_CONSISTENCY");
});

test("buildPrivacyConsistencyEvidence는 미수집 인벤토리와 수집 true 폼 집계의 불일치를 계속 차단한다", async () => {
  const repoRoot = await mkdtemp(path.join(tmpdir(), "easysubway-privacy-flag-mismatch-"));
  await mkdir(path.join(repoRoot, "apps/mobile/release"), { recursive: true });
  await mkdir(path.join(repoRoot, "backend/src/main/resources/templates/legal"), { recursive: true });

  const requiredFields = [
    "collected",
    "collectionType",
    "optional",
    "required",
    "purpose",
    "linkedToUser",
    "encryptedInTransit",
    "deletionSupported",
  ];
  const inventory = {
    googlePlayDataSafetyRequiredFields: requiredFields,
    dataTypes: [
      {
        id: "mobility_profile",
        googlePlayDataSafety: {
          dataType: "Personal info",
          collected: false,
          collectionType: "user-triggered",
          purpose: "App functionality",
          linkedToUser: false,
          encryptedInTransit: true,
          optional: false,
          required: false,
          deletionSupported: true,
        },
      },
    ],
  };
  const playForm = {
    dataSafetyDeclarations: {
      answerMatrix: [
        {
          dataType: "Personal info",
          inventoryDataIds: ["mobility_profile"],
          containsCollectedData: true,
          containsRequiredData: false,
          containsOptionalData: true,
          containsDeletionUnsupportedData: false,
          requiredConsoleFields: requiredFields,
          evidenceSummaryFields: [],
        },
      ],
    },
  };
  const policyHtml = await readFile(
    "backend/src/main/resources/templates/legal/privacy.html",
    "utf8",
  );

  await writeFile(
    path.join(repoRoot, "apps/mobile/release/store-privacy-inventory.json"),
    `${JSON.stringify(inventory, null, 2)}\n`,
  );
  await writeFile(
    path.join(repoRoot, "apps/mobile/release/play-store-submission-content.json"),
    `${JSON.stringify(playForm, null, 2)}\n`,
  );
  await writeFile(
    path.join(repoRoot, "backend/src/main/resources/templates/legal/privacy.html"),
    policyHtml,
  );

  const evidence = buildPrivacyConsistencyEvidence({
    candidate: {
      phase: "CANDIDATE",
      issue: 2056,
      releaseCandidateIdentity: {
        gitSha: "c".repeat(40),
        appVersionName: "1.0.7",
        versionCode: "10007",
      },
    },
    repoRoot,
    generatedAt: "2026-12-21T00:00:00.000Z",
  });

  const contradictions = evidence.answerMatrixConsistency.contradictions;
  // 미수집 항목은 집계 플래그 계산에서 빠지므로 collected=true·optional=true 폼 선언은
  // 수집 데이터 없음(false)과 모순이다. 이 모순을 통과시키지 않는다.
  assert.equal(
    contradictions.some(
      (item) => item.dataType === "Personal info" && item.code === "collected_flag_mismatch",
    ),
    true,
  );
  assert.equal(
    contradictions.some(
      (item) => item.dataType === "Personal info" && item.code === "optional_flag_mismatch",
    ),
    true,
  );
  assert.equal(evidence.checks.inventoryFormConsistent, "FAILED");
  assert.equal(evidence.status, "BLOCKED_PRIVACY_CONSISTENCY");
});
