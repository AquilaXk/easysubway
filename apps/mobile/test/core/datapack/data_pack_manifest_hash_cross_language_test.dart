import 'dart:convert';
import 'dart:io';

import 'package:easysubway_mobile/core/datapack/bundled_seed_decision.dart';
import 'package:easysubway_mobile/core/datapack/data_pack_index.dart';
import 'package:easysubway_mobile/core/datapack/data_pack_manifest.dart';
import 'package:flutter_test/flutter_test.dart';

/// Node 주입 도구(`bundledManifestSha256`)와 Dart `DataPackManifest.manifestHash`의
/// 교차 언어 해시 테스트(Dart 쪽).
///
/// Node 쪽은 같은 fixture를 읽는 `tools/datapack/manifest-hash-cross-language.test.mjs`다.
/// 기대 해시는 전부 Node 구현과 `node:crypto`가 만든 저장 값이고, 이 테스트는 정준
/// 문자열이나 해시를 스스로 계산하지 않고 검증 대상 파서의 결과를 저장 값과 견준다.
/// 서명 키는 저장소가 쓰는 test 전용 키와 fixture 전용 일회용 공개키뿐이며 개인키는
/// 어디에도 없다.
void main() {
  final production = _loadJson(
    'apps/mobile/test/core/datapack/fixtures/production_manifest_envelope.json',
  );
  final cross = _loadJson(
    'apps/mobile/test/core/datapack/fixtures/manifest_hash_cross_language.json',
  );

  DataPackSigningPublicKey keyFrom(Map<String, Object?> json) =>
      DataPackSigningPublicKey(
        modulusBase64Url: json['modulusBase64Url']! as String,
        exponentBase64Url: json['exponentBase64Url']! as String,
        keyId: json['keyId']! as String,
      );

  final productionKey = keyFrom(
    production['publicKey']! as Map<String, Object?>,
  );
  final crossKey = keyFrom(cross['rsaPublicKey']! as Map<String, Object?>);
  final cases = (cross['cases']! as List<Object?>).cast<Map<String, Object?>>();

  DataPackManifest parseCase(Map<String, Object?> item) {
    final manifest = _clone(item['manifest']! as Map<String, Object?>);
    return DataPackManifest.fromJson(
      manifest,
      productionSigningPublicKey: item['verifier'] == 'rsa' ? crossKey : null,
    );
  }

  test('production 서명 매니페스트의 manifestHash가 Node 기대값과 같다', () {
    final manifest = DataPackManifest.fromJson(
      _clone(production['manifest']! as Map<String, Object?>),
      productionSigningPublicKey: productionKey,
    );

    expect(manifest.signature?.algorithm, 'rsa-sha256-manifest-v2');
    expect(manifest.manifestHash, production['manifestHashSha256']);
  });

  test('Node가 쓴 production 시드 index를 Dart가 읽고 같은 매니페스트를 시드로 판정한다', () {
    final index = DataPackIndex.fromJson(
      _clone(cross['productionSeedIndex']! as Map<String, Object?>),
    );
    final manifest = DataPackManifest.fromJson(
      _clone(production['manifest']! as Map<String, Object?>),
      productionSigningPublicKey: productionKey,
    );

    expect(index.hasBundledSeedIdentity, isTrue);
    expect(index.bundledManifestSha256, manifest.manifestHash);
    expect(index.bundledReleaseSequence, manifest.releaseSequence);
    expect(
      decideBundledSeed(
        seedSequence: index.bundledReleaseSequence,
        seedManifestSha256: index.bundledManifestSha256,
        manifest: manifest,
      ),
      BundledSeedDecision.matchesSeed,
    );
  });

  test('교차 fixture 사례마다 manifestHash가 Node 기대값과 같다', () {
    expect(cases.length, greaterThanOrEqualTo(5));
    for (final item in cases) {
      final manifest = parseCase(item);
      expect(
        manifest.manifestHash,
        item['expectedManifestSha256'],
        reason: item['id']! as String,
      );
    }
  });

  test('서명 알고리즘·값만 바뀌어도(자기해시 → RSA) manifestHash는 그대로다', () {
    final byId = {for (final item in cases) item['id']! as String: item};
    final invariant = cases.where((item) => item['invariantOf'] != null);
    expect(invariant, isNotEmpty);
    for (final item in invariant) {
      final base = byId[item['invariantOf']! as String]!;
      final baseManifest = parseCase(base);
      final manifest = parseCase(item);

      expect(
        manifest.signature?.algorithm,
        isNot(baseManifest.signature?.algorithm),
      );
      expect(manifest.signature?.value, isNot(baseManifest.signature?.value));
      expect(manifest.manifestHash, baseManifest.manifestHash);
    }
  });

  test('본문 필드가 바뀐 사례는 manifestHash가 모두 달라진다', () {
    final bodyChanged = cases.where((item) => item['invariantOf'] == null);
    final hashes = bodyChanged.map((item) => parseCase(item).manifestHash);

    expect(bodyChanged.length, greaterThanOrEqualTo(4));
    expect(hashes.toSet().length, hashes.length);
    expect(hashes, everyElement(isNotNull));
  });

  test('시드 대조는 서명만 다른 사례만 같은 시드로 보고 본문이 바뀐 사례는 넘기지 않는다', () {
    final index = DataPackIndex.fromJson(
      _clone(cross['syntheticSeedIndex']! as Map<String, Object?>),
    );
    for (final item in cases) {
      final decision = decideBundledSeed(
        seedSequence: index.bundledReleaseSequence,
        seedManifestSha256: index.bundledManifestSha256,
        manifest: parseCase(item),
      );
      final sameBody =
          item['id'] == 'baseline-self-hash' ||
          item['invariantOf'] == 'baseline-self-hash';
      expect(
        decision,
        sameBody ? BundledSeedDecision.matchesSeed : isNull,
        reason: item['id']! as String,
      );
    }
  });
}

Map<String, Object?> _loadJson(String relativePath) {
  var directory = Directory.current;
  for (var depth = 0; depth < 8; depth += 1) {
    final file = File('${directory.path}/$relativePath');
    if (file.existsSync()) {
      return jsonDecode(file.readAsStringSync()) as Map<String, Object?>;
    }
    directory = directory.parent;
  }
  fail('$relativePath not found from ${Directory.current.path}');
}

Map<String, Object?> _clone(Map<String, Object?> value) =>
    jsonDecode(jsonEncode(value)) as Map<String, Object?>;
