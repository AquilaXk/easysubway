#!/usr/bin/env node

/**
 * Git Worktree Lifecycle Helper CLI for EasySubway monorepo.
 *
 * Conventions:
 *   - Shared root checkout stays on main (read-only)
 *   - Isolated worktrees live beside the repository root (or EASYSUBWAY_WORKSPACE_BASE)
 *   - Automated listing, branch tracking, creation, and pruning of merged worktrees.
 *
 * Usage:
 *   node tools/repo/worktree-helper.mjs list
 *   node tools/repo/worktree-helper.mjs create <slug> [branch-name]
 *   node tools/repo/worktree-helper.mjs prune [--dry-run] [--force]
 */

import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '../..');
const WORKSPACE_BASE = process.env.EASYSUBWAY_WORKSPACE_BASE || path.dirname(REPO_ROOT);
const GIT_BIN = process.env.GIT_BIN || 'git';
const SAFE_SLUG_PATTERN = /^[a-z0-9][a-z0-9._-]{0,63}$/i;
const SAFE_BRANCH_PATTERN = /^[a-z0-9][a-z0-9._/-]{0,127}$/i;

export function parseArgs(argv = process.argv.slice(2)) {
  const [command, ...rest] = argv;
  return {
    command: command || 'list',
    args: rest,
  };
}

function defaultExecGit(args, repoDir, options = {}) {
  return execFileSync(GIT_BIN, args, {
    cwd: repoDir,
    encoding: 'utf8',
    ...options,
  });
}

export function getWorktrees(repoDir = REPO_ROOT, { execGit = defaultExecGit } = {}) {
  try {
    const raw = execGit(['worktree', 'list', '--porcelain'], repoDir, {
      encoding: 'utf8',
    });

    const entries = [];
    let current = {};

    for (const line of raw.split('\n')) {
      if (!line.trim()) {
        if (current.worktree) {
          entries.push(current);
          current = {};
        }
        continue;
      }

      const spaceIndex = line.indexOf(' ');
      const key = spaceIndex > 0 ? line.slice(0, spaceIndex) : line;
      const value = spaceIndex > 0 ? line.slice(spaceIndex + 1).trim() : true;

      if (key === 'worktree') current.worktree = value;
      else if (key === 'HEAD') current.head = value;
      else if (key === 'branch') current.branch = value.replace('refs/heads/', '');
      else if (key === 'bare') current.bare = true;
      else if (key === 'detached') current.detached = true;
    }

    if (current.worktree) entries.push(current);
    return entries;
  } catch {
    return [];
  }
}

export function listAllWorktrees(repoDir = REPO_ROOT) {
  console.log('\n=== EasySubway Git Worktrees ===\n');
  if (!existsSync(repoDir)) return;

  const worktrees = getWorktrees(repoDir);
  console.log(`[MONOREPO] ${path.basename(repoDir)} (${worktrees.length} worktree(s))`);

  for (const wt of worktrees) {
    const isRoot = wt.worktree === repoDir;
    const label = isRoot ? ' [ROOT (Read-only)]' : '';
    console.log(`   - Path:   ${wt.worktree}${label}`);
    console.log(`     Branch: ${wt.branch || '(detached)'} @ ${wt.head ? wt.head.slice(0, 8) : 'unknown'}`);
  }
  console.log('');
}

export function createWorktree(slug, customBranch, { repoDir = REPO_ROOT, workspaceBase = WORKSPACE_BASE } = {}) {
  if (!slug || !SAFE_SLUG_PATTERN.test(slug)) {
    console.error(`Invalid worktree slug: "${slug}". Expected pattern ${SAFE_SLUG_PATTERN}.`);
    process.exit(1);
  }

  if (!existsSync(repoDir)) {
    console.error(`Repository directory not found: ${repoDir}`);
    process.exit(1);
  }

  const targetDir = path.join(workspaceBase, `easysubway-wt-${slug}`);
  const branchName = customBranch || `feat/${slug}`;
  if (!SAFE_BRANCH_PATTERN.test(branchName) || branchName.includes('..') || branchName.endsWith('/')) {
    console.error(`Invalid branch name: "${branchName}".`);
    process.exit(1);
  }

  if (existsSync(targetDir)) {
    console.error(`Target worktree directory already exists: ${targetDir}`);
    process.exit(1);
  }

  console.log(`Fetching latest origin/main in ${path.basename(repoDir)}...`);
  try {
    execFileSync(GIT_BIN, ['fetch', 'origin', 'main'], { cwd: repoDir, stdio: 'inherit' });
  } catch (e) {
    console.warn(`Warning: failed to fetch origin/main: ${e.message}`);
  }

  console.log(`Creating worktree at: ${targetDir}`);
  console.log(`Branch: ${branchName} (based on origin/main)`);

  execFileSync(GIT_BIN, ['worktree', 'add', '-b', branchName, '--', targetDir, 'origin/main'], {
    cwd: repoDir,
    stdio: 'inherit',
  });

  console.log('\nWorktree created successfully.');
  console.log(`   To begin work: cd ${targetDir}\n`);
}

export function parseMergedBranchOutput(mergedOutput) {
  return String(mergedOutput)
    .split('\n')
    .map((b) => b.trim().replace(/^[*+]\s*/, ''))
    .filter(Boolean);
}

function getMergedBranches(repoDir, execGit) {
  try {
    const mergedOutput = execGit(['branch', '--merged', 'origin/main'], repoDir, {
      encoding: 'utf8',
    });
    return new Set(parseMergedBranchOutput(mergedOutput));
  } catch {
    return new Set();
  }
}

function isWorktreeDirty(worktreePath, execGit) {
  try {
    const status = execGit(['status', '--porcelain'], worktreePath, {
      encoding: 'utf8',
    });
    return String(status ?? '').trim().length > 0;
  } catch {
    // Fail closed: treat status probe errors as dirty to avoid destructive removal.
    return true;
  }
}

function removeMergedWorktree(repoDir, wt, { dryRun, force = false, mergedBranches, execGit }) {
  if (path.resolve(wt.worktree) === path.resolve(repoDir) || !wt.branch || wt.branch === 'main') {
    return false;
  }
  if (!mergedBranches.has(wt.branch)) return false;

  if (!force && isWorktreeDirty(wt.worktree, execGit)) {
    console.warn(`Skipping dirty merged worktree: ${wt.worktree} (Branch: ${wt.branch}); clean changes or pass --force.`);
    return false;
  }

  console.log(`Merged worktree found: ${wt.worktree} (Branch: ${wt.branch})`);
  if (dryRun) return true;

  try {
    const removeArgs = force
      ? ['worktree', 'remove', '--force', wt.worktree]
      : ['worktree', 'remove', wt.worktree];
    execGit(removeArgs, repoDir, {
      stdio: 'inherit',
    });
    console.log('   Removed successfully.');
    return true;
  } catch (e) {
    console.error(`   Failed to remove: ${e.message}`);
    return false;
  }
}

export function pruneWorktrees(options = {}) {
  const dryRun = options.dryRun || false;
  const force = options.force || false;
  const repoDir = options.repoDir || REPO_ROOT;
  const execGit = options.execGit || defaultExecGit;
  const pruned = [];
  console.log(`\n=== Pruning Merged Worktrees (dryRun=${dryRun}, force=${force}) ===\n`);

  if (existsSync(repoDir)) {
    const worktrees = getWorktrees(repoDir, { execGit });
    // First entry of `git worktree list --porcelain` is always the primary checkout.
    const candidates = worktrees.slice(1);
    if (candidates.length > 0) {
      const mergedBranches = getMergedBranches(repoDir, execGit);
      for (const wt of candidates) {
        if (removeMergedWorktree(repoDir, wt, { dryRun, force, mergedBranches, execGit })) {
          pruned.push(wt.worktree);
        }
      }
    }

    if (!dryRun) {
      try {
        execGit(['worktree', 'prune'], repoDir);
      } catch {}
    }
  }

  console.log('\nPrune scan complete.\n');
  return pruned;
}

export function main() {
  const { command, args } = parseArgs();

  switch (command) {
    case 'list':
      listAllWorktrees();
      break;
    case 'create':
      createWorktree(args[0], args[1]);
      break;
    case 'prune':
    case 'clean':
      pruneWorktrees({ dryRun: args.includes('--dry-run'), force: args.includes('--force') });
      break;
    default:
      console.log(`EasySubway Worktree Helper CLI

Commands:
  list                       List all active worktrees for this monorepo
  create <slug> [branch]     Create a new isolated worktree
  prune [--dry-run] [--force] Prune worktrees whose branches are merged into main (skips dirty worktrees unless --force)
`);
      break;
  }
}

if (process.argv[1] === __filename) {
  main();
}
