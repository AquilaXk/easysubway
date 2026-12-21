import { createHash } from "node:crypto";
import { canonicalJson, withoutSignature } from "../lib/manifest-validation.mjs";

// rollout 검증 단위 테스트용 최소 유효 v1 fixture 매니페스트 생성 헬퍼
export function minimalFixtureManifest() {
  const hex64 = "a".repeat(64);
  return {
    ttlSeconds: 3600,
    packs: [
      {
        id: "test",
        version: "1",
        artifactKind: "fixture",
        url: "catalog/test-v1.sqlite.gz",
        sha256: hex64,
        sqliteSha256: hex64,
        sizeBytes: 1,
        signature: { algorithm: "sha256-pack-manifest-v1", value: hex64 },
        schemaVersion: "1",
        sourceInventory: [
          {
            id: "src",
            owner: "test",
            url: "https://example.com",
            license: "fixture",
            licenseStatus: "fixture-only",
            redistributionAllowed: false,
            updateFrequency: "manual",
            updatedAt: "2026-01-01",
            fields: ["test"],
          },
        ],
        regionalQualityMetrics: {
          stationCount: 0,
          facilityCoverageRatio: 0,
          requiredFacilityEvidenceCoverageRatio: 0,
          strictRouteEligibleFacilityRatio: 0,
          operationalKnownRatio: 0,
          freshnessValidRatio: 0,
          fieldVerifiedPathwayRatio: 0,
          edgeCount: 0,
          unknownAccessibilityRatio: 0,
          unknownEdgeRatioByProfile: { wheelchair: 0, stroller: 0, lowMobility: 0 },
        },
        representativeRouteRegressions: [],
        representativeRouteRegressionSignature: {
          algorithm: "sha256-route-regression-v1",
          value: hex64,
        },
        requiredTables: ["catalog_metadata"],
      },
    ],
  };
}

export function canonicalManifestSelfHash(manifest) {
  return createHash("sha256").update(canonicalJson(withoutSignature(manifest))).digest("hex");
}
