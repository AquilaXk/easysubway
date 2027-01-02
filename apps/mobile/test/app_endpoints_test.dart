import 'dart:convert';

import 'package:easysubway_mobile/app/app_endpoints.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  test('앱 endpoint는 데이터팩 base URL에서 manifest URI를 만든다', () {
    const endpoints = AppEndpoints(
      dataPackBaseUrl: 'https://cdn.easysubway.example/datapacks/',
      dataPackSigningPublicKeyModulus: ' public-modulus ',
      dataPackSigningPublicKeyExponent: ' AQAB ',
      dataPackSigningKeyId: ' production-v2 ',
      dataPackChannel: ' production ',
    );

    expect(
      endpoints.dataPackManifestUri,
      Uri.parse(
        'https://cdn.easysubway.example/datapacks/catalog/current.json',
      ),
    );
    expect(
      endpoints.productionDataPackSigningPublicKey?.modulusBase64Url,
      'public-modulus',
    );
    expect(
      endpoints.productionDataPackSigningPublicKey?.exponentBase64Url,
      'AQAB',
    );
    expect(
      endpoints.productionDataPackSigningPublicKey?.keyId,
      'production-v2',
    );
    expect(endpoints.expectedDataPackChannel, 'production');
  });

  test('앱 endpoint는 slash가 없는 데이터팩 base URL도 directory로 처리한다', () {
    const endpoints = AppEndpoints(
      dataPackBaseUrl: 'https://cdn.easysubway.example/datapacks',
      dataPackSigningPublicKeyModulus: '',
      dataPackSigningPublicKeyExponent: '',
    );

    expect(
      endpoints.dataPackManifestUri,
      Uri.parse(
        'https://cdn.easysubway.example/datapacks/catalog/current.json',
      ),
    );
  });

  test('앱 endpoint는 비어 있거나 host가 없는 데이터팩 URL을 사용하지 않는다', () {
    expect(
      const AppEndpoints(
        dataPackBaseUrl: '',
        dataPackSigningPublicKeyModulus: '',
        dataPackSigningPublicKeyExponent: '',
      ).dataPackManifestUri,
      isNull,
    );
    expect(
      const AppEndpoints(
        dataPackBaseUrl: 'not-a-url',
        dataPackSigningPublicKeyModulus: '',
        dataPackSigningPublicKeyExponent: '',
      ).dataPackManifestUri,
      isNull,
    );
  });

  test('앱 endpoint는 비어 있는 데이터팩 channel을 production으로 처리한다', () {
    const endpoints = AppEndpoints(
      dataPackBaseUrl: 'https://cdn.easysubway.example/datapacks/',
      dataPackSigningPublicKeyModulus: '',
      dataPackSigningPublicKeyExponent: '',
      dataPackChannel: ' ',
    );

    expect(endpoints.expectedDataPackChannel, 'production');
  });

  test('앱 endpoint는 production 빌드에 공개키가 없으면 업데이트를 시작하지 않는다', () {
    const endpoints = AppEndpoints(
      dataPackBaseUrl: 'https://cdn.easysubway.example/datapacks/',
      dataPackSigningPublicKeyModulus: '',
      dataPackSigningPublicKeyExponent: '',
      dataPackChannel: 'production',
    );

    expect(endpoints.dataPackManifestUri, isNotNull);
    expect(
      endpoints.dataPackSigningPublicKeyStatus,
      DataPackSigningPublicKeyStatus.missing,
    );
    expect(
      endpoints.dataPackUpdateStartDecision,
      DataPackUpdateStartDecision.missingProductionSigningKey,
    );
    expect(
      endpoints.dataPackUpdateStartDecision.blockedDiagnosticMessage,
      isNotNull,
    );
  });

  test('앱 endpoint는 공개키 미주입과 형식 오류를 구분한다', () {
    const missing = AppEndpoints(
      dataPackBaseUrl: 'https://cdn.easysubway.example/datapacks/',
      dataPackSigningPublicKeyModulus: '   ',
      dataPackSigningPublicKeyExponent: 'AQAB',
    );
    const malformed = AppEndpoints(
      dataPackBaseUrl: 'https://cdn.easysubway.example/datapacks/',
      dataPackSigningPublicKeyModulus: 'not-a-2048-bit-modulus',
      dataPackSigningPublicKeyExponent: 'AQAB',
    );

    expect(
      missing.dataPackSigningPublicKeyStatus,
      DataPackSigningPublicKeyStatus.missing,
    );
    expect(
      malformed.dataPackSigningPublicKeyStatus,
      DataPackSigningPublicKeyStatus.malformed,
    );
    expect(
      malformed.dataPackUpdateStartDecision,
      DataPackUpdateStartDecision.malformedProductionSigningKey,
    );
  });

  test('앱 endpoint는 공개키가 주입된 production 빌드에서 업데이트를 시작한다', () {
    final endpoints = AppEndpoints(
      dataPackBaseUrl: 'https://cdn.easysubway.example/datapacks/',
      dataPackSigningPublicKeyModulus: _rsaModulusBase64Url,
      dataPackSigningPublicKeyExponent: 'AQAB',
    );

    expect(
      endpoints.dataPackSigningPublicKeyStatus,
      DataPackSigningPublicKeyStatus.present,
    );
    expect(
      endpoints.dataPackUpdateStartDecision,
      DataPackUpdateStartDecision.start,
    );
    expect(
      endpoints.dataPackUpdateStartDecision.blockedDiagnosticMessage,
      isNull,
    );
  });

  test('앱 endpoint는 채널 dart-define이 빈 개발 구성에서 업데이트를 막지 않는다', () {
    // .env.example 구성: base URL은 로컬 서버, 채널·서명 공개키는 빈 값.
    const endpoints = AppEndpoints(
      dataPackBaseUrl: 'http://localhost:9000/easysubway-datapacks',
      dataPackSigningPublicKeyModulus: '',
      dataPackSigningPublicKeyExponent: '',
      dataPackChannel: '',
    );

    expect(
      endpoints.dataPackUpdateStartDecision,
      DataPackUpdateStartDecision.start,
    );
    // 매니페스트 채널 기대값(수락 판정)은 기존 계약을 그대로 유지한다.
    expect(endpoints.expectedDataPackChannel, 'production');
    expect(endpoints.declaresProductionDataPackChannel, isFalse);
  });

  test('앱 endpoint는 비-production 채널에서는 공개키 없이도 업데이트를 시작한다', () {
    const endpoints = AppEndpoints(
      dataPackBaseUrl: 'https://cdn.easysubway.example/datapacks/',
      dataPackSigningPublicKeyModulus: '',
      dataPackSigningPublicKeyExponent: '',
      dataPackChannel: 'staging',
    );

    expect(
      endpoints.dataPackUpdateStartDecision,
      DataPackUpdateStartDecision.start,
    );
    expect(endpoints.productionDataPackSigningPublicKey, isNull);
  });

  test('앱 endpoint는 데이터팩 base URL이 없으면 갱신 대상 없음으로 판정한다', () {
    const endpoints = AppEndpoints(
      dataPackBaseUrl: '',
      dataPackSigningPublicKeyModulus: '',
      dataPackSigningPublicKeyExponent: '',
    );

    expect(
      endpoints.dataPackUpdateStartDecision,
      DataPackUpdateStartDecision.noManifestEndpoint,
    );
    expect(
      endpoints.dataPackUpdateStartDecision.blockedDiagnosticMessage,
      isNull,
    );
  });

  test('앱 endpoint는 주 키와 차기 로테이션 키가 모두 유효하면 두 공개키를 반환하고 업데이트를 시작한다', () {
    final endpoints = AppEndpoints(
      dataPackBaseUrl: 'https://cdn.easysubway.example/datapacks/',
      dataPackSigningPublicKeyModulus: _rsaModulusBase64Url,
      dataPackSigningPublicKeyExponent: 'AQAB',
      dataPackSigningKeyId: 'production-v1',
      dataPackNextSigningPublicKeyModulus: _nextRsaModulusBase64Url,
      dataPackNextSigningPublicKeyExponent: 'AQAB',
      dataPackNextSigningKeyId: 'production-v2',
    );

    expect(
      endpoints.productionDataPackSigningPublicKeys.map((key) => key.keyId),
      ['production-v1', 'production-v2'],
    );
    expect(
      endpoints.dataPackSigningPublicKeyStatus,
      DataPackSigningPublicKeyStatus.present,
    );
    expect(
      endpoints.dataPackUpdateStartDecision,
      DataPackUpdateStartDecision.start,
    );
  });

  test('앱 endpoint는 차기 로테이션 키가 불완전 주입·형식 오류·중복 keyId이면 malformed로 차단한다', () {
    final missingNextKeyId = AppEndpoints(
      dataPackBaseUrl: 'https://cdn.easysubway.example/datapacks/',
      dataPackSigningPublicKeyModulus: _rsaModulusBase64Url,
      dataPackSigningPublicKeyExponent: 'AQAB',
      dataPackSigningKeyId: 'production-v1',
      dataPackNextSigningPublicKeyModulus: _nextRsaModulusBase64Url,
      dataPackNextSigningPublicKeyExponent: 'AQAB',
      dataPackNextSigningKeyId: '   ',
    );
    final missingNextModulus = AppEndpoints(
      dataPackBaseUrl: 'https://cdn.easysubway.example/datapacks/',
      dataPackSigningPublicKeyModulus: _rsaModulusBase64Url,
      dataPackSigningPublicKeyExponent: 'AQAB',
      dataPackSigningKeyId: 'production-v1',
      dataPackNextSigningPublicKeyModulus: '',
      dataPackNextSigningPublicKeyExponent: 'AQAB',
      dataPackNextSigningKeyId: 'production-v2',
    );
    final malformedNextKey = AppEndpoints(
      dataPackBaseUrl: 'https://cdn.easysubway.example/datapacks/',
      dataPackSigningPublicKeyModulus: _rsaModulusBase64Url,
      dataPackSigningPublicKeyExponent: 'AQAB',
      dataPackSigningKeyId: 'production-v1',
      dataPackNextSigningPublicKeyModulus: 'not-a-2048-bit-modulus',
      dataPackNextSigningPublicKeyExponent: 'AQAB',
      dataPackNextSigningKeyId: 'production-v2',
    );
    final duplicateKeyId = AppEndpoints(
      dataPackBaseUrl: 'https://cdn.easysubway.example/datapacks/',
      dataPackSigningPublicKeyModulus: _rsaModulusBase64Url,
      dataPackSigningPublicKeyExponent: 'AQAB',
      dataPackSigningKeyId: 'production-v1',
      dataPackNextSigningPublicKeyModulus: _nextRsaModulusBase64Url,
      dataPackNextSigningPublicKeyExponent: 'AQAB',
      dataPackNextSigningKeyId: 'production-v1',
    );

    for (final endpoint in [
      missingNextKeyId,
      missingNextModulus,
      malformedNextKey,
      duplicateKeyId,
    ]) {
      expect(
        endpoint.dataPackSigningPublicKeyStatus,
        DataPackSigningPublicKeyStatus.malformed,
      );
      expect(
        endpoint.dataPackUpdateStartDecision,
        DataPackUpdateStartDecision.malformedProductionSigningKey,
      );
    }
  });

  test('릴리즈 모드에서는 채널이 비어 있거나 staging이어도 서명 공개키와 양수 순번 하한을 강제한다', () {
    const emptyChannelRelease = AppEndpoints(
      dataPackBaseUrl: 'https://cdn.easysubway.example/datapacks/',
      dataPackSigningPublicKeyModulus: '',
      dataPackSigningPublicKeyExponent: '',
      dataPackChannel: '',
      isReleaseMode: true,
    );
    const stagingChannelRelease = AppEndpoints(
      dataPackBaseUrl: 'https://cdn.easysubway.example/datapacks/',
      dataPackSigningPublicKeyModulus: 'malformed-key',
      dataPackSigningPublicKeyExponent: 'AQAB',
      dataPackChannel: 'staging',
      isReleaseMode: true,
    );
    final signedRelease = AppEndpoints(
      dataPackBaseUrl: 'https://cdn.easysubway.example/datapacks/',
      dataPackSigningPublicKeyModulus: _rsaModulusBase64Url,
      dataPackSigningPublicKeyExponent: 'AQAB',
      dataPackChannel: 'production',
      isReleaseMode: true,
    );

    expect(
      emptyChannelRelease.dataPackUpdateStartDecision,
      DataPackUpdateStartDecision.missingProductionSigningKey,
    );
    expect(
      emptyChannelRelease.dataPackMinimumReleaseSequence,
      productionDataPackMinimumReleaseSequence,
    );
    expect(
      stagingChannelRelease.dataPackUpdateStartDecision,
      DataPackUpdateStartDecision.malformedProductionSigningKey,
    );
    expect(
      stagingChannelRelease.dataPackMinimumReleaseSequence,
      productionDataPackMinimumReleaseSequence,
    );
    expect(
      signedRelease.dataPackUpdateStartDecision,
      DataPackUpdateStartDecision.start,
    );
    expect(
      signedRelease.dataPackMinimumReleaseSequence,
      productionDataPackMinimumReleaseSequence,
    );
  });

  test(
    '비릴리즈 빌드라도 원격 HTTPS 데이터팩 URL에 채널이 비어 있으면 서명 공개키 미주입을 fail-closed 차단한다',
    () {
      const remoteHttpsEmptyChannel = AppEndpoints(
        dataPackBaseUrl: 'https://datapack.aquilaxk.site',
        dataPackSigningPublicKeyModulus: '',
        dataPackSigningPublicKeyExponent: '',
        dataPackChannel: '',
        isReleaseMode: false,
      );
      final remoteHttpsSignedEmptyChannel = AppEndpoints(
        dataPackBaseUrl: 'https://datapack.aquilaxk.site',
        dataPackSigningPublicKeyModulus: _rsaModulusBase64Url,
        dataPackSigningPublicKeyExponent: 'AQAB',
        dataPackChannel: '',
        isReleaseMode: false,
      );

      expect(
        remoteHttpsEmptyChannel.dataPackUpdateStartDecision,
        DataPackUpdateStartDecision.missingProductionSigningKey,
      );
      expect(
        remoteHttpsSignedEmptyChannel.dataPackUpdateStartDecision,
        DataPackUpdateStartDecision.start,
      );
    },
  );
}

/// RC 게이트(`tools/ci/validate-store-privacy-env.mjs`)가 요구하는 최소 길이(2048비트)를
/// 만족하는 modulus. 값 자체는 서명 검증에 쓰지 않으므로 형식만 맞춘다.
final String _rsaModulusBase64Url = base64Url.encode(
  List<int>.filled(256, 0xab),
);
final String _nextRsaModulusBase64Url = base64Url.encode(
  List<int>.filled(256, 0xcd),
);
