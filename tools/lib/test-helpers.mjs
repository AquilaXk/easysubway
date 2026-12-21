import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

/** 임시 디렉터리를 만들고 테스트가 끝나면 정리하도록 등록한다. */
export async function createTempDirectory(testContext, prefix, { parent = tmpdir(), cleanupOptions = {} } = {}) {
  const directory = await mkdtemp(path.join(parent, prefix));
  testContext.after(() => rm(directory, { recursive: true, force: true, ...cleanupOptions }));
  return directory;
}
