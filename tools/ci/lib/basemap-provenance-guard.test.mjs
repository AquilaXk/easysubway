import assert from "node:assert/strict";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { assertPinnedFixturePackForGeneration } from "../../route-map/generate-geometry-provenance-manifest.mjs";
import {
  scanBasemapFixturePathViolations,
  validateBasemapProvenance,
} from "./basemap-provenance-guard.mjs";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");

const REGION_FILES = [
  { id: "seoul", source: "easy-subway-sma-v4" },
  { id: "busan", source: "easy-subway-busan-v3" },
  { id: "daegu", source: "easy-subway-daegu-v3" },
  { id: "daejeon", source: "easy-subway-daejeon-v3" },
  { id: "gwangju", source: "easy-subway-gwangju-v3" },
];

function copyRepoFile(targetRoot, relPath) {
  const dest = path.join(targetRoot, relPath);
  mkdirSync(path.dirname(dest), { recursive: true });
  copyFileSync(path.join(REPO_ROOT, relPath), dest);
}

function createTempProvenanceRepo() {
  const dir = mkdtempSync(path.join(os.tmpdir(), "basemap-provenance-guard-"));
  const inventory = JSON.parse(
    readFileSync(path.join(REPO_ROOT, "tools/datapack/source-inventory.json"), "utf8"),
  );
  const basemapManifest = JSON.parse(
    readFileSync(path.join(REPO_ROOT, "tools/route-map/basemap-build-manifest.json"), "utf8"),
  );
  const files = [
    "tools/route-map/basemap-build-manifest.json",
    "tools/route-map/geometry-provenance-manifest.json",
    "tools/route-map/fixtures/reviewed-ambiguities.json",
    "contracts/datapack/server-route-bundle-build-contract.json",
    "contracts/datapack/server-route-bundle-build-contract.schema.json",
    "tools/datapack/release/capital-production-canonical-pack.json",
    "tools/datapack/sources/seoul-wikimedia-svg-route-map-20260624.csv",
    "tools/datapack/source-inventory.json",
    "tools/datapack/source-candidates.json",
    basemapManifest.ownerLabelsSidecar.path,
    basemapManifest.lineOverlaysSidecar.path,
  ];
  for (const { id, source } of REGION_FILES) {
    files.push(`tools/route-map/route-map-defs/svg-sources/${source}.svg`);
    files.push(`tools/route-map/route-map-defs/${source}-geometry.json`);
    files.push(`apps/mobile/assets/datapacks/metro_map_pack/basemap/${id}.svg`);
  }
  for (const map of basemapManifest.maps) {
    for (const variantId of ["outlined", "text"]) {
      const variant = map.variants[variantId];
      files.push(variant.compiledVector);
      for (const overlay of variant.lineOverlays) {
        files.push(overlay.compiledVector);
      }
    }
  }
  for (const sourceId of [
    "kric-everline-route-map-positions",
    "kric-ui-sinseol-route-map-positions",
  ]) {
    const entry = inventory.sources.find((item) => item.id === sourceId);
    files.push(entry.routeMapAdmissionEvidence.snapshotPath);
  }
  for (const relPath of new Set(files)) {
    copyRepoFile(dir, relPath);
  }
  return dir;
}

test("live repository passes basemap provenance and fixture path guard", () => {
  const result = validateBasemapProvenance(REPO_ROOT);
  assert.equal(
    result.ok,
    true,
    result.issues.map((issue) => `${issue.code} ${issue.file}: ${issue.detail}`).join("\n"),
  );
});

test("scanBasemapFixturePathViolations catches stale mobile-fixture basemap reads and ignores comments or non-basemap fixtures", () => {
  const violations = scanBasemapFixturePathViolations({
    routeMapFiles: {
      "tools/route-map/bad-dir.test.mjs":
        'const dir = resolveMobileFixtureOrLegacyPath(root, "assets/datapacks/metro_map_pack/basemap");\n',
      "tools/route-map/bad-vec.test.mjs":
        'const p = resolveMobileRepoRelativePath(root, "apps/mobile/assets/datapacks/metro_map_pack/basemap/seoul.vec");\n',
      "tools/route-map/bad-display-svg.mjs":
        'const p = resolveMobileFixtureOrLegacyPath(root, map.displaySvg.slice("apps/mobile/".length));\n',
      "tools/route-map/bad-compiled-vector.test.mjs":
        "const v = readFileSync(resolveMobileRepoRelativePath(root, variant.compiledVector));\n",
      "tools/route-map/bad-owner-labels.test.mjs":
        "const p = resolveMobileRepoRelativePath(root, manifest.ownerLabelsSidecar.path);\n",
      "tools/route-map/bad-line-overlays-sidecar.test.mjs":
        "const p = resolveMobileRepoRelativePath(root, manifest.lineOverlaysSidecar.path);\n",
      "tools/route-map/bad-labels-json.test.mjs":
        'const p = resolveMobileFixtureOrLegacyPath(root, "labels.json");\n',
      "tools/route-map/bad-join-fixture-dir.test.mjs":
        'const p = path.join(resolveMobileFixtureDir(root), "assets/datapacks/metro_map_pack/basemap/seoul.svg");\n',
      "tools/route-map/bad-hardcoded.mjs":
        'const p = ".external/mobile-fixture/apps/mobile/assets/datapacks/metro_map_pack/basemap/seoul.svg";\n',
      "tools/route-map/good-fixtures.test.mjs": [
        '// resolveMobileFixtureOrLegacyPath(root, "assets/datapacks/metro_map_pack/basemap")',
        'const lock = resolveMobileFixtureOrLegacyPath(root, "pubspec.lock");',
        'const idx = resolveMobileFixtureOrLegacyPath(root, "assets/datapacks/index.json");',
        'const manifest = resolveMobileRepoRelativePath(root, "apps/mobile/assets/datapacks/metro_map_pack/manifest.json");',
        'const manifestJoin = path.join(resolveMobileFixtureOrLegacyPath(root, "assets/datapacks/metro_map_pack"), "manifest.json");',
        'const landmarks = resolveMobileFixtureOrLegacyPath(root, "lib/features/network_map/domain/route_map_major_stations.dart");',
      ].join("\n"),
    },
  });

  assert.deepEqual(
    violations.map((issue) => issue.file).sort(),
    [
      "tools/route-map/bad-compiled-vector.test.mjs",
      "tools/route-map/bad-dir.test.mjs",
      "tools/route-map/bad-display-svg.mjs",
      "tools/route-map/bad-hardcoded.mjs",
      "tools/route-map/bad-join-fixture-dir.test.mjs",
      "tools/route-map/bad-labels-json.test.mjs",
      "tools/route-map/bad-line-overlays-sidecar.test.mjs",
      "tools/route-map/bad-owner-labels.test.mjs",
      "tools/route-map/bad-vec.test.mjs",
    ],
  );
  assert.ok(violations.every((issue) => issue.code === "BASEMAP_FIXTURE_PATH_MISMATCH"));
});

test("validateBasemapProvenance fails closed on contract, canonical, light-rail, geometry manifest, and path-traversal drift", () => {
  const tempRoot = createTempProvenanceRepo();
  try {
    assert.equal(validateBasemapProvenance(tempRoot).ok, true);

    // 1. Stale server-route-bundle-build-contract.json and schema SHA
    const contractFile = path.join(tempRoot, "contracts/datapack/server-route-bundle-build-contract.json");
    const contract = JSON.parse(readFileSync(contractFile, "utf8"));
    contract.capitalMapInput.sourceSha256 = "0".repeat(64);
    writeFileSync(contractFile, `${JSON.stringify(contract, null, 2)}\n`);

    const schemaFile = path.join(tempRoot, "contracts/datapack/server-route-bundle-build-contract.schema.json");
    const schema = JSON.parse(readFileSync(schemaFile, "utf8"));
    schema.const.capitalMapInput.sourceSha256 = "0".repeat(64);
    writeFileSync(schemaFile, `${JSON.stringify(schema, null, 2)}\n`);

    // 2. Stale reviewed-ambiguities.json Busan receipt SHA
    const ambiguitiesFile = path.join(tempRoot, "tools/route-map/fixtures/reviewed-ambiguities.json");
    const ambiguities = JSON.parse(readFileSync(ambiguitiesFile, "utf8"));
    ambiguities.reviewedAmbiguities[1].sourceSha256 = "1".repeat(64);
    writeFileSync(ambiguitiesFile, `${JSON.stringify(ambiguities, null, 2)}\n`);

    // 3. Stale light-rail geometry SHA + unsafe path traversal in inventory
    const inventoryFile = path.join(tempRoot, "tools/datapack/source-inventory.json");
    const inventory = JSON.parse(readFileSync(inventoryFile, "utf8"));
    const everline = inventory.sources.find((item) => item.id === "kric-everline-route-map-positions");
    everline.routeMapAdmissionEvidence.schematicGeometrySha256 = "2".repeat(64);
    everline.routeMapAdmissionEvidence.snapshotPath = "../outside.json";
    writeFileSync(inventoryFile, `${JSON.stringify(inventory, null, 2)}\n`);

    // 4. Stale geometry-provenance-manifest.json sourceSvgSha256
    const geomManifestFile = path.join(tempRoot, "tools/route-map/geometry-provenance-manifest.json");
    const geomManifest = JSON.parse(readFileSync(geomManifestFile, "utf8"));
    geomManifest.regions.seoul.sourceSvgSha256 = "3".repeat(64);
    writeFileSync(geomManifestFile, `${JSON.stringify(geomManifest, null, 2)}\n`);

    const result = validateBasemapProvenance(tempRoot);
    assert.equal(result.ok, false);
    const codes = new Set(result.issues.map((issue) => issue.code));
    assert.ok(codes.has("SERVER_ROUTE_BUNDLE_CONTRACT_SHA"));
    assert.ok(codes.has("CANONICAL_ROUTE_MAP_PROVENANCE"));
    assert.ok(codes.has("LIGHT_RAIL_GEOMETRY_SUCCESSOR_SHA"));
    assert.ok(codes.has("GEOMETRY_PROVENANCE_MANIFEST_SVG_SHA"));
    assert.ok(
      result.issues.some((issue) => issue.detail.includes("unsafe repository path")),
      "path traversal snapshotPath must be rejected fail-closed",
    );
  } finally {
    rmSync(tempRoot, { recursive: true, force: true });
  }
});

test("validateBasemapProvenance fails closed on compiled vec/sidecar, admission freshness, candidate positions, and geometrySha256 drift", () => {
  const tempRoot = createTempProvenanceRepo();
  try {
    assert.equal(validateBasemapProvenance(tempRoot).ok, true);

    // 1. Corrupted compiled .vec, labels.json, and line-overlays.json
    writeFileSync(
      path.join(tempRoot, "apps/mobile/assets/datapacks/metro_map_pack/basemap/seoul.vec"),
      "CORRUPT",
    );
    writeFileSync(
      path.join(tempRoot, "apps/mobile/assets/datapacks/metro_map_pack/basemap/labels.json"),
      "{}\n",
    );
    writeFileSync(
      path.join(tempRoot, "apps/mobile/assets/datapacks/metro_map_pack/basemap/line-overlays.json"),
      "{}\n",
    );

    // 2. Stale currentTopologyAdmission.positionSnapshotSha256 and snapshotId in inventory
    const inventoryFile = path.join(tempRoot, "tools/datapack/source-inventory.json");
    const inventory = JSON.parse(readFileSync(inventoryFile, "utf8"));
    const everline = inventory.sources.find((item) => item.id === "kric-everline-route-map-positions");
    everline.routeMapAdmissionEvidence.currentTopologyAdmission.positionSnapshotSha256 = "f".repeat(64);
    everline.routeMapAdmissionEvidence.snapshotId = `kric-everline-route-map-positions-${"e".repeat(64)}`;
    writeFileSync(inventoryFile, `${JSON.stringify(inventory, null, 2)}\n`);

    // 3. Stale positionsSha256 in source-candidates.json
    const candidatesFile = path.join(tempRoot, "tools/datapack/source-candidates.json");
    const candidates = JSON.parse(readFileSync(candidatesFile, "utf8"));
    candidates.candidates.find((item) => item.id === "kric-ui-sinseol-route-map-positions").evidence.positionsSha256 =
      "d".repeat(64);
    writeFileSync(candidatesFile, `${JSON.stringify(candidates, null, 2)}\n`);

    // 4. Stale geometrySha256 in geometry-provenance-manifest.json
    const geomManifestFile = path.join(tempRoot, "tools/route-map/geometry-provenance-manifest.json");
    const geomManifest = JSON.parse(readFileSync(geomManifestFile, "utf8"));
    geomManifest.regions.busan.geometrySha256 = "c".repeat(64);
    writeFileSync(geomManifestFile, `${JSON.stringify(geomManifest, null, 2)}\n`);

    const result = validateBasemapProvenance(tempRoot);
    assert.equal(result.ok, false);
    const assetIssues = result.issues.filter((issue) => issue.code === "BASEMAP_COMPILED_ASSET_SHA");
    assert.deepEqual(
      assetIssues.map((issue) => issue.file).sort(),
      [
        "apps/mobile/assets/datapacks/metro_map_pack/basemap/labels.json",
        "apps/mobile/assets/datapacks/metro_map_pack/basemap/line-overlays.json",
        "apps/mobile/assets/datapacks/metro_map_pack/basemap/seoul.vec",
      ],
    );
    assert.ok(
      result.issues.some((issue) =>
        issue.detail.includes("currentTopologyAdmission.positionSnapshotSha256"),
      ),
    );
    assert.ok(result.issues.some((issue) => issue.detail.includes("evidence.snapshotId")));
    assert.ok(
      result.issues.some(
        (issue) =>
          issue.file === "tools/datapack/source-candidates.json" &&
          issue.detail.includes("positionsSha256"),
      ),
    );
    assert.ok(
      result.issues.some(
        (issue) =>
          issue.code === "GEOMETRY_PROVENANCE_MANIFEST_SVG_SHA" &&
          issue.detail.includes("busan.geometrySha256"),
      ),
    );
  } finally {
    rmSync(tempRoot, { recursive: true, force: true });
  }
});

test("assertPinnedFixturePackForGeneration rejects unpinned nationwide fallback unless explicitly allowed", () => {
  assert.throws(
    () => assertPinnedFixturePackForGeneration("apps/mobile/assets/datapacks/nationwide.sqlite.gz"),
    /pinned fixture pack/,
  );
  assert.doesNotThrow(() =>
    assertPinnedFixturePackForGeneration(
      ".external/mobile-fixture/apps/mobile/assets/datapacks/capital.sqlite.gz",
    ),
  );
  assert.doesNotThrow(() =>
    assertPinnedFixturePackForGeneration("apps/mobile/assets/datapacks/nationwide.sqlite.gz", {
      allowUnpinnedPack: true,
    }),
  );
});
