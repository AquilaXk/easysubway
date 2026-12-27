part of 'data_pack_manifest.dart';

class DataPackSourceInventoryEntry {
  const DataPackSourceInventoryEntry({
    required this.id,
    required this.owner,
    required this.url,
    required this.license,
    required this.licenseStatus,
    required this.redistributionAllowed,
    required this.updateFrequency,
    required this.updatedAt,
    required this.fields,
  });

  factory DataPackSourceInventoryEntry.fromJson(Map<String, Object?> json) {
    final fields = json['fields'];
    if (fields is! List<Object?> || fields.isEmpty) {
      throw const FormatException('Invalid data pack source fields.');
    }
    return DataPackSourceInventoryEntry(
      id: _requiredString(json, 'id'),
      owner: _requiredString(json, 'owner'),
      url: Uri.parse(_requiredString(json, 'url')),
      license: _requiredString(json, 'license'),
      licenseStatus: _requiredString(json, 'licenseStatus'),
      redistributionAllowed: _requiredBool(json, 'redistributionAllowed'),
      updateFrequency: _requiredString(json, 'updateFrequency'),
      updatedAt: _requiredString(json, 'updatedAt'),
      fields: fields
          .map((field) {
            if (field is! String || field.trim().isEmpty) {
              throw const FormatException('Invalid data pack source fields.');
            }
            return field.trim();
          })
          .toList(growable: false),
    );
  }

  final String id;
  final String owner;
  final Uri url;
  final String license;
  final String licenseStatus;
  final bool redistributionAllowed;
  final String updateFrequency;
  final String updatedAt;
  final List<String> fields;
}

class RegionalQualityMetrics {
  const RegionalQualityMetrics({
    required this.stationCount,
    required this.facilityCoverageRatio,
    required this.edgeCount,
    required this.unknownAccessibilityRatio,
  });

  factory RegionalQualityMetrics.fromJson(Map<String, Object?> json) {
    return RegionalQualityMetrics(
      stationCount: _requiredNonNegativeInt(json, 'stationCount'),
      facilityCoverageRatio: _requiredRatio(json, 'facilityCoverageRatio'),
      edgeCount: _requiredNonNegativeInt(json, 'edgeCount'),
      unknownAccessibilityRatio: _requiredRatio(
        json,
        'unknownAccessibilityRatio',
      ),
    );
  }

  final int stationCount;
  final double facilityCoverageRatio;
  final int edgeCount;
  final double unknownAccessibilityRatio;
}

class DataPackRepresentativeRouteRegression {
  const DataPackRepresentativeRouteRegression({
    required this.id,
    required this.pattern,
    required this.fromNodeId,
    required this.toNodeId,
    required this.requiredEdgeIds,
  });

  factory DataPackRepresentativeRouteRegression.fromJson(
    Map<String, Object?> json,
  ) {
    final rawRequiredEdgeIds = json['requiredEdgeIds'];
    if (rawRequiredEdgeIds is! List<Object?> || rawRequiredEdgeIds.isEmpty) {
      throw const FormatException('Invalid representative route regression.');
    }
    final pattern = _requiredString(json, 'pattern');
    if (!_representativeRoutePatterns.contains(pattern)) {
      throw const FormatException('Invalid representative route regression.');
    }
    return DataPackRepresentativeRouteRegression(
      id: _requiredString(json, 'id'),
      pattern: pattern,
      fromNodeId: _requiredString(json, 'fromNodeId'),
      toNodeId: _requiredString(json, 'toNodeId'),
      requiredEdgeIds: rawRequiredEdgeIds
          .map(_readRequiredString)
          .toList(growable: false),
    );
  }

  final String id;
  final String pattern;
  final String fromNodeId;
  final String toNodeId;
  final List<String> requiredEdgeIds;

  Map<String, Object?> toSignatureJson() {
    return {
      'id': id,
      'pattern': pattern,
      'fromNodeId': fromNodeId,
      'toNodeId': toNodeId,
      'requiredEdgeIds': requiredEdgeIds,
    };
  }
}

const _representativeRoutePatterns = {
  'DIRECT',
  'TRANSFER',
  'MULTI_TRANSFER',
  'LOOP_BRANCH',
  'EXPRESS_LOCAL',
};

class RolloutManifest {
  const RolloutManifest({required this.percentage, required this.seed});

  final int percentage;
  final String seed;
}

RolloutManifest? _parseRollout(Object? raw) {
  if (raw == null) return null;
  if (raw is! Map<String, Object?>) {
    throw const FormatException('Invalid data pack manifest rollout.');
  }
  final percentage = raw['percentage'];
  final seed = raw['seed'];
  if (percentage is! int || percentage < 0 || percentage > 100) {
    throw const FormatException(
      'Invalid data pack manifest rollout percentage.',
    );
  }
  if (seed is! String || seed.isEmpty) {
    throw const FormatException('Invalid data pack manifest rollout seed.');
  }
  return RolloutManifest(percentage: percentage, seed: seed);
}

class EmergencyOverrideManifest {
  const EmergencyOverrideManifest({
    required this.id,
    required this.version,
    required this.reason,
  });

  final String id;
  final String version;
  final String reason;
}

class ActiveDataPackManifest {
  const ActiveDataPackManifest({required this.id, required this.version});

  final String id;
  final String version;
}

const String defaultDataPackDeltaCodec = 'zstd-dictionary-v1';
const Set<String> supportedDataPackDeltaCodecs = <String>{
  'zstd-dictionary-v1',
  'zstd-patch-from-cli-v1',
};
// Safety bound: caps optional delta entries per manifest to prevent DoS lists.
const int maxManifestDeltaEntries = 32;

class DataPackDeltaEntry {
  const DataPackDeltaEntry({
    required this.fromReleaseSequence,
    required this.fromPackSha256,
    required this.patchPath,
    required this.patchSha256,
    required this.patchSizeBytes,
    required this.targetPackSha256,
    this.codec = defaultDataPackDeltaCodec,
  });

  factory DataPackDeltaEntry.fromJson(Map<String, Object?> json) {
    final rawCodec = json['codec'];
    final codec = rawCodec == null
        ? defaultDataPackDeltaCodec
        : _readRequiredString(rawCodec);
    if (!supportedDataPackDeltaCodecs.contains(codec)) {
      throw const FormatException('Invalid data pack delta codec.');
    }
    return DataPackDeltaEntry(
      fromReleaseSequence: _requiredPositiveInt(json, 'fromReleaseSequence'),
      fromPackSha256: _requiredSha256(json, 'fromPackSha256'),
      patchPath: _parsePackUrl(_requiredString(json, 'patchPath')),
      patchSha256: _requiredSha256(json, 'patchSha256'),
      patchSizeBytes: _requiredPositiveInt(json, 'patchSizeBytes'),
      targetPackSha256: _requiredSha256(json, 'targetPackSha256'),
      codec: codec,
    );
  }

  final int fromReleaseSequence;
  final String fromPackSha256;
  final Uri patchPath;
  final String patchSha256;
  final int patchSizeBytes;
  final String targetPackSha256;
  final String codec;
}
