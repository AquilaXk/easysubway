import 'dart:convert';
import 'dart:io';

import 'package:flutter_test/flutter_test.dart';

// File LOC ratchet guard: prevents introducing any new handwritten Dart file
// over 900 LOC and ratchets down existing grandfathered files over time.
const _baselinePath = 'test/guards/file_loc_ratchet_baseline.json';
const _hardMaxLines = 900;

bool _isGeneratedDartFile(String relativePath) {
  return relativePath.endsWith('.g.dart') ||
      relativePath.startsWith('lib/generated/') ||
      relativePath.startsWith('lib/l10n/');
}

int _countLines(String content) {
  if (content.isEmpty) {
    return 0;
  }
  final lines = content.split('\n');
  return content.endsWith('\n') ? lines.length - 1 : lines.length;
}

void main() {
  test('handwritten lib Dart files respect 900 LOC ceiling and legacy ratchet', () {
    final baselineFile = File(_baselinePath);
    expect(baselineFile.existsSync(), isTrue, reason: 'Missing $_baselinePath');
    final decoded =
        jsonDecode(baselineFile.readAsStringSync()) as Map<String, Object?>;
    expect(decoded['schemaVersion'], 1);
    final maxLinesPerFile = decoded['maxLinesPerFile'] as int;
    expect(maxLinesPerFile, _hardMaxLines);
    final rawLegacy = decoded['legacyGrandfathered'] as Map<String, Object?>;
    final legacyCaps = <String, int>{
      for (final entry in rawLegacy.entries) entry.key: entry.value as int,
    };

    final violations = <String>[];
    final staleEntries = <String>[];
    final actualCounts = <String, int>{};

    for (final entity in Directory('lib').listSync(recursive: true)) {
      if (entity is! File || !entity.path.endsWith('.dart')) {
        continue;
      }
      final relativePath = entity.path.replaceAll(r'\', '/');
      if (_isGeneratedDartFile(relativePath)) {
        continue;
      }
      final lineCount = _countLines(entity.readAsStringSync());
      actualCounts[relativePath] = lineCount;
      final cap = legacyCaps[relativePath] ?? maxLinesPerFile;
      if (lineCount > cap) {
        violations.add('$relativePath: $lineCount LOC exceeds cap $cap LOC');
      }
    }

    for (final entry in legacyCaps.entries) {
      final actual = actualCounts[entry.key];
      if (actual == null || actual <= maxLinesPerFile) {
        staleEntries.add(
          '${entry.key}: no longer exceeds $maxLinesPerFile LOC (actual=${actual ?? 0}) — remove from $_baselinePath',
        );
      } else if (actual < entry.value) {
        staleEntries.add(
          '${entry.key}: shrank from ${entry.value} to $actual LOC — tighten $_baselinePath',
        );
      }
    }

    expect(
      violations,
      isEmpty,
      reason: 'File LOC ratchet violations:\n${violations.join('\n')}',
    );
    expect(
      staleEntries,
      isEmpty,
      reason:
          'Tighten legacy LOC ratchet baseline:\n${staleEntries.join('\n')}',
    );
  });
}
