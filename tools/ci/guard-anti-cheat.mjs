import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * EasySubway Monorepo Anti-Cheating & Test Integrity Guard
 *
 * Scans Java, Flutter/Dart, Node.js, Shell, Infrastructure manifests, and JSON Schemas:
 * 1. ANTI-CIRCULAR-MOCKING: Test helpers circularly importing production builders/engines.
 * 2. ANTI-SILENT-PASS: Silent catches, missing-tool pass-throughs, or "|| true" masking validation.
 * 3. ANTI-PRODUCTION-CHEAT: Test backdoor flags or dummy credentials in production code/manifests.
 * 4. ANTI-HOLLOW-ASSERTION: Tautological assertions across JS, Java, and Dart tests.
 * 5. GATE_SCHEMA_INTEGRITY: Valid JSON Schema structure under contracts/.
 */

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '../..');

export const EXCLUDED_DIRS = new Set([
  'node_modules',
  '.git',
  'target',
  'build',
  '.gradle',
  '.dart_tool',
  'coverage',
  '.cache',
  'dist',
  '.external',
]);

const SUPPORTED_EXTENSIONS = /\.(mjs|cjs|js|ts|java|dart|yaml|yml|json|sh)$/;

export function scanDirectory(dir, extension = SUPPORTED_EXTENSIONS, fileList = []) {
  if (!fs.existsSync(dir)) return fileList;
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  for (const entry of entries) {
    if (entry.isDirectory()) {
      if (!EXCLUDED_DIRS.has(entry.name)) {
        scanDirectory(path.join(dir, entry.name), extension, fileList);
      }
    } else if (entry.isFile() && extension.test(entry.name)) {
      fileList.push(path.join(dir, entry.name));
    }
  }
  return fileList;
}

export function getLineAndSnippet(content, index, matchLength = 0) {
  const upToMatch = content.slice(0, index);
  const line = upToMatch.split('\n').length;
  const lineStart = content.lastIndexOf('\n', index) + 1;
  let lineEnd = content.indexOf('\n', index + Math.max(matchLength, 1));
  if (lineEnd === -1) lineEnd = content.length;
  const snippet = content.slice(lineStart, lineEnd).replace(/\s+/g, ' ').trim();
  return {
    line,
    snippet: snippet.length > 120 ? snippet.slice(0, 117) + '...' : snippet,
  };
}

function collectPatternViolations(repoRoot, files, patterns, rule) {
  const violations = [];
  for (const file of files) {
    const content = fs.readFileSync(file, 'utf8');
    for (const pattern of patterns) {
      pattern.regex.lastIndex = 0;
      let match;
      while ((match = pattern.regex.exec(content)) !== null) {
        const { line, snippet } = getLineAndSnippet(content, match.index, match[0].length);
        violations.push({
          file: path.relative(repoRoot, file),
          line,
          rule,
          snippet,
          message: pattern.desc,
        });
      }
    }
  }
  return violations;
}

export function checkCircularMocking(repoRoot = ROOT_DIR) {
  const testHelperDirs = [
    path.join(repoRoot, 'tools/ci/fixtures'),
    path.join(repoRoot, 'tools/ci/lib'),
    path.join(repoRoot, 'backend/tools'),
    path.join(repoRoot, 'apps/mobile/test/helpers'),
  ];
  const files = testHelperDirs
    .flatMap((d) => scanDirectory(d, /\.(mjs|cjs|js)$/))
    .filter((f) => !f.endsWith('guard-anti-cheat.mjs'));

  const circularPatterns = [
    {
      regex: /(?:import\s+[\s\S]*?\s+from|require\s*\(|import\s*\()\s*['"](\.\.?\/[^'"]*(?:\/tools\/datapack|\/contracts\/builders|\/deploy|\/production))['"]/gs,
      desc: 'Test helper circularly imports builder/production scripts. Helpers must verify independently.',
    },
  ];
  return collectPatternViolations(repoRoot, files, circularPatterns, 'ANTI-CIRCULAR-MOCKING');
}

export function checkSilentPassBypasses(repoRoot = ROOT_DIR) {
  const jsTestFiles = [
    ...scanDirectory(path.join(repoRoot, 'tools'), /\.(test\.mjs|spec\.mjs)$/),
    ...scanDirectory(path.join(repoRoot, 'backend/tools'), /\.(test\.mjs|spec\.mjs)$/),
  ].filter((f) => !f.endsWith('guard-anti-cheat.test.mjs'));

  const jsBypassPatterns = [
    {
      regex: /if\s*\(\s*!(?:toolPath|tool|binPath|binary|executable|gitBin|hasTool|isAvailable)\b[\s\S]{0,80}?\)\s*(?:\{\s*return\s+(?:true|1|\{\s*valid\s*:\s*true\s*\}|true\s*;)\s*;?\s*\}|return\s+(?:true|1|\{\s*valid\s*:\s*true\s*\}|true\s*;)\s*;?)/gis,
      desc: 'Bypassing test with "return true" when tool or dependency is missing. Must use skip or fail closed.',
    },
    {
      regex: /catch\s*(?:\([^)]*\))?\s*\{[\s\S]{0,60}?return\s+(?:true|1|\{\s*valid\s*:\s*true\s*\})\s*;?[\s\S]{0,20}?\}/gis,
      desc: 'Catch block silently returning true or { valid: true }.',
    },
  ];

  const javaTestFiles = scanDirectory(path.join(repoRoot, 'backend/src/test/java'), /\.java$/);
  const javaBypassPatterns = [
    {
      regex: /catch\s*\([A-Za-z0-9_]+\s+[A-Za-z0-9_]+\)\s*\{\s*\/\/\s*ignore[^\n]*\s*\}/gis,
      desc: 'Empty catch-ignore block in Java test. Must assert or fail explicitly.',
    },
  ];

  const dartTestFiles = scanDirectory(path.join(repoRoot, 'apps/mobile/test'), /\.dart$/);
  const dartBypassPatterns = [
    {
      regex: /catch\s*\([a-zA-Z0-9_,\s]+\)\s*\{\s*\/\/\s*ignore[^\n]*\s*\}/gis,
      desc: 'Empty catch-ignore in Dart test suite. Must verify or fail closed.',
    },
  ];

  const shFiles = scanDirectory(path.join(repoRoot, 'tools'), /\.sh$/);
  const shBypassPatterns = [
    {
      regex: /(?:healthcheck|validate|verify)[^\n]*\|\|\s*true/gi,
      desc: 'Masking healthcheck/validation failure with "|| true".',
    },
  ];

  return [
    ...collectPatternViolations(repoRoot, jsTestFiles, jsBypassPatterns, 'ANTI-SILENT-PASS'),
    ...collectPatternViolations(repoRoot, javaTestFiles, javaBypassPatterns, 'ANTI-SILENT-PASS'),
    ...collectPatternViolations(repoRoot, dartTestFiles, dartBypassPatterns, 'ANTI-SILENT-PASS'),
    ...collectPatternViolations(repoRoot, shFiles, shBypassPatterns, 'ANTI-SILENT-PASS'),
  ];
}

export function checkProductionCheats(repoRoot = ROOT_DIR) {
  const jsProdFiles = [
    ...scanDirectory(path.join(repoRoot, 'tools/ci'), /\.(mjs|cjs|js)$/),
    ...scanDirectory(path.join(repoRoot, 'tools/repo'), /\.(mjs|cjs|js)$/),
    ...scanDirectory(path.join(repoRoot, 'backend/tools'), /\.(mjs|cjs|js)$/),
  ].filter((f) => !f.includes('.test.') && !f.endsWith('guard-anti-cheat.mjs'));

  const jsCheatPatterns = [
    {
      regex: /process\.env\.NODE_ENV\s*===?\s*['"]test['"]/gs,
      desc: 'Test-specific backdoor branching (process.env.NODE_ENV === "test") in production tooling.',
    },
    {
      regex: /\[(?:Dummy|Placeholder|Fake)\s*(?:token|hash|secret|value)?\s*:\s*\$\{/gis,
      desc: 'Dummy placeholder value detected in production tooling.',
    },
  ];

  const javaProdFiles = scanDirectory(path.join(repoRoot, 'backend/src/main/java'), /\.java$/);
  const javaCheatPatterns = [
    {
      regex: /System\.getProperty\s*\(\s*['"](?:test|bypass|fake)['"]\s*\)/gis,
      desc: 'Test backdoor property check detected in Java production code.',
    },
    {
      regex: /['"](?:dummy-arrival|fake-timetable-trip|mock-realtime)['"]/gis,
      desc: 'Hardcoded dummy realtime identifier in Java production code.',
    },
  ];

  const dartProdFiles = scanDirectory(path.join(repoRoot, 'apps/mobile/lib'), /\.dart$/);
  const dartCheatPatterns = [
    {
      regex: /Platform\.environment\[['"]FLUTTER_TEST['"]\]/g,
      desc: 'Test environment check FLUTTER_TEST detected in production Flutter code.',
    },
    {
      regex: /['"]dummy-timetable-trip['"]/g,
      desc: 'Hardcoded dummy trip identifier in production Flutter code.',
    },
  ];

  const manifestFiles = [
    ...scanDirectory(path.join(repoRoot, 'infra/homeserver/k3s'), /\.(yaml|yml|json)$/),
    ...scanDirectory(path.join(repoRoot, 'k8s'), /\.(yaml|yml|json)$/),
    ...scanDirectory(path.join(repoRoot, 'helm'), /\.(yaml|yml|json)$/),
    ...scanDirectory(path.join(repoRoot, 'docker'), /\.(yaml|yml|json)$/),
  ];
  const manifestCheatPatterns = [
    {
      regex: /['"]?(?:password|secret|key)['"]?\s*:\s*['"]?(?:dummy|fake|placeholder|secret123|password123)['"]?/gi,
      desc: 'Dummy or placeholder credential detected in infrastructure manifest.',
    },
  ];

  return [
    ...collectPatternViolations(repoRoot, jsProdFiles, jsCheatPatterns, 'ANTI-PRODUCTION-CHEAT'),
    ...collectPatternViolations(repoRoot, javaProdFiles, javaCheatPatterns, 'ANTI-PRODUCTION-CHEAT'),
    ...collectPatternViolations(repoRoot, dartProdFiles, dartCheatPatterns, 'ANTI-PRODUCTION-CHEAT'),
    ...collectPatternViolations(repoRoot, manifestFiles, manifestCheatPatterns, 'ANTI-PRODUCTION-CHEAT'),
  ];
}

export const JAVA_HOLLOW_PATTERNS = [
  {
    regex: /assertTrue\s*\(\s*true\s*\)/g,
    desc: 'Hollow assertion assertTrue(true) in Java test.',
  },
  {
    regex: /assertThat\s*\(\s*true\s*\)\.isTrue\s*\(\s*\)/g,
    desc: 'Hollow assertion assertThat(true).isTrue() in Java test.',
  },
  {
    regex: /assertEquals\s*\(\s*([a-zA-Z0-9_]+)\s*,\s*\1\s*\)/g,
    desc: 'Tautological assertEquals(x, x) in Java test.',
  },
  {
    regex: /assertNotNull\s*\(\s*new\s/g,
    desc: 'Hollow assertion assertNotNull(new ...) in Java test.',
  },
  {
    regex: /assertThat\s*\(\s*new\s[^;]*\)\s*\.isNotNull\s*\(\s*\)/g,
    desc: 'Hollow assertion assertThat(new ...).isNotNull() in Java test.',
  },
];

export function checkHollowAssertions(repoRoot = ROOT_DIR) {
  const jsTestFiles = [
    ...scanDirectory(path.join(repoRoot, 'tools'), /\.(test\.mjs|spec\.mjs)$/),
    ...scanDirectory(path.join(repoRoot, 'backend/tools'), /\.(test\.mjs|spec\.mjs)$/),
  ].filter((f) => !f.endsWith('guard-anti-cheat.test.mjs'));

  const jsHollowPatterns = [
    {
      regex: /assert\.(?:strictEqual|equal|deepStrictEqual|deepEqual)\s*\(\s*([a-zA-Z0-9_$]+)\s*,\s*\1\s*\)/g,
      desc: 'Tautological assertion comparing variable with itself (e.g. assert.equal(x, x)).',
    },
    {
      regex: /assert\.(?:strictEqual|equal)\s*\(\s*(['"][^'"]*['"]|\d+|true|false)\s*,\s*\1\s*\)/g,
      desc: 'Tautological assertion comparing identical literals.',
    },
    {
      regex: /assert\.(?:ok|isTrue)\s*\(\s*true\s*\)/g,
      desc: 'Hollow assertion assert.ok(true) or assert.isTrue(true).',
    },
    {
      regex: /expect\s*\(\s*true\s*\)\.toBe\s*\(\s*true\s*\)/g,
      desc: 'Hollow assertion expect(true).toBe(true).',
    },
  ];

  const javaTestFiles = scanDirectory(path.join(repoRoot, 'backend/src/test/java'), /\.java$/);
  const dartTestFiles = scanDirectory(path.join(repoRoot, 'apps/mobile/test'), /\.dart$/);
  const dartHollowPatterns = [
    {
      regex: /expect\s*\(\s*true\s*,\s*(?:isTrue|equals\s*\(\s*true\s*\))\s*\)/g,
      desc: 'Hollow assertion expect(true, isTrue) in Dart test.',
    },
    {
      regex: /expect\s*\(\s*false\s*,\s*(?:isFalse|equals\s*\(\s*false\s*\))\s*\)/g,
      desc: 'Hollow assertion expect(false, isFalse) in Dart test.',
    },
    {
      regex: /expect\s*\(\s*([a-zA-Z0-9_]+)\s*,\s*equals\s*\(\s*\1\s*\)\s*\)/g,
      desc: 'Tautological assertion expect(x, equals(x)) in Dart test.',
    },
  ];

  return [
    ...collectPatternViolations(repoRoot, jsTestFiles, jsHollowPatterns, 'ANTI-HOLLOW-ASSERTION'),
    ...collectPatternViolations(repoRoot, javaTestFiles, JAVA_HOLLOW_PATTERNS, 'ANTI-HOLLOW-ASSERTION'),
    ...collectPatternViolations(repoRoot, dartTestFiles, dartHollowPatterns, 'ANTI-HOLLOW-ASSERTION'),
  ];
}

export function checkSchemaIntegrity(repoRoot = ROOT_DIR) {
  const violations = [];
  const contractsDir = path.join(repoRoot, 'contracts');
  const schemaFiles = scanDirectory(contractsDir, /\.schema\.json$/);

  for (const file of schemaFiles) {
    try {
      const raw = fs.readFileSync(file, 'utf8');
      const parsed = JSON.parse(raw);
      if (!parsed.$schema && !parsed.type && !parsed.properties) {
        violations.push({
          file: path.relative(repoRoot, file),
          line: 1,
          rule: 'GATE_SCHEMA_INTEGRITY',
          snippet: raw.slice(0, 80),
          message: 'Contract schema missing standard JSON Schema definitions.',
        });
      }
    } catch (err) {
      violations.push({
        file: path.relative(repoRoot, file),
        line: 1,
        rule: 'GATE_SCHEMA_INTEGRITY',
        snippet: err.message,
        message: 'Invalid JSON syntax in contract schema.',
      });
    }
  }
  return violations;
}

export function runAntiCheatAudit(repoRoot = ROOT_DIR) {
  return [
    ...checkCircularMocking(repoRoot),
    ...checkSilentPassBypasses(repoRoot),
    ...checkProductionCheats(repoRoot),
    ...checkHollowAssertions(repoRoot),
    ...checkSchemaIntegrity(repoRoot),
  ];
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  console.log('\n🔒 Running EasySubway Monorepo Anti-Cheat & Test Integrity Guard...\n');
  const violations = runAntiCheatAudit();

  if (violations.length > 0) {
    console.error(`\x1b[31m❌ [REJECTED] Found ${violations.length} Anti-Cheat violation(s):\x1b[0m\n`);
    for (const v of violations) {
      console.error(`  \x1b[33m${v.file}:${v.line}\x1b[0m [\x1b[31m${v.rule}\x1b[0m]`);
      console.error(`    Snippet : "${v.snippet}"`);
      console.error(`    Reason  : ${v.message}\n`);
    }
    process.exit(1);
  } else {
    console.log('\x1b[32m✅ [PASS] Zero shortcuts, zero circular mocks, zero silent passes, zero hollow assertions detected.\x1b[0m\n');
    process.exit(0);
  }
}
