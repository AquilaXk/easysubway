#!/usr/bin/env node
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { codepointCompare } from "../lib/codepoint-compare.mjs";
import { isMainModule } from "../lib/is-main-module.mjs";

const scriptPath = fileURLToPath(import.meta.url);
const defaultRoot = path.resolve(path.dirname(scriptPath), "../..");

const LICENSE_DIRECTORIES = [
  "backend/src/main/resources/static/vendor",
  "tools/route-map/vendor",
  "tools/route-map/fonts",
  "apps/mobile/test/assets/fonts",
  "apps/mobile/assets/icons/tabler",
];

// 자체 제작으로 외부 오픈소스 유래가 아닌 모바일 아이콘.
// 새 아이콘을 추가하거나 제3자 자산을 바꿀 때 이 목록과 고지 문서의 파일 목록을 함께 갱신한다.
const SELF_DRAWN_MOBILE_ICONS = [
  "charge",
  "culture_space",
  "diabled_toilet",
  "elevator",
  "kiosk",
  "meeting_point",
  "nursing",
  "realtime_train_marker",
  "station_door_both",
  "station_door_left",
  "station_door_right",
  "station_map_view",
  "station_opposite",
  "station_opposite_blocked",
  "station_platform",
  "station_refresh",
  "station_restroom",
  "wheelchair_lift",
  "wheelchair_lift_accessible",
];

// Tabler 외 제3자 오픈소스 유래 모바일 아이콘(개별 고지 섹션과 REQUIRED_REFERENCED_PATHS로 검증).
const OTHER_NOTICED_MOBILE_ICONS = [
  "journey_subway_front",
];

const REQUIRED_REFERENCED_PATHS = [
  "backend/src/main/resources/static/css/admin-data.css",
  "backend/src/main/resources/static/css/operator-v3.css",
  "backend/src/main/resources/static/icons/admin-symbols.svg",
  "backend/src/main/resources/static/icons/tabler-symbols.svg",
  "apps/mobile/lib/core/ui/app_svg_icon.dart",
  "apps/mobile/lib/features/network_map/domain/flatbush_spatial_index.dart",
  "apps/mobile/assets/icons/journey_subway_front.svg",
  "apps/mobile/assets/illustrations/empty_recent_search_warning.png",
  "apps/mobile/lib/main.dart",
  "apps/mobile/test/app_dependencies_test.dart",
  "backend/gradle/local-maven",
  "backend/quality/egovframe-local-maven-mirror.json",
  "tools/route-map/vec-codec.mjs",
  "tools/route-map/outline-basemap-text.mjs",
  "tools/route-map/merge-basemap-vec-draws.mjs",
  "tools/route-map/fonts/Pretendard-Regular.otf",
  "tools/route-map/fonts/Pretendard-SemiBold.otf",
  "tools/route-map/fonts/Pretendard-Bold.otf",
  "tools/route-map/fonts/Pretendard-ExtraBold.otf",
  "tools/route-map/fonts/Pretendard-Black.otf",
  "tools/route-map/route-map-defs/svg-sources/easy-subway-sma-v4.svg",
  "tools/route-map/route-map-defs/svg-sources/easy-subway-busan-v3.svg",
  "tools/route-map/fixtures/geometry-fixture.svg",
  "tools/ci/flutter-patches/3.44.0-ios-simulator-log-stream-ready.patch",
  "apps/mobile/test/assets/fonts/NanumGothic-Regular.ttf",
];

const VECTOR_GRAPHICS_PACKAGES = [
  "vector_graphics",
  "vector_graphics_codec",
  "vector_graphics_compiler",
];

const MOBILE_LICENSE_REGISTRY_PACKAGES = [
  "empty-recent-search-warning-illustration",
  "bootstrap-icons",
  "material-design-icons",
  "flatbush",
  "tabler-icons",
];

// 저장소에 LICENSE 파일을 두지 않고 이식·번들한 항목의 최소 고지 표기(라이선스·출처·저작권).
// 해당 항목이나 고지 문구를 바꿀 때 이 계약도 함께 갱신한다.
const REQUIRED_NOTICE_MARKERS = [
  { label: "vector_graphics", marker: "Copyright 2013 The Flutter Authors" },
  { label: "Skia Ganesh", marker: "Copyright (c) 2011 Google Inc. All rights reserved." },
  { label: "SVG Repo warning illustration", marker: "https://www.svgrepo.com/svg/501793/warning" },
  { label: "SVG Repo warning illustration copyright", marker: "Copyright (c) 2015 Instructure, Inc." },
  { label: "flatbush", marker: "Copyright (c) 2022, Vladimir Agafonkin" },
  { label: "eGovFrame", marker: "The eGovernment Standard Framework" },
];

const ROUTE_MAP_MANIFEST_PATH = "apps/mobile/assets/datapacks/metro_map_pack/manifest.json";
const EGOVFRAME_MIRROR_MANIFEST_PATH = "backend/quality/egovframe-local-maven-mirror.json";

const MANIFEST_EXCLUDED_ICON_SOURCE_FAMILIES = [
  { label: "Font Awesome", pattern: /font\s*awesome|fortawesome/iu, sourcePrefix: "Font Awesome" },
  { label: "Bootstrap Icons", pattern: /bootstrap\s*icons/iu, sourcePrefix: "Bootstrap Icons" },
  { label: "Material Design Icons", pattern: /material\s*(?:design\s*)?icons/iu, sourcePrefix: "Material Design Icons" },
  { label: "Tabler Icons", pattern: /tabler\s*icons/iu, sourcePrefix: "Tabler Icons" },
];

const MANIFEST_EXCLUDED_BRAND_MARKS = [
  { label: "KTX", pattern: /\bKTX\b/u, svgPattern: /logo-ktx|data-logo="KTX"|aria-label="[^"]*KTX/iu },
  { label: "SRT", pattern: /\bSRT\b/u, svgPattern: /logo-srt|data-logo="SRT"|aria-label="[^"]*SRT/iu },
];

export function checkThirdPartyNotices({
  root = defaultRoot,
  noticesText = null,
  mainDartText = null,
  manifestText = null,
  egovframeMirrorManifestText = null,
} = {}) {
  const noticesPath = path.join(root, "THIRD_PARTY_NOTICES.md");
  const notices = noticesText ?? readFileSync(noticesPath, "utf8");
  const prose = notices.replace(/```[\s\S]*?```/gu, "");
  const documentedPaths = new Set([...prose.matchAll(/`([^`]+)`/gu)].flatMap((match) => expandBraces(match[1])));
  const failures = [];

  const licenseFiles = LICENSE_DIRECTORIES.flatMap((relativeDir) => {
    const absoluteDir = path.join(root, relativeDir);
    if (!existsSync(absoluteDir)) {
      failures.push(`missing license directory: ${relativeDir}`);
      return [];
    }
    return listFiles(absoluteDir)
      .map((relativePath) => path.posix.join(relativeDir, relativePath))
      .filter((relativePath) => isLicenseFile(path.basename(relativePath)));
  });

  for (const relativePath of licenseFiles) {
    const licenseText = readFileSync(path.join(root, relativePath), "utf8").trim();
    if (!notices.includes(licenseText)) {
      failures.push(`license text missing from THIRD_PARTY_NOTICES.md: ${relativePath}`);
    }
  }

  const staticVendorRoot = path.join(root, "backend/src/main/resources/static/vendor");
  if (existsSync(staticVendorRoot)) {
    for (const entry of readdirSync(staticVendorRoot).sort(codepointCompare)) {
      if (!statSync(path.join(staticVendorRoot, entry)).isDirectory()) continue;
      const documentedPrefix = `backend/src/main/resources/static/vendor/${entry}`;
      if (!notices.includes(documentedPrefix)) {
        failures.push(`vendored package missing from THIRD_PARTY_NOTICES.md: ${documentedPrefix}`);
      }
    }
  }

  const routeMapVendorRoot = path.join(root, "tools/route-map/vendor");
  if (existsSync(routeMapVendorRoot)) {
    for (const entry of readdirSync(routeMapVendorRoot).sort(codepointCompare)) {
      if (!statSync(path.join(routeMapVendorRoot, entry)).isDirectory()) continue;
      const documentedPrefix = `tools/route-map/vendor/${entry}`;
      if (!notices.includes(documentedPrefix)) {
        failures.push(`vendored package missing from THIRD_PARTY_NOTICES.md: ${documentedPrefix}`);
      }
    }
  }

  for (const relativePath of REQUIRED_REFERENCED_PATHS) {
    if (!existsSync(path.join(root, relativePath))) {
      failures.push(`noticed asset missing: ${relativePath}`);
    }
    if (!documentedPaths.has(relativePath)) {
      failures.push(`noticed asset path missing from THIRD_PARTY_NOTICES.md: ${relativePath}`);
    }
  }

  const mobileIconsRoot = path.join(root, "apps/mobile/assets/icons");
  const actualMobileIcons = readdirSync(mobileIconsRoot)
    .filter((entry) => entry.endsWith(".svg"))
    .map((entry) => entry.slice(0, -".svg".length))
    .sort(codepointCompare);
  const listedMatch = notices.match(/`apps\/mobile\/assets\/icons\/\{([^}]+)\}\.svg`/u);
  const listedMobileIcons = listedMatch
    ? listedMatch[1].split(",").map((entry) => entry.trim()).sort(codepointCompare)
    : [];
  if (!listedMatch) {
    failures.push("mobile Tabler icon asset list missing from THIRD_PARTY_NOTICES.md");
  }
  if (new Set(listedMobileIcons).size !== listedMobileIcons.length) {
    failures.push("mobile Tabler icon asset list contains duplicates");
  }
  const selfDrawn = new Set(SELF_DRAWN_MOBILE_ICONS);
  const otherNoticed = new Set(OTHER_NOTICED_MOBILE_ICONS);
  const expectedListed = actualMobileIcons.filter((name) => !selfDrawn.has(name) && !otherNoticed.has(name));
  for (const name of listedMobileIcons) {
    if (!actualMobileIcons.includes(name)) {
      failures.push(`mobile Tabler icon asset missing: apps/mobile/assets/icons/${name}.svg`);
    }
  }
  for (const name of expectedListed) {
    if (!listedMobileIcons.includes(name)) {
      failures.push(`mobile Tabler icon asset missing from THIRD_PARTY_NOTICES.md: ${name}.svg`);
    }
  }
  for (const name of otherNoticed) {
    if (!actualMobileIcons.includes(name)) {
      failures.push(`other noticed mobile icon asset missing: apps/mobile/assets/icons/${name}.svg`);
    }
    const assetPath = `apps/mobile/assets/icons/${name}.svg`;
    if (!documentedPaths.has(assetPath)) {
      failures.push(`other noticed mobile icon asset missing from THIRD_PARTY_NOTICES.md: ${assetPath}`);
    }
  }
  for (const name of actualMobileIcons) {
    if (!listedMobileIcons.includes(name) && !selfDrawn.has(name) && !otherNoticed.has(name)) {
      failures.push(`unclassified mobile icon asset: ${name}.svg`);
    }
  }

  if (!notices.includes("Material Design Icons")) {
    failures.push("Material Design Icons notice missing from THIRD_PARTY_NOTICES.md");
  }

  for (const { label, marker } of REQUIRED_NOTICE_MARKERS) {
    if (!notices.includes(marker)) {
      failures.push(`${label} notice marker missing from THIRD_PARTY_NOTICES.md: ${marker}`);
    }
  }

  const svgSourcesRoot = path.join(root, "tools/route-map/route-map-defs/svg-sources");
  const embeddedIconSources = new Set();
  if (existsSync(svgSourcesRoot)) {
    for (const entry of readdirSync(svgSourcesRoot).sort(codepointCompare)) {
      if (!entry.endsWith(".svg")) continue;
      const relativePath = path.posix.join("tools/route-map/route-map-defs/svg-sources", entry);
      const svgText = readFileSync(path.join(svgSourcesRoot, entry), "utf8");
      const matches = [...svgText.matchAll(/data-icon-source="([^"]+)"/gu)];
      if (matches.length === 0) continue;
      if (!documentedPaths.has(relativePath)) {
        failures.push(`route-map SVG with embedded third-party icon missing from THIRD_PARTY_NOTICES.md: ${relativePath}`);
      }
      for (const match of matches) {
        embeddedIconSources.add(match[1]);
      }
    }
  }
  for (const source of [...embeddedIconSources].sort(codepointCompare)) {
    if (source.startsWith("Bootstrap Icons ")) {
      if (!notices.includes("Bootstrap Icons") || !notices.includes("Copyright (c) 2019-2024 The Bootstrap Authors")) {
        failures.push(`Bootstrap Icons notice missing from THIRD_PARTY_NOTICES.md for: ${source}`);
      }
    } else if (!notices.includes(source)) {
      failures.push(`embedded route-map icon source missing from THIRD_PARTY_NOTICES.md: ${source}`);
    }
  }

  const routeMapManifest = JSON.parse(
    manifestText ?? readFileSync(path.join(root, ROUTE_MAP_MANIFEST_PATH), "utf8"),
  );
  let checkedManifestExcludedThirdPartyContent = 0;
  for (const map of Array.isArray(routeMapManifest.maps) ? routeMapManifest.maps : []) {
    const excluded = map?.license?.excludedThirdPartyContent;
    if (excluded === undefined) continue;
    const mapId = map?.id ?? "(unknown)";
    if (!Array.isArray(excluded)) {
      failures.push(`manifest excludedThirdPartyContent must be an array: ${mapId}`);
      continue;
    }
    const sourceUrl = map?.source_url;
    let sourceRelativePath = null;
    let sourceSvgText = null;
    if (typeof sourceUrl === "string" && sourceUrl.startsWith("internal:")) {
      const suffix = sourceUrl.slice("internal:".length);
      if (suffix.length > 0 && !path.isAbsolute(suffix) && !suffix.split(/[\\/]/u).includes("..")) {
        sourceRelativePath = path.posix.join("tools", suffix);
        const absoluteSourcePath = path.join(root, sourceRelativePath);
        if (existsSync(absoluteSourcePath)) {
          sourceSvgText = readFileSync(absoluteSourcePath, "utf8");
        }
      }
    }
    if (sourceSvgText === null) {
      failures.push(`manifest map source SVG not found for ${mapId}: ${sourceUrl ?? "(missing source_url)"}`);
      continue;
    }
    const iconSources = [...sourceSvgText.matchAll(/data-icon-source="([^"]+)"/gu)].map((match) => match[1]);
    for (const entry of excluded) {
      if (typeof entry !== "string" || entry.trim() === "") {
        failures.push(`manifest excludedThirdPartyContent entry must be a non-empty string: ${mapId}`);
        continue;
      }
      checkedManifestExcludedThirdPartyContent += 1;
      for (const family of MANIFEST_EXCLUDED_ICON_SOURCE_FAMILIES) {
        if (!family.pattern.test(entry)) continue;
        if (!iconSources.some((source) => source.startsWith(family.sourcePrefix))) {
          failures.push(
            `manifest excludedThirdPartyContent icon source mismatch for ${mapId}: ${family.label} is not embedded in ${sourceRelativePath}`,
          );
        }
      }
      for (const brand of MANIFEST_EXCLUDED_BRAND_MARKS) {
        if (!brand.pattern.test(entry)) continue;
        if (!brand.svgPattern.test(sourceSvgText)) {
          failures.push(
            `manifest excludedThirdPartyContent brand mark mismatch for ${mapId}: ${brand.label} is not embedded in ${sourceRelativePath}`,
          );
        }
      }
    }
  }

  const flutterPatchesRoot = path.join(root, "tools/ci/flutter-patches");
  let checkedFlutterPatches = 0;
  if (existsSync(flutterPatchesRoot)) {
    for (const entry of readdirSync(flutterPatchesRoot).sort(codepointCompare)) {
      if (!entry.endsWith(".patch")) continue;
      checkedFlutterPatches += 1;
      const relativePath = path.posix.join("tools/ci/flutter-patches", entry);
      if (!documentedPaths.has(relativePath)) {
        failures.push(`Flutter patch missing from THIRD_PARTY_NOTICES.md: ${relativePath}`);
      }
    }
  }
  if (checkedFlutterPatches > 0 && !notices.includes("Copyright 2014 The Flutter Authors. All rights reserved.")) {
    failures.push("Flutter SDK BSD-3-Clause notice missing from THIRD_PARTY_NOTICES.md");
  }

  const mobileMainDart =
    mainDartText ?? readFileSync(path.join(root, "apps/mobile/lib/main.dart"), "utf8");
  for (const packageName of MOBILE_LICENSE_REGISTRY_PACKAGES) {
    if (!mobileMainDart.includes(`['${packageName}']`)) {
      failures.push(`mobile license registry entry missing: ${packageName}`);
    }
  }

  const pubspecLock = readFileSync(path.join(root, "apps/mobile/pubspec.lock"), "utf8");
  const lockedVersions = {};
  for (const packageName of VECTOR_GRAPHICS_PACKAGES) {
    const version = lockedPubVersion(pubspecLock, packageName);
    if (!version) {
      failures.push(`pubspec.lock entry missing: ${packageName}`);
      continue;
    }
    lockedVersions[packageName] = version;
    if (!notices.includes(`\`${packageName}\` ${version}`)) {
      failures.push(`locked version not documented for ${packageName}: ${version}`);
    }
  }

  const gradleLock = readFileSync(path.join(root, "backend/gradle.lockfile"), "utf8");
  if (!/^com\.google\.guava:guava:/mu.test(gradleLock)) {
    failures.push("backend/gradle.lockfile is missing the documented Guava dependency");
  }
  if (!notices.includes("google/guava")) {
    failures.push("Guava notice missing from THIRD_PARTY_NOTICES.md");
  }

  const egovframeMirrorManifest = JSON.parse(
    egovframeMirrorManifestText ?? readFileSync(path.join(root, EGOVFRAME_MIRROR_MANIFEST_PATH), "utf8"),
  );
  const egovframeArtifacts = new Set();
  for (const artifact of Array.isArray(egovframeMirrorManifest.artifacts) ? egovframeMirrorManifest.artifacts : []) {
    const coordinate = artifact?.coordinate;
    if (typeof coordinate !== "string" || coordinate.trim() === "") {
      failures.push("eGovFrame local Maven mirror artifact coordinate missing");
      continue;
    }
    egovframeArtifacts.add(coordinate);
    if (!notices.includes(coordinate)) {
      failures.push(`eGovFrame artifact missing from THIRD_PARTY_NOTICES.md: ${coordinate}`);
    }
  }
  if (egovframeArtifacts.size === 0) {
    failures.push("eGovFrame local Maven mirror manifest has no artifacts");
  }

  if (failures.length > 0) {
    throw new Error(failures.join("\n"));
  }
  return {
    checkedLicenseFiles: licenseFiles.length,
    tablerMobileIcons: listedMobileIcons.length,
    otherNoticedMobileIcons: actualMobileIcons.filter((name) => otherNoticed.has(name)).length,
    selfDrawnMobileIcons: actualMobileIcons.filter((name) => selfDrawn.has(name)).length,
    embeddedSvgIconSources: [...embeddedIconSources].sort(codepointCompare),
    flutterPatches: checkedFlutterPatches,
    vectorGraphicsVersions: lockedVersions,
    mobileLicenseRegistryPackages: [...MOBILE_LICENSE_REGISTRY_PACKAGES],
    requiredNoticeMarkers: REQUIRED_NOTICE_MARKERS.length,
    egovframeArtifacts: egovframeArtifacts.size,
    manifestExcludedThirdPartyContent: checkedManifestExcludedThirdPartyContent,
  };
}

function listFiles(directory, prefix = "") {
  const files = [];
  for (const entry of readdirSync(directory).sort(codepointCompare)) {
    const absolutePath = path.join(directory, entry);
    const relativePath = prefix ? path.posix.join(prefix, entry) : entry;
    if (statSync(absolutePath).isDirectory()) {
      files.push(...listFiles(absolutePath, relativePath));
    } else {
      files.push(relativePath);
    }
  }
  return files;
}

function expandBraces(token) {
  const start = token.indexOf("{");
  if (start < 0) return [token];
  const end = token.indexOf("}", start);
  if (end < 0) return [token];
  const prefix = token.slice(0, start);
  const suffix = token.slice(end + 1);
  return token
    .slice(start + 1, end)
    .split(",")
    .flatMap((part) => expandBraces(`${prefix}${part}${suffix}`));
}

function isLicenseFile(fileName) {
  return fileName === "LICENSE"
    || fileName === "COPYING"
    || fileName.endsWith("-COPYING")
    || /^OFL.*\.txt$/u.test(fileName);
}

function lockedPubVersion(lockText, packageName) {
  const lines = lockText.split(/\r?\n/u);
  const start = lines.findIndex((line) => line === `  ${packageName}:`);
  if (start < 0) return null;
  for (let index = start + 1; index < lines.length; index += 1) {
    const line = lines[index];
    if (/^  \S/u.test(line)) break;
    const match = line.match(/^    version: "([^"]+)"$/u);
    if (match) return match[1];
  }
  return null;
}

if (isMainModule(import.meta.url)) {
  const rootIndex = process.argv.indexOf("--root");
  let root = defaultRoot;
  if (rootIndex >= 0) {
    const candidate = process.argv[rootIndex + 1];
    if (!candidate || candidate.startsWith("--")) {
      throw new Error("--root requires a directory path");
    }
    root = path.resolve(candidate);
  }
  const result = checkThirdPartyNotices({ root });
  console.log(`third-party notices ok: ${JSON.stringify(result)}`);
}
