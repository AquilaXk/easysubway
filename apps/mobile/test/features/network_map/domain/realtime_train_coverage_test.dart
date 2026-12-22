import 'package:easysubway_mobile/features/network_map/domain/realtime_train_coverage.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  test('실시간 열차 위치 지원 노선은 정확히 수도권 19개이며 식별자가 중복되지 않는다', () {
    expect(kRealtimeCoveredLines, hasLength(19));
    final lineIds = {for (final l in kRealtimeCoveredLines) l.lineId};
    final providerIds = {
      for (final l in kRealtimeCoveredLines) l.providerLineId,
    };
    expect(lineIds, hasLength(19));
    expect(providerIds, hasLength(19));
    expect(realtimeCoveredLineById('seoul-4')?.providerLineName, '4호선');
    expect(realtimeCoveredLineById('seoul-4')?.badgeShortLabel, '4');
    expect(realtimeCoveredLineByProviderId('1065')?.providerLineName, '공항철도');
    expect(realtimeCoveredLineByProviderId('1063')?.badgeShortLabel, '경의');
    for (final line in kRealtimeCoveredLines) {
      expect(line.badgeShortLabel.length, inInclusiveRange(1, 3));
    }
  });

  test('수도권 외 권역과 비지원 수도권 노선은 커버리지에서 제외한다', () {
    expect(isRealtimeTrainCoverageRegion('수도권'), isTrue);
    expect(isRealtimeTrainCoverageRegion('부산'), isFalse);
    expect(isRealtimeTrainCoverageRegion('부산권'), isFalse);
    expect(isRealtimeTrainCoverageRegion('대구'), isFalse);
    expect(isRealtimeTrainCoverageRegion('광주'), isFalse);
    expect(isRealtimeTrainCoverageRegion('대전'), isFalse);

    // 인천 1·2호선, 김포골드라인, 에버라인, 의정부 경전철은 비지원
    expect(realtimeCoveredLineById('line-98718184f016'), isNull);
    expect(realtimeCoveredLineById('line-42b5805f3b5a'), isNull);
    expect(realtimeCoveredLineById('line-5500c1600f71'), isNull);
    expect(realtimeCoveredLineById('line-828f04afc588'), isNull);
    expect(realtimeCoveredLineById('line-62096860ab09'), isNull);
  });

  test('실시간 칸별 혼잡도 지원 노선은 2·4·5·7호선뿐이다', () {
    final supported = [
      for (final line in kRealtimeCoveredLines)
        if (line.supportsTrainCongestion) line.lineId,
    ]..sort();
    expect(
      supported,
      orderedEquals(
        ['line-15b3b8a93259', 'line-80fc4d5350d4', 'seoul-2', 'seoul-4']
          ..sort(),
      ),
    );
    expect(supportsRealtimeTrainCongestion('seoul-2'), isTrue);
    expect(supportsRealtimeTrainCongestion('seoul-4'), isTrue);
    expect(supportsRealtimeTrainCongestion('line-80fc4d5350d4'), isTrue);
    expect(supportsRealtimeTrainCongestion('line-15b3b8a93259'), isTrue);
    expect(supportsRealtimeTrainCongestion('line-41a8c75ec9d8'), isFalse);
    expect(supportsRealtimeTrainCongestion('line-472a81add377'), isFalse);
    expect(supportsRealtimeTrainCongestion('unknown'), isFalse);
  });

  test('시드 제외 역(경의중앙선 도라산역)은 커버리지 밖으로 판정한다', () {
    expect(
      isRealtimeTrainCoveredStation(
        stationId: 'station-4c48e8115728',
        lineId: 'line-6e39be0cb6e2',
      ),
      isFalse,
    );
    expect(
      isRealtimeTrainCoveredStation(
        stationId: 'station-sadang',
        lineId: 'seoul-4',
      ),
      isTrue,
    );
    expect(
      isRealtimeTrainCoveredStation(
        stationId: 'station-gimpo',
        lineId: 'line-5500c1600f71',
      ),
      isFalse,
    );
  });
}
