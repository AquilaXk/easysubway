import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const repoRoot = resolve(__dirname, '../..');
const HARDCODED_FLUTTER_VERSION = /^\s*(?:-\s+)?flutter-version\s*:/mu;
const FLUTTER_ACTION_REF = /uses:\s*subosito\/flutter-action@/gu;
const FLUTTER_VERSION_FILE_PIN = /^\s*flutter-version-file:\s*\.fvmrc\s*(?:#.*)?$/gmu;

export function assertFlutterActionPins(files) {
  let consumers = 0;
  for (const { file, content } of files) {
    if (HARDCODED_FLUTTER_VERSION.test(content)) {
      throw new Error(`${file} still contains hardcoded flutter-version`);
    }
    const actionCount = [...content.matchAll(FLUTTER_ACTION_REF)].length;
    const pinCount = [...content.matchAll(FLUTTER_VERSION_FILE_PIN)].length;
    if (actionCount !== pinCount) {
      throw new Error(
        `${file} must pass flutter-version-file: .fvmrc to every subosito/flutter-action step (${pinCount}/${actionCount})`,
      );
    }
    consumers += actionCount;
  }
  if (consumers === 0) {
    throw new Error('No subosito/flutter-action consumers found');
  }
  return consumers;
}

export function validateFlutterSdkPin(root = repoRoot) {
  const pinPath = resolve(root, '.fvmrc');
  if (!existsSync(pinPath)) {
    throw new Error('Missing .fvmrc pin file');
  }
  const raw = readFileSync(pinPath, 'utf8');
  let config;
  try {
    config = JSON.parse(raw);
  } catch {
    throw new Error(`Malformed JSON in .fvmrc: ${raw}`);
  }
  const pinContent = config?.flutter;
  if (typeof pinContent !== 'string' || !/^\d+\.\d+\.\d+$/.test(pinContent)) {
    throw new Error(`Malformed Flutter version in .fvmrc: ${pinContent}`);
  }
  if (pinContent !== '3.44.0') {
    throw new Error(`Expected Flutter version 3.44.0, got ${pinContent}`);
  }

  const workflowsDir = resolve(root, '.github/workflows');
  const files = readdirSync(workflowsDir)
    .filter((name) => /\.ya?ml$/.test(name))
    .map((name) => ({
      file: `.github/workflows/${name}`,
      content: readFileSync(resolve(workflowsDir, name), 'utf8'),
    }));
  const actionsDir = resolve(root, '.github/actions');
  if (existsSync(actionsDir)) {
    for (const name of readdirSync(actionsDir)) {
      for (const fileName of ['action.yml', 'action.yaml']) {
        const actionPath = resolve(actionsDir, name, fileName);
        if (existsSync(actionPath)) {
          files.push({
            file: `.github/actions/${name}/${fileName}`,
            content: readFileSync(actionPath, 'utf8'),
          });
        }
      }
    }
  }

  assertFlutterActionPins(files);
  return pinContent;
}

test('validateFlutterSdkPin validates canonical .fvmrc pin and workflow consumers', () => {
  const version = validateFlutterSdkPin();
  assert.equal(version, '3.44.0');
});

test('validateFlutterSdkPin fails closed on missing pin or malformed pin', () => {
  assert.throws(() => validateFlutterSdkPin('/tmp/nonexistent-dir'), /Missing \.fvmrc pin file/);
});

test('assertFlutterActionPins rejects hardcoded versions and unpinned consumers', () => {
  const pinned =
    '      - uses: subosito/flutter-action@1a449444c387b1966244ae4d4f8c696479add0b2\n        with:\n          flutter-version-file: .fvmrc\n';
  assert.equal(assertFlutterActionPins([{ file: '.github/workflows/a.yml', content: pinned }]), 1);
  assert.throws(
    () =>
      assertFlutterActionPins([
        {
          file: '.github/workflows/b.yml',
          content:
            '      - uses: subosito/flutter-action@1a449444c387b1966244ae4d4f8c696479add0b2\n        with:\n          flutter-version: "3.44.0"\n',
        },
      ]),
    /b\.yml still contains hardcoded flutter-version/,
  );
  assert.throws(
    () =>
      assertFlutterActionPins([
        {
          file: '.github/workflows/c.yml',
          content: '      - uses: subosito/flutter-action@1a449444c387b1966244ae4d4f8c696479add0b2\n',
        },
      ]),
    /c\.yml must pass flutter-version-file: \.fvmrc to every subosito\/flutter-action step \(0\/1\)/,
  );
});
