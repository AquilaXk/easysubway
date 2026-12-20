#!/usr/bin/env node
import { lstatSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { isDeepStrictEqual } from "node:util";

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
  /(?:^|\/)metro_map_pack\/basemap(?:$|\/)|(?:^|\/)basemap(?:\/|$)|line-overlays\.json|\.(?:text|outlined)\.vec$|\.vec$/iu;
const BASEMAP_ARG_IDENTIFIER_PATTERN = /(?:basemap|displaySvg|lineOverlay)/iu;
const FIXTURE_BASEMAP_LITERAL_PATTERN =
  /\.external\/mobile-fixture[\s\S]*?(?:metro_map_pack\/basemap|basemap\/)/iu;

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

export function scanBasemapFixturePathViolations({
  repoRoot = REPOSITORY_ROOT,
  routeMapFiles = null,
  maxSourceBytes = MAX_SOURCE_BYTES,
} = {}) {
  const files = routeMapFiles ?? collectRouteMapJsFiles(repoRoot, maxSourceBytes);
  const issues = [];

  for (const relPath of Object.keys(files).sort()) {
    const source = files[relPath];
    if (typeof source !== "string") continue;
    const tokens = tokenizeJs(source);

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
        let depth = 0;
        let matchedArg = null;
        for (let j = i + 1; j < tokens.length; j += 1) {
          const inner = tokens[j];
          if (inner.type === "punct" && inner.value === "(") {
            depth += 1;
            continue;
          }
          if (inner.type === "punct" && inner.value === ")") {
            depth -= 1;
            if (depth === 0) break;
            continue;
          }
          if (inner.type === "string") {
            const lit = unquoteJsStringToken(inner.value);
            if (BASEMAP_PATH_STRING_PATTERN.test(lit)) {
              matchedArg = `"${lit}"`;
              break;
            }
          } else if (inner.type === "id" && BASEMAP_ARG_IDENTIFIER_PATTERN.test(inner.value)) {
            matchedArg = inner.value;
            break;
          }
        }
        if (matchedArg !== null) {
          addIssue(
            issues,
            "BASEMAP_FIXTURE_PATH_MISMATCH",
            relPath,
            `${tok.value}(...) must not resolve live basemap assets via pinned mobile fixture (matched ${matchedArg})`,
          );
        }
      }
    }
  }

  return issues;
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
    if (candidates !== null) {
      const candidate = candidateEntries.find((item) => item?.id === sourceId);
      const candidateEvidence = candidate?.evidence;
      if (candidateEvidence?.schematicGeometrySha256 !== geometrySha) {
        addIssue(
          issues,
          "LIGHT_RAIL_GEOMETRY_SUCCESSOR_SHA",
          candidatesPath,
          `${sourceId} evidence.schematicGeometrySha256 (${candidateEvidence?.schematicGeometrySha256}) does not match ${geometryPath} (${geometrySha})`,
        );
      }
      if (candidateEvidence?.evidenceArtifact !== evidence.snapshotPath) {
        addIssue(
          issues,
          "LIGHT_RAIL_GEOMETRY_SUCCESSOR_SHA",
          candidatesPath,
          `${sourceId} evidence.evidenceArtifact (${candidateEvidence?.evidenceArtifact}) does not match inventory snapshotPath (${evidence.snapshotPath})`,
        );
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
    const manifestSha = manifest?.regions?.[id]?.sourceSvgSha256;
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
