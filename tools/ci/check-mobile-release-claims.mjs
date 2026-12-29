#!/usr/bin/env node
import { readdir, readFile, stat } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { canonicalScopeHash } from "../datapack/build-launch-denominator-report.mjs";

export const REGION_DISPLAY_ORDER = Object.freeze([
  "capital",
  "busan",
  "daegu",
  "daejeon",
  "gwangju",
]);

export const REGION_LABELS_KO = Object.freeze({
  capital: "수도권",
  busan: "부산",
  daegu: "대구",
  daejeon: "대전",
  gwangju: "광주",
});

export function deriveExpectedSupportRegionKo(scope) {
  const verifiedRegions = scope?.verifiedAccessibilityScope?.regionIds;
  const routingRegions = scope?.routingLaunchScope?.regionIds;
  if (!isNonEmptyUniqueStrings(verifiedRegions)) {
    throw new Error("production scope verifiedAccessibilityScope.regionIds must be a non-empty unique string array");
  }
  if (!isNonEmptyUniqueStrings(routingRegions)) {
    throw new Error("production scope routingLaunchScope.regionIds must be a non-empty unique string array");
  }
  const verifiedSet = new Set(verifiedRegions);
  if (verifiedRegions.length !== routingRegions.length || routingRegions.some((id) => !verifiedSet.has(id))) {
    throw new Error("production scope verifiedAccessibilityScope.regionIds must match routingLaunchScope.regionIds");
  }
  for (const regionId of verifiedRegions) {
    if (!Object.hasOwn(REGION_LABELS_KO, regionId)) {
      throw new Error(`unsupported regionId in production scope: ${regionId}`);
    }
  }
  return REGION_DISPLAY_ORDER
    .filter((regionId) => verifiedSet.has(regionId))
    .map((regionId) => REGION_LABELS_KO[regionId])
    .join(", ");
}

export async function checkMobileReleaseClaims({
  root = process.cwd(),
  config = "release/product-gates/forbidden-release-claims.json",
} = {}) {
  const resolvedRoot = path.resolve(root);
  const configPath = path.resolve(resolvedRoot, config);
  const parsedConfig = JSON.parse(await readFile(configPath, "utf8"));
  const scope = JSON.parse(await readFile(path.resolve(resolvedRoot, parsedConfig.scopeSource), "utf8"));
  const supportedClaimKo = scope.verifiedAccessibilityScope?.supportedClaimKo;
  if (typeof supportedClaimKo !== "string" || !supportedClaimKo.trim()) {
    throw new Error("production scope supportedClaimKo missing");
  }
  const expectedSupportRegionKo = deriveExpectedSupportRegionKo(scope);
  const expectedRoutingLaunchScopeKo = `${expectedSupportRegionKo} 도시철도 길찾기`;

  const allowedPhrasesKo = parsedConfig.allowedPhrasesKo ?? [];
  const failures = [];
  for (const target of parsedConfig.scanTargets ?? []) {
    for (const file of await targetFiles(resolvedRoot, target)) {
      const rawText = await scanText(file, target);
      // 허용 구절(시설명 등)을 먼저 전부 치환 제거한 뒤 남은 텍스트에서 금지 표현을 검사한다.
      let text = rawText;
      for (const phrase of allowedPhrasesKo) {
        text = text.split(phrase).join("");
      }
      for (const claim of parsedConfig.forbiddenClaimsKo ?? []) {
        if (text.includes(claim)) {
          failures.push(`${path.relative(resolvedRoot, file)} contains forbidden release claim: ${claim}`);
        }
      }
    }
  }

  const play = JSON.parse(
    await readFile(path.resolve(resolvedRoot, "apps/mobile/release/play-store-submission-content.json"), "utf8"),
  );
  // production-datapack-scope.json의 supportedClaimKo는 내부 거버넌스 상태 문구("운영 evidence 검증 전")를 담고,
  // Play 등록정보 koreanListing에는 사용자 대면 권역 문구만 노출한다(store-documents-truthfulness 계약과 일치).
  if (play.koreanListing?.supportRegionKo !== expectedSupportRegionKo) {
    failures.push(`play-store supportRegionKo must match production scope regions: ${expectedSupportRegionKo}`);
  }
  if (play.koreanListing?.routingLaunchScopeKo !== expectedRoutingLaunchScopeKo) {
    failures.push(`play-store routingLaunchScopeKo must match production scope regions: ${expectedRoutingLaunchScopeKo}`);
  }
  if (play.verifiedAccessibilityScopeId !== scope.verifiedAccessibilityScope?.id) {
    failures.push("play-store verifiedAccessibilityScopeId must match verified accessibility scope");
  }
  if (play.verifiedAccessibilityScopeSha256 !== canonicalScopeHash(scope.verifiedAccessibilityScope)) {
    failures.push("play-store verifiedAccessibilityScopeSha256 must match canonical verified accessibility scope");
  }
  if (play.launchScopeId !== scope.routingLaunchScope?.id) {
    failures.push("play-store launchScopeId must match routing launch scope");
  }
  if (play.launchScopeSha256 !== canonicalScopeHash(scope.routingLaunchScope)) {
    failures.push("play-store launchScopeSha256 must match canonical routing launch scope");
  }
  if (play.nationwideRoadmapScopeId !== scope.nationwideRoadmapScope?.id) {
    failures.push("play-store nationwideRoadmapScopeId must match nationwide roadmap scope");
  }
  if (play.nationwideRoadmapScopeSha256 !== canonicalScopeHash(scope.nationwideRoadmapScope)) {
    failures.push("play-store nationwideRoadmapScopeSha256 must match canonical nationwide roadmap scope");
  }
  if (play.identityLinkageMatrixSha256 !== canonicalScopeHash(scope.identityMatrix)) {
    failures.push("play-store identityLinkageMatrixSha256 must match canonical identity linkage matrix");
  }

  if (failures.length > 0) throw new Error(failures.join("\n"));
  return {
    scopeId: scope.verifiedAccessibilityScope.id,
    supportedClaimKo,
    expectedSupportRegionKo,
    expectedRoutingLaunchScopeKo,
  };
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const result = await checkMobileReleaseClaims({
    root: args.get("root") ?? process.cwd(),
    config: args.get("config") ?? "release/product-gates/forbidden-release-claims.json",
  });
  console.log(`mobile release claim scan passed: ${result.expectedSupportRegionKo} (${result.scopeId})`);
}

function isNonEmptyUniqueStrings(values) {
  return Array.isArray(values)
    && values.length > 0
    && values.every((value) => typeof value === "string" && value.trim().length > 0)
    && new Set(values).size === values.length;
}

async function targetFiles(root, target) {
  const targetPath = path.resolve(root, target.path);
  const targetStat = await stat(targetPath);
  if (!targetStat.isDirectory()) return [targetPath];
  const files = [];
  const pending = [targetPath];
  while (pending.length > 0) {
    const current = pending.pop();
    for (const entry of await readdir(current, { withFileTypes: true })) {
      const entryPath = path.join(current, entry.name);
      if (entry.isDirectory()) pending.push(entryPath);
      else if ((target.extensions ?? []).includes(path.extname(entry.name))) files.push(entryPath);
    }
  }
  return files;
}

async function scanText(file, target) {
  const source = await readFile(file, "utf8");
  if (!target.jsonPointers) return source;
  const parsed = JSON.parse(source);
  return target.jsonPointers.map((pointer) => stringsAtPointer(parsed, pointer).join("\n")).join("\n");
}

function stringsAtPointer(value, pointer) {
  const target = pointer.split("/").slice(1).reduce((cursor, part) => cursor?.[part], value);
  const strings = [];
  collectStrings(target, strings);
  return strings;
}

function collectStrings(value, strings) {
  if (typeof value === "string") strings.push(value);
  else if (Array.isArray(value)) value.forEach((item) => collectStrings(item, strings));
  else if (value && typeof value === "object") Object.values(value).forEach((item) => collectStrings(item, strings));
}

function parseArgs(argv) {
  const args = new Map();
  for (let index = 0; index < argv.length; index += 2) {
    const key = argv[index];
    const value = argv[index + 1];
    if (!key?.startsWith("--") || value === undefined || value.startsWith("--")) {
      throw new Error(`invalid argument near ${key ?? "<end>"}`);
    }
    args.set(key.slice(2), value);
  }
  return args;
}

const isMainModule = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMainModule) {
  await main();
}
