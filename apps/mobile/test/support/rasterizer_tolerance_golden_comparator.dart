import 'package:flutter/foundation.dart';
import 'package:flutter_test/flutter_test.dart';

/// macOS 15(CI 정본) vs 로컬 신형 macOS 호스트 간 CoreGraphics/Skia 폰트·아이콘
/// 서브픽셀 안티에일리어싱 차이(실측 0.15%~0.70%)를 흡수하는 공용 골든 비교기.
///
/// 임의(휴리스틱) 상한 `0.015`(1.5%): CI mutation probe(배경색 전면 변조, >50% diff)는
/// 반드시 실패시키면서 macOS 메이저 버전 간 서브픽셀 AA 오차만 허용한다.
const defaultGoldenRasterizerMaxDiffRatio = 0.015;

class RasterizerToleranceGoldenComparator extends LocalFileComparator {
  RasterizerToleranceGoldenComparator(
    super.testFile, {
    this.maxDiffRatio = defaultGoldenRasterizerMaxDiffRatio,
  });

  final double maxDiffRatio;

  @override
  Future<bool> compare(Uint8List imageBytes, Uri golden) async {
    final result = await GoldenFileComparator.compareLists(
      imageBytes,
      await getGoldenBytes(golden),
    );
    if (result.passed || result.diffPercent <= maxDiffRatio) {
      result.dispose();
      return true;
    }
    final failure = await generateFailureOutput(result, golden, basedir);
    result.dispose();
    throw FlutterError(failure);
  }
}

/// 현재 [goldenFileComparator]가 [LocalFileComparator]이면 허용 오차 비교기로 교체하고
/// `tearDownAll`에서 복원할 콜백을 돌려준다.
VoidCallback installRasterizerToleranceGoldenComparator(
  String testFileName, {
  double maxDiffRatio = defaultGoldenRasterizerMaxDiffRatio,
}) {
  final previous = goldenFileComparator;
  if (previous is LocalFileComparator) {
    goldenFileComparator = RasterizerToleranceGoldenComparator(
      previous.basedir.resolve(testFileName),
      maxDiffRatio: maxDiffRatio,
    );
  }
  return () {
    goldenFileComparator = previous;
  };
}
