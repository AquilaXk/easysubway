part of 'data_pack_manifest.dart';

EmergencyOverrideManifest? _parseOverride(Object? rawOverride) {
  if (rawOverride == null) {
    return null;
  }
  if (rawOverride is! Map<String, Object?>) {
    throw const FormatException('Invalid emergency override.');
  }
  return EmergencyOverrideManifest(
    id: _readPackId(rawOverride['id']),
    version: _readPackVersion(rawOverride['version']),
    reason: _requiredString(rawOverride, 'reason'),
  );
}

Map<String, int> _parseMinimumTableRows(Object? rawRows) {
  if (rawRows == null) {
    return const {};
  }
  if (rawRows is! Map<String, Object?>) {
    throw const FormatException('Invalid minimum table rows.');
  }
  return rawRows.map((key, value) {
    final tableName = _readTableName(key);
    if (value is! int || value < 0) {
      throw const FormatException('Invalid minimum table row entry.');
    }
    return MapEntry(tableName, value);
  });
}

DataPackSignature _parseSignature(
  Object? rawSignature,
  DataPackArtifactKind artifactKind,
) {
  if (rawSignature == null && artifactKind == DataPackArtifactKind.fixture) {
    return DataPackSignature(
      algorithm: 'sha256-pack-manifest-v1',
      value: '0' * 64,
    );
  }
  if (rawSignature is! Map<String, Object?>) {
    throw const FormatException('Invalid data pack signature.');
  }
  return DataPackSignature.fromJson(rawSignature);
}

DataPackSignature _parseRepresentativeRouteRegressionSignature(
  Object? rawSignature,
  DataPackArtifactKind artifactKind,
) {
  if (rawSignature == null && artifactKind == DataPackArtifactKind.fixture) {
    return DataPackSignature(
      algorithm: 'sha256-route-regression-v1',
      value: '0' * 64,
    );
  }
  if (rawSignature is! Map<String, Object?>) {
    throw const FormatException('Invalid data pack signature.');
  }
  return DataPackSignature.fromJson(rawSignature);
}

List<DataPackSourceInventoryEntry> _parseSourceInventory(
  Object? rawSources,
  DataPackArtifactKind artifactKind,
) {
  if (rawSources == null && artifactKind == DataPackArtifactKind.fixture) {
    return [
      DataPackSourceInventoryEntry(
        id: 'legacy-fixture-manifest',
        owner: 'legacy-fixture',
        url: Uri.parse('https://example.invalid/legacy-fixture'),
        license: 'fixture-only',
        licenseStatus: 'fixture-only',
        redistributionAllowed: false,
        updateFrequency: 'manual',
        updatedAt: '1970-01-01T00:00:00.000Z',
        fields: const ['legacy'],
      ),
    ];
  }
  if (rawSources is! List<Object?> || rawSources.isEmpty) {
    throw const FormatException('Invalid data pack source inventory.');
  }
  return rawSources
      .map((source) {
        if (source is! Map<String, Object?>) {
          throw const FormatException('Invalid data pack source inventory.');
        }
        return DataPackSourceInventoryEntry.fromJson(source);
      })
      .toList(growable: false);
}

DataPackArtifactKind _parseArtifactKind(Object? rawKind, Uri url) {
  if (rawKind == null) {
    return url.isAbsolute
        ? DataPackArtifactKind.production
        : DataPackArtifactKind.fixture;
  }
  return switch (_readRequiredString(rawKind)) {
    'fixture' => DataPackArtifactKind.fixture,
    'production' => DataPackArtifactKind.production,
    _ => throw const FormatException('Invalid data pack artifact kind.'),
  };
}

RegionalQualityMetrics _parseRegionalQualityMetrics(
  Object? rawMetrics,
  DataPackArtifactKind artifactKind,
) {
  if (rawMetrics == null && artifactKind == DataPackArtifactKind.fixture) {
    return const RegionalQualityMetrics(
      stationCount: 0,
      facilityCoverageRatio: 0,
      edgeCount: 0,
      unknownAccessibilityRatio: 0,
    );
  }
  if (rawMetrics is! Map<String, Object?>) {
    throw const FormatException('Invalid regional quality metrics.');
  }
  return RegionalQualityMetrics.fromJson(rawMetrics);
}

List<DataPackRepresentativeRouteRegression>
_parseRepresentativeRouteRegressions(
  Object? rawRoutes,
  DataPackArtifactKind artifactKind,
) {
  if (rawRoutes == null && artifactKind == DataPackArtifactKind.fixture) {
    return const [];
  }
  if (rawRoutes is! List<Object?>) {
    throw const FormatException('Invalid representative route regressions.');
  }
  if (rawRoutes.isEmpty) return const [];
  final routes = rawRoutes
      .map((route) {
        if (route is! Map<String, Object?>) {
          throw const FormatException(
            'Invalid representative route regression.',
          );
        }
        return DataPackRepresentativeRouteRegression.fromJson(route);
      })
      .toList(growable: false);
  final seenPatterns = routes.map((route) => route.pattern).toSet();
  if (!_representativeRoutePatterns.every(seenPatterns.contains)) {
    throw const FormatException('Invalid representative route regressions.');
  }
  return routes;
}

String _requiredString(Map<String, Object?> json, String key) {
  return _readRequiredString(json[key]);
}

String _requiredSha256(Map<String, Object?> json, String key) {
  final value = _requiredString(json, key);
  if (!_sha256Pattern.hasMatch(value)) {
    throw const FormatException('Invalid data pack SHA-256 digest.');
  }
  return value;
}

List<DataPackDeltaEntry> _parseDeltas(Object? rawDeltas) {
  if (rawDeltas == null) {
    return const <DataPackDeltaEntry>[];
  }
  if (rawDeltas is! List<Object?> ||
      rawDeltas.length > maxManifestDeltaEntries) {
    throw const FormatException('Invalid data pack deltas.');
  }
  return rawDeltas
      .map((entry) {
        if (entry is! Map<String, Object?>) {
          throw const FormatException('Invalid data pack delta entry.');
        }
        return DataPackDeltaEntry.fromJson(entry);
      })
      .toList(growable: false);
}

Uri _parsePackUrl(String rawUrl) {
  if (rawUrl.contains(r'\') ||
      rawUrl.contains('?') ||
      rawUrl.contains('#') ||
      _containsRawDotSegment(rawUrl) ||
      _containsEncodedPathBoundary(rawUrl)) {
    throw const FormatException('Invalid data pack URL.');
  }
  final uri = Uri.tryParse(rawUrl);
  if (uri == null || uri.userInfo.isNotEmpty) {
    throw const FormatException('Invalid data pack URL.');
  }
  if (uri.isAbsolute) {
    if (!_isAbsoluteHttpsWithHost(uri)) {
      throw const FormatException('Invalid data pack URL.');
    }
    return uri;
  }
  if (uri.hasAuthority || rawUrl.startsWith('/')) {
    throw const FormatException('Invalid data pack URL.');
  }
  return uri;
}

bool _containsRawDotSegment(String rawUrl) {
  return rawUrl.split('/').any((segment) => segment == '..' || segment == '.');
}

bool _containsEncodedPathBoundary(String rawUrl) {
  return _encodedPathBoundaryPattern.hasMatch(rawUrl);
}

String _readRequiredString(Object? value) {
  if (value is! String || value.trim().isEmpty) {
    throw const FormatException('Invalid data pack manifest value.');
  }
  return value.trim();
}

int? _optionalPositiveInt(
  Map<String, Object?> json,
  String key,
  DataPackArtifactKind artifactKind,
) {
  final value = json[key];
  if (value == null && artifactKind == DataPackArtifactKind.fixture) {
    return null;
  }
  if (value is! int || value <= 0) {
    throw const FormatException('Invalid data pack manifest value.');
  }
  return value;
}

int _requiredNonNegativeInt(Map<String, Object?> json, String key) {
  final value = json[key];
  if (value is! int || value < 0) {
    throw const FormatException('Invalid data pack manifest value.');
  }
  return value;
}

int _requiredPositiveInt(Map<String, Object?> json, String key) {
  final value = json[key];
  if (value is! int || value <= 0) {
    throw const FormatException('Invalid data pack manifest value.');
  }
  return value;
}

DateTime _requiredUtcDateTime(Map<String, Object?> json, String key) {
  final rawValue = _requiredString(json, key);
  if (!_utcOffsetSuffixPattern.hasMatch(rawValue)) {
    throw const FormatException('Invalid data pack manifest value.');
  }
  final parsed = DateTime.tryParse(rawValue);
  if (parsed == null) {
    throw const FormatException('Invalid data pack manifest value.');
  }
  return parsed.toUtc();
}

DateTime? _optionalUtcDateTime(Map<String, Object?> json, String key) {
  if (!json.containsKey(key) || json[key] == null) {
    return null;
  }
  return _requiredUtcDateTime(json, key);
}

bool _requiredBool(Map<String, Object?> json, String key) {
  final value = json[key];
  if (value is! bool) {
    throw const FormatException('Invalid data pack manifest value.');
  }
  return value;
}

double _requiredRatio(Map<String, Object?> json, String key) {
  final value = json[key];
  final ratio = value is int ? value.toDouble() : value;
  if (ratio is! double || ratio < 0 || ratio > 1) {
    throw const FormatException('Invalid data pack manifest value.');
  }
  return ratio;
}

String _readTableName(Object? value) {
  if (value is! String) {
    throw const FormatException('Invalid data pack table name.');
  }
  final tableName = value.trim();
  if (!_tableIdentifierPattern.hasMatch(tableName)) {
    throw const FormatException('Invalid data pack table name.');
  }
  return tableName;
}

String _readPackId(Object? value) {
  if (value is! String) {
    throw const FormatException('Invalid data pack identity.');
  }
  final packId = value.trim();
  if (!_manifestChannelPattern.hasMatch(packId)) {
    throw const FormatException('Invalid data pack identity.');
  }
  return packId;
}

String _readPackVersion(Object? value) {
  if (value is! String) {
    throw const FormatException('Invalid data pack version.');
  }
  final version = value.trim();
  if (!_numericVersionPattern.hasMatch(version)) {
    throw const FormatException('Invalid data pack version.');
  }
  return version;
}
