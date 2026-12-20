#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { isAbsolute, join, relative, resolve } from "node:path";
import {
  hashWorktreeGitBlob,
  isCommitAncestor,
  readDirtyPathsBatch,
  readTreeBlobShasBatch,
} from "../lib/git-blob-hash.mjs";

const SHA_REGEX = /^[0-9a-f]{40}$/;

export function parseArgs(argv = process.argv.slice(2)) {
  const options = {
    check: false,
    strictCommitSha: false,
    worktree: false,
    quiet: false,
    headSha: null,
    observedAt: null,
    fragmentPath: "contracts/documentation/documentation-fragment.json",
    catalogPath: "contracts/documentation/documentation-system-catalog.json",
    repoRoot: null,
  };

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--check") {
      options.check = true;
    } else if (arg === "--strict-commit-sha") {
      options.strictCommitSha = true;
    } else if (arg === "--worktree") {
      options.worktree = true;
    } else if (arg === "--quiet") {
      options.quiet = true;
    } else if (arg === "--head") {
      options.headSha = argv[++i];
    } else if (arg === "--observed-at") {
      options.observedAt = argv[++i];
    } else if (arg === "--fragment") {
      options.fragmentPath = argv[++i];
    } else if (arg === "--catalog") {
      options.catalogPath = argv[++i];
    } else if (arg === "--repo-root") {
      options.repoRoot = argv[++i];
    } else if (arg === "--help" || arg === "-h") {
      options.help = true;
    } else {
      throw new Error(`Unknown option: ${arg}`);
    }
  }

  return options;
}

export function refreshDocumentationFragment({
  repoRoot = null,
  fragmentPath = "contracts/documentation/documentation-fragment.json",
  catalogPath = "contracts/documentation/documentation-system-catalog.json",
  headSha = null,
  observedAt = null,
  check = false,
  strictCommitSha = false,
  worktree = false,
  exec = execFileSync,
} = {}) {
  const root = repoRoot
    ? resolve(repoRoot)
    : exec("git", ["rev-parse", "--show-toplevel"], {
        encoding: "utf8",
        stdio: ["pipe", "pipe", "pipe"],
      }).trim();

  const effectiveHeadSha = headSha
    ? headSha.trim()
    : exec("git", ["-C", root, "rev-parse", "HEAD"], {
        encoding: "utf8",
        stdio: ["pipe", "pipe", "pipe"],
      }).trim();

  if (!SHA_REGEX.test(effectiveHeadSha)) {
    throw new Error(`Invalid HEAD commit SHA: ${effectiveHeadSha}`);
  }

  if (headSha && !isCommitAncestor(root, effectiveHeadSha, "HEAD", { exec })) {
    throw new Error(
      `Specified --head commit ${effectiveHeadSha} is not an ancestor of HEAD; bind sourceSha only to commits reachable from HEAD`,
    );
  }

  const effectiveObservedAt = observedAt || new Date().toISOString();

  const resolvedFragmentPath = isAbsolute(fragmentPath)
    ? fragmentPath
    : join(root, fragmentPath);

  if (!existsSync(resolvedFragmentPath)) {
    throw new Error(`Documentation fragment not found at: ${resolvedFragmentPath}`);
  }

  const rawJson = readFileSync(resolvedFragmentPath, "utf8");
  const fragment = JSON.parse(rawJson);

  if (!fragment || typeof fragment !== "object" || !Array.isArray(fragment.resources)) {
    throw new Error(`Invalid fragment shape in: ${resolvedFragmentPath}`);
  }

  const originalSourceSha = fragment.sourceSha;
  const sourceShaReachable =
    SHA_REGEX.test(originalSourceSha) &&
    isCommitAncestor(root, originalSourceSha, effectiveHeadSha, { exec });
  const drift = [];
  let trackedCount = 0;
  const uncommittedWarnings = [];
  const useBatchGit = exec === execFileSync;
  const resourcePrefix = `${fragment.repository}:`;
  const trackedRecords = [];

  for (const record of fragment.resources) {
    if (record.sourceSurface !== "TRACKED") {
      continue;
    }
    trackedCount++;
    const relativePath = record.resource.startsWith(resourcePrefix)
      ? record.resource.slice(resourcePrefix.length)
      : record.resource.split(":").slice(1).join(":");
    trackedRecords.push({ record, relativePath });
  }

  let batchTreeShas = null;
  let batchSourceShas = null;
  let batchDirtyPaths = null;
  if (useBatchGit && trackedRecords.length > 0) {
    const allPaths = trackedRecords.map((item) => item.relativePath);
    try {
      batchTreeShas = readTreeBlobShasBatch(root, effectiveHeadSha, allPaths, { exec });
    } catch {
      batchTreeShas = null;
    }
    if (sourceShaReachable) {
      try {
        batchSourceShas = readTreeBlobShasBatch(root, originalSourceSha, allPaths, { exec });
      } catch {
        batchSourceShas = null;
      }
    }
    if (!worktree && !check) {
      try {
        batchDirtyPaths = readDirtyPathsBatch(root, allPaths, { exec });
      } catch {
        batchDirtyPaths = new Set();
      }
    }
  }

  const readCommittedBlobSha = (commit, relativePath, batch) => {
    if (batch !== null) return batch.get(relativePath) ?? null;
    try {
      const value = exec(
        "git",
        ["-C", root, "rev-parse", `${commit}:${relativePath}`],
        { encoding: "utf8", stdio: ["pipe", "pipe", "pipe"] },
      ).trim();
      return SHA_REGEX.test(value) ? value : null;
    } catch {
      return null;
    }
  };

  for (const { record, relativePath } of trackedRecords) {
    let blobSha;
    if (worktree) {
      if (useBatchGit) {
        blobSha = hashWorktreeGitBlob(root, relativePath);
      } else {
        const targetFile = join(root, relativePath);
        if (!existsSync(targetFile)) {
          throw new Error(`Tracked resource file missing on disk: ${relativePath}`);
        }
        blobSha = exec("git", ["-C", root, "hash-object", relativePath], {
          encoding: "utf8",
          stdio: ["pipe", "pipe", "pipe"],
        }).trim();
      }
      const committedBlobSha = readCommittedBlobSha(effectiveHeadSha, relativePath, batchTreeShas);
      if (committedBlobSha === null) {
        throw new Error(
          `Tracked resource "${relativePath}" does not exist in commit ${effectiveHeadSha}`,
        );
      }
      if (committedBlobSha !== blobSha) {
        throw new Error(
          `Tracked resource "${relativePath}" has uncommitted working tree changes relative to commit ${effectiveHeadSha}; commit it first or pass --head for a commit containing the working tree blob`,
        );
      }
    } else if (batchTreeShas !== null) {
      blobSha = batchTreeShas.get(relativePath);
      if (!blobSha) {
        throw new Error(
          `Tracked resource "${relativePath}" does not exist in commit ${effectiveHeadSha}`,
        );
      }
    } else {
      blobSha = readCommittedBlobSha(effectiveHeadSha, relativePath, null);
      if (!blobSha) {
        throw new Error(
          `Tracked resource "${relativePath}" does not exist in commit ${effectiveHeadSha}`,
        );
      }
    }

    if (!SHA_REGEX.test(blobSha)) {
      throw new Error(`Invalid blob SHA for "${relativePath}": ${blobSha}`);
    }

    const identityParts =
      typeof record.canonicalIdentity === "string"
        ? record.canonicalIdentity.split(":")
        : [];
    const currentCommitSha =
      identityParts.length >= 4 && identityParts[0] === "git"
        ? identityParts[1]
        : null;
    const currentBlobSha =
      identityParts.length >= 4
        ? identityParts[identityParts.length - 1]
        : null;
    const identityCommitMismatch =
      sourceShaReachable && currentCommitSha !== originalSourceSha;
    const sourceBlobSha = sourceShaReachable
      ? readCommittedBlobSha(originalSourceSha, relativePath, batchSourceShas)
      : null;
    const sourceBlobMismatch =
      sourceShaReachable && (sourceBlobSha === null || sourceBlobSha !== currentBlobSha);

    const targetIdentity = `git:${effectiveHeadSha}:${relativePath}:${blobSha}`;

    const isDifferent =
      record.canonicalIdentity !== targetIdentity ||
      currentBlobSha !== blobSha ||
      sourceBlobMismatch ||
      identityCommitMismatch ||
      !sourceShaReachable ||
      originalSourceSha !== effectiveHeadSha;

    if (isDifferent) {
      drift.push({
        resource: record.resource,
        path: relativePath,
        currentIdentity: record.canonicalIdentity,
        targetIdentity,
        currentBlobSha,
        targetBlobSha: blobSha,
        sourceBlobSha,
        sourceBlobMismatch,
        identityCommitMismatch,
        blobChanged: currentBlobSha !== blobSha || sourceBlobMismatch,
      });
    }

    if (!check) {
      record.canonicalIdentity = targetIdentity;
      record.lastVerifiedIdentity = targetIdentity;
      record.lastVerifiedAt = effectiveObservedAt;
    }

    // Check if file has uncommitted changes in worktree when running in normal mode
    if (!worktree && !check) {
      if (batchDirtyPaths !== null) {
        if (batchDirtyPaths.has(relativePath)) {
          uncommittedWarnings.push(relativePath);
        }
      } else {
        try {
          const statusOutput = exec(
            "git",
            ["-C", root, "status", "--porcelain", "--", relativePath],
            { encoding: "utf8", stdio: ["pipe", "pipe", "pipe"] },
          ).trim();
          if (statusOutput.length > 0) {
            uncommittedWarnings.push(relativePath);
          }
        } catch {
          // Ignore git status errors
        }
      }
    }
  }

  const contentDriftCount = drift.filter((d) => d.blobChanged).length;
  const hasContentDrift = contentDriftCount > 0;
  const hasIdentityCommitMismatch = drift.some((d) => d.identityCommitMismatch);
  const sourceShaChanged = originalSourceSha !== effectiveHeadSha;
  const hasDrift = drift.length > 0 || sourceShaChanged || !sourceShaReachable;

  if (!check && hasDrift) {
    fragment.sourceSha = effectiveHeadSha;
    fragment.lastVerifiedAt = effectiveObservedAt;
    writeFileSync(
      resolvedFragmentPath,
      JSON.stringify(fragment, null, 2) + "\n",
      "utf8",
    );
  }

  // The catalog mirrors this fragment (blobSha, lastVerifiedAt). Sync it in
  // the same run, so a fragment refresh can never leave the catalog stale
  // behind (a5af224 did exactly that). A missing catalog or entry is
  // reported as drift, never auto-created.
  const catalogSync = syncDocumentationCatalog({
    root,
    fragmentPath: resolvedFragmentPath,
    catalogPath,
    exec,
    check,
  });

  return {
    repository: fragment.repository,
    fragmentPath: resolvedFragmentPath,
    headSha: effectiveHeadSha,
    previousSourceSha: originalSourceSha,
    sourceShaChanged,
    sourceShaReachable,
    hasIdentityCommitMismatch,
    observedAt: effectiveObservedAt,
    totalResources: fragment.resources.length,
    trackedResources: trackedCount,
    driftCount: drift.length,
    contentDriftCount,
    hasContentDrift,
    drift,
    uncommittedWarnings,
    catalogSync,
    updated: !check && hasDrift,
  };
}

/**
 * Sync the documentation-system-catalog entry for a fragment with the
 * fragment file itself (github/docs, Backstage, Renovate and Kubernetes
 * codegen all use the same rule: the generator rewrites every derived
 * file in one pass, instead of leaving one to human memory).
 *
 * Expected values are read from the fragment file on disk, never from the
 * catalog: blobSha is `git hash-object` of the fragment file, and
 * lastVerifiedAt is the fragment's own stored value. In check mode nothing
 * is written; drift is reported so CI can fail closed. A missing catalog
 * file is skipped (fixtures without a catalog must keep working); a
 * missing entry is reported as drift and never auto-created.
 */
export function syncDocumentationCatalog({
  root,
  fragmentPath,
  catalogPath = "contracts/documentation/documentation-system-catalog.json",
  exec = execFileSync,
  check = false,
} = {}) {
  const resolvedCatalogPath = isAbsolute(catalogPath)
    ? catalogPath
    : join(root, catalogPath);
  const resolvedFragmentPath = isAbsolute(fragmentPath)
    ? fragmentPath
    : join(root, fragmentPath);

  if (!existsSync(resolvedCatalogPath)) {
    return {
      status: "skipped",
      reason: "catalog-not-found",
      catalogPath: resolvedCatalogPath,
      drift: [],
      updated: false,
    };
  }

  const catalog = JSON.parse(readFileSync(resolvedCatalogPath, "utf8"));
  const fragment = JSON.parse(readFileSync(resolvedFragmentPath, "utf8"));
  const entry = Array.isArray(catalog.repositories)
    ? catalog.repositories.find((item) => item.repository === fragment.repository)
    : undefined;

  if (!entry || !entry.fragment) {
    return {
      status: "drift",
      reason: "catalog-entry-not-found",
      catalogPath: resolvedCatalogPath,
      drift: [
        {
          field: "entry",
          current: null,
          target: fragment.repository,
        },
      ],
      updated: false,
    };
  }

  const relativeFragmentPath = relative(root, resolvedFragmentPath);
  const blobSha = exec("git", ["-C", root, "hash-object", relativeFragmentPath], {
    encoding: "utf8",
    stdio: ["pipe", "pipe", "pipe"],
  }).trim();

  if (!SHA_REGEX.test(blobSha)) {
    throw new Error(`Invalid blob SHA for fragment: ${blobSha}`);
  }

  const drift = [];
  if (entry.fragment.blobSha !== blobSha) {
    drift.push({ field: "blobSha", current: entry.fragment.blobSha, target: blobSha });
  }
  if (entry.fragment.lastVerifiedAt !== fragment.lastVerifiedAt) {
    drift.push({
      field: "lastVerifiedAt",
      current: entry.fragment.lastVerifiedAt,
      target: fragment.lastVerifiedAt,
    });
  }

  let updated = false;
  if (!check && drift.length > 0) {
    entry.fragment.blobSha = blobSha;
    entry.fragment.lastVerifiedAt = fragment.lastVerifiedAt;
    writeFileSync(resolvedCatalogPath, JSON.stringify(catalog, null, 2) + "\n", "utf8");
    updated = true;
  }

  return {
    status: drift.length > 0 ? "drift" : "in-sync",
    catalogPath: resolvedCatalogPath,
    blobSha,
    lastVerifiedAt: fragment.lastVerifiedAt,
    drift,
    updated,
  };
}

function printHelp() {
  console.log(`
Usage: node tools/repo/refresh-documentation-fragment.mjs [options]

One-click automated synchronization for documentation-fragment.json.
Reads Git HEAD commit SHA and blob SHAs for all tracked resources,
updating canonicalIdentity, lastVerifiedIdentity, and sourceSha in place.
Also rewrites the matching catalog entry (blobSha, lastVerifiedAt) in
documentation-system-catalog.json, so the fragment and the catalog cannot
drift apart. Check mode never writes either file.

Options:
  --check               Dry-run check mode: exit 0 if content is in sync, exit 1 if drift detected
  --strict-commit-sha   Enforce strict Git commit SHA equality in check mode (fails on any new commit)
  --worktree            Hash files from working tree directly via git hash-object
  --head <sha>          Specify explicit commit SHA to bind as sourceSha (default: Git HEAD)
  --observed-at <iso>   Specify verification timestamp in ISO format
  --fragment <path>     Path to documentation-fragment.json (default: contracts/documentation/documentation-fragment.json)
  --catalog <path>      Path to documentation-system-catalog.json (default: contracts/documentation/documentation-system-catalog.json)
  --repo-root <path>    Path to repository root (default: detected via git rev-parse)
  --quiet               Suppress informational output
  -h, --help            Show this help message
`);
}

export function runCli(argv = process.argv.slice(2)) {
  let options;
  try {
    options = parseArgs(argv);
  } catch (error) {
    console.error(`Error: ${error.message}`);
    printHelp();
    return 1;
  }

  if (options.help) {
    printHelp();
    return 0;
  }

  try {
    const result = refreshDocumentationFragment(options);

    if (options.check) {
      const catalogDriftCount = result.catalogSync?.drift?.length ?? 0;
      const isFailed =
        catalogDriftCount > 0 ||
        !result.sourceShaReachable ||
        result.hasIdentityCommitMismatch ||
        (options.strictCommitSha
          ? (result.driftCount > 0 || result.sourceShaChanged)
          : result.hasContentDrift);

      if (isFailed) {
        console.error(
          `❌ [DRIFT DETECTED] ${result.repository} documentation-fragment.json is out of sync with Git HEAD (${result.headSha.slice(0, 8)}):`,
        );
        if (!result.sourceShaReachable) {
          console.error(
            `   - sourceSha: ${result.previousSourceSha ?? "(missing)"} is not an ancestor of ${result.headSha.slice(0, 8)} (rebased, amended, or unreachable commit)`,
          );
        } else if (options.strictCommitSha && result.sourceShaChanged) {
          console.error(
            `   - sourceSha: recorded=${result.previousSourceSha?.slice(0, 8)}, current HEAD=${result.headSha.slice(0, 8)}`,
          );
        }
        for (const item of result.drift) {
          if (item.identityCommitMismatch) {
            console.error(
              `   - ${item.path}: canonicalIdentity commit SHA does not match fragment sourceSha (${result.previousSourceSha?.slice(0, 8) ?? "missing"})`,
            );
          } else if (item.sourceBlobMismatch) {
            console.error(
              `   - ${item.path}: recorded blob ${item.currentBlobSha?.slice(0, 8)} does not exist in sourceSha commit tree (actual ${item.sourceBlobSha?.slice(0, 8) ?? "missing"})`,
            );
          } else if (item.blobChanged) {
            console.error(
              `   - ${item.path}: blob changed ${item.currentBlobSha?.slice(0, 8)} -> ${item.targetBlobSha?.slice(0, 8)}`,
            );
          } else if (options.strictCommitSha) {
            console.error(
              `   - ${item.path}: commit SHA binding out of sync`,
            );
          }
        }
        for (const item of result.catalogSync?.drift ?? []) {
          console.error(
            `   - catalog ${item.field}: ${item.current} -> ${item.target}`,
          );
        }
        console.error(
          `\n👉 Run "node tools/repo/refresh-documentation-fragment.mjs --worktree" to synchronize the fragment and its catalog entry together.`,
        );
        return 1;
      }
      if (!options.quiet) {
        if (!options.strictCommitSha && result.sourceShaChanged) {
          console.log(
            `✅ [IN SYNC] ${result.repository} documentation content is in sync with Git HEAD (${result.headSha.slice(0, 8)}) [content-addressed].`,
          );
        } else {
          console.log(
            `✅ [IN SYNC] ${result.repository} documentation-fragment.json is up-to-date with Git HEAD (${result.headSha.slice(0, 8)}).`,
          );
        }
      }
      return 0;
    }

    if (!options.quiet) {
      if (result.updated) {
        console.log(
          `🔄 [REFRESHED] ${result.repository} documentation-fragment.json updated successfully:`,
        );
        console.log(
          `   - sourceSha: ${result.previousSourceSha?.slice(0, 8)} -> ${result.headSha.slice(0, 8)}`,
        );
        console.log(
          `   - tracked resources updated: ${result.trackedResources}`,
        );
        const changedBlobs = result.drift.filter((d) => d.blobChanged);
        if (changedBlobs.length > 0) {
          console.log(`   - blob SHA changes detected (${changedBlobs.length}):`);
          for (const item of changedBlobs) {
            console.log(
              `     • ${item.path}: ${item.currentBlobSha?.slice(0, 8)} -> ${item.targetBlobSha?.slice(0, 8)}`,
            );
          }
        }
      } else {
        console.log(
          `✨ [ALREADY UP TO DATE] ${result.repository} documentation-fragment.json already matches Git HEAD (${result.headSha.slice(0, 8)}).`,
        );
      }

      if (result.catalogSync?.updated) {
        console.log(
          `   - documentation catalog synced to the fragment (blobSha, lastVerifiedAt).`,
        );
      }

      if (result.uncommittedWarnings.length > 0) {
        console.warn(
          `\n⚠️  Notice: The following tracked file(s) have uncommitted working tree changes:`,
        );
        for (const file of result.uncommittedWarnings) {
          console.warn(`   • ${file}`);
        }
        console.warn(
          `   The fragment was refreshed against committed Git HEAD. If you want working tree changes, commit them and re-run.`,
        );
      }
    }

    return 0;
  } catch (error) {
    console.error(`❌ Error refreshing documentation fragment: ${error.message}`);
    return 1;
  }
}

const isDirectExecution =
  process.argv[1] &&
  resolve(process.argv[1]) === resolve(new URL(import.meta.url).pathname);

if (isDirectExecution) {
  process.exitCode = runCli();
}
