#!/usr/bin/env node
import { lstatSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { isDeepStrictEqual } from "node:util";

import { canonicalJson } from "../../datapack/lib/manifest-validation.mjs";
import { codepointCompare } from "../../lib/codepoint-compare.mjs";
import { projectCanonicalRouteMapProvenance } from "../../datapack/project-canonical-route-map-provenance.mjs";
import { sha256 } from "../../lib/hash.mjs";
import { verifyDisplaySvgProvenance } from "../../route-map/verify-display-svg-provenance.mjs";
import { tokenizeJs } from "./js-tokenizer.mjs";

const REPOSITORY_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const MAX_JSON_BYTES = 64 * 1024 * 1024;
const MAX_SOURCE_BYTES = 16 * 1024 * 1024;

const REGION_SOURCES = Object.freeze([
  { id: "seoul", source: "easy-subway-sma-v4" },
  { id: "busan", source: "easy-subway-busan-v3" },
  { id: "daegu", source: "easy-subway-daegu-v3" },
  { id: "daejeon", source: "easy-subway-daejeon-v3" },
  { id: "gwangju", source: "easy-subway-gwangju-v3" },
]);

const LIGHT_RAIL_SOURCE_IDS = Object.freeze([
  "kric-everline-route-map-positions",
  "kric-ui-sinseol-route-map-positions",
]);

const FIXTURE_RESOLVER_NAMES = new Set([
  "resolveMobileFixtureOrLegacyPath",
  "resolveMobileFixtureOrLegacyRelPath",
  "resolveMobileFixturePath",
  "resolveMobileFixtureDir",
  "resolveMobileRepoRelativePath",
]);

const BASEMAP_PATH_STRING_PATTERN =
  /(?:^|\/)metro_map_pack\/basemap(?:$|\/)|(?:^|\/)basemap(?:\/|$)|(?:^|\/)(?:line-overlays|labels)\.json$|\.(?:text|outlined)\.vec$|\.vec$/iu;
const BASEMAP_ARG_IDENTIFIER_PATTERN =
  /(?:basemap|displaySvg|lineOverlay|compiledVector|ownerLabelsSidecar|lineOverlaysSidecar)/iu;
const FIXTURE_BASEMAP_LITERAL_PATTERN =
  /\.external\/mobile-fixture[\s\S]*?(?:metro_map_pack\/basemap|basemap\/)/iu;
const PATH_JOIN_METHODS = new Set(["join", "resolve"]);

function addIssue(issues, code, file, detail) {
  issues.push({ code, file, detail });
}

function isSafeRepoPath(relPath) {
  return (
    typeof relPath === "string" &&
    relPath.length > 0 &&
    !path.isAbsolute(relPath) &&
    !relPath.includes("\\") &&
    !relPath.startsWith("/") &&
    path.posix.normalize(relPath) === relPath &&
    !relPath.split("/").includes("..") &&
    !relPath.split("/").includes(".")
  );
}

function readBoundedFile(repoRoot, relPath, maxBytes = MAX_JSON_BYTES) {
  if (!isSafeRepoPath(relPath)) {
    throw new Error(`unsafe repository path: ${String(relPath)}`);
  }
  const fullPath = path.resolve(repoRoot, relPath);
  const resolvedRoot = path.resolve(repoRoot);
  if (fullPath !== resolvedRoot && !fullPath.startsWith(`${resolvedRoot}${path.sep}`)) {
    throw new Error(`path escapes repository root: ${relPath}`);
  }
  const stat = lstatSync(fullPath);
  if (!stat.isFile() || stat.isSymbolicLink()) {
    throw new Error(`expected regular file: ${relPath}`);
  }
  if (stat.size > maxBytes) {
    throw new Error(`file exceeds byte cap (${stat.size} > ${maxBytes}): ${relPath}`);
  }
  return readFileSync(fullPath);
}

function readBoundedJson(repoRoot, relPath, maxBytes = MAX_JSON_BYTES) {
  const bytes = readBoundedFile(repoRoot, relPath, maxBytes);
  return { bytes, value: JSON.parse(bytes.toString("utf8")) };
}

function unquoteJsStringToken(raw) {
  if (
    raw.length >= 2 &&
    ((raw.startsWith('"') && raw.endsWith('"')) || (raw.startsWith("'") && raw.endsWith("'")))
  ) {
    return raw.slice(1, -1);
  }
  if (raw.endsWith("`")) {
    return raw.slice(0, -1);
  }
  return raw;
}

function collectRouteMapJsFiles(repoRoot, maxBytes = MAX_SOURCE_BYTES) {
  const rootDir = path.join(repoRoot, "tools/route-map");
  const files = {};
  const stack = [rootDir];
  while (stack.length > 0) {
    const dir = stack.pop();
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const fullPath = path.join(dir, entry.name);
      if (entry.isSymbolicLink()) {
        throw new Error(`tools/route-map contains a symlink: ${path.relative(repoRoot, fullPath)}`);
      }
      if (entry.isDirectory()) {
        stack.push(fullPath);
      } else if (entry.isFile() && entry.name.endsWith(".mjs")) {
        const relPath = path.relative(repoRoot, fullPath).split(path.sep).join("/");
        files[relPath] = readBoundedFile(repoRoot, relPath, maxBytes).toString("utf8");
      }
    }
  }
  return files;
}

function scanCallArguments(tokens, openParenIndex) {
  let depth = 0;
  let matchedBasemap = null;
  let hasFixtureResolverCall = false;
  let closeParenIndex = openParenIndex;

  for (let j = openParenIndex; j < tokens.length; j += 1) {
    const inner = tokens[j];
    if (inner.type === "punct" && inner.value === "(") {
      depth += 1;
      continue;
    }
    if (inner.type === "punct" && inner.value === ")") {
      depth -= 1;
      if (depth === 0) {
        closeParenIndex = j;
        break;
      }
      continue;
    }
    if (
      j > openParenIndex &&
      inner.type === "id" &&
      FIXTURE_RESOLVER_NAMES.has(inner.value) &&
      tokens[j + 1]?.type === "punct" &&
      tokens[j + 1].value === "("
    ) {
      hasFixtureResolverCall = true;
    }
    if (matchedBasemap === null) {
      if (inner.type === "string") {
        const lit = unquoteJsStringToken(inner.value);
        if (BASEMAP_PATH_STRING_PATTERN.test(lit)) {
          matchedBasemap = `"${lit}"`;
        }
      } else if (inner.type === "id" && BASEMAP_ARG_IDENTIFIER_PATTERN.test(inner.value)) {
        matchedBasemap = inner.value;
      }
    }
  }

  return { matchedBasemap, hasFixtureResolverCall, closeParenIndex };
}

export function scanBasemapFixturePathViolations({
  repoRoot = REPOSITORY_ROOT,
  routeMapFiles = null,
  maxSourceBytes = MAX_SOURCE_BYTES,
} = {}) {
  const files = routeMapFiles ?? collectRouteMapJsFiles(repoRoot, maxSourceBytes);
  const issues = [];

  for (const relPath of Object.keys(files).sort(codepointCompare)) {
    const source = files[relPath];
    if (typeof source !== "string") continue;
    const tokens = tokenizeJs(source);
    const flaggedResolverSpans = [];

    for (let i = 0; i < tokens.length; i += 1) {
      const tok = tokens[i];

      if (tok.type === "string") {
        const value = unquoteJsStringToken(tok.value);
        if (FIXTURE_BASEMAP_LITERAL_PATTERN.test(value)) {
          addIssue(
            issues,
            "BASEMAP_FIXTURE_PATH_MISMATCH",
            relPath,
            `hardcoded mobile-fixture basemap path is forbidden: ${value}`,
          );
        }
        continue;
      }

      if (
        tok.type === "id" &&
        FIXTURE_RESOLVER_NAMES.has(tok.value) &&
        tokens[i + 1]?.type === "punct" &&
        tokens[i + 1].value === "("
      ) {
        const { matchedBasemap, closeParenIndex } = scanCallArguments(tokens, i + 1);
        if (matchedBasemap !== null) {
          flaggedResolverSpans.push([i, closeParenIndex]);
          addIssue(
            issues,
            "BASEMAP_FIXTURE_PATH_MISMATCH",
            relPath,
            `${tok.value}(...) must not resolve live basemap assets via pinned mobile fixture (matched ${matchedBasemap})`,
          );
        }
      }
    }

    // Catch path.join(resolveMobileFixtureDir(root), "assets/datapacks/metro_map_pack/basemap/...")
    // where the basemap segment is passed outside the fixture resolver call itself.
    for (let i = 0; i < tokens.length; i += 1) {
      const tok = tokens[i];
      if (
        tok.type === "id" &&
        PATH_JOIN_METHODS.has(tok.value) &&
        tokens[i - 1]?.type === "punct" &&
        tokens[i - 1].value === "." &&
        tokens[i + 1]?.type === "punct" &&
        tokens[i + 1].value === "("
      ) {
        const { matchedBasemap, hasFixtureResolverCall, closeParenIndex } = scanCallArguments(
          tokens,
          i + 1,
        );
        if (!hasFixtureResolverCall || matchedBasemap === null) continue;
        const alreadyReported = flaggedResolverSpans.some(
          ([start, end]) => start > i && end < closeParenIndex,
        );
        if (!alreadyReported) {
          addIssue(
            issues,
            "BASEMAP_FIXTURE_PATH_MISMATCH",
            relPath,
            `path.${tok.value}(...) must not combine pinned mobile fixture root with live basemap asset (${matchedBasemap})`,
          );
        }
      }
    }
  }

  return issues;
}

function verifyManifestAssetSha(repoRoot, relPath, expectedSha, label, issues) {
  if (typeof relPath !== "string" || typeof expectedSha !== "string") {
    addIssue(
      issues,
      "BASEMAP_COMPILED_ASSET_SHA",
      "tools/route-map/basemap-build-manifest.json",
      `${label} is missing path or sha256`,
    );
    return;
  }
  try {
    const actualSha = sha256(readBoundedFile(repoRoot, relPath));
    if (actualSha !== expectedSha) {
      addIssue(
        issues,
        "BASEMAP_COMPILED_ASSET_SHA",
        relPath,
        `${label} sha256 (${actualSha}) does not match basemap-build-manifest.json (${expectedSha})`,
      );
    }
  } catch (error) {
    addIssue(issues, "BASEMAP_COMPILED_ASSET_SHA", relPath, `${label}: ${error.message}`);
  }
}

function checkBasemapBuildManifestAssets(repoRoot, issues) {
  const manifestPath = "tools/route-map/basemap-build-manifest.json";
  let manifest;
  try {
    ({ value: manifest } = readBoundedJson(repoRoot, manifestPath));
  } catch (error) {
    addIssue(issues, "BASEMAP_COMPILED_ASSET_SHA", manifestPath, error.message);
    return;
  }

  verifyManifestAssetSha(
    repoRoot,
    manifest?.ownerLabelsSidecar?.path,
    manifest?.ownerLabelsSidecar?.sha256,
    "ownerLabelsSidecar",
    issues,
  );
  verifyManifestAssetSha(
    repoRoot,
    manifest?.lineOverlaysSidecar?.path,
    manifest?.lineOverlaysSidecar?.sha256,
    "lineOverlaysSidecar",
    issues,
  );

  const maps = Array.isArray(manifest?.maps) ? manifest.maps : [];
  for (const map of maps) {
    const regionId = String(map?.id ?? "unknown");
    for (const variantId of ["outlined", "text"]) {
      const variant = map?.variants?.[variantId];
      if (!variant || typeof variant !== "object") {
        addIssue(
          issues,
          "BASEMAP_COMPILED_ASSET_SHA",
          manifestPath,
          `${regionId}/${variantId} variant entry is missing`,
        );
        continue;
      }
      verifyManifestAssetSha(
        repoRoot,
        variant.compiledVector,
        variant.compiledVectorSha256,
        `${regionId}/${variantId}.compiledVector`,
        issues,
      );
      const overlays = Array.isArray(variant.lineOverlays) ? variant.lineOverlays : [];
      for (const overlay of overlays) {
        verifyManifestAssetSha(
          repoRoot,
          overlay?.compiledVector,
          overlay?.compiledVectorSha256,
          `${regionId}/${variantId}/overlay:${overlay?.lineId ?? "unknown"}`,
          issues,
        );
      }
    }
  }
}

function checkDisplaySvgProvenance(repoRoot, issues) {
  try {
    verifyDisplaySvgProvenance(repoRoot);
  } catch (error) {
    addIssue(
      issues,
      "DISPLAY_SVG_PROVENANCE",
      "tools/route-map/basemap-build-manifest.json",
      error.message,
    );
  }
  checkBasemapBuildManifestAssets(repoRoot, issues);
}

function checkServerRouteBundleContract(repoRoot, svgShaById, issues) {
  const contractPath = "contracts/datapack/server-route-bundle-build-contract.json";
  const schemaPath = "contracts/datapack/server-route-bundle-build-contract.schema.json";
  const seoulSha = svgShaById.get("seoul");

  try {
    const { value: contract } = readBoundedJson(repoRoot, contractPath);
    const actualSha = contract?.capitalMapInput?.sourceSha256;
    if (actualSha !== seoulSha) {
      addIssue(
        issues,
        "SERVER_ROUTE_BUNDLE_CONTRACT_SHA",
        contractPath,
        `capitalMapInput.sourceSha256 (${actualSha}) does not match easy-subway-sma-v4.svg (${seoulSha})`,
      );
    }
  } catch (error) {
    addIssue(issues, "SERVER_ROUTE_BUNDLE_CONTRACT_SHA", contractPath, error.message);
  }

  try {
    const { value: schema } = readBoundedJson(repoRoot, schemaPath);
    const schemaSha = schema?.const?.capitalMapInput?.sourceSha256;
    if (schemaSha !== seoulSha) {
      addIssue(
        issues,
        "SERVER_ROUTE_BUNDLE_CONTRACT_SHA",
        schemaPath,
        `const.capitalMapInput.sourceSha256 (${schemaSha}) does not match easy-subway-sma-v4.svg (${seoulSha})`,
      );
    }
  } catch (error) {
    addIssue(issues, "SERVER_ROUTE_BUNDLE_CONTRACT_SHA", schemaPath, error.message);
  }
}

function checkCanonicalRouteMapProvenance(repoRoot, issues) {
  const canonicalPath = "tools/datapack/release/capital-production-canonical-pack.json";
  try {
    const { value: fixture } = readBoundedJson(repoRoot, canonicalPath);
    const { value: basemapManifest } = readBoundedJson(
      repoRoot,
      "tools/route-map/basemap-build-manifest.json",
    );
    const dorasanCsvBytes = readBoundedFile(
      repoRoot,
      "tools/datapack/sources/seoul-wikimedia-svg-route-map-20260624.csv",
    );
    const { value: reviewedAmbiguities } = readBoundedJson(
      repoRoot,
      "tools/route-map/fixtures/reviewed-ambiguities.json",
    );
    const projected = projectCanonicalRouteMapProvenance({
      fixture,
      basemapManifest,
      dorasanCsvBytes,
      reviewedAmbiguities,
    });
    if (!isDeepStrictEqual(projected, fixture)) {
      addIssue(
        issues,
        "CANONICAL_ROUTE_MAP_PROVENANCE",
        canonicalPath,
        "committed capital-production-canonical-pack.json drifted from projected route-map provenance",
      );
    }
  } catch (error) {
    addIssue(issues, "CANONICAL_ROUTE_MAP_PROVENANCE", canonicalPath, error.message);
  }
}

function checkLightRailGeometrySuccessors(repoRoot, issues) {
  const geometryPath = "tools/route-map/route-map-defs/easy-subway-sma-v4-geometry.json";
  const inventoryPath = "tools/datapack/source-inventory.json";
  const candidatesPath = "tools/datapack/source-candidates.json";
  let geometrySha;
  try {
    const { value: schematicCanvas } = readBoundedJson(repoRoot, geometryPath);
    geometrySha = sha256(JSON.stringify(schematicCanvas));
  } catch (error) {
    addIssue(issues, "LIGHT_RAIL_GEOMETRY_SUCCESSOR_SHA", geometryPath, error.message);
    return;
  }

  let inventory;
  try {
    ({ value: inventory } = readBoundedJson(repoRoot, inventoryPath));
  } catch (error) {
    addIssue(issues, "LIGHT_RAIL_GEOMETRY_SUCCESSOR_SHA", inventoryPath, error.message);
    return;
  }

  let candidates;
  try {
    ({ value: candidates } = readBoundedJson(repoRoot, candidatesPath));
  } catch (error) {
    addIssue(issues, "LIGHT_RAIL_GEOMETRY_SUCCESSOR_SHA", candidatesPath, error.message);
    candidates = null;
  }

  const sources = Array.isArray(inventory?.sources) ? inventory.sources : [];
  const candidateEntries = Array.isArray(candidates?.candidates) ? candidates.candidates : [];
  for (const sourceId of LIGHT_RAIL_SOURCE_IDS) {
    const entry = sources.find((item) => item?.id === sourceId);
    const evidence = entry?.routeMapAdmissionEvidence;
    if (!evidence || typeof evidence.snapshotPath !== "string") {
      addIssue(
        issues,
        "LIGHT_RAIL_GEOMETRY_SUCCESSOR_SHA",
        inventoryPath,
        `${sourceId} is missing routeMapAdmissionEvidence.snapshotPath`,
      );
      continue;
    }
    if (evidence.schematicGeometrySha256 !== geometrySha) {
      addIssue(
        issues,
        "LIGHT_RAIL_GEOMETRY_SUCCESSOR_SHA",
        inventoryPath,
        `${sourceId} evidence.schematicGeometrySha256 (${evidence.schematicGeometrySha256}) does not match ${geometryPath} (${geometrySha})`,
      );
    }
    const expectedSnapshotId = `${sourceId}-${evidence.snapshotSha256}`;
    if (evidence.snapshotId !== expectedSnapshotId) {
      addIssue(
        issues,
        "LIGHT_RAIL_GEOMETRY_SUCCESSOR_SHA",
        inventoryPath,
        `${sourceId} evidence.snapshotId (${evidence.snapshotId}) does not match expected ${expectedSnapshotId}`,
      );
    }
    if (evidence.currentTopologyAdmission?.positionSnapshotSha256 !== evidence.snapshotSha256) {
      addIssue(
        issues,
        "LIGHT_RAIL_GEOMETRY_SUCCESSOR_SHA",
        inventoryPath,
        `${sourceId} currentTopologyAdmission.positionSnapshotSha256 (${evidence.currentTopologyAdmission?.positionSnapshotSha256}) does not match snapshotSha256 (${evidence.snapshotSha256})`,
      );
    }
    if (candidates !== null) {
      const candidate = candidateEntries.find((item) => item?.id === sourceId);
      const candidateEvidence = candidate?.evidence;
      if (!candidateEvidence) {
        addIssue(
          issues,
          "LIGHT_RAIL_GEOMETRY_SUCCESSOR_SHA",
          candidatesPath,
          `${sourceId} candidate entry or evidence is missing`,
        );
      } else {
        if (candidateEvidence.schematicGeometrySha256 !== geometrySha) {
          addIssue(
            issues,
            "LIGHT_RAIL_GEOMETRY_SUCCESSOR_SHA",
            candidatesPath,
            `${sourceId} evidence.schematicGeometrySha256 (${candidateEvidence.schematicGeometrySha256}) does not match ${geometryPath} (${geometrySha})`,
          );
        }
        if (candidateEvidence.evidenceArtifact !== evidence.snapshotPath) {
          addIssue(
            issues,
            "LIGHT_RAIL_GEOMETRY_SUCCESSOR_SHA",
            candidatesPath,
            `${sourceId} evidence.evidenceArtifact (${candidateEvidence.evidenceArtifact}) does not match inventory snapshotPath (${evidence.snapshotPath})`,
          );
        }
        if (candidateEvidence.positionsSha256 !== evidence.positionsSha256) {
          addIssue(
            issues,
            "LIGHT_RAIL_GEOMETRY_SUCCESSOR_SHA",
            candidatesPath,
            `${sourceId} evidence.positionsSha256 (${candidateEvidence.positionsSha256}) does not match inventory positionsSha256 (${evidence.positionsSha256})`,
          );
        }
      }
    }
    try {
      const { bytes, value: snapshot } = readBoundedJson(repoRoot, evidence.snapshotPath);
      const actualSnapshotSha = sha256(bytes);
      if (actualSnapshotSha !== evidence.snapshotSha256) {
        addIssue(
          issues,
          "LIGHT_RAIL_GEOMETRY_SUCCESSOR_SHA",
          evidence.snapshotPath,
          `${sourceId} snapshotSha256 (${evidence.snapshotSha256}) does not match file bytes (${actualSnapshotSha})`,
        );
      }
      if (snapshot?.schematicGeometrySha256 !== geometrySha) {
        addIssue(
          issues,
          "LIGHT_RAIL_GEOMETRY_SUCCESSOR_SHA",
          evidence.snapshotPath,
          `${sourceId} schematicGeometrySha256 (${snapshot?.schematicGeometrySha256}) does not match ${geometryPath} (${geometrySha})`,
        );
      }
      if (snapshot?.positionsSha256 !== evidence.positionsSha256) {
        addIssue(
          issues,
          "LIGHT_RAIL_GEOMETRY_SUCCESSOR_SHA",
          evidence.snapshotPath,
          `${sourceId} positionsSha256 (${snapshot?.positionsSha256}) does not match inventory (${evidence.positionsSha256})`,
        );
      }
    } catch (error) {
      addIssue(issues, "LIGHT_RAIL_GEOMETRY_SUCCESSOR_SHA", evidence.snapshotPath, error.message);
    }
  }
}

function checkGeometryProvenanceManifest(repoRoot, svgShaById, issues) {
  const manifestPath = "tools/route-map/geometry-provenance-manifest.json";
  let manifest;
  try {
    ({ value: manifest } = readBoundedJson(repoRoot, manifestPath));
  } catch (error) {
    addIssue(issues, "GEOMETRY_PROVENANCE_MANIFEST_SVG_SHA", manifestPath, error.message);
    return;
  }

  for (const { id, source } of REGION_SOURCES) {
    const expectedSha = svgShaById.get(id);
    const regionManifest = manifest?.regions?.[id];
    const manifestSha = regionManifest?.sourceSvgSha256;
    if (manifestSha !== expectedSha) {
      addIssue(
        issues,
        "GEOMETRY_PROVENANCE_MANIFEST_SVG_SHA",
        manifestPath,
        `${id}.sourceSvgSha256 (${manifestSha}) does not match ${source}.svg (${expectedSha})`,
      );
    }
    const geometryPath = `tools/route-map/route-map-defs/${source}-geometry.json`;
    try {
      const { value: geometry } = readBoundedJson(repoRoot, geometryPath);
      if (geometry?.sourceSvgSha256 !== expectedSha) {
        addIssue(
          issues,
          "GEOMETRY_PROVENANCE_MANIFEST_SVG_SHA",
          geometryPath,
          `sourceSvgSha256 (${geometry?.sourceSvgSha256}) does not match ${source}.svg (${expectedSha})`,
        );
      }
      const { browser: _browser, ...geometryContent } = geometry;
      const actualGeometrySha = sha256(canonicalJson(geometryContent));
      if (regionManifest?.geometrySha256 !== actualGeometrySha) {
        addIssue(
          issues,
          "GEOMETRY_PROVENANCE_MANIFEST_SVG_SHA",
          manifestPath,
          `${id}.geometrySha256 (${regionManifest?.geometrySha256}) does not match ${geometryPath} (${actualGeometrySha})`,
        );
      }
      const actualLabelCount = (geometry.labels ?? []).filter(
        ({ classification }) => classification === "STATION_LABEL",
      ).length;
      if (regionManifest?.labelSourceCount !== actualLabelCount) {
        addIssue(
          issues,
          "GEOMETRY_PROVENANCE_MANIFEST_SVG_SHA",
          manifestPath,
          `${id}.labelSourceCount (${regionManifest?.labelSourceCount}) does not match ${geometryPath} (${actualLabelCount})`,
        );
      }
      const actualNodeCount = (geometry.stationNodes ?? []).length;
      if (regionManifest?.stationNodeCount !== actualNodeCount) {
        addIssue(
          issues,
          "GEOMETRY_PROVENANCE_MANIFEST_SVG_SHA",
          manifestPath,
          `${id}.stationNodeCount (${regionManifest?.stationNodeCount}) does not match ${geometryPath} (${actualNodeCount})`,
        );
      }
    } catch (error) {
      addIssue(issues, "GEOMETRY_PROVENANCE_MANIFEST_SVG_SHA", geometryPath, error.message);
    }
  }
}

export function validateBasemapProvenance(repoRoot = REPOSITORY_ROOT) {
  const issues = [];
  const svgShaById = new Map();

  for (const { id, source } of REGION_SOURCES) {
    const svgPath = `tools/route-map/route-map-defs/svg-sources/${source}.svg`;
    try {
      svgShaById.set(id, sha256(readBoundedFile(repoRoot, svgPath)));
    } catch (error) {
      addIssue(issues, "DISPLAY_SVG_PROVENANCE", svgPath, error.message);
    }
  }

  checkDisplaySvgProvenance(repoRoot, issues);
  checkServerRouteBundleContract(repoRoot, svgShaById, issues);
  checkCanonicalRouteMapProvenance(repoRoot, issues);
  checkLightRailGeometrySuccessors(repoRoot, issues);
  checkGeometryProvenanceManifest(repoRoot, svgShaById, issues);

  try {
    issues.push(...scanBasemapFixturePathViolations({ repoRoot }));
  } catch (error) {
    addIssue(issues, "BASEMAP_FIXTURE_PATH_MISMATCH", "tools/route-map", error.message);
  }

  issues.sort(
    (left, right) =>
      left.code.localeCompare(right.code) ||
      left.file.localeCompare(right.file) ||
      left.detail.localeCompare(right.detail),
  );

  return { ok: issues.length === 0, issues };
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const result = validateBasemapProvenance();
  if (!result.ok) {
    for (const issue of result.issues) {
      process.stderr.write(`- [${issue.code}] ${issue.file}: ${issue.detail}\n`);
    }
    process.exitCode = 1;
  } else {
    process.stdout.write(
      "basemap provenance guard: PASS (5 regions, contract/schema, canonical projection, light-rail successors, fixture path hygiene)\n",
    );
  }
}
