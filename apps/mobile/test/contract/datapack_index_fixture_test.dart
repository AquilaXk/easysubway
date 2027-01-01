import 'dart:convert';
import 'dart:io';

import 'package:easysubway_mobile/core/datapack/data_pack_index.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  test('번들 datapack index fixture를 DataPackIndex가 decode한다', () {
    final raw = File(
      '../../apps/mobile/assets/datapacks/index.json',
    ).readAsStringSync();
    final decoded = jsonDecode(raw) as Map<String, Object?>;

    final index = DataPackIndex.fromJson(decoded);

    expect(index.schemaVersion, 1);
    expect(index.builtAt, DateTime.parse(decoded['builtAt'] as String));
    expect(index.qualityAsOf, DateTime.parse(decoded['qualityAsOf'] as String));
    expect(index.freshnessExpiresAt, _candidateBuildFreshnessExpiresAt());
    expect(
      index.sourceSnapshotSetHash,
      decoded['sourceSnapshotSetHash'] as String,
    );
    expect(index.schemaIdentity, 'catalog-schema-v1');
    expect(index.packs.map((pack) => pack.id), contains('nationwide'));
  });

  test('schemaVersion 2 인덱스는 명시적으로 거부한다', () {
    final future = <String, Object?>{'schemaVersion': 2, 'packs': <Object?>[]};

    expect(
      () => DataPackIndex.fromJson(future),
      throwsA(isA<UnsupportedDatapackSchemaException>()),
    );
  });

  test('지원하지 않는 schema identity를 거부한다', () {
    final decoded =
        jsonDecode(
              File(
                '../../apps/mobile/assets/datapacks/index.json',
              ).readAsStringSync(),
            )
            as Map<String, Object?>;
    decoded['schemaIdentity'] = 'catalog-schema-v2';

    expect(() => DataPackIndex.fromJson(decoded), throwsFormatException);
  });

  test('실재하지 않는 UTC 시각을 거부한다', () {
    final decoded =
        jsonDecode(
              File(
                '../../apps/mobile/assets/datapacks/index.json',
              ).readAsStringSync(),
            )
            as Map<String, Object?>;
    decoded['builtAt'] = '2026-02-31T00:00:00.000Z';

    expect(() => DataPackIndex.fromJson(decoded), throwsFormatException);
  });

  test('번들 시드 정체성이 있으면 releaseSequence와 manifest 해시를 읽는다', () {
    final decoded = _fixtureIndex()
      ..['bundledReleaseSequence'] = 114
      ..['bundledManifestSha256'] = 'a' * 64;

    final index = DataPackIndex.fromJson(decoded);

    expect(index.hasBundledSeedIdentity, isTrue);
    expect(index.bundledReleaseSequence, 114);
    expect(index.bundledManifestSha256, 'a' * 64);
  });

  test('번들 시드 정체성은 두 필드가 함께 있고 값이 유효해야 한다', () {
    final sequenceOnly = _fixtureIndex()..['bundledReleaseSequence'] = 114;
    expect(() => DataPackIndex.fromJson(sequenceOnly), throwsFormatException);

    final hashOnly = _fixtureIndex()..['bundledManifestSha256'] = 'a' * 64;
    expect(() => DataPackIndex.fromJson(hashOnly), throwsFormatException);

    final zeroSequence = _fixtureIndex()
      ..['bundledReleaseSequence'] = 0
      ..['bundledManifestSha256'] = 'a' * 64;
    expect(() => DataPackIndex.fromJson(zeroSequence), throwsFormatException);

    final invalidHash = _fixtureIndex()
      ..['bundledReleaseSequence'] = 114
      ..['bundledManifestSha256'] = 'not-a-sha256';
    expect(() => DataPackIndex.fromJson(invalidHash), throwsFormatException);
  });

  test('freshnessExpiresAt은 qualityAsOf보다 뒤여야 한다', () {
    final fixture =
        jsonDecode(
              File(
                '../../apps/mobile/assets/datapacks/index.json',
              ).readAsStringSync(),
            )
            as Map<String, Object?>;

    for (final expiresAt in [
      '2026-07-12T00:00:00.000Z',
      '2026-07-11T23:59:59.999Z',
    ]) {
      final decoded = Map<String, Object?>.from(fixture)
        ..['freshnessExpiresAt'] = expiresAt;

      expect(() => DataPackIndex.fromJson(decoded), throwsFormatException);
    }
  });
}

Map<String, Object?> _fixtureIndex() =>
    jsonDecode(
          File(
            '../../apps/mobile/assets/datapacks/index.json',
          ).readAsStringSync(),
        )
        as Map<String, Object?>;

DateTime _candidateBuildFreshnessExpiresAt() {
  final buildSpec =
      jsonDecode(
            File(
              '../../tools/datapack/release/candidate-build-spec.json',
            ).readAsStringSync(),
          )
          as Map<String, Object?>;
  final snapshots = (buildSpec['sourceSnapshots'] as List<Object?>)
      .cast<Map<String, Object?>>()
      .map(
        (snapshot) =>
            DateTime.parse(snapshot['freshnessExpiresAt'] as String).toUtc(),
      );
  return snapshots.reduce((earliest, value) {
    return value.isBefore(earliest) ? value : earliest;
  });
}
