import 'dart:async';
import 'dart:io';

// 데이터팩 다운로드·이어받기 보조 함수. DataPackUpdater 전용이다.
final _contentRangePattern = RegExp(r'^bytes (\d+)-(\d+)/(\d+)$');

Future<void> closeSinkQuietly(IOSink sink) async {
  try {
    await sink.flush();
  } catch (_) {}
  try {
    await sink.close();
  } catch (_) {}
}

String? extractResumeValidator(HttpHeaders headers) {
  final etag = headers.value(HttpHeaders.etagHeader)?.trim();
  if (etag != null && etag.isNotEmpty) {
    return etag;
  }
  final lastModified = headers.value(HttpHeaders.lastModifiedHeader)?.trim();
  if (lastModified != null && lastModified.isNotEmpty) {
    return lastModified;
  }
  return null;
}

String? readResumeValidator(File metaFile) {
  if (!metaFile.existsSync()) {
    return null;
  }
  final value = metaFile.readAsStringSync().trim();
  return value.isEmpty ? null : value;
}

({int start, int end, int total})? parseContentRange(String? rawValue) {
  final trimmed = rawValue?.trim();
  if (trimmed == null) {
    return null;
  }
  final match = _contentRangePattern.firstMatch(trimmed);
  if (match == null) {
    return null;
  }
  final start = int.parse(match.group(1)!);
  final end = int.parse(match.group(2)!);
  final total = int.parse(match.group(3)!);
  if (end < start || end >= total) {
    return null;
  }
  return (start: start, end: end, total: total);
}

bool isResumableStreamError(Object error) {
  return error is TimeoutException ||
      error is SocketException ||
      error is HttpException;
}

Future<void> deleteIfExists(File file) async {
  if (file.existsSync()) {
    await file.delete();
  }
}
