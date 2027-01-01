import 'data_pack_manifest.dart';

/// 원격 매니페스트를 번들 시드와 견준 결과.
enum BundledSeedDecision { matchesSeed, seedNewer }

/// 번들 시드 정체성(순번·매니페스트 해시)과 원격 매니페스트를 대조한다.
///
/// 시드가 없거나 매니페스트에 재전송 방지 필드가 없으면 null을 돌려 일반 설치
/// 경로를 타게 한다. 같은 순번이라도 해시가 다르면 null이다.
BundledSeedDecision? decideBundledSeed({
  required int? seedSequence,
  required String? seedManifestSha256,
  required DataPackManifest manifest,
}) {
  if (seedSequence == null || seedManifestSha256 == null) {
    return null;
  }
  if (!manifest.hasReplayProtection) {
    return null;
  }
  final sequence = manifest.releaseSequence;
  final hash = manifest.manifestHash;
  if (sequence == null || hash == null) {
    return null;
  }
  if (sequence == seedSequence && hash == seedManifestSha256) {
    return BundledSeedDecision.matchesSeed;
  }
  if (sequence < seedSequence) {
    return BundledSeedDecision.seedNewer;
  }
  return null;
}
