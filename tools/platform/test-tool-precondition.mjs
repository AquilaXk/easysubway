import assert from "node:assert/strict";

export function isStrictPlatformToolEnv(env = process.env) {
  return (
    env.CI === "true"
    || env.GITHUB_ACTIONS === "true"
    || env.EASYSUBWAY_STRICT_PLATFORM_TOOLS === "1"
  );
}

/**
 * CI(또는 EASYSUBWAY_STRICT_PLATFORM_TOOLS=1)에서는 필수 플랫폼 도구 부재를
 * silent skip으로 통과시키지 않고 fail-closed로 실패시킨다.
 * 로컬 개발 머신(예: macOS에서 /usr/bin/flock 또는 docker compose 미설치)에서만
 * 명시적 사유와 함께 skip 옵션을 반환한다.
 */
export function createPlatformToolGuard({ toolName, available, reason, env = process.env }) {
  if (available) {
    return {
      testOptions: {},
      assertAvailable() {},
    };
  }
  if (isStrictPlatformToolEnv(env)) {
    const message = `required platform tool "${toolName}" is missing in CI/strict mode: ${reason}`;
    return {
      testOptions: {},
      assertAvailable() {
        assert.fail(message);
      },
    };
  }
  return {
    testOptions: { skip: `${reason} (local-only skip; fails closed in CI)` },
    assertAvailable() {},
  };
}
