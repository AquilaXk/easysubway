import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';

const root = process.cwd();

function mobileProductionDartFiles() {
  return execFileSync('git', ['ls-files', 'apps/mobile/lib'], {
    cwd: root,
    encoding: 'utf8',
  })
    .trim()
    .split('\n')
    .filter((file) => file.endsWith('.dart') && !file.endsWith('.g.dart'));
}

function read(relativePath) {
  return readFileSync(path.join(root, relativePath), 'utf8');
}

function catchBlocks(source) {
  const blocks = [];
  const catchPattern = /catch\s*\([^)]*\)\s*\{/g;
  for (const match of source.matchAll(catchPattern)) {
    let depth = 1;
    let cursor = match.index + match[0].length;
    while (cursor < source.length && depth > 0) {
      const char = source[cursor++];
      if (char === '{') depth++;
      if (char === '}') depth--;
    }
    blocks.push(source.slice(match.index, cursor));
  }
  return blocks;
}

test('모바일 async 실패는 빈 목록으로 조용히 숨기지 않는다', () => {
  const audit = JSON.parse(read('apps/mobile/release/issue-1075-async-state-audit.json'));

  assert.equal(audit.issue, 1075);
  assert.deepEqual(audit.silentEmptyListCatchReturns, []);
  assert.match(audit.command, /node --test/);
  assert.match(
    audit.command,
    /node --test --test-name-pattern "모바일 async 실패" tools\/ci\/issue-1075-async-state-audit\.test\.mjs/,
  );

  for (const file of mobileProductionDartFiles()) {
    for (const block of catchBlocks(read(file))) {
      assert.doesNotMatch(
        block,
        /return const (?:<[^>]+>)?\[\];/,
        `${file} hides an async catch failure as an empty list`,
      );
    }
  }
});
