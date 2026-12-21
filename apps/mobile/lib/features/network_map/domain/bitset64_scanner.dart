import 'dart:typed_data';

/// 64-bit native Dart VM 전용 비트셋 순회 유틸리티.
///
/// Dart 64-bit 부호 있는 `int`에서 비트 63(`1 << 63`)은 음수 최솟값이므로
/// 최하위 설정 비트(`word & -word`)가 음수인지 먼저 분기하고, 나머지 `0..62`는
/// `int.bitLength - 1`로 O(1) 계산한다.
abstract final class Bitset64Scanner {
  /// [word]의 최하위 설정 비트 인덱스(`0..63`)를 반환한다. [word]가 0이면 `64`.
  static int trailingZeroCount(int word) {
    if (word == 0) {
      return 64;
    }
    final lowestBit = word & -word;
    return lowestBit < 0 ? 63 : lowestBit.bitLength - 1;
  }

  /// [bitset]에 설정된 모든 비트 인덱스를 오름차순으로 [onBitIndex]에 전달한다.
  static void forEachSetBit(
    Uint64List bitset,
    void Function(int index) onBitIndex,
  ) {
    for (var wordIndex = 0; wordIndex < bitset.length; wordIndex++) {
      var remaining = bitset[wordIndex];
      if (remaining == 0) {
        continue;
      }
      final wordOffset = wordIndex << 6;
      while (remaining != 0) {
        final lowestBit = remaining & -remaining;
        final bit = lowestBit < 0 ? 63 : lowestBit.bitLength - 1;
        onBitIndex(wordOffset + bit);
        remaining ^= lowestBit;
      }
    }
  }
}
