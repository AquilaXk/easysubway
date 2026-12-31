#!/usr/bin/env node
// push 전 검사: 작업 트리에서 후보 입력 매니페스트의 고정 바이트와 달라진 항목이 있으면,
// 그 항목의 고정 sha256 객체가 공개 읽기 경로에 실제로 있는지 확인한다.
// 고정 입력과 작업 트리가 모두 같으면 그 바이트를 그대로 읽으므로(다운로드 없음) 저장소를 확인하지 않는다.
// 사용: node tools/datapack/verify-candidate-input-objects.mjs [--base-url <https-origin>]
import { readFile } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";

import {
  CANDIDATE_INPUT_MANIFEST_PATH,
  assertCandidateInputObjectsReadable,
  candidateInputStaleEntries,
  parseCandidateInputManifest,
} from "./lib/candidate-input-bundle.mjs";
import { HOME_MINIO_PUBLIC_BASE_URL } from "./lib/home-minio-endpoint.mjs";

const ROOT = path.resolve(import.meta.dirname, "../..");

export async function verifyCandidateInputObjects({
  repositoryRoot = ROOT, baseUrl = HOME_MINIO_PUBLIC_BASE_URL, fetchImpl = fetch,
} = {}) {
  const readLocal = (relative) => readFile(path.join(repositoryRoot, relative));
  const manifest = parseCandidateInputManifest(await readLocal(CANDIDATE_INPUT_MANIFEST_PATH));
  const stale = await candidateInputStaleEntries({ manifest, readLocal });
  if (stale.length === 0) return { stalePaths: [], verified: 0 };
  await assertCandidateInputObjectsReadable({ manifest, entries: stale, baseUrl, fetchImpl });
  return { stalePaths: stale.map(({ path: relative }) => relative), verified: stale.length };
}

function parseBaseUrl(argv) {
  let baseUrl = HOME_MINIO_PUBLIC_BASE_URL;
  for (let index = 0; index < argv.length; index += 2) {
    if (argv[index] !== "--base-url" || typeof argv[index + 1] !== "string") {
      throw new Error("usage: verify-candidate-input-objects.mjs [--base-url <https-origin>]");
    }
    baseUrl = argv[index + 1];
  }
  return baseUrl;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  try {
    const result = await verifyCandidateInputObjects({ baseUrl: parseBaseUrl(process.argv.slice(2)) });
    process.stdout.write(`${JSON.stringify(result)}\n`);
  } catch (error) {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 1;
  }
}
