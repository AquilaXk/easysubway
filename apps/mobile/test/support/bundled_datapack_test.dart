import 'dart:io';

import 'package:flutter_test/flutter_test.dart';

import 'bundled_datapack.dart';

void main() {
  test('readBundledDatapackBytes는 동일 파일에 대해 캐시된 바이트를 재사용하고 변경 시 무효화한다', () {
    final tempDir = Directory.systemTemp.createTempSync('datapack-cache-test-');
    addTearDown(() => tempDir.deleteSync(recursive: true));
    final gzFile = File('${tempDir.path}/sample.sqlite.gz')
      ..writeAsBytesSync(gzip.encode([1, 2, 3, 4]));

    final first = readBundledDatapackBytes(packAssetPath: gzFile.path);
    final second = readBundledDatapackBytes(packAssetPath: gzFile.path);
    expect(identical(first, second), isTrue);
    expect(first, [1, 2, 3, 4]);

    gzFile.writeAsBytesSync(gzip.encode([5, 6, 7, 8, 9]));
    final updated = readBundledDatapackBytes(packAssetPath: gzFile.path);
    expect(identical(first, updated), isFalse);
    expect(updated, [5, 6, 7, 8, 9]);
  });
}
