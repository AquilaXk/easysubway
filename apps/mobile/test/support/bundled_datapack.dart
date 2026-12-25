import 'dart:io';
import 'dart:typed_data';

import 'package:sqlite3/sqlite3.dart';

const bundledDatapackAssetPath = 'assets/datapacks/nationwide.sqlite.gz';

final Map<String, ({int modifiedMs, int size, Uint8List bytes})>
_decompressedDatapackCache =
    <String, ({int modifiedMs, int size, Uint8List bytes})>{};

/// 번들 `.sqlite.gz`를 격리(isolate)당 1회만 gzip 해제해 반환한다.
/// 원본 파일의 mtime/size가 바뀌면 캐시를 무효화한다.
Uint8List readBundledDatapackBytes({
  String packAssetPath = bundledDatapackAssetPath,
}) {
  final file = File(packAssetPath);
  final stat = file.statSync();
  final modifiedMs = stat.modified.millisecondsSinceEpoch;
  final size = stat.size;
  final cached = _decompressedDatapackCache[packAssetPath];
  if (cached != null &&
      cached.modifiedMs == modifiedMs &&
      cached.size == size) {
    return cached.bytes;
  }
  final decoded = Uint8List.fromList(gzip.decode(file.readAsBytesSync()));
  _decompressedDatapackCache[packAssetPath] = (
    modifiedMs: modifiedMs,
    size: size,
    bytes: decoded,
  );
  return decoded;
}

T openBundledDatapack<T>(
  T Function(Database db) action, {
  String packAssetPath = bundledDatapackAssetPath,
  OpenMode mode = OpenMode.readOnly,
}) {
  final workDir = Directory.systemTemp.createTempSync('bundled-datapack-');
  try {
    final pack = File(
      '${workDir.path}/pack.sqlite',
    )..writeAsBytesSync(readBundledDatapackBytes(packAssetPath: packAssetPath));
    final db = sqlite3.open(pack.path, mode: mode);
    try {
      return action(db);
    } finally {
      db.close();
    }
  } finally {
    workDir.deleteSync(recursive: true);
  }
}
