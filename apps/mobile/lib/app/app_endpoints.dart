import 'package:flutter/foundation.dart' show kReleaseMode;

import '../core/datapack/data_pack_manifest.dart';

/// production 채널 매니페스트 수락 절대 순번 하한(이슈 #2531).
///
/// 값의 단일 원본은 `apps/mobile/release/datapack-manifest-acceptance-policy.json`이고
/// 두 값이 어긋나면
/// `apps/mobile/test/core/datapack/data_pack_manifest_acceptance_policy_test.dart`가
/// 실패한다. 하한을 올리려면 그 정책 파일에 새 관측값을 기록해야 하며, 데이터팩 릴리즈
/// workflow가 publish 직전 `releaseSequence >= minimumReleaseSequence`를 검사한다.
const int productionDataPackMinimumReleaseSequence = 114;

/// 데이터팩 서명 공개키 dart-define의 주입 상태(이슈 #2532).
enum DataPackSigningPublicKeyStatus {
  /// modulus 또는 exponent가 비어 있다.
  missing,

  /// 값은 있지만 RSA 공개키 형식이 아니다.
  malformed,

  /// 서명 검증에 쓸 수 있는 형식이다.
  present,
}

/// 데이터팩 업데이트 시작 판정(이슈 #2532).
enum DataPackUpdateStartDecision {
  /// 업데이트를 시작한다.
  start,

  /// 데이터팩 base URL이 없어 확인할 카탈로그가 없다(개발·테스트 빌드).
  noManifestEndpoint,

  /// production 빌드인데 서명 공개키가 주입되지 않았다.
  missingProductionSigningKey,

  /// production 빌드인데 서명 공개키 형식이 RSA 공개키가 아니다.
  malformedProductionSigningKey,
}

extension DataPackUpdateStartDecisionDiagnostics
    on DataPackUpdateStartDecision {
  /// 업데이트를 시작하지 않은 이유. 진단 신호가 필요한 경우에만 값이 있다.
  ///
  /// base URL이 없는 구성은 개발·테스트 빌드의 정상 상태라 신호를 남기지 않는다.
  String? get blockedDiagnosticMessage => switch (this) {
    DataPackUpdateStartDecision.start ||
    DataPackUpdateStartDecision.noManifestEndpoint => null,
    DataPackUpdateStartDecision.missingProductionSigningKey =>
      'production 빌드에 이동 정보 서명 공개키가 주입되지 않아 업데이트를 시작하지 않았습니다.',
    DataPackUpdateStartDecision.malformedProductionSigningKey =>
      'production 빌드의 이동 정보 서명 공개키 형식이 올바르지 않아 업데이트를 시작하지 않았습니다.',
  };
}

class AppEndpoints {
  const AppEndpoints({
    required this.dataPackBaseUrl,
    required this.dataPackSigningPublicKeyModulus,
    required this.dataPackSigningPublicKeyExponent,
    this.dataPackSigningKeyId = 'production-v1',
    this.dataPackNextSigningPublicKeyModulus = '',
    this.dataPackNextSigningPublicKeyExponent = '',
    this.dataPackNextSigningKeyId = '',
    this.dataPackChannel = 'production',
    this.isReleaseMode = kReleaseMode,
  });

  factory AppEndpoints.fromEnvironment() {
    return const AppEndpoints(
      dataPackBaseUrl: String.fromEnvironment(
        'EASYSUBWAY_DATA_PACK_BASE_URL',
        defaultValue: '',
      ),
      dataPackSigningPublicKeyModulus: String.fromEnvironment(
        'EASYSUBWAY_DATAPACK_SIGNING_PUBLIC_KEY_N',
        defaultValue: '',
      ),
      dataPackSigningPublicKeyExponent: String.fromEnvironment(
        'EASYSUBWAY_DATAPACK_SIGNING_PUBLIC_KEY_E',
        defaultValue: '',
      ),
      dataPackSigningKeyId: String.fromEnvironment(
        'EASYSUBWAY_DATAPACK_SIGNING_KEY_ID',
        defaultValue: 'production-v1',
      ),
      dataPackNextSigningPublicKeyModulus: String.fromEnvironment(
        'EASYSUBWAY_DATAPACK_NEXT_SIGNING_PUBLIC_KEY_N',
        defaultValue: '',
      ),
      dataPackNextSigningPublicKeyExponent: String.fromEnvironment(
        'EASYSUBWAY_DATAPACK_NEXT_SIGNING_PUBLIC_KEY_E',
        defaultValue: '',
      ),
      dataPackNextSigningKeyId: String.fromEnvironment(
        'EASYSUBWAY_DATAPACK_NEXT_SIGNING_KEY_ID',
        defaultValue: '',
      ),
      dataPackChannel: String.fromEnvironment(
        'EASYSUBWAY_DATAPACK_CHANNEL',
        defaultValue: 'production',
      ),
    );
  }

  final String dataPackBaseUrl;
  final String dataPackSigningPublicKeyModulus;
  final String dataPackSigningPublicKeyExponent;
  final String dataPackSigningKeyId;
  final String dataPackNextSigningPublicKeyModulus;
  final String dataPackNextSigningPublicKeyExponent;
  final String dataPackNextSigningKeyId;
  final String dataPackChannel;
  final bool isReleaseMode;

  Uri? get dataPackManifestUri {
    final trimmed = dataPackBaseUrl.trim();
    if (trimmed.isEmpty) {
      return null;
    }
    final normalized = trimmed.endsWith('/') ? trimmed : '$trimmed/';
    final base = Uri.tryParse(normalized);
    if (base == null || !base.hasScheme || base.host.isEmpty) {
      return null;
    }
    return base.resolve('catalog/current.json');
  }

  DataPackSigningPublicKey? get productionDataPackSigningPublicKey {
    final modulus = dataPackSigningPublicKeyModulus.trim();
    final exponent = dataPackSigningPublicKeyExponent.trim();
    if (modulus.isEmpty || exponent.isEmpty) {
      return null;
    }
    return DataPackSigningPublicKey(
      modulusBase64Url: modulus,
      exponentBase64Url: exponent,
      keyId: dataPackSigningKeyId.trim().isEmpty
          ? 'production-v1'
          : dataPackSigningKeyId.trim(),
    );
  }

  DataPackSigningPublicKey? get _nextDataPackSigningPublicKey {
    final modulus = dataPackNextSigningPublicKeyModulus.trim();
    final exponent = dataPackNextSigningPublicKeyExponent.trim();
    final keyId = dataPackNextSigningKeyId.trim();
    if (modulus.isEmpty && exponent.isEmpty && keyId.isEmpty) {
      return null;
    }
    return DataPackSigningPublicKey(
      modulusBase64Url: modulus,
      exponentBase64Url: exponent,
      keyId: keyId,
    );
  }

  List<DataPackSigningPublicKey> get productionDataPackSigningPublicKeys {
    final primary = productionDataPackSigningPublicKey;
    final next = _nextDataPackSigningPublicKey;
    return List<DataPackSigningPublicKey>.unmodifiable([?primary, ?next]);
  }

  /// 서명 공개키 dart-define의 주입 상태(이슈 #2532).
  ///
  /// [productionDataPackSigningPublicKey]는 미주입이면 `null`, 형식이 깨졌으면 검증에서만
  /// 실패하는 키 객체를 돌려주므로 호출자가 둘을 구분할 수 없었다. 형식 오류는 매 시도마다
  /// 서명 검증 실패로 끝나 네트워크·파싱 실패와 섞여 보이므로 별도로 구분한다.
  DataPackSigningPublicKeyStatus get dataPackSigningPublicKeyStatus {
    final primary = productionDataPackSigningPublicKey;
    if (primary == null) {
      return DataPackSigningPublicKeyStatus.missing;
    }
    if (!primary.hasSupportedRsaFormat) {
      return DataPackSigningPublicKeyStatus.malformed;
    }
    final next = _nextDataPackSigningPublicKey;
    if (next != null) {
      if (next.modulusBase64Url.isEmpty ||
          next.exponentBase64Url.isEmpty ||
          next.keyId.isEmpty ||
          !next.hasSupportedRsaFormat ||
          next.keyId == primary.keyId) {
        return DataPackSigningPublicKeyStatus.malformed;
      }
    }
    return DataPackSigningPublicKeyStatus.present;
  }

  /// 이 빌드가 스스로 production 채널이라고 선언했는지(이슈 #2532).
  ///
  /// [expectedDataPackChannel]과 기준이 다르다. 그쪽은 "이 빌드가 어떤 채널의 카탈로그를
  /// 기대하는가"라 값이 비면 production으로 정규화하지만(수락 판정의 기본값), 이 술어는
  /// "빌드가 production이라고 선언했는가"이므로 빈 값을 production으로 보지 않는다.
  ///
  /// 단, 비-로컬 HTTPS 데이터팩 endpoint를 쓰면서 채널을 비워 둔 경우에는
  /// [expectedDataPackChannel]이 production으로 해석되므로 [dataPackUpdateStartDecision]에서
  /// 공개키 미주입 시 fail-closed로 차단한다. `.env.example` 로컬 개발 구성
  /// (`http://localhost:9000/...`, 채널·공개키 빈 값)은 계속 허용한다.
  bool get declaresProductionDataPackChannel {
    return dataPackChannel.trim() == 'production';
  }

  bool get _usesRemoteHttpsDataPackEndpoint {
    final uri = dataPackManifestUri;
    if (uri == null || uri.scheme != 'https') {
      return false;
    }
    final host = uri.host.toLowerCase();
    return host != 'localhost' &&
        host != '127.0.0.1' &&
        host != '::1' &&
        host != '[::1]';
  }

  /// 이 빌드가 데이터팩 업데이트를 시작해도 되는지(이슈 #2532).
  ///
  /// 릴리즈 빌드(`isReleaseMode`), `production` 채널 선언 빌드, 또는 채널을 비운 채
  /// 원격 HTTPS 카탈로그 endpoint를 가리키는 빌드에서는 RSA 서명 공개키를 필수로 요구해
  /// 자기해시 폴백 강등을 차단한다. 로컬 개발·명시적 비-production(staging/dev) 비릴리즈
  /// 빌드만 기존 자기해시 폴백을 허용한다.
  DataPackUpdateStartDecision get dataPackUpdateStartDecision {
    if (dataPackManifestUri == null) {
      return DataPackUpdateStartDecision.noManifestEndpoint;
    }
    final requiresProductionKey =
        isReleaseMode ||
        declaresProductionDataPackChannel ||
        (dataPackChannel.trim().isEmpty && _usesRemoteHttpsDataPackEndpoint);
    if (!requiresProductionKey) {
      return DataPackUpdateStartDecision.start;
    }
    return switch (dataPackSigningPublicKeyStatus) {
      DataPackSigningPublicKeyStatus.missing =>
        DataPackUpdateStartDecision.missingProductionSigningKey,
      DataPackSigningPublicKeyStatus.malformed =>
        DataPackUpdateStartDecision.malformedProductionSigningKey,
      DataPackSigningPublicKeyStatus.present =>
        DataPackUpdateStartDecision.start,
    };
  }

  /// 이 빌드에 적용되는 매니페스트 수락 순번 하한. 정책 파일이 선언한 적용 범위와
  /// 같은 조건 — production 서명 공개키가 주입되고 기대 채널이 production인 빌드 —
  /// 에서 값이 있고, 릴리즈 빌드(`isReleaseMode`)에서는 채널·키 구성과 무관하게
  /// 항상 양수 하한을 적용해 시퀀스 하한 우회를 차단한다.
  int? get dataPackMinimumReleaseSequence {
    if (isReleaseMode) {
      return productionDataPackMinimumReleaseSequence;
    }
    if (productionDataPackSigningPublicKey == null ||
        expectedDataPackChannel != 'production') {
      return null;
    }
    return productionDataPackMinimumReleaseSequence;
  }

  String get expectedDataPackChannel {
    final trimmed = dataPackChannel.trim();
    return trimmed.isEmpty ? 'production' : trimmed;
  }
}
