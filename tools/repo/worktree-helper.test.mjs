import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  getWorktrees,
  parseArgs,
  parseMergedBranchOutput,
  pruneWorktrees,
} from './worktree-helper.mjs';

test('parseArgs parses list command by default', () => {
  const result = parseArgs([]);
  assert.equal(result.command, 'list');
  assert.deepEqual(result.args, []);
});

test('parseArgs parses create command and arguments correctly', () => {
  const result = parseArgs(['create', 'route-fix', 'fix/route-fix']);
  assert.equal(result.command, 'create');
  assert.deepEqual(result.args, ['route-fix', 'fix/route-fix']);
});

test('parseArgs parses prune command with --dry-run', () => {
  const result = parseArgs(['prune', '--dry-run']);
  assert.equal(result.command, 'prune');
  assert.deepEqual(result.args, ['--dry-run']);
});

test('getWorktrees returns array of worktrees for repository', () => {
  const worktrees = getWorktrees('.');
  assert.ok(Array.isArray(worktrees));
  assert.ok(worktrees.length >= 1);
  assert.ok(worktrees.some((w) => typeof w.worktree === 'string' && typeof w.head === 'string'));
});

test('getWorktrees returns empty array for non-existent directory', () => {
  const worktrees = getWorktrees('/tmp/non-existent-repo-path-12345');
  assert.deepEqual(worktrees, []);
});

test('worktree-helper.mjs contains no hardcoded host paths, /usr/bin/git, or private doc references', () => {
  const source = readFileSync(fileURLToPath(new URL('./worktree-helper.mjs', import.meta.url)), 'utf8');
  assert.doesNotMatch(source, /\/Volumes\/|\/Users\/|\/usr\/bin\/git/);
  assert.doesNotMatch(source, /\bAGENTS\.md\b|\bCLAUDE\.md\b/);
  assert.doesNotMatch(source, /easysubway-backend|easysubway-data|easysubway-mobile|easysubway-platform|swieun-jihacheol/);
});

test('parseMergedBranchOutput strips both current (*) and linked-worktree (+) markers', () => {
  const branches = parseMergedBranchOutput('* main\n+ feat/merged-wt\n  fix/normal\n');
  assert.deepEqual(branches, ['main', 'feat/merged-wt', 'fix/normal']);
});

test('pruneWorktrees queries git branch --merged at most once across multiple worktrees', () => {
  const calls = [];
  const execGit = (args) => {
    calls.push(args.join(' '));
    if (args[0] === 'worktree' && args[1] === 'list') {
      return [
        'worktree /repo',
        'HEAD aaaaaaaa',
        'branch refs/heads/main',
        '',
        'worktree /repo-wt-1',
        'HEAD bbbbbbbb',
        'branch refs/heads/feat/one',
        '',
        'worktree /repo-wt-2',
        'HEAD cccccccc',
        'branch refs/heads/feat/two',
        '',
        'worktree /repo-wt-3',
        'HEAD dddddddd',
        'branch refs/heads/feat/three',
      ].join('\n');
    }
    if (args[0] === 'branch' && args[1] === '--merged') {
      return '* main\n+ feat/one\n  feat/three\n';
    }
    return '';
  };

  const pruned = pruneWorktrees({ repoDir: '.', dryRun: true, execGit });
  assert.deepEqual(pruned, ['/repo-wt-1', '/repo-wt-3']);
  const mergedCalls = calls.filter((cmd) => cmd.startsWith('branch --merged'));
  assert.equal(mergedCalls.length, 1);
});

test('pruneWorktrees protects primary checkout and current repoDir, and invokes remove/prune when live', () => {
  const currentRepo = path.resolve('.');
  const calls = [];
  const execGit = (args) => {
    calls.push(args);
    if (args[0] === 'worktree' && args[1] === 'list') {
      return [
        'worktree /primary-on-merged-feature',
        'HEAD 11111111',
        'branch refs/heads/feat/primary-merged',
        '',
        `worktree ${currentRepo}`,
        'HEAD 22222222',
        'branch refs/heads/feat/self-merged',
        '',
        'worktree /repo-wt-removable',
        'HEAD 33333333',
        'branch refs/heads/feat/removable',
        '',
        'worktree /repo-wt-locked',
        'HEAD 44444444',
        'branch refs/heads/feat/locked',
      ].join('\n');
    }
    if (args[0] === 'branch' && args[1] === '--merged') {
      return '* main\n+ feat/primary-merged\n+ feat/self-merged\n+ feat/removable\n+ feat/locked\n';
    }
    if (args[0] === 'status' && args[1] === '--porcelain') {
      return '';
    }
    if (args[0] === 'worktree' && args[1] === 'remove' && args[2] === '/repo-wt-locked') {
      throw new Error('worktree is locked');
    }
    return '';
  };

  const pruned = pruneWorktrees({ repoDir: '.', dryRun: false, execGit });
  assert.deepEqual(pruned, ['/repo-wt-removable']);
  assert.deepEqual(
    calls.filter((args) => args[0] === 'worktree' && args[1] === 'remove'),
    [
      ['worktree', 'remove', '/repo-wt-removable'],
      ['worktree', 'remove', '/repo-wt-locked'],
    ],
  );
  assert.ok(calls.some((args) => args[0] === 'worktree' && args[1] === 'prune'));
});

test('pruneWorktrees skips dirty merged worktrees by default and removes them only with force', () => {
  const calls = [];
  const execGit = (args, cwd) => {
    calls.push({ args, cwd });
    if (args[0] === 'worktree' && args[1] === 'list') {
      return [
        'worktree /repo',
        'HEAD aaaaaaaa',
        'branch refs/heads/main',
        '',
        'worktree /repo-wt-dirty',
        'HEAD bbbbbbbb',
        'branch refs/heads/feat/new-uncommitted',
        '',
        'worktree /repo-wt-clean',
        'HEAD cccccccc',
        'branch refs/heads/feat/clean-merged',
      ].join('\n');
    }
    if (args[0] === 'branch' && args[1] === '--merged') {
      return '* main\n+ feat/new-uncommitted\n+ feat/clean-merged\n';
    }
    if (args[0] === 'status' && args[1] === '--porcelain') {
      return cwd === '/repo-wt-dirty' ? ' M tools/repo/worktree-helper.mjs\n' : '';
    }
    return '';
  };

  const safePruned = pruneWorktrees({ repoDir: '.', dryRun: false, execGit });
  assert.deepEqual(safePruned, ['/repo-wt-clean']);
  assert.deepEqual(
    calls.filter(({ args }) => args[0] === 'worktree' && args[1] === 'remove').map(({ args }) => args),
    [['worktree', 'remove', '/repo-wt-clean']],
  );

  calls.length = 0;
  const forcedPruned = pruneWorktrees({ repoDir: '.', dryRun: false, force: true, execGit });
  assert.deepEqual(forcedPruned, ['/repo-wt-dirty', '/repo-wt-clean']);
  assert.deepEqual(
    calls.filter(({ args }) => args[0] === 'worktree' && args[1] === 'remove').map(({ args }) => args),
    [
      ['worktree', 'remove', '--force', '/repo-wt-dirty'],
      ['worktree', 'remove', '--force', '/repo-wt-clean'],
    ],
  );
});
