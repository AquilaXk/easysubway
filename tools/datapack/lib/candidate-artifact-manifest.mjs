import { createHash } from "node:crypto";
import { lstat, readdir, readFile } from "node:fs/promises";
import path from "node:path";

import { sha256 } from "../../lib/hash.mjs";

export const CANDIDATE_ARTIFACT_MANIFEST_PATH = "candidate-artifact-manifest.json";
export const CANDIDATE_ARTIFACT_MANIFEST_ARTIFACT_KIND = "datapack-candidate-artifact-manifest";

const MANIFEST_KEYS = [
  "schemaVersion", "artifactKind", "candidateId", "releaseSequence", "candidateCommitSha",
  "candidateBuildSpecSha256", "releaseRequestSha256", "candidateInputManifestSha256", "files",
];
const FILE_KEYS = ["path", "sha256", "byteSize"];
const SHA256 = /^[a-f0-9]{64}$/u;
const COMMIT_SHA = /^[a-f0-9]{40}$/u;

const compare = (left, right) => (left < right ? -1 : left > right ? 1 : 0);
const sameKeys = (value, keys) => value !== null && typeof value === "object" && !Array.isArray(value)
  && JSON.stringify(Object.keys(value).sort(compare)) === JSON.stringify([...keys].sort(compare));

function invalid() {
  throw new Error("CANDIDATE_ARTIFACT_MANIFEST_INVALID");
}

function validRelativePath(value) {
  return typeof value === "string" && value.length > 0 && !path.isAbsolute(value) && !value.includes("\\")
    && path.posix.normalize(value) === value && !value.split("/").includes("..");
}

function toBuffer(bytes) {
  if (Buffer.isBuffer(bytes)) return bytes;
  if (typeof bytes === "string" || bytes instanceof Uint8Array) return Buffer.from(bytes);
  throw new Error("CANDIDATE_ARTIFACT_MANIFEST_INVALID");
}

function validateManifest(manifest) {
  if (!sameKeys(manifest, MANIFEST_KEYS) || manifest.schemaVersion !== 1
    || manifest.artifactKind !== CANDIDATE_ARTIFACT_MANIFEST_ARTIFACT_KIND
    || typeof manifest.candidateId !== "string" || manifest.candidateId.length === 0
    || !Number.isSafeInteger(manifest.releaseSequence) || manifest.releaseSequence < 1
    || !COMMIT_SHA.test(manifest.candidateCommitSha ?? "")
    || ![manifest.candidateBuildSpecSha256, manifest.releaseRequestSha256, manifest.candidateInputManifestSha256]
      .every((digest) => SHA256.test(digest ?? ""))
    || !Array.isArray(manifest.files) || manifest.files.length === 0) invalid();
  manifest.files.forEach((entry, index) => {
    if (!sameKeys(entry, FILE_KEYS) || !validRelativePath(entry.path) || !SHA256.test(entry.sha256 ?? "")
      || !Number.isSafeInteger(entry.byteSize) || entry.byteSize < 0
      || entry.path === CANDIDATE_ARTIFACT_MANIFEST_PATH
      || (index > 0 && compare(manifest.files[index - 1].path, entry.path) >= 0)) invalid();
  });
  return manifest;
}

export function buildCandidateArtifactManifest({
  candidateId, releaseSequence, candidateCommitSha, candidateBuildSpecSha256, releaseRequestSha256,
  candidateInputManifestSha256, entries,
}) {
  return validateManifest({
    schemaVersion: 1,
    artifactKind: CANDIDATE_ARTIFACT_MANIFEST_ARTIFACT_KIND,
    candidateId,
    releaseSequence,
    candidateCommitSha,
    candidateBuildSpecSha256,
    releaseRequestSha256,
    candidateInputManifestSha256,
    files: [...(entries ?? [])].map(({ path: relative, sha256: digest, byteSize }) => ({
      path: relative, sha256: digest, byteSize,
    })).sort((left, right) => compare(left.path, right.path)),
  });
}

export function parseCandidateArtifactManifest(bytes) {
  let manifest;
  try {
    manifest = JSON.parse(toBuffer(bytes).toString("utf8"));
  } catch {
    invalid();
  }
  return validateManifest(manifest);
}

export function serializeCandidateArtifactManifest(manifest) {
  return `${JSON.stringify(validateManifest(manifest), null, 2)}\n`;
}

export function candidateArtifactManifestDigest(manifest) {
  return sha256(Buffer.from(serializeCandidateArtifactManifest(manifest)));
}

/** 같은 digest면 같은 artifact다. 재실행은 CHANGED가 아니라 NO_CHANGE로 판정한다. */
export function compareCandidateArtifactManifests(left, right) {
  return candidateArtifactManifestDigest(left) === candidateArtifactManifestDigest(right) ? "NO_CHANGE" : "CHANGED";
}

export async function collectCandidateArtifactEntries(root, { exclude = [] } = {}) {
  const excluded = new Set([CANDIDATE_ARTIFACT_MANIFEST_PATH, ...exclude].map((relative) => path.posix.normalize(relative)));
  const entries = [];
  const walk = async (directory) => {
    const names = await readdir(directory, { withFileTypes: true });
    for (const item of names) {
      const target = path.join(directory, item.name);
      const relative = path.relative(root, target).split(path.sep).join("/");
      const stats = await lstat(target);
      if (stats.isSymbolicLink()) throw new Error(`CANDIDATE_ARTIFACT_SYMLINK: ${relative}`);
      if (stats.isDirectory()) {
        await walk(target);
      } else if (stats.isFile()) {
        if (excluded.has(relative)) continue;
        const bytes = await readFile(target);
        entries.push({ path: relative, sha256: sha256(bytes), byteSize: bytes.length });
      } else {
        throw new Error(`CANDIDATE_ARTIFACT_ENTRY_INVALID: ${relative}`);
      }
    }
  };
  await walk(root);
  return entries.sort((left, right) => compare(left.path, right.path));
}

async function listArtifactPaths(root) {
  const paths = [];
  const walk = async (directory) => {
    const names = await readdir(directory, { withFileTypes: true });
    for (const item of names) {
      const target = path.join(directory, item.name);
      const relative = path.relative(root, target).split(path.sep).join("/");
      const stats = await lstat(target);
      if (stats.isSymbolicLink()) throw new Error(`CANDIDATE_ARTIFACT_SYMLINK: ${relative}`);
      if (stats.isDirectory()) {
        await walk(target);
      } else if (stats.isFile()) {
        paths.push(relative);
      } else {
        throw new Error(`CANDIDATE_ARTIFACT_ENTRY_INVALID: ${relative}`);
      }
    }
  };
  await walk(root);
  return paths.sort(compare);
}

export async function verifyCandidateArtifactManifest({ manifest, root, read = (relative) => readFile(path.join(root, relative)) }) {
  const validated = validateManifest(manifest);
  if (root !== undefined) {
    const rootStats = await lstat(root);
    if (!rootStats.isDirectory() || rootStats.isSymbolicLink()) {
      throw new Error("CANDIDATE_ARTIFACT_ROOT_INVALID");
    }
    const expected = validated.files.map((entry) => entry.path);
    const actual = (await listArtifactPaths(root)).filter((relative) => relative !== CANDIDATE_ARTIFACT_MANIFEST_PATH);
    if (JSON.stringify(actual) !== JSON.stringify(expected)) {
      const unexpected = actual.find((relative) => !expected.includes(relative));
      const missing = expected.find((relative) => !actual.includes(relative));
      throw new Error(`CANDIDATE_ARTIFACT_ENTRY_INVALID: ${unexpected ?? missing}`);
    }
  }
  let totalBytes = 0;
  for (const entry of validated.files) {
    const bytes = toBuffer(await read(entry.path));
    if (bytes.length !== entry.byteSize || sha256(bytes) !== entry.sha256) {
      throw new Error(`CANDIDATE_ARTIFACT_FILE_MISMATCH: ${entry.path}`);
    }
    totalBytes += bytes.length;
  }
  return {
    digest: candidateArtifactManifestDigest(validated),
    candidateCommitSha: validated.candidateCommitSha,
    candidateId: validated.candidateId,
    releaseSequence: validated.releaseSequence,
    fileCount: validated.files.length,
    totalBytes,
  };
}

/** 후보 artifact 안의 manifest와 현재 저장소의 후보 파일이 같은 후보를 가리키는지 확인한다. */
export async function verifyCandidateArtifactBinding({
  manifest, repositoryFiles: { buildSpecBytes, releaseRequestBytes, inputManifestBytes },
}) {
  const validated = validateManifest(manifest);
  if (sha256(toBuffer(buildSpecBytes)) !== validated.candidateBuildSpecSha256) {
    throw new Error("CANDIDATE_ARTIFACT_BUILD_SPEC_MISMATCH");
  }
  if (sha256(toBuffer(releaseRequestBytes)) !== validated.releaseRequestSha256) {
    throw new Error("CANDIDATE_ARTIFACT_RELEASE_REQUEST_MISMATCH");
  }
  if (sha256(toBuffer(inputManifestBytes)) !== validated.candidateInputManifestSha256) {
    throw new Error("CANDIDATE_ARTIFACT_INPUT_MANIFEST_MISMATCH");
  }
  const buildSpec = JSON.parse(toBuffer(buildSpecBytes).toString("utf8"));
  if (buildSpec?.candidateId !== validated.candidateId
    || buildSpec?.releaseSequence !== validated.releaseSequence) {
    throw new Error("CANDIDATE_ARTIFACT_IDENTITY_MISMATCH");
  }
  return { digest: candidateArtifactManifestDigest(validated), candidateCommitSha: validated.candidateCommitSha };
}

export function candidateArtifactFileSha256(bytes) {
  return createHash("sha256").update(toBuffer(bytes)).digest("hex");
}
