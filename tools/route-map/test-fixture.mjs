// route-map 계약 테스트가 읽는 기본 pack은 Data CI와 같은 pinned Mobile fixture다.
// 로컬에서 fixture를 stage하지 않으면 resolveBundledRouteMapPackPath가 live
// nationwide 팩으로 폴백해 같은 테스트가 환경에 따라 다른 팩을 검증한다. 여러
// 테스트 파일이 병렬로 실행돼도 fixture를 한 번만 stage하도록 디렉터리 잠금으로
// 직렬화한다.
import { mkdirSync, rmSync } from "node:fs";
import path from "node:path";
import { stageLocalMobileFixture } from "../ci/stage-local-mobile-fixture.mjs";

const root = path.resolve(import.meta.dirname, "../..");
const lockDir = path.join(root, ".external", "mobile-fixture-stage.lock");
const lockTimeoutMs = 120_000;
const lockPollMs = 50;
const sleepCell = new Int32Array(new SharedArrayBuffer(4));

function sleepSync(ms) {
  Atomics.wait(sleepCell, 0, 0, ms);
}

export function ensureRouteMapFixture() {
  mkdirSync(path.dirname(lockDir), { recursive: true });
  const deadline = Date.now() + lockTimeoutMs;
  for (;;) {
    try {
      mkdirSync(lockDir);
      break;
    } catch (error) {
      if (error?.code !== "EEXIST") throw error;
      if (Date.now() > deadline) {
        throw new Error("timed out waiting for mobile fixture staging lock");
      }
      sleepSync(lockPollMs);
    }
  }
  try {
    return stageLocalMobileFixture({ repositoryRoot: root });
  } finally {
    rmSync(lockDir, { recursive: true, force: true });
  }
}
