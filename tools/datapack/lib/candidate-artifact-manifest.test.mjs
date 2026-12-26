import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtemp, mkdir, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { promisify } from "node:util";

import {
  CANDIDATE_ARTIFACT_MANIFEST_PATH,
  buildCandidateArtifactManifest,
  candidateArtifactManifestDigest,
  collectCandidateArtifactEntries,
  compareCandidateArtifactManifests,
  parseCandidateArtifactManifest,
  serializeCandidateArtifactManifest,
  verifyCandidateArtifactBinding,
  verifyCandidateArtifactManifest,
} from "./candidate-artifact-manifest.mjs";
import { sha256 } from "../../lib/hash.mjs";

const execFileAsync = promisify(execFile);
const CLI = path.resolve("tools/datapack/candidate-artifact-manifest.mjs");
const COMMIT = "a".repeat(40);

async function fixture() {
  const root = await mkdtemp(path.join(tmpdir(), "candidate-artifact-manifest-"));
  const artifact = path.join(root, "artifact");
  await mkdir(path.join(artifact, "catalog"), { recursive: true });
  await writeFile(path.join(artifact, "catalog", "current.json"), "{\"activePack\":\"nationwide\"}\n");
  await writeFile(path.join(artifact, "current.provenance.json"), "{\"provenance\":1}\n");
  const buildSpec = { candidateId: "nationwide-candidate-20261226-seq249", releaseSequence: 249, fixturePath: "x.json" };
  const releaseRequest = { approvalId: "approval-1" };
  const inputManifest = { schemaVersion: 1, files: [] };
  const files = {
    buildSpec: path.join(root, "candidate-build-spec.json"),
    releaseRequest: path.join(root, "release-request.json"),
    inputManifest: path.join(root, "nationwide-candidate-input-manifest.json"),
  };
  await writeFile(files.buildSpec, `${JSON.stringify(buildSpec)}\n`);
  await writeFile(files.releaseRequest, `${JSON.stringify(releaseRequest)}\n`);
  await writeFile(files.inputManifest, `${JSON.stringify(inputManifest)}\n`);
  const repositoryFiles = {
    buildSpecBytes: await readFile(files.buildSpec),
    releaseRequestBytes: await readFile(files.releaseRequest),
    inputManifestBytes: await readFile(files.inputManifest),
  };
  const manifest = buildCandidateArtifactManifest({
    candidateId: buildSpec.candidateId,
    releaseSequence: buildSpec.releaseSequence,
    candidateCommitSha: COMMIT,
    candidateBuildSpecSha256: sha256(repositoryFiles.buildSpecBytes),
    releaseRequestSha256: sha256(repositoryFiles.releaseRequestBytes),
    candidateInputManifestSha256: sha256(repositoryFiles.inputManifestBytes),
    entries: await collectCandidateArtifactEntries(artifact),
  });
  return { root, artifact, files, repositoryFiles, manifest };
}

test("artifact manifest: 파일 목록을 경로 순으로 고정하고 자기 자신은 제외하며 같은 manifest는 NO_CHANGE다", async () => {
  const { artifact, manifest } = await fixture();
  assert.deepEqual(manifest.files.map((entry) => entry.path), ["catalog/current.json", "current.provenance.json"]);
  assert.equal(manifest.files[0].sha256, sha256(Buffer.from("{\"activePack\":\"nationwide\"}\n")));
  const reparsed = parseCandidateArtifactManifest(serializeCandidateArtifactManifest(manifest));
  assert.deepEqual(reparsed, manifest);
  assert.equal(compareCandidateArtifactManifests(manifest, reparsed), "NO_CHANGE");
  assert.equal(compareCandidateArtifactManifests(manifest, { ...manifest, candidateCommitSha: "b".repeat(40) }), "CHANGED");
  assert.ok(!manifest.files.some((entry) => entry.path === CANDIDATE_ARTIFACT_MANIFEST_PATH));
  await assert.rejects(verifyCandidateArtifactManifest({ manifest: { ...manifest, files: [] }, root: artifact }), /CANDIDATE_ARTIFACT_MANIFEST_INVALID/u);
  assert.equal(candidateArtifactManifestDigest(manifest), sha256(Buffer.from(serializeCandidateArtifactManifest(manifest))));
});

test("artifact manifest: 변조된 파일·추가 파일·symlink는 각각 다른 코드로 거부한다", async () => {
  const { root, artifact, manifest } = await fixture();
  await writeFile(path.join(artifact, "catalog", "current.json"), "tampered\n");
  await assert.rejects(verifyCandidateArtifactManifest({ manifest, root: artifact }), /CANDIDATE_ARTIFACT_FILE_MISMATCH: catalog\/current\.json/u);
  await writeFile(path.join(artifact, "catalog", "current.json"), "{\"activePack\":\"nationwide\"}\n");
  await writeFile(path.join(artifact, "injected.bin"), "extra");
  await assert.rejects(verifyCandidateArtifactManifest({ manifest, root: artifact }), /CANDIDATE_ARTIFACT_ENTRY_INVALID: injected\.bin/u);
  await rm(path.join(artifact, "injected.bin"));
  await symlink(path.join(root, "candidate-build-spec.json"), path.join(artifact, "linked.json"));
  await assert.rejects(verifyCandidateArtifactManifest({ manifest, root: artifact }), /CANDIDATE_ARTIFACT_SYMLINK: linked\.json/u);
});

test("artifact manifest: 저장소의 build spec·release request·입력 manifest 해시와 후보 identity가 어긋나면 거부한다", async () => {
  const { manifest, repositoryFiles } = await fixture();
  assert.equal((await verifyCandidateArtifactBinding({ manifest, repositoryFiles })).candidateCommitSha, COMMIT);
  await assert.rejects(verifyCandidateArtifactBinding({ manifest, repositoryFiles: { ...repositoryFiles, buildSpecBytes: Buffer.from("{}") } }), /CANDIDATE_ARTIFACT_BUILD_SPEC_MISMATCH/u);
  await assert.rejects(verifyCandidateArtifactBinding({ manifest, repositoryFiles: { ...repositoryFiles, releaseRequestBytes: Buffer.from("{}") } }), /CANDIDATE_ARTIFACT_RELEASE_REQUEST_MISMATCH/u);
  await assert.rejects(verifyCandidateArtifactBinding({ manifest, repositoryFiles: { ...repositoryFiles, inputManifestBytes: Buffer.from("{}") } }), /CANDIDATE_ARTIFACT_INPUT_MANIFEST_MISMATCH/u);
  const otherSpec = Buffer.from(`${JSON.stringify({ candidateId: "other", releaseSequence: 249 })}\n`);
  await assert.rejects(verifyCandidateArtifactBinding({ manifest, repositoryFiles: { ...repositoryFiles, buildSpecBytes: otherSpec } }), /CANDIDATE_ARTIFACT_BUILD_SPEC_MISMATCH/u);
  const identityManifest = { ...manifest, candidateBuildSpecSha256: sha256(otherSpec) };
  await assert.rejects(verifyCandidateArtifactBinding({ manifest: identityManifest, repositoryFiles: { ...repositoryFiles, buildSpecBytes: otherSpec } }), /CANDIDATE_ARTIFACT_IDENTITY_MISMATCH/u);
});

test("artifact manifest CLI: write 뒤 verify는 commit과 digest를 GITHUB_ENV에 남기고 다른 commit을 거부한다", async () => {
  const { root, artifact, files } = await fixture();
  const githubEnv = path.join(root, "github-env");
  const args = ["--root", artifact, "--build-spec", files.buildSpec, "--release-request", files.releaseRequest, "--input-manifest", files.inputManifest];
  const written = await execFileAsync(process.execPath, [CLI, "write", ...args, "--candidate-commit-sha", COMMIT]);
  const writeSummary = JSON.parse(written.stdout);
  const manifest = parseCandidateArtifactManifest(await readFile(path.join(artifact, CANDIDATE_ARTIFACT_MANIFEST_PATH)));
  assert.equal(writeSummary.digest, candidateArtifactManifestDigest(manifest));
  const verified = await execFileAsync(process.execPath, [CLI, "verify", ...args, "--candidate-commit-sha", COMMIT, "--github-env", githubEnv]);
  assert.equal(JSON.parse(verified.stdout).digest, writeSummary.digest);
  const env = Object.fromEntries((await readFile(githubEnv, "utf8")).split("\n").filter(Boolean).map((line) => line.split("=")));
  assert.equal(env.EASYSUBWAY_DATAPACK_CANDIDATE_COMMIT_SHA, COMMIT);
  assert.equal(Object.hasOwn(env, "EASYSUBWAY_DATAPACK_CANDIDATE_ARTIFACT_MANIFEST_SHA256"), false);
  await assert.rejects(execFileAsync(process.execPath, [CLI, "verify", ...args, "--candidate-commit-sha", "b".repeat(40)]), /CANDIDATE_ARTIFACT_COMMIT_MISMATCH/u);
  await assert.rejects(execFileAsync(process.execPath, [CLI, "verify", ...args]), /missing candidate artifact manifest argument: --candidate-commit-sha/u);
  await writeFile(path.join(artifact, "catalog", "current.json"), "tampered\n");
  await assert.rejects(execFileAsync(process.execPath, [CLI, "verify", ...args, "--candidate-commit-sha", COMMIT]), /CANDIDATE_ARTIFACT_FILE_MISMATCH/u);
});

test("artifact manifest: 누락 파일·중복/정렬 위반·traversal·manifest 키 변조·root symlink를 거부한다", async () => {
  const { root, artifact, manifest } = await fixture();
  // 누락 파일
  await rm(path.join(artifact, "current.provenance.json"));
  await assert.rejects(verifyCandidateArtifactManifest({ manifest, root: artifact }), /CANDIDATE_ARTIFACT_ENTRY_INVALID: current\.provenance\.json/u);
  await writeFile(path.join(artifact, "current.provenance.json"), "{\"provenance\":1}\n");
  // 중복·정렬 위반
  const [first, second] = manifest.files;
  assert.throws(() => parseCandidateArtifactManifest(Buffer.from(JSON.stringify({ ...manifest, files: [second, first] }))), /CANDIDATE_ARTIFACT_MANIFEST_INVALID/u);
  assert.throws(() => parseCandidateArtifactManifest(Buffer.from(JSON.stringify({ ...manifest, files: [first, first] }))), /CANDIDATE_ARTIFACT_MANIFEST_INVALID/u);
  // traversal·절대경로·backslash·자기 자신 포함
  for (const bad of ["../escape.json", "/abs.json", "a\\b.json", "a/../b.json", CANDIDATE_ARTIFACT_MANIFEST_PATH]) {
    const entry = { path: bad, sha256: first.sha256, byteSize: first.byteSize };
    assert.throws(() => parseCandidateArtifactManifest(Buffer.from(JSON.stringify({ ...manifest, files: [entry] }))), /CANDIDATE_ARTIFACT_MANIFEST_INVALID/u, bad);
  }
  // manifest 키 변조(추가 키·필수 키 누락)
  assert.throws(() => parseCandidateArtifactManifest(Buffer.from(JSON.stringify({ ...manifest, extra: true }))), /CANDIDATE_ARTIFACT_MANIFEST_INVALID/u);
  const { schemaVersion: _omitted, ...missingKey } = manifest;
  assert.throws(() => parseCandidateArtifactManifest(Buffer.from(JSON.stringify(missingKey))), /CANDIDATE_ARTIFACT_MANIFEST_INVALID/u);
  // root symlink
  const linkRoot = `${root}-link`;
  await symlink(artifact, linkRoot);
  await assert.rejects(verifyCandidateArtifactManifest({ manifest, root: linkRoot }), /CANDIDATE_ARTIFACT_ROOT_INVALID/u);
});

test("artifact manifest CLI verify는 root 밖 manifest 경로와 manifest symlink를 거부한다", async () => {
  const { root, artifact, files } = await fixture();
  const args = ["--root", artifact, "--build-spec", files.buildSpec, "--release-request", files.releaseRequest, "--input-manifest", files.inputManifest];
  await execFileAsync(process.execPath, [CLI, "write", ...args, "--candidate-commit-sha", COMMIT]);
  const outside = path.join(root, "outside-manifest.json");
  await writeFile(outside, await readFile(path.join(artifact, CANDIDATE_ARTIFACT_MANIFEST_PATH)));
  await assert.rejects(execFileAsync(process.execPath, [CLI, "verify", ...args, "--candidate-commit-sha", COMMIT, "--manifest", outside]), /must be inside root/u);
  const linked = path.join(artifact, "linked-manifest.json");
  await symlink(outside, linked);
  await assert.rejects(execFileAsync(process.execPath, [CLI, "verify", ...args, "--candidate-commit-sha", COMMIT, "--manifest", linked]), /must be inside root/u);
  await rm(path.join(artifact, CANDIDATE_ARTIFACT_MANIFEST_PATH));
  await symlink(outside, path.join(artifact, CANDIDATE_ARTIFACT_MANIFEST_PATH));
  await assert.rejects(execFileAsync(process.execPath, [CLI, "verify", ...args, "--candidate-commit-sha", COMMIT]), /must be a regular file/u);
});
