import 'package:easysubway_mobile/app/app_dependencies.dart';
import 'package:easysubway_mobile/core/network/api_client.dart';
import 'package:easysubway_mobile/features/journey/data/journey_api_repository.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  test(
    'AppDependencies.resolve는 JourneyApiRepository에 15초 타임아웃(막차 8초 초과·Caddy 20초 미만)을 배선한다',
    () {
      expect(journeyApiTimeout, greaterThan(defaultApiTimeout));
      expect(journeyApiTimeout, greaterThan(const Duration(seconds: 8)));
      expect(journeyApiTimeout, lessThan(const Duration(seconds: 20)));

      final deps = AppDependencies.resolve(
        apiBaseUri: () => Uri.parse('https://api.easysubway.kr'),
        enablePushNotifications: false,
      );
      addTearDown(() => deps.close(force: true));

      final resolved = deps.resolveJourneyRepositoryForTest();
      expect(resolved, isA<JourneyApiRepository>());
      expect(
        (resolved as JourneyApiRepository).requestTimeout,
        journeyApiTimeout,
      );
    },
  );
}
