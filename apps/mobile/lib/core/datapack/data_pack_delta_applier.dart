import 'dart:ffi' as ffi;
import 'dart:io';
import 'dart:typed_data';

import 'package:crypto/crypto.dart';

import 'data_pack_file_integrity.dart';
import 'data_pack_manifest.dart';

// Safety bounds aligned with tools/datapack/lib/pack-delta.mjs and
// DataPackInstaller (512 MiB base/output, 250 MiB compressed patch).
const int defaultMaxDeltaBasePackBytes = 512 * 1024 * 1024;
const int defaultMaxDeltaPatchBytes = 250 * 1024 * 1024;
const int defaultMaxDeltaOutputBytes = 512 * 1024 * 1024;

// Standard shared library names probed in order across Linux and macOS hosts.
const List<String> defaultZstdLibraryCandidates = <String>[
  'libzstd.so.1',
  'libzstd.dylib',
  '/opt/homebrew/lib/libzstd.dylib',
  '/usr/local/lib/libzstd.dylib',
];

enum DataPackDeltaFailureReason {
  unsupportedCodec,
  baseMissing,
  baseLimitExceeded,
  baseSha256Mismatch,
  patchMissing,
  patchLimitExceeded,
  patchSizeMismatch,
  patchSha256Mismatch,
  codecUnavailable,
  outputLimitExceeded,
  decompressFailed,
  targetSha256Mismatch,
}

sealed class DataPackDeltaApplyResult {
  const DataPackDeltaApplyResult();
}

final class DataPackDeltaApplySuccess extends DataPackDeltaApplyResult {
  const DataPackDeltaApplySuccess({
    required this.targetFile,
    required this.targetSha256,
    required this.targetSizeBytes,
  });

  final File targetFile;
  final String targetSha256;
  final int targetSizeBytes;
}

final class DataPackDeltaApplyFailure extends DataPackDeltaApplyResult {
  const DataPackDeltaApplyFailure({
    required this.reason,
    required this.message,
  });

  final DataPackDeltaFailureReason reason;
  final String message;
}

abstract interface class DataPackDeltaApplier {
  Future<DataPackDeltaApplyResult> applyDelta({
    required File basePackFile,
    required File patchFile,
    required File outputFile,
    required DataPackDeltaEntry delta,
  });
}

typedef _MallocNative = ffi.Pointer<ffi.Uint8> Function(ffi.Size size);
typedef _MallocDart = ffi.Pointer<ffi.Uint8> Function(int size);
typedef _FreeNative = ffi.Void Function(ffi.Pointer<ffi.Void> ptr);
typedef _FreeDart = void Function(ffi.Pointer<ffi.Void> ptr);
typedef _ZstdCreateDCtxNative = ffi.Pointer<ffi.Void> Function();
typedef _ZstdCreateDCtxDart = ffi.Pointer<ffi.Void> Function();
typedef _ZstdFreeDCtxNative = ffi.Size Function(ffi.Pointer<ffi.Void> dctx);
typedef _ZstdFreeDCtxDart = int Function(ffi.Pointer<ffi.Void> dctx);
typedef _ZstdGetFrameContentSizeNative =
    ffi.Uint64 Function(ffi.Pointer<ffi.Void> src, ffi.Size srcSize);
typedef _ZstdGetFrameContentSizeDart =
    int Function(ffi.Pointer<ffi.Void> src, int srcSize);
typedef _ZstdDecompressUsingDictNative =
    ffi.Size Function(
      ffi.Pointer<ffi.Void> dctx,
      ffi.Pointer<ffi.Void> dst,
      ffi.Size dstCapacity,
      ffi.Pointer<ffi.Void> src,
      ffi.Size srcSize,
      ffi.Pointer<ffi.Void> dict,
      ffi.Size dictSize,
    );
typedef _ZstdDecompressUsingDictDart =
    int Function(
      ffi.Pointer<ffi.Void> dctx,
      ffi.Pointer<ffi.Void> dst,
      int dstCapacity,
      ffi.Pointer<ffi.Void> src,
      int srcSize,
      ffi.Pointer<ffi.Void> dict,
      int dictSize,
    );
typedef _ZstdIsErrorNative = ffi.UnsignedInt Function(ffi.Size code);
typedef _ZstdIsErrorDart = int Function(int code);

/// Attempts to open `libzstd` from [candidates]. Returns `null` when unavailable
/// so callers fail closed and fall back to full pack download.
ffi.DynamicLibrary? tryOpenZstdLibrary(Iterable<String> candidates) {
  for (final candidate in candidates) {
    try {
      return ffi.DynamicLibrary.open(candidate);
    } on ArgumentError {
      continue;
    }
  }
  return null;
}

class _ZstdBindings {
  _ZstdBindings(ffi.DynamicLibrary zstdLib, ffi.DynamicLibrary processLib)
    : malloc = processLib.lookupFunction<_MallocNative, _MallocDart>('malloc'),
      free = processLib.lookupFunction<_FreeNative, _FreeDart>('free'),
      createDCtx = zstdLib
          .lookupFunction<_ZstdCreateDCtxNative, _ZstdCreateDCtxDart>(
            'ZSTD_createDCtx',
          ),
      freeDCtx = zstdLib.lookupFunction<_ZstdFreeDCtxNative, _ZstdFreeDCtxDart>(
        'ZSTD_freeDCtx',
      ),
      getFrameContentSize = zstdLib
          .lookupFunction<
            _ZstdGetFrameContentSizeNative,
            _ZstdGetFrameContentSizeDart
          >('ZSTD_getFrameContentSize'),
      decompressUsingDict = zstdLib
          .lookupFunction<
            _ZstdDecompressUsingDictNative,
            _ZstdDecompressUsingDictDart
          >('ZSTD_decompress_usingDict'),
      isError = zstdLib.lookupFunction<_ZstdIsErrorNative, _ZstdIsErrorDart>(
        'ZSTD_isError',
      );

  final _MallocDart malloc;
  final _FreeDart free;
  final _ZstdCreateDCtxDart createDCtx;
  final _ZstdFreeDCtxDart freeDCtx;
  final _ZstdGetFrameContentSizeDart getFrameContentSize;
  final _ZstdDecompressUsingDictDart decompressUsingDict;
  final _ZstdIsErrorDart isError;
}

/// Applies Zstandard dictionary delta patches generated by
/// `tools/datapack/lib/pack-delta.mjs` (`zstd-dictionary-v1` and
/// `zstd-patch-from-cli-v1`).
class ZstdFfiDataPackDeltaApplier implements DataPackDeltaApplier {
  ZstdFfiDataPackDeltaApplier({
    this.maxBasePackBytes = defaultMaxDeltaBasePackBytes,
    this.maxPatchBytes = defaultMaxDeltaPatchBytes,
    this.maxOutputBytes = defaultMaxDeltaOutputBytes,
    this.libraryCandidates = defaultZstdLibraryCandidates,
  });

  final int maxBasePackBytes;
  final int maxPatchBytes;
  final int maxOutputBytes;
  final List<String> libraryCandidates;

  @override
  Future<DataPackDeltaApplyResult> applyDelta({
    required File basePackFile,
    required File patchFile,
    required File outputFile,
    required DataPackDeltaEntry delta,
  }) async {
    if (!supportedDataPackDeltaCodecs.contains(delta.codec)) {
      return DataPackDeltaApplyFailure(
        reason: DataPackDeltaFailureReason.unsupportedCodec,
        message: 'Unsupported delta codec: ${delta.codec}',
      );
    }
    if (!basePackFile.existsSync()) {
      return const DataPackDeltaApplyFailure(
        reason: DataPackDeltaFailureReason.baseMissing,
        message: 'Base pack file is missing.',
      );
    }
    final baseSize = await basePackFile.length();
    if (baseSize <= 0 || baseSize > maxBasePackBytes) {
      return DataPackDeltaApplyFailure(
        reason: DataPackDeltaFailureReason.baseLimitExceeded,
        message:
            'Base pack size ($baseSize) exceeds limit ($maxBasePackBytes).',
      );
    }
    if (!patchFile.existsSync()) {
      return const DataPackDeltaApplyFailure(
        reason: DataPackDeltaFailureReason.patchMissing,
        message: 'Delta patch file is missing.',
      );
    }
    final patchSize = await patchFile.length();
    if (patchSize <= 0 ||
        patchSize > maxPatchBytes ||
        delta.patchSizeBytes > maxPatchBytes) {
      return DataPackDeltaApplyFailure(
        reason: DataPackDeltaFailureReason.patchLimitExceeded,
        message:
            'Delta patch size ($patchSize) exceeds limit ($maxPatchBytes).',
      );
    }
    if (patchSize != delta.patchSizeBytes) {
      return DataPackDeltaApplyFailure(
        reason: DataPackDeltaFailureReason.patchSizeMismatch,
        message:
            'Delta patch size ($patchSize) does not match expected (${delta.patchSizeBytes}).',
      );
    }
    final actualBaseSha = await sha256OfFile(basePackFile);
    if (actualBaseSha != delta.fromPackSha256) {
      return const DataPackDeltaApplyFailure(
        reason: DataPackDeltaFailureReason.baseSha256Mismatch,
        message: 'Base pack SHA-256 mismatch.',
      );
    }
    final actualPatchSha = await sha256OfFile(patchFile);
    if (actualPatchSha != delta.patchSha256) {
      return const DataPackDeltaApplyFailure(
        reason: DataPackDeltaFailureReason.patchSha256Mismatch,
        message: 'Delta patch SHA-256 mismatch.',
      );
    }

    final zstdLib = tryOpenZstdLibrary(libraryCandidates);
    if (zstdLib == null) {
      return const DataPackDeltaApplyFailure(
        reason: DataPackDeltaFailureReason.codecUnavailable,
        message: 'Zstandard shared library is unavailable on this runtime.',
      );
    }

    final bindings = _ZstdBindings(zstdLib, ffi.DynamicLibrary.process());
    final baseBytes = await basePackFile.readAsBytes();
    final patchBytes = await patchFile.readAsBytes();

    final decompressed = _decompressWithDictionary(
      bindings: bindings,
      baseBytes: baseBytes,
      patchBytes: patchBytes,
      maxOutputBytes: maxOutputBytes,
    );
    switch (decompressed) {
      case _ZstdDecompressFailure(:final reason, :final message):
        return DataPackDeltaApplyFailure(reason: reason, message: message);
      case _ZstdDecompressSuccess(:final bytes):
        final targetSha = sha256.convert(bytes).toString();
        if (targetSha != delta.targetPackSha256) {
          return const DataPackDeltaApplyFailure(
            reason: DataPackDeltaFailureReason.targetSha256Mismatch,
            message: 'Reconstructed target pack SHA-256 mismatch.',
          );
        }
        await outputFile.writeAsBytes(bytes, flush: true);
        return DataPackDeltaApplySuccess(
          targetFile: outputFile,
          targetSha256: targetSha,
          targetSizeBytes: bytes.length,
        );
    }
  }
}

sealed class _ZstdDecompressOutcome {
  const _ZstdDecompressOutcome();
}

final class _ZstdDecompressSuccess extends _ZstdDecompressOutcome {
  const _ZstdDecompressSuccess(this.bytes);

  final Uint8List bytes;
}

final class _ZstdDecompressFailure extends _ZstdDecompressOutcome {
  const _ZstdDecompressFailure(this.reason, this.message);

  final DataPackDeltaFailureReason reason;
  final String message;
}

_ZstdDecompressOutcome _decompressWithDictionary({
  required _ZstdBindings bindings,
  required Uint8List baseBytes,
  required Uint8List patchBytes,
  required int maxOutputBytes,
}) {
  final patchPtr = bindings.malloc(patchBytes.length);
  final basePtr = bindings.malloc(baseBytes.length);
  ffi.Pointer<ffi.Uint8> dstPtr = ffi.nullptr;
  ffi.Pointer<ffi.Void> dctx = ffi.nullptr;
  try {
    patchPtr.asTypedList(patchBytes.length).setAll(0, patchBytes);
    basePtr.asTypedList(baseBytes.length).setAll(0, baseBytes);

    final contentSize = bindings.getFrameContentSize(
      patchPtr.cast(),
      patchBytes.length,
    );
    // ZSTD_CONTENTSIZE_UNKNOWN (-1) and ZSTD_CONTENTSIZE_ERROR (-2) are negative
    // in Dart's 64-bit signed int representation.
    if (contentSize <= 0) {
      return const _ZstdDecompressFailure(
        DataPackDeltaFailureReason.decompressFailed,
        'Zstandard frame header is invalid or omits content size.',
      );
    }
    if (contentSize > maxOutputBytes) {
      return _ZstdDecompressFailure(
        DataPackDeltaFailureReason.outputLimitExceeded,
        'Delta output size ($contentSize) exceeds limit ($maxOutputBytes).',
      );
    }

    dctx = bindings.createDCtx();
    dstPtr = bindings.malloc(contentSize);
    final result = bindings.decompressUsingDict(
      dctx,
      dstPtr.cast(),
      contentSize,
      patchPtr.cast(),
      patchBytes.length,
      basePtr.cast(),
      baseBytes.length,
    );
    if (bindings.isError(result) != 0 || result != contentSize) {
      return const _ZstdDecompressFailure(
        DataPackDeltaFailureReason.decompressFailed,
        'Zstandard dictionary decompression failed.',
      );
    }
    return _ZstdDecompressSuccess(
      Uint8List.fromList(dstPtr.asTypedList(contentSize)),
    );
  } finally {
    if (dctx != ffi.nullptr) {
      bindings.freeDCtx(dctx);
    }
    if (dstPtr != ffi.nullptr) {
      bindings.free(dstPtr.cast());
    }
    bindings.free(basePtr.cast());
    bindings.free(patchPtr.cast());
  }
}
