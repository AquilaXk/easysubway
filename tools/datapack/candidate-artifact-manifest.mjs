#!/usr/bin/env node
import { appendFile, lstat, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";

import {
  CANDIDATE_ARTIFACT_MANIFEST_PATH,
  buildCandidateArtifactManifest,
  collectCandidateArtifactEntries,
  parseCandidateArtifactManifest,
  serializeCandidateArtifactManifest,
  verifyCandidateArtifactBinding,
  verifyCandidateArtifactManifest,
} from "./lib/candidate-artifact-manifest.mjs";
import { sha256 } from "../lib/hash.mjs";

const REQUIRED = Object.freeze(["--root", "--build-spec", "--release-request", "--input-manifest", "--candidate-commit-sha"]);

function parseArgs(argv) {
  const [command, ...rest] = argv;
  if (command !== "write" && command !== "verify") throw new Error("usage: candidate-artifact-manifest.mjs <write|verify> ...");
  const optional = command === "write" ? ["--output", "--github-env"] : ["--manifest", "--github-env"];
  const values = {};
  for (let index = 0; index < rest.length; index += 2) {
    const flag = rest[index];
    const value = rest[index + 1];
    if ((!REQUIRED.includes(flag) && !optional.includes(flag)) || Object.hasOwn(values, flag)
      || typeof value !== "string" || value === "") {
      throw new Error(`invalid candidate artifact manifest argument: ${String(flag)}`);
    }
    values[flag] = value;
  }
  for (const flag of REQUIRED) {
    if (!Object.hasOwn(values, flag)) throw new Error(`missing candidate artifact manifest argument: ${flag}`);
  }
  return { command, values };
}

async function realDirectory(target) {
  const stats = await lstat(target);
  if (!stats.isDirectory() || stats.isSymbolicLink()) throw new Error("candidate artifact manifest root must be a real directory");
}

async function regularFile(target) {
  const stats = await lstat(target);
  if (!stats.isFile() || stats.isSymbolicLink()) throw new Error("candidate artifact manifest must be a regular file");
}

async function main() {
  const { command, values } = parseArgs(process.argv.slice(2));
  const root = path.resolve(values["--root"]);
  const buildSpecBytes = await readFile(values["--build-spec"]);
  const releaseRequestBytes = await readFile(values["--release-request"]);
  const inputManifestBytes = await readFile(values["--input-manifest"]);
  await realDirectory(root);
  const candidateCommitSha = values["--candidate-commit-sha"];
  const repositoryFiles = { buildSpecBytes, releaseRequestBytes, inputManifestBytes };
  if (command === "write") {
    const buildSpec = JSON.parse(buildSpecBytes.toString("utf8"));
    const manifest = buildCandidateArtifactManifest({
      candidateId: buildSpec?.candidateId,
      releaseSequence: buildSpec?.releaseSequence,
      candidateCommitSha,
      candidateBuildSpecSha256: sha256(buildSpecBytes),
      releaseRequestSha256: sha256(releaseRequestBytes),
      candidateInputManifestSha256: sha256(inputManifestBytes),
      entries: await collectCandidateArtifactEntries(root),
    });
    const output = path.resolve(values["--output"] ?? path.join(root, CANDIDATE_ARTIFACT_MANIFEST_PATH));
    if (output !== path.join(root, CANDIDATE_ARTIFACT_MANIFEST_PATH)) throw new Error("candidate artifact manifest output must be inside root");
    await writeFile(output, serializeCandidateArtifactManifest(manifest));
    const verification = await verifyCandidateArtifactManifest({ manifest, root });
    process.stdout.write(`${JSON.stringify(verification)}\n`);
    return;
  }
  const manifestPath = path.resolve(values["--manifest"] ?? path.join(root, CANDIDATE_ARTIFACT_MANIFEST_PATH));
  if (manifestPath !== path.join(root, CANDIDATE_ARTIFACT_MANIFEST_PATH)) {
    throw new Error("candidate artifact manifest path must be inside root");
  }
  await regularFile(manifestPath);
  const manifest = parseCandidateArtifactManifest(await readFile(manifestPath));
  const binding = await verifyCandidateArtifactBinding({ manifest, repositoryFiles });
  const verification = await verifyCandidateArtifactManifest({ manifest, root });
  if (binding.candidateCommitSha !== candidateCommitSha) {
    throw new Error("CANDIDATE_ARTIFACT_COMMIT_MISMATCH");
  }
  if (binding.digest !== verification.digest) throw new Error("CANDIDATE_ARTIFACT_DIGEST_MISMATCH");
  if (values["--github-env"]) {
    await appendFile(values["--github-env"], [
      `EASYSUBWAY_DATAPACK_CANDIDATE_COMMIT_SHA=${binding.candidateCommitSha}`,
      "",
    ].join("\n"));
  }
  process.stdout.write(`${JSON.stringify({ ...verification, digest: verification.digest })}\n`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  try {
    await main();
  } catch (error) {
    process.stderr.write(`${error.message}\n`);
    process.exitCode = 1;
  }
}
