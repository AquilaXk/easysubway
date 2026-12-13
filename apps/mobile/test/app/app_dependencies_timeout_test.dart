import 'package:easysubway_mobile/app/app_dependencies.dart';
import 'package:easysubway_mobile/core/network/api_client.dart';
import 'package:easysubway_mobile/features/journey/data/journey_api_repository.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  test(
    'AppDependencies JourneyApiRepository 타임아웃은 막차 서버 데드라인(8초)보다 길고 Caddy 상한(20초) 이내다',
    () {
      expect(journeyApiTimeout, greaterThan(defaultApiTimeout));
      expect(journeyApiTimeout, greaterThan(const Duration(seconds: 8)));
      expect(journeyApiTimeout, lessThan(const Duration(seconds: 20)));

      final client = ApiClient(
        baseUri: Uri.parse('https://api.easysubway.kr'),
        timeout: journeyApiTimeout,
      );
      addTearDown(() => client.close(force: true));
      final repo = JourneyApiRepository(client);
      expect(repo.requestTimeout, journeyApiTimeout);
    },
  );
}
