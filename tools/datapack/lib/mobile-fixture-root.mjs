import { existsSync } from "node:fs";
import path from "node:path";

// 단일 모노레포에서 live `apps/mobile`을 덮어쓰지 않도록 data 고정 Mobile fixture는
// gitignored `.external/mobile-fixture/apps/mobile` 아래에만 격리 스테이징한다.
export const MOBILE_FIXTURE_PARENT_RELATIVE_DIR = ".external/mobile-fixture/apps";
export const MOBILE_FIXTURE_RELATIVE_DIR = ".external/mobile-fixture/apps/mobile";

export function resolveMobileFixtureDir(repositoryRoot) {
  return path.join(path.resolve(repositoryRoot), MOBILE_FIXTURE_RELATIVE_DIR);
}

export function resolveMobileFixturePath(repositoryRoot, ...segments) {
  return path.join(resolveMobileFixtureDir(repositoryRoot), ...segments);
}

/**
 * 스테이징된 `.external/mobile-fixture/apps/mobile/<segments>`가 있으면 그 경로를 쓰고,
 * 격리된 임시 테스트 디렉터리처럼 legacy `apps/mobile/<segments>`만 존재할 때만 그 경로를 돌려준다.
 */
export function resolveMobileFixtureOrLegacyPath(repositoryRoot, ...segments) {
  const fixturePath = resolveMobileFixturePath(repositoryRoot, ...segments);
  if (existsSync(fixturePath)) {
    return fixturePath;
  }
  return path.join(path.resolve(repositoryRoot), "apps/mobile", ...segments);
}

export function resolveMobileFixtureOrLegacyRelPath(repositoryRoot, ...segments) {
  const fixtureRel = path.posix.join(MOBILE_FIXTURE_RELATIVE_DIR, ...segments);
  if (existsSync(path.join(path.resolve(repositoryRoot), fixtureRel))) {
    return fixtureRel;
  }
  return path.posix.join("apps/mobile", ...segments);
}

export function resolveMobileRepoRelativePath(repositoryRoot, repoRelPath) {
  const normalized = String(repoRelPath ?? "").replace(/^\/+/, "");
  if (normalized.startsWith("apps/mobile/")) {
    return resolveMobileFixtureOrLegacyPath(repositoryRoot, normalized.slice("apps/mobile/".length));
  }
  return path.join(path.resolve(repositoryRoot), normalized);
}

/**
 * 격리 스테이징 경로(`.external/mobile-fixture/apps/mobile/...`)를
 * 산출물 메타데이터용 정본 논리 경로(`apps/mobile/...`)로 되돌린다.
 */
export function toLogicalMobileRelPath(relPath) {
  const normalized = String(relPath ?? "").replace(/\\/g, "/").replace(/^\/+/, "");
  const prefix = `${MOBILE_FIXTURE_RELATIVE_DIR}/`;
  if (normalized.startsWith(prefix)) {
    return `apps/mobile/${normalized.slice(prefix.length)}`;
  }
  return normalized;
}
