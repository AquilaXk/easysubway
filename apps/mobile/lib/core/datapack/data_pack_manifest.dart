import 'dart:convert';
import 'dart:typed_data';

import 'package:crypto/crypto.dart';
import 'package:easysubway_mobile/core/datapack/canonical_json.dart';

part 'data_pack_manifest_models.dart';
part 'data_pack_manifest_parsers.dart';

final _sha256Pattern = RegExp(r'^[a-f0-9]{64}$');
final _signatureTokenPattern = RegExp(r'^[A-Za-z0-9_-]+$');
final _manifestChannelPattern = RegExp(r'^[A-Za-z][A-Za-z0-9_-]*$');
final _encodedPathBoundaryPattern = RegExp(
  r'%(?:2e|2f|5c)',
  caseSensitive: false,
);
final _utcOffsetSuffixPattern = RegExp(r'(Z|[+-]\d{2}:\d{2})$');
final _tableIdentifierPattern = RegExp(r'^[A-Za-z_][A-Za-z0-9_]*$');
final _numericVersionPattern = RegExp(r'^[0-9]+$');

const int maxTrustedDataPackSigningKeys = 8;

class DataPackManifest {
  const DataPackManifest({
    required this.manifestVersion,
    required this.ttl,
    required this.packs,
    this.activePack,
    this.emergencyOverride,
    this.channel,
    this.releaseSequence,
    this.publishedAt,
    this.expiresAt,
    this.softExpiresAt,
    this.keyId,
    this.signature,
    this.manifestHash,
    this.rolloutInvariantHash,
    this.rollout,
    this.deltas = const <DataPackDeltaEntry>[],
  });

  factory DataPackManifest.fromJson(
    Map<String, Object?> json, {
    DataPackSigningPublicKey? productionSigningPublicKey,
    List<DataPackSigningPublicKey>? productionSigningPublicKeys,
  }) {
    _ensureMaxManifestDepth(json);
    final trustedSigningKeys = _normalizeTrustedSigningKeys(
      productionSigningPublicKey: productionSigningPublicKey,
      productionSigningPublicKeys: productionSigningPublicKeys,
    );
    final manifestVersion = _parseManifestVersion(json['manifestVersion']);
    final ttlSeconds = json['ttlSeconds'];
    final rawPacks = json['packs'];
    if (ttlSeconds is! int || ttlSeconds <= 0 || rawPacks is! List<Object?>) {
      throw const FormatException('Invalid data pack manifest.');
    }
    final signature = manifestVersion == 2
        ? _parseManifestEnvelopeSignature(json['signature'])
        : null;
    final keyId = manifestVersion == 2 ? _requiredString(json, 'keyId') : null;
    final matchedSigningPublicKey = _selectManifestSigningKey(
      trustedSigningKeys: trustedSigningKeys,
      manifestVersion: manifestVersion,
      keyId: keyId,
    );
    final signedCanonicalManifest = manifestVersion == 2
        ? canonicalDataPackJson(_withoutSignature(json))
        : null;
    final rolloutInvariantCanonical = manifestVersion == 2
        ? canonicalDataPackJson(_withoutSignatureAndRollout(json))
        : null;
    if (manifestVersion == 2) {
      _validateV2EnvelopeSignature(
        canonical: signedCanonicalManifest!,
        signature: signature!,
        keyId: keyId!,
        productionSigningPublicKey: matchedSigningPublicKey,
      );
    }

    final expiresAt = manifestVersion == 2
        ? _requiredUtcDateTime(json, 'expiresAt')
        : null;
    final softExpiresAt = manifestVersion == 2
        ? _optionalUtcDateTime(json, 'softExpiresAt')
        : null;
    if (softExpiresAt != null &&
        expiresAt != null &&
        softExpiresAt.isAfter(expiresAt)) {
      throw const FormatException('Invalid data pack manifest softExpiresAt.');
    }

    return DataPackManifest(
      manifestVersion: manifestVersion,
      ttl: Duration(seconds: ttlSeconds),
      packs: rawPacks
          .map((rawPack) {
            if (rawPack is! Map<String, Object?>) {
              throw const FormatException('Invalid data pack entry.');
            }
            return DataPackManifestEntry.fromJson(
              rawPack,
              manifestVersion: manifestVersion,
              productionSigningPublicKey: matchedSigningPublicKey,
            );
          })
          .toList(growable: false),
      activePack: _parseActivePack(json['activePack']),
      emergencyOverride: _parseOverride(json['emergencyOverride']),
      channel: manifestVersion == 2
          ? _readManifestChannel(json['channel'])
          : null,
      releaseSequence: manifestVersion == 2
          ? _requiredPositiveInt(json, 'releaseSequence')
          : null,
      publishedAt: manifestVersion == 2
          ? _requiredUtcDateTime(json, 'publishedAt')
          : null,
      expiresAt: expiresAt,
      softExpiresAt: softExpiresAt,
      keyId: keyId,
      signature: signature,
      manifestHash: manifestVersion == 2
          ? sha256.convert(utf8.encode(signedCanonicalManifest!)).toString()
          : null,
      rolloutInvariantHash: manifestVersion == 2
          ? sha256.convert(utf8.encode(rolloutInvariantCanonical!)).toString()
          : null,
      rollout: manifestVersion == 2 ? _parseRollout(json['rollout']) : null,
      deltas: _parseDeltas(json['deltas']),
    );
  }

  final int manifestVersion;
  final Duration ttl;
  final List<DataPackManifestEntry> packs;
  final ActiveDataPackManifest? activePack;
  final EmergencyOverrideManifest? emergencyOverride;
  final String? channel;
  final int? releaseSequence;
  final DateTime? publishedAt;
  final DateTime? expiresAt;
  final DateTime? softExpiresAt;
  final String? keyId;
  final DataPackSignature? signature;
  final String? manifestHash;
  final String? rolloutInvariantHash;
  final RolloutManifest? rollout;
  final List<DataPackDeltaEntry> deltas;

  bool get hasReplayProtection => manifestVersion == 2;

  bool isExpiredAt(DateTime now) {
    final expiry = expiresAt;
    return expiry != null && !now.toUtc().isBefore(expiry);
  }
}

void _validateV2EnvelopeSignature({
  required String canonical,
  required DataPackSignature signature,
  required String keyId,
  required DataPackSigningPublicKey? productionSigningPublicKey,
}) {
  final publicKey = productionSigningPublicKey;
  if (publicKey != null) {
    if (keyId != publicKey.keyId ||
        signature.algorithm != 'rsa-sha256-manifest-v2' ||
        !publicKey.verify(canonical, signature.value)) {
      throw const FormatException('Invalid data pack manifest signature.');
    }
    return;
  }
  if (signature.algorithm != 'sha256-manifest-v2' ||
      signature.value != sha256.convert(utf8.encode(canonical)).toString()) {
    throw const FormatException('Invalid data pack manifest signature.');
  }
}

void _ensureMaxManifestDepth(Object? root) {
  final stack = <(Object?, int)>[(root, 0)];
  while (stack.isNotEmpty) {
    final (current, depth) = stack.removeLast();
    if (current is Map<Object?, Object?>) {
      if (depth >= maxCanonicalJsonDepth) {
        throw const FormatException(
          'Data pack manifest exceeds maximum nesting depth.',
        );
      }
      for (final value in current.values) {
        stack.add((value, depth + 1));
      }
    } else if (current is List<Object?>) {
      if (depth >= maxCanonicalJsonDepth) {
        throw const FormatException(
          'Data pack manifest exceeds maximum nesting depth.',
        );
      }
      for (final item in current) {
        stack.add((item, depth + 1));
      }
    }
  }
}

/// Production manifests sign the source inventory, regional quality metrics,
/// and representative route regressions.
///
/// Contract marker: production signatures bind the pack URL.
class DataPackManifestEntry {
  const DataPackManifestEntry({
    required this.id,
    required this.version,
    required this.url,
    required this.compressedSha256,
    required this.sqliteSha256,
    required this.sizeBytes,
    required this.artifactKind,
    required this.signature,
    required this.sourceInventory,
    required this.regionalQualityMetrics,
    required this.representativeRouteRegressions,
    required this.representativeRouteRegressionSignature,
    required this.schemaVersion,
    required this.requiredTables,
    this.manifestVersion = 1,
    this.minimumTableRows = const {},
    this.dependencies = const [],
  });

  factory DataPackManifestEntry.fromJson(
    Map<String, Object?> json, {
    int manifestVersion = 1,
    DataPackSigningPublicKey? productionSigningPublicKey,
    List<DataPackSigningPublicKey>? productionSigningPublicKeys,
  }) {
    final trustedSigningKeys = _normalizeTrustedSigningKeys(
      productionSigningPublicKey: productionSigningPublicKey,
      productionSigningPublicKeys: productionSigningPublicKeys,
    );
    final id = _readPackId(json['id']);
    final version = _readPackVersion(json['version']);
    final url = _parsePackUrl(_requiredString(json, 'url'));
    _validatePayloadKind(json['payloadKind']);
    final artifactKind = _parseArtifactKind(json['artifactKind'], url);
    final requiredTables = json['requiredTables'];
    final minimumTableRows = json['minimumTableRows'];
    if (requiredTables is! List<Object?> || requiredTables.isEmpty) {
      throw const FormatException('Invalid required data pack tables.');
    }

    return DataPackManifestEntry(
      id: id,
      version: version,
      url: url,
      compressedSha256: _requiredString(json, 'sha256'),
      sqliteSha256: _requiredString(json, 'sqliteSha256'),
      sizeBytes: _optionalPositiveInt(json, 'sizeBytes', artifactKind),
      manifestVersion: manifestVersion,
      artifactKind: artifactKind,
      signature: _parseSignature(json['signature'], artifactKind),
      sourceInventory: _parseSourceInventory(
        json['sourceInventory'],
        artifactKind,
      ),
      regionalQualityMetrics: _parseRegionalQualityMetrics(
        json['regionalQualityMetrics'],
        artifactKind,
      ),
      representativeRouteRegressions: _parseRepresentativeRouteRegressions(
        json['representativeRouteRegressions'],
        artifactKind,
      ),
      representativeRouteRegressionSignature:
          _parseRepresentativeRouteRegressionSignature(
            json['representativeRouteRegressionSignature'],
            artifactKind,
          ),
      schemaVersion: _requiredString(json, 'schemaVersion'),
      requiredTables: requiredTables
          .map(_readTableName)
          .toList(growable: false),
      minimumTableRows: _parseMinimumTableRows(minimumTableRows),
      dependencies: _parsePackDependencies(json['dependencies']),
    ).._validateManifestContract(trustedSigningKeys);
  }

  final String id;
  final String version;
  final Uri url;
  final String compressedSha256;
  final String sqliteSha256;
  final int? sizeBytes;
  final int manifestVersion;
  final DataPackArtifactKind artifactKind;
  final DataPackSignature signature;
  final List<DataPackSourceInventoryEntry> sourceInventory;
  final RegionalQualityMetrics regionalQualityMetrics;
  final List<DataPackRepresentativeRouteRegression>
  representativeRouteRegressions;
  final DataPackSignature representativeRouteRegressionSignature;
  final String schemaVersion;
  final List<String> requiredTables;
  final Map<String, int> minimumTableRows;
  final List<ActiveDataPackManifest> dependencies;

  void _validateManifestContract(
    List<DataPackSigningPublicKey> trustedSigningKeys,
  ) {
    final expectedSizeBytes = sizeBytes;
    if (trustedSigningKeys.isNotEmpty &&
        artifactKind != DataPackArtifactKind.production) {
      throw const FormatException('Invalid data pack artifact kind.');
    }
    _validateSignature(expectedSizeBytes, trustedSigningKeys);
    if (artifactKind != DataPackArtifactKind.production) {
      return;
    }
    if (!_isAbsoluteHttpsWithHost(url)) {
      throw const FormatException('Invalid production data pack URL.');
    }
    if (sourceInventory.isEmpty ||
        sourceInventory.any(
          (source) =>
              source.licenseStatus != 'redistributable' ||
              !source.redistributionAllowed ||
              !_isAbsoluteHttpsWithHost(source.url),
        )) {
      throw const FormatException('Invalid production data pack source.');
    }
  }

  void _validateSignature(
    int? expectedSizeBytes,
    List<DataPackSigningPublicKey> trustedSigningKeys,
  ) {
    if (expectedSizeBytes == null) {
      return;
    }
    final canonical = _signaturePayload(expectedSizeBytes);
    if (artifactKind == DataPackArtifactKind.production) {
      if (trustedSigningKeys.isEmpty ||
          signature.algorithm != _packSignatureAlgorithm(production: true)) {
        throw const FormatException('Invalid data pack signature.');
      }
      final matchedPublicKey = _findMatchingPackSigningKey(
        canonical,
        trustedSigningKeys,
      );
      if (matchedPublicKey == null) {
        throw const FormatException('Invalid data pack signature.');
      }
      _validateRepresentativeRouteRegressionSignature(
        expectedSizeBytes,
        matchedPublicKey,
      );
      return;
    }
    if (signature.algorithm != _packSignatureAlgorithm(production: false)) {
      throw const FormatException('Invalid data pack signature.');
    }
    if (signature.value != sha256.convert(utf8.encode(canonical)).toString()) {
      throw const FormatException('Invalid data pack signature.');
    }
    _validateRepresentativeRouteRegressionSignature(expectedSizeBytes, null);
  }

  DataPackSigningPublicKey? _findMatchingPackSigningKey(
    String canonical,
    List<DataPackSigningPublicKey> trustedSigningKeys,
  ) {
    for (final publicKey in trustedSigningKeys) {
      if (publicKey.verify(canonical, signature.value)) {
        return publicKey;
      }
    }
    return null;
  }

  String _signaturePayload(int expectedSizeBytes) {
    final fixturePayload = _fixtureSignaturePayload(expectedSizeBytes);
    if (artifactKind == DataPackArtifactKind.production) {
      return '$fixturePayload:${url.toString()}';
    }
    return fixturePayload;
  }

  void _validateRepresentativeRouteRegressionSignature(
    int expectedSizeBytes,
    DataPackSigningPublicKey? productionSigningPublicKey,
  ) {
    if (artifactKind == DataPackArtifactKind.fixture &&
        representativeRouteRegressions.isEmpty &&
        representativeRouteRegressionSignature.algorithm ==
            'sha256-route-regression-v1' &&
        representativeRouteRegressionSignature.value == '0' * 64) {
      return;
    }
    final canonical = _representativeRouteRegressionSignaturePayload(
      expectedSizeBytes,
    );
    if (artifactKind == DataPackArtifactKind.production) {
      final publicKey = productionSigningPublicKey;
      if (publicKey == null) {
        throw const FormatException('Invalid data pack signature.');
      }
      if (representativeRouteRegressionSignature.algorithm !=
              'rsa-sha256-route-regression-v1' ||
          !publicKey.verify(
            canonical,
            representativeRouteRegressionSignature.value,
          )) {
        throw const FormatException('Invalid data pack signature.');
      }
      return;
    }
    if (representativeRouteRegressionSignature.algorithm !=
        'sha256-route-regression-v1') {
      throw const FormatException('Invalid data pack signature.');
    }
    if (representativeRouteRegressionSignature.value !=
        sha256.convert(utf8.encode(canonical)).toString()) {
      throw const FormatException('Invalid data pack signature.');
    }
  }

  String _representativeRouteRegressionSignaturePayload(int expectedSizeBytes) {
    final fixturePayload =
        '${_fixtureSignaturePayload(expectedSizeBytes)}:${_representativeRouteRegressionPayload()}';
    if (artifactKind == DataPackArtifactKind.production) {
      return '$fixturePayload:${url.toString()}';
    }
    return fixturePayload;
  }

  String _fixtureSignaturePayload(int expectedSizeBytes) {
    return '$id:$version:$compressedSha256:$sqliteSha256:$expectedSizeBytes';
  }

  String _packSignatureAlgorithm({required bool production}) {
    final prefix = production ? 'rsa-sha256' : 'sha256';
    return manifestVersion == 2
        ? '$prefix-pack-manifest-v2'
        : '$prefix-pack-manifest-v1';
  }

  String _representativeRouteRegressionPayload() {
    return jsonEncode(
      representativeRouteRegressions
          .map((route) => route.toSignatureJson())
          .toList(growable: false),
    );
  }
}

void _validatePayloadKind(Object? rawPayloadKind) {
  if (rawPayloadKind == null) {
    return;
  }
  if (rawPayloadKind != 'sqlite_catalog') {
    throw const FormatException('Invalid data pack payload kind.');
  }
}

List<DataPackSigningPublicKey> _normalizeTrustedSigningKeys({
  DataPackSigningPublicKey? productionSigningPublicKey,
  List<DataPackSigningPublicKey>? productionSigningPublicKeys,
}) {
  if (productionSigningPublicKey != null &&
      productionSigningPublicKeys != null) {
    throw const FormatException('Invalid data pack signing key configuration.');
  }
  final keys =
      productionSigningPublicKeys ??
      (productionSigningPublicKey == null
          ? const <DataPackSigningPublicKey>[]
          : <DataPackSigningPublicKey>[productionSigningPublicKey]);
  if (keys.isEmpty) {
    return const <DataPackSigningPublicKey>[];
  }
  if (keys.length > maxTrustedDataPackSigningKeys) {
    throw const FormatException('Invalid data pack signing key configuration.');
  }
  final seenKeyIds = <String>{};
  for (final key in keys) {
    final keyId = key.keyId;
    if (keyId.isEmpty || keyId.trim() != keyId || !seenKeyIds.add(keyId)) {
      throw const FormatException(
        'Invalid data pack signing key configuration.',
      );
    }
  }
  return List<DataPackSigningPublicKey>.unmodifiable(keys);
}

DataPackSigningPublicKey? _selectManifestSigningKey({
  required List<DataPackSigningPublicKey> trustedSigningKeys,
  required int manifestVersion,
  required String? keyId,
}) {
  if (trustedSigningKeys.isEmpty) {
    return null;
  }
  if (manifestVersion != 2) {
    throw const FormatException('Invalid data pack manifest version.');
  }
  for (final key in trustedSigningKeys) {
    if (key.keyId == keyId) {
      return key;
    }
  }
  throw const FormatException('Invalid data pack manifest signature.');
}

class DataPackSigningPublicKey {
  const DataPackSigningPublicKey({
    required this.modulusBase64Url,
    required this.exponentBase64Url,
    this.keyId = 'production-v1',
  });

  final String modulusBase64Url;
  final String exponentBase64Url;
  final String keyId;

  /// 주입된 값이 RSA 공개키 형식인지(이슈 #2532).
  ///
  /// 판정 기준은 RC 게이트(`tools/ci/validate-store-privacy-env.mjs`의
  /// `validateRsaModulusBase64Url`·`validateRsaExponentBase64Url`)와 같다: modulus는
  /// base64url로 2048비트 이상, exponent는 8바이트 이하의 1보다 큰 홀수. 형식이 깨진 키는
  /// [verify]에서 항상 false가 되므로, 그 상태를 서명 검증 실패가 아니라 빌드 구성 오류로
  /// 먼저 판정하기 위한 것이다.
  bool get hasSupportedRsaFormat {
    try {
      final modulusBytes = _base64UrlBytes(modulusBase64Url);
      final exponentBytes = _base64UrlBytes(exponentBase64Url);
      if (modulusBytes.length < 256 ||
          exponentBytes.isEmpty ||
          exponentBytes.length > 8) {
        return false;
      }
      final exponent = _bigIntFromBytes(exponentBytes);
      return exponent > BigInt.one && exponent.isOdd;
    } on FormatException {
      return false;
    }
  }

  bool verify(String message, String signatureBase64Url) {
    try {
      final modulusBytes = _base64UrlBytes(modulusBase64Url);
      final exponentBytes = _base64UrlBytes(exponentBase64Url);
      final signatureBytes = _base64UrlBytes(signatureBase64Url);
      if (modulusBytes.isEmpty ||
          exponentBytes.isEmpty ||
          signatureBytes.length != modulusBytes.length) {
        return false;
      }
      final modulus = _bigIntFromBytes(modulusBytes);
      final exponent = _bigIntFromBytes(exponentBytes);
      final signature = _bigIntFromBytes(signatureBytes);
      if (modulus <= BigInt.zero ||
          exponent <= BigInt.one ||
          signature >= modulus) {
        return false;
      }
      final encoded = _bigIntToFixedLengthBytes(
        signature.modPow(exponent, modulus),
        modulusBytes.length,
      );
      final digestInfo = <int>[
        0x30,
        0x31,
        0x30,
        0x0d,
        0x06,
        0x09,
        0x60,
        0x86,
        0x48,
        0x01,
        0x65,
        0x03,
        0x04,
        0x02,
        0x01,
        0x05,
        0x00,
        0x04,
        0x20,
        ...sha256.convert(utf8.encode(message)).bytes,
      ];
      final paddingLength = modulusBytes.length - digestInfo.length - 3;
      if (paddingLength < 8) {
        return false;
      }
      final expected = <int>[
        0x00,
        0x01,
        ...List<int>.filled(paddingLength, 0xff),
        0x00,
        ...digestInfo,
      ];
      return _constantTimeBytesEquals(encoded, expected);
    } on FormatException {
      return false;
    } on RangeError {
      return false;
    }
  }
}

enum DataPackArtifactKind { fixture, production }

class DataPackSignature {
  const DataPackSignature({required this.algorithm, required this.value});

  factory DataPackSignature.fromJson(Map<String, Object?> json) {
    // 이슈 #2531(DP-05): 봉투 서명 대상 정준 문자열은 `signature` 키를 통째로
    // 제외하므로, 이 객체 안에 실린 값은 어떤 것도 서명되지 않는다. 알 수 없는 키를
    // 수용하면 "서명된 문서"라는 진술이 무너지므로 거부한다. 생성기와 계약
    // (`contracts/datapack/datapack-manifest.schema.json`)도 두 키만 허용한다.
    if (json.keys.any((key) => key != 'algorithm' && key != 'value')) {
      throw const FormatException('Invalid data pack signature.');
    }
    final algorithm = _requiredString(json, 'algorithm');
    if (algorithm != 'sha256-pack-manifest-v1' &&
        algorithm != 'rsa-sha256-pack-manifest-v1' &&
        algorithm != 'sha256-pack-manifest-v2' &&
        algorithm != 'rsa-sha256-pack-manifest-v2' &&
        algorithm != 'sha256-manifest-v2' &&
        algorithm != 'rsa-sha256-manifest-v2' &&
        algorithm != 'sha256-route-regression-v1' &&
        algorithm != 'rsa-sha256-route-regression-v1') {
      throw const FormatException('Invalid data pack signature.');
    }
    final value = _requiredString(json, 'value');
    if (!_sha256Pattern.hasMatch(value) &&
        !_signatureTokenPattern.hasMatch(value)) {
      throw const FormatException('Invalid data pack signature.');
    }
    return DataPackSignature(algorithm: algorithm, value: value);
  }

  final String algorithm;
  final String value;
}

int _parseManifestVersion(Object? rawVersion) {
  if (rawVersion == null) {
    return 1;
  }
  if (rawVersion is int && (rawVersion == 1 || rawVersion == 2)) {
    return rawVersion;
  }
  throw const FormatException('Invalid data pack manifest version.');
}

String _readManifestChannel(Object? value) {
  final channel = _readRequiredString(value);
  if (!_manifestChannelPattern.hasMatch(channel)) {
    throw const FormatException('Invalid data pack manifest channel.');
  }
  return channel;
}

DataPackSignature _parseManifestEnvelopeSignature(Object? rawSignature) {
  if (rawSignature is! Map<String, Object?>) {
    throw const FormatException('Invalid data pack manifest signature.');
  }
  return DataPackSignature.fromJson(rawSignature);
}

Map<String, Object?> _withoutSignature(Map<String, Object?> json) {
  return {
    for (final entry in json.entries)
      if (entry.key != 'signature') entry.key: entry.value,
  };
}

Map<String, Object?> _withoutSignatureAndRollout(Map<String, Object?> json) {
  return {
    for (final entry in json.entries)
      if (entry.key != 'signature' && entry.key != 'rollout')
        entry.key: entry.value,
  };
}

bool _isAbsoluteHttpsWithHost(Uri uri) {
  return uri.isAbsolute &&
      uri.scheme == 'https' &&
      uri.hasAuthority &&
      uri.host.isNotEmpty;
}

Uint8List _base64UrlBytes(String value) {
  return base64Url.decode(base64Url.normalize(value));
}

BigInt _bigIntFromBytes(List<int> bytes) {
  var result = BigInt.zero;
  for (final byte in bytes) {
    result = (result << 8) | BigInt.from(byte);
  }
  return result;
}

Uint8List _bigIntToFixedLengthBytes(BigInt value, int length) {
  final bytes = List<int>.filled(length, 0);
  var remaining = value;
  for (var index = length - 1; index >= 0; index--) {
    bytes[index] = (remaining & BigInt.from(0xff)).toInt();
    remaining = remaining >> 8;
  }
  if (remaining != BigInt.zero) {
    throw RangeError('RSA value exceeds modulus length.');
  }
  return Uint8List.fromList(bytes);
}

bool _constantTimeBytesEquals(List<int> left, List<int> right) {
  if (left.length != right.length) {
    return false;
  }
  var diff = 0;
  for (var index = 0; index < left.length; index++) {
    diff |= left[index] ^ right[index];
  }
  return diff == 0;
}

ActiveDataPackManifest? _parseActivePack(Object? rawActivePack) {
  if (rawActivePack == null) {
    return null;
  }
  if (rawActivePack is! Map<String, Object?>) {
    throw const FormatException('Invalid active data pack.');
  }
  return ActiveDataPackManifest(
    id: _readPackId(rawActivePack['id']),
    version: _readPackVersion(rawActivePack['version']),
  );
}

List<ActiveDataPackManifest> _parsePackDependencies(Object? rawDependencies) {
  if (rawDependencies == null) {
    return const [];
  }
  if (rawDependencies is! List<Object?>) {
    throw const FormatException('Invalid data pack dependencies.');
  }
  return rawDependencies
      .map((rawDependency) {
        if (rawDependency is! Map<String, Object?>) {
          throw const FormatException('Invalid data pack dependencies.');
        }
        return ActiveDataPackManifest(
          id: _readPackId(rawDependency['id']),
          version: _readPackVersion(rawDependency['version']),
        );
      })
      .toList(growable: false);
}
