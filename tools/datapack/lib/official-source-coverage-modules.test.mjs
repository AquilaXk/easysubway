import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

import { sha256 } from "../../lib/hash.mjs";
import {
  CANDIDATE_INPUT_FETCH_POLICY,
  createCandidateInputReader,
  parseCandidateInputManifest,
} from "./candidate-input-bundle.mjs";
import {
  candidatePinnedJson,
  candidatePinnedReader,
  candidatePinnedWorkspace,
} from "../test-fixtures/candidate-pinned-inputs.mjs";
import * as importOfficialSources from "../import-official-sources.mjs";
import {
  computeCoverageGoldenHash,
  isAllowedBotGoldenUpdate,
  refreshCoverageGolden,
} from "../refresh-coverage-golden.mjs";
import * as reportCoverageGaps from "../report-coverage-gaps.mjs";
import {
  coverageKey as ingestCoverageKey,
  parseArgs as parseIngestArgs,
  productionEvidenceHash,
  productionPercentageInteger,
  requiredStringArray as requiredIngestStringArray,
  sourceSupportsDomain,
} from "./official-source-ingest-common.mjs";
import {
  inventorySourceMap,
  latestEvidenceObservedDates,
  packSourceInventoryEntry,
  validateHeader,
  validateInventoryHeader,
} from "./official-source-ingest-coverage.mjs";
import {
  facilityStrictRouteEligibility,
  stationFacilityEvidenceRows,
  validateProductionScheduleProvenance,
  validateTransitStopTimesFollowLineSequence,
} from "./official-source-ingest-rows.mjs";
import {
  admittedSeoulRouteMapCoverageFields,
  inventoryCoverageFields,
  inventoryCoverageScope,
  isInventoryCoverageSource,
  matchesInventoryLineOperatorScope,
  parseArgs as parseCoverageArgs,
  provenanceFieldIndex,
} from "./coverage-gap-contracts.mjs";
import { validatePublicApiQuery, validateUnsupportedResolution } from "./coverage-gap-resolutions.mjs";
import {
  buildTierSummary,
  coveredField,
  isCandidatePreparationScope,
  resolveReleaseScope,
} from "./coverage-gap-evaluation.mjs";

const root = path.resolve(import.meta.dirname, "../../..");

const SPLIT_MODULE_PATHS = [
  "tools/datapack/import-official-sources.mjs",
  "tools/datapack/report-coverage-gaps.mjs",
  "tools/datapack/lib/official-source-ingest-common.mjs",
  "tools/datapack/lib/official-source-ingest-coverage.mjs",
  "tools/datapack/lib/official-source-ingest-rows.mjs",
  "tools/datapack/lib/coverage-gap-contracts.mjs",
  "tools/datapack/lib/coverage-gap-resolutions.mjs",
  "tools/datapack/lib/coverage-gap-evaluation.mjs",
];

test("분할된 데이터팩 인입·커버리지 스크립트와 공용 헬퍼는 모두 1,200행 미만이며 공개 export 정본을 유지한다", async () => {
  for (const relativePath of SPLIT_MODULE_PATHS) {
    const content = await readFile(path.join(root, relativePath), "utf8");
    const lines = content.split("\n").length;
    assert.ok(lines < 1200, `${relativePath} must be under 1,200 lines (got ${lines})`);
  }

  assert.equal(importOfficialSources.latestEvidenceObservedDates, latestEvidenceObservedDates);
  assert.equal(importOfficialSources.packSourceInventoryEntry, packSourceInventoryEntry);
  assert.equal(importOfficialSources.validateProductionScheduleProvenance, validateProductionScheduleProvenance);
  assert.equal(typeof importOfficialSources.buildFixture, "function");

  assert.equal(reportCoverageGaps.isCandidatePreparationScope, isCandidatePreparationScope);
  assert.equal(reportCoverageGaps.admittedSeoulRouteMapCoverageFields, admittedSeoulRouteMapCoverageFields);
  assert.equal(reportCoverageGaps.isInventoryCoverageSource, isInventoryCoverageSource);
  assert.equal(reportCoverageGaps.inventoryCoverageScope, inventoryCoverageScope);
  assert.equal(reportCoverageGaps.matchesInventoryLineOperatorScope, matchesInventoryLineOperatorScope);
  assert.equal(reportCoverageGaps.inventoryCoverageFields, inventoryCoverageFields);
});

test("official-source-ingest-common: 중복 CLI 인자와 placeholder·비정상 증거 해시를 거부한다", () => {
  assert.deepEqual(
    parseIngestArgs(["--inventory", "inv.json", "--input", "in.json", "--output", "out.json"]),
    { inventory: "inv.json", input: "in.json", output: "out.json" },
  );
  assert.throws(
    () => parseIngestArgs(["--inventory", "a.json", "--inventory", "b.json"]),
    /duplicate argument: --inventory/,
  );
  assert.throws(() => parseIngestArgs(["--inventory"]), /invalid argument/);
  assert.throws(() => requiredIngestStringArray([], "sourceIds"), /sourceIds must be a non-empty array/);

  assert.equal(productionPercentageInteger(0, true, "confidence"), 0);
  assert.equal(productionPercentageInteger(100, true, "confidence"), 100);
  assert.throws(() => productionPercentageInteger(101, true, "confidence"), /between 0 and 100/);

  assert.throws(() => productionEvidenceHash("A".repeat(64), true, "row-1", "hash"), /lowercase sha256/);
  assert.throws(() => productionEvidenceHash("a".repeat(64), true, "row-1", "hash"), /placeholder evidence/);
  assert.equal(ingestCoverageKey("capital", "seoul-metro", "accessibility_facilities"), "capital:seoul-metro:accessibility_facilities");
  assert.equal(sourceSupportsDomain({ coverageScope: { sourceDomains: ["facilities"] } }, "facilities"), true);
  assert.equal(sourceSupportsDomain(null, "facilities"), false);
});

test("official-source-ingest-coverage: 관측일 상한 clamp 및 인벤토리 재배포·헤더 검증을 수행한다", () => {
  const observed = latestEvidenceObservedDates([
    { sourceId: "s1", retrievedAt: "2026-07-10T01:02:03.000Z" },
    { sourceId: "s1", retrievedAt: "2026-07-12T00:00:00.000Z" },
    { sourceId: "s2", retrievedAt: "invalid-date" },
  ]);
  assert.equal(observed.get("s1"), "2026-07-12");
  assert.equal(observed.has("s2"), false);

  const entry = packSourceInventoryEntry(
    {
      id: "kric-station-convenience-standard",
      owner: "국가철도공단",
      datasetUrl: "https://data.kric.go.kr/example",
      license: { name: "공공누리 1유형", redistributionAllowed: true },
      updateFrequency: "daily",
      observedDataUpdatedAt: "2026-08-01",
      fieldsProvided: ["dtlLoc"],
      coverageScope: {
        regionIds: ["capital", "busan"],
        operatorIds: ["seoul-metro", "busan-transportation"],
        sourceDomains: ["accessibility_facilities"],
      },
    },
    "2026-07-20",
    { includedRegionIds: ["capital"] },
  );
  assert.equal(entry.updatedAt, "2026-07-20T00:00:00.000Z");
  assert.deepEqual(entry.coverageScope.regionIds, ["capital"]);

  assert.throws(() => validateHeader({ schemaVersion: 2 }), /schemaVersion must be 1/);
  assert.throws(() => validateInventoryHeader({ schemaVersion: 1, region: "busan" }, "capital"), /must match input.region/);
  assert.throws(
    () =>
      inventorySourceMap({
        sources: [{ id: "s1", requiredForProductionPack: true, license: { redistributionAllowed: false }, observedDataUpdatedAt: "2026-08-01" }],
      }),
    /redistributionAllowed must be true/,
  );
});

test("official-source-ingest-rows: 인덱싱된 facility evidence 순서와 순환선 boundary wrap을 결정적으로 검증한다", () => {
  const stationRows = [
    { mapping: { stationId: "st-2", lineId: "line-b" } },
    { mapping: { stationId: "st-1", lineId: "line-a" } },
    { mapping: { stationId: "st-1", lineId: "line-c" } },
  ];
  const facilities = [
    {
      id: "fac-2",
      stationId: "st-1",
      lineId: "line-c",
      type: "ELEVATOR",
      sourceId: "src-1",
      sourceSnapshotId: "snap-1",
      providerRecordHash: "01".repeat(32),
      evidenceHash: "02".repeat(32),
      provenanceKind: "OFFICIAL_SOURCE",
      installationStatus: "INSTALLED",
      operationalStatus: "AVAILABLE",
      statusMeaning: "REALTIME_OPERATION",
      confidence: 100,
      verifiedAt: "2026-08-01T00:00:00.000Z",
      retrievedAt: "2026-08-01T00:00:00.000Z",
    },
    {
      id: "fac-1",
      stationId: "st-1",
      lineId: "line-a",
      type: "ELEVATOR",
      sourceId: "src-1",
      sourceSnapshotId: "snap-1",
      providerRecordHash: "03".repeat(32),
      evidenceHash: "04".repeat(32),
      provenanceKind: "OFFICIAL_SOURCE",
      installationStatus: "INSTALLED",
      operationalStatus: "UNDER_MAINTENANCE",
      statusMeaning: "OPERATOR_CONFIRMED",
      confidence: 100,
      verifiedAt: "2026-08-01T00:00:00.000Z",
      retrievedAt: "2026-08-01T00:00:00.000Z",
    },
  ];
  const evidence = stationFacilityEvidenceRows(
    { supportedV1Scope: { includedStationIds: ["st-2", "st-1"], requiredFacilityTypes: ["ELEVATOR"] } },
    stationRows,
    facilities,
    true,
  );
  assert.deepEqual(
    evidence.map((row) => [row.stationId, row.lineId, row.strictRouteEligible, row.strictRouteEligibleReason]),
    [
      ["st-1", "line-a", false, "OPERATION_STATUS_NOT_AVAILABLE"],
      ["st-1", "line-c", true, "FACILITY_OPERATION_VERIFIED"],
    ],
  );
  assert.deepEqual(
    facilityStrictRouteEligibility({ operationalStatus: "", statusMeaning: "REALTIME_OPERATION" }),
    { eligible: false, reason: "OPERATION_STATUS_UNKNOWN" },
  );

  const circleLines = [{ id: "seoul-2", lineSequenceWrapAllowed: true }];
  const circleStations = [1, 2, 3, 4].map((seq) => ({ stationId: `s-${seq}`, lineId: "seoul-2", lineSequence: seq }));
  validateTransitStopTimesFollowLineSequence(
    [
      { tripId: "loop-1", stationId: "s-3", lineId: "seoul-2", stopSequence: 1 },
      { tripId: "loop-1", stationId: "s-4", lineId: "seoul-2", stopSequence: 2 },
      { tripId: "loop-1", stationId: "s-1", lineId: "seoul-2", stopSequence: 3 },
      { tripId: "loop-1", stationId: "s-2", lineId: "seoul-2", stopSequence: 4 },
    ],
    circleStations,
    circleLines,
  );
  assert.throws(
    () =>
      validateTransitStopTimesFollowLineSequence(
        [
          { tripId: "bad-1", stationId: "s-1", lineId: "seoul-2", stopSequence: 1 },
          { tripId: "bad-1", stationId: "s-3", lineId: "seoul-2", stopSequence: 2 },
          { tripId: "bad-1", stationId: "s-2", lineId: "seoul-2", stopSequence: 3 },
        ],
        circleStations,
        circleLines,
      ),
    /must follow station lineSequence order/,
  );
});

test("coverage-gap 헬퍼 모듈은 CLI·API query 보안·scope·해시 정합을 Fail-Closed로 검증한다", () => {
  assert.deepEqual(
    parseCoverageArgs(["--targets", "t.json", "--release-scope", "s.json", "--allow-gaps"]),
    { targets: "t.json", releaseScope: "s.json", allowGaps: true },
  );
  assert.throws(
    () => parseCoverageArgs(["--targets"]),
    /missing value for --targets/,
  );

  assert.throws(
    () =>
      validatePublicApiQuery(
        {
          providerId: "p1",
          endpoint: "https://untrusted.example.com/api",
          operation: "op",
          query: { a: "1" },
          httpStatus: 200,
          providerResultCode: "00",
          schemaStatus: "EXPECTED",
          matchCount: 0,
          responseSha256: "a".repeat(64),
        },
        "q",
      ),
    /origin is not allowed/,
  );
  assert.throws(
    () =>
      validatePublicApiQuery(
        {
          providerId: "p1",
          endpoint: "https://apis.data.go.kr/path?serviceKey=leak",
          operation: "op",
          query: { a: "1" },
          httpStatus: 200,
          providerResultCode: "00",
          schemaStatus: "EXPECTED",
          matchCount: 0,
          responseSha256: "a".repeat(64),
        },
        "q",
      ),
    /must not contain credentials/,
  );

  const queries = [
    {
      providerId: "kric",
      endpoint: "https://openapi.kric.go.kr/openapi/convenientInfo",
      operation: "stationCnvFacl",
      query: { lineCd: "1" },
      httpStatus: 200,
      providerResultCode: "00",
      schemaStatus: "EXPECTED",
      matchCount: 0,
      responseSha256: "b".repeat(64),
    },
  ];
  const resolution = {
    reasonCode: "PUBLIC_API_NO_DATA",
    userMessageKo: "공식 미지원",
    fallback: "PLANNED",
    checkedAt: "2026-07-01T00:00:00.000Z",
    reviewedAt: "2026-07-01T00:00:00.000Z",
    reviewerRole: "owner",
    nextReviewAt: "2026-08-01T00:00:00.000Z",
    requiredProviderIds: ["kric"],
    publicApiQueries: queries,
    evidenceHash: sha256(JSON.stringify(queries)),
  };
  assert.deepEqual(validateUnsupportedResolution(resolution, "r", new Date("2026-07-31T23:59:59.999Z")), {
    expired: false,
  });
  assert.deepEqual(validateUnsupportedResolution(resolution, "r", new Date("2026-08-01T00:00:00.000Z")), {
    expired: true,
  });

  assert.throws(
    () => provenanceFieldIndex({ schemaVersion: 1, artifactKind: "datapack-field-provenance", manifestSha256: "0".repeat(64), packs: [] }, { sha256: "1".repeat(64) }, []),
    /manifestSha256 does not match/,
  );
  assert.deepEqual(
    resolveReleaseScope({
      verifiedAccessibilityScope: {
        id: "scope-1",
        regionIds: ["capital"],
        includedOperatorIds: ["seoul-metro"],
        includedLineIds: ["seoul-4"],
      },
    }).scopeId,
    "scope-1",
  );
  const sources = [
    {
      id: "src-a",
      regionIds: ["capital"],
      operatorIds: ["seoul-metro"],
      lineIds: ["seoul-4"],
      sourceDomains: ["accessibility_facilities"],
      coverageFields: ["elevator"],
    },
  ];
  assert.deepEqual(
    coveredField(sources, null, "capital", "seoul-metro", "seoul-4", "accessibility_facilities", "elevator", {
      strictLineScope: true,
      requireProvenance: false,
    }),
    { field: "elevator", status: "covered", sourceIds: ["src-a"] },
  );
  const tierSummary = buildTierSummary(
    {
      activeLineScopes: [{ regionId: "capital", operatorId: "seoul-metro", lineId: "seoul-4" }],
      plannedLineScopes: [],
    },
    [{ releaseTier: "LAUNCH_REQUIRED", status: "SUPPORTED" }, { releaseTier: "ENHANCEMENT", status: "MISSING" }],
  );
  assert.equal(tierSummary.coverageComplete, true);
  assert.equal(tierSummary.enhancement.missingCount, 1);
});

test("리팩터링 후 import-official-sources 출력 바이트가 분할 전 정본 SHA-256과 일치한다", async () => {
  const [inventory, capitalPilotInput] = await Promise.all([
    // 두 fixture 입력은 같은 트리 상태에서 읽어야 한다. 인벤토리만 고정
    // 바이트로 읽으면 서울 갱신 커밋에서 고정 인벤토리와 트리 입력이 섞여
    // 어느 정본과도 맞지 않는 해시(de087f4c…)가 나온다(c95b502 Data CI).
    readFile(path.join(root, "tools/datapack/source-inventory.json"), "utf8").then(JSON.parse),
    readFile(path.join(root, "tools/datapack/inputs/capital-pilot-production-source-input.json"), "utf8").then(JSON.parse),
  ]);
  // 정본 해시는 코드가 아니라 골든 파일에 둔다. 스냅샷 갱신으로 출력이
  // 바뀌면 UPDATE_GOLDEN=1로만 다시 쓰고, 그 diff를 같은 커밋에 넣는다.
  // CI에서는 켜지 않는다(CI=true면 거부한다). 갱신 봇 워크플로 문맥과
  // 명시적 허용 신호가 모두 있을 때만 예외로 허용한다.
  const goldenPath = path.join(root, "tools/datapack/testdata/official-source-coverage.sha256");
  const actualHash = computeCoverageGoldenHash(inventory, capitalPilotInput);
  if (process.env.UPDATE_GOLDEN === "1") {
    if (process.env.CI === "true" && !isAllowedBotGoldenUpdate(process.env)) {
      throw new Error("UPDATE_GOLDEN must not run in CI");
    }
    await writeFile(goldenPath, `${actualHash}\n`);
  }
  assert.equal(actualHash, (await readFile(goldenPath, "utf8")).trim());
});

test("리팩터링 후 report-coverage-gaps 출력 바이트가 고정 후보 입력 정본 해시와 일치한다", async () => {
  const readPinned = await candidatePinnedReader({ root });
  const targets = await candidatePinnedJson(readPinned, "tools/datapack/nationwide-coverage-targets.json");
  assert.equal(targets.schemaVersion, 2);

  const scratch = await mkdtemp(path.join(tmpdir(), "coverage-modules-parity-"));
  const workspace = await candidatePinnedWorkspace({ root });
  try {
    const reportPath = path.join(scratch, "coverage-report.json");
    await execFileAsync(
      process.execPath,
      [
        "tools/datapack/report-coverage-gaps.mjs",
        "--targets",
        "tools/datapack/nationwide-coverage-targets.json",
        "--inventory",
        "tools/datapack/source-inventory.json",
        "--resolutions",
        "tools/datapack/release/nationwide-public-api-coverage-resolutions-20260725.json",
        "--resolution-plan",
        "tools/datapack/release/nationwide-public-api-coverage-search-plan-20260725.json",
        "--now",
        "2026-07-26T00:00:00.000Z",
        "--allow-gaps",
        "--output",
        reportPath,
      ],
      { cwd: workspace.root },
    );
    const reportBytes = await readFile(reportPath);
    assert.equal(
      sha256(reportBytes),
      "c6074f7dba5f4dd7912b733baa80c9f342a8adc887e3a21d4bf212789a29c7c5",
    );
  } finally {
    await workspace.cleanup();
    await rm(scratch, { recursive: true, force: true });
  }
});

test("refresh-coverage-golden은 고정 후보 입력이 stale이고 candidate-inputs가 403이어도 외부 fetch 없이 골든을 갱신·검증한다", async () => {
  const scratch = await mkdtemp(path.join(tmpdir(), "coverage-golden-separation-"));
  const emptyCacheDir = path.join(scratch, "empty-cache");
  try {
    const [inventory, capitalPilotInput, manifestBytes] = await Promise.all([
      readFile(path.join(root, "tools/datapack/source-inventory.json"), "utf8").then(JSON.parse),
      readFile(path.join(root, "tools/datapack/inputs/capital-pilot-production-source-input.json"), "utf8").then(JSON.parse),
      readFile(path.join(root, "tools/datapack/release/nationwide-candidate-input-manifest.json")),
    ]);
    const manifest = parseCandidateInputManifest(manifestBytes);
    const mutatedInventory = structuredClone(inventory);
    const molit = mutatedInventory.sources.find((source) => source.id === "molit-urban-rail-full-route");
    assert.ok(molit, "molit-urban-rail-full-route source must exist");
    molit.observedDataUpdatedAt = molit.observedDataUpdatedAt === "2026-12-25" ? "2026-12-26" : "2026-12-25";

    await mkdir(path.join(scratch, "tools/datapack/inputs"), { recursive: true });
    await mkdir(path.join(scratch, "tools/datapack/testdata"), { recursive: true });
    await mkdir(path.join(scratch, "tools/datapack/release"), { recursive: true });
    await mkdir(emptyCacheDir, { recursive: true });
    await writeFile(
      path.join(scratch, "tools/datapack/source-inventory.json"),
      `${JSON.stringify(mutatedInventory, null, 2)}\n`,
    );
    await writeFile(
      path.join(scratch, "tools/datapack/inputs/capital-pilot-production-source-input.json"),
      `${JSON.stringify(capitalPilotInput, null, 2)}\n`,
    );
    await writeFile(
      path.join(scratch, "tools/datapack/testdata/official-source-coverage.sha256"),
      `${"0".repeat(64)}\n`,
    );
    await writeFile(
      path.join(scratch, "tools/datapack/release/nationwide-candidate-input-manifest.json"),
      manifestBytes,
    );

    // 1) 후보 고정 입력 경로는 stale 워크스페이스에서 외부 버킷(403)에 의존해 실패함을 확인한다.
    await assert.rejects(
      () => candidatePinnedWorkspace({ root: scratch, env: {}, cacheDirectory: emptyCacheDir }),
      /CANDIDATE_INPUT_BASE_URL_REQUIRED/u,
    );
    let pinnedFetchCalls = 0;
    const readPinned = createCandidateInputReader({
      manifest,
      readLocal: (relative) => readFile(path.join(scratch, relative)),
      baseUrl: "https://example.invalid",
      fetchImpl: async () => {
        pinnedFetchCalls += 1;
        return new Response("Forbidden", { status: 403 });
      },
      policy: { ...CANDIDATE_INPUT_FETCH_POLICY, attempts: 1, backoffMs: 0 },
      cacheDirectory: emptyCacheDir,
    });
    await assert.rejects(
      () => readPinned("tools/datapack/source-inventory.json"),
      /CANDIDATE_INPUT_FETCH_FAILED.*HTTP 403/u,
    );
    assert.equal(pinnedFetchCalls, 1);

    // 2) 같은 stale 워크스페이스에서 골든 갱신·검증은 외부 fetch 없이 성공한다.
    const expectedNewHash = computeCoverageGoldenHash(mutatedInventory, capitalPilotInput);
    const originalFetch = globalThis.fetch;
    let goldenFetchCalls = 0;
    globalThis.fetch = async () => {
      goldenFetchCalls += 1;
      return new Response("Forbidden", { status: 403 });
    };
    try {
      const staleCheck = refreshCoverageGolden({ root: scratch, update: false, env: {} });
      assert.equal(staleCheck.status, "stale");
      assert.equal(staleCheck.actualHash, expectedNewHash);

      const updated = refreshCoverageGolden({
        root: scratch,
        update: true,
        env: {
          CI: "true",
          GITHUB_WORKFLOW: "Source Reverification",
          GITHUB_EVENT_NAME: "schedule",
          GITHUB_REF: "refs/heads/main",
          ALLOW_UPDATE_GOLDEN_IN_BOT: "1",
        },
      });
      assert.equal(updated.status, "updated");
      assert.equal(updated.actualHash, expectedNewHash);
      assert.equal(
        (await readFile(path.join(scratch, "tools/datapack/testdata/official-source-coverage.sha256"), "utf8")).trim(),
        expectedNewHash,
      );

      const verified = refreshCoverageGolden({ root: scratch, update: false, env: {} });
      assert.equal(verified.status, "up-to-date");
      assert.equal(goldenFetchCalls, 0);
    } finally {
      globalThis.fetch = originalFetch;
    }

    // 3) CLI 경로(refresh-coverage-golden.mjs)도 EASYSUBWAY_DATA_PACK_BASE_URL·후보 캐시 없이 갱신·검증에 성공한다.
    await writeFile(
      path.join(scratch, "tools/datapack/testdata/official-source-coverage.sha256"),
      `${"0".repeat(64)}\n`,
    );
    const cliEnv = { ...process.env, TMPDIR: emptyCacheDir };
    for (const key of ["CI", "GITHUB_WORKFLOW", "GITHUB_EVENT_NAME", "GITHUB_REF", "ALLOW_UPDATE_GOLDEN_IN_BOT", "UPDATE_GOLDEN", "EASYSUBWAY_DATA_PACK_BASE_URL"]) {
      delete cliEnv[key];
    }
    const botCliEnv = {
      ...cliEnv,
      CI: "true",
      GITHUB_WORKFLOW: "Source Reverification",
      GITHUB_EVENT_NAME: "schedule",
      GITHUB_REF: "refs/heads/main",
      ALLOW_UPDATE_GOLDEN_IN_BOT: "1",
    };
    const goldenScriptPath = path.join(root, "tools/datapack/refresh-coverage-golden.mjs");
    await assert.rejects(
      () => execFileAsync(process.execPath, [goldenScriptPath, "--root", scratch], { cwd: root, env: botCliEnv }),
      (error) => {
        assert.equal(error.code, 1);
        assert.match(String(error.stderr), /coverage golden is stale/u);
        return true;
      },
    );
    const updatedCli = await execFileAsync(
      process.execPath,
      [goldenScriptPath, "--update", "--root", scratch],
      { cwd: root, env: botCliEnv },
    );
    assert.match(updatedCli.stdout, /coverage golden updated/u);
    assert.equal(
      (await readFile(path.join(scratch, "tools/datapack/testdata/official-source-coverage.sha256"), "utf8")).trim(),
      expectedNewHash,
    );
    const verifiedCli = await execFileAsync(
      process.execPath,
      [goldenScriptPath, "--root", scratch],
      { cwd: root, env: botCliEnv },
    );
    assert.match(verifiedCli.stdout, /coverage golden is up to date/u);
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }
});
