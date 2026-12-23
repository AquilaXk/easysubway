import 'package:clock/clock.dart';
import 'package:easysubway_mobile/features/stations/domain/station_models.dart';
import 'package:flutter_test/flutter_test.dart';

StationFacilityInfo _facility({
  String name = '강남역 ELEVATOR 2',
  String type = 'ELEVATOR',
  String floorFrom = '',
  String floorTo = '',
  String description = '',
  String status = 'UNKNOWN',
  String lastUpdatedAt = '2026-12-22',
}) {
  return StationFacilityInfo(
    id: 'facility-test',
    stationId: 'station-gangnam',
    exitId: '',
    type: type,
    name: name,
    floorFrom: floorFrom,
    floorTo: floorTo,
    description: description,
    status: status,
    dataConfidence: 'HIGH',
    lastUpdatedAt: lastUpdatedAt,
  );
}

void main() {
  test('상세 데이터가 있는 시설만 상세 진입 대상으로 본다', () {
    expect(_facility(description: '(B2)2호선 역삼 방향 승강장').hasDetail, isTrue);
    expect(_facility(floorFrom: 'B1', floorTo: '1F').hasDetail, isTrue);
    expect(_facility(description: '3번 출구 측').hasDetail, isTrue);
    expect(_facility(name: '2번 출구 엘리베이터', status: 'BROKEN').hasDetail, isTrue);
  });

  test('위치도 층도 상태 이상도 없는 시설과 설치 대수 요약은 상세를 만들지 않는다', () {
    final emptyEscalator = _facility(
      name: '인덕원역 ESCALATOR 1',
      type: 'ESCALATOR',
    );
    expect(emptyEscalator.hasDetail, isFalse);
    expect(emptyEscalator.detailLocationLabel, '');
    expect(emptyEscalator.detailFloorLabel, '');

    final aggregateElevator = _facility(
      name: '동매역 엘리베이터 설치 정보',
      description: '부산교통공사 편의시설 API 기준 엘리베이터 10대 설치 정보이며 실시간 운행 상태가 아닙니다.',
    );
    expect(aggregateElevator.hasDetail, isFalse);
    expect(aggregateElevator.detailLocationLabel, '');

    final countOnly = _facility(name: '엘리베이터 설치 정보', description: '3대 설치 운영');
    expect(countOnly.hasDetail, isFalse);
    expect(countOnly.detailLocationLabel, '');
  });

  test('상세 위치·층·최근 확인·명시 상태 문구를 화면용으로 분리한다', () {
    withClock(Clock.fixed(DateTime(2026, 12, 23)), () {
      final detailed = _facility(
        floorFrom: 'B3',
        floorTo: 'B1',
        description: '(B2) 2호선 역삼 방향 승강장',
        status: 'BROKEN',
        lastUpdatedAt: '2026-12-22',
      );
      expect(detailed.detailLocationLabel, '(B2) 2호선 역삼 방향 승강장');
      expect(detailed.detailFloorLabel, 'B3 ↔ B1');
      expect(detailed.checkedRelativeLabel, '어제');
      expect(detailed.hasExplicitStatus, isTrue);
    });

    final unknown = _facility(description: '3번 출구 측', status: 'UNKNOWN');
    expect(unknown.hasExplicitStatus, isFalse);

    final floorOnly = _facility(floorFrom: 'B1');
    expect(floorOnly.detailFloorLabel, 'B1');
    expect(floorOnly.detailLocationLabel, '');

    expect(_facility(floorTo: '1F').detailFloorLabel, '1F');
    expect(
      _facility(description: '미설치 (count=0) 공공데이터 API 기준').detailLocationLabel,
      '',
    );
  });

  test('교통약자정보 값은 위치 설명·설치 대수·층·설치 순으로 정리한다', () {
    expect(
      _facility(description: '아이센터측(B2)').accessibilitySummaryValue,
      '아이센터측 (B2)',
    );
    expect(
      _facility(
        name: '동매역 엘리베이터 설치 정보',
        description: '부산교통공사 편의시설 API 기준 엘리베이터 10대 설치 정보이며 실시간 운행 상태가 아닙니다.',
      ).accessibilitySummaryValue,
      '10대 설치',
    );
    expect(_facility(floorFrom: 'B2').accessibilitySummaryValue, 'B2');
    expect(
      _facility(
        description: '미설치 (count=0) 공공데이터 API 기준',
      ).accessibilitySummaryValue,
      '설치',
    );
    expect(
      _facility(
        name: '엘리베이터 설치 정보',
        description: '실시간 운행 상태가 아닙니다',
      ).accessibilitySummaryValue,
      '설치',
    );
    expect(_facility().accessibilitySummaryValue, '설치');
  });

  test('상세 없는 시설의 카드 시맨틱은 상세 보기 동작을 안내하지 않는다', () {
    final noDetail = _facility(
      name: '인덕원역 ESCALATOR 1',
      type: 'ESCALATOR',
      lastUpdatedAt: '',
    );
    expect(noDetail.cardSemanticLabel, isNot(contains('시설 상세 보기')));
    expect(noDetail.cardSemanticLabel, isNot(contains('역내 위치 안내 참조')));
    expect(noDetail.cardSemanticLabel, '에스컬레이터 1호기, 에스컬레이터, 정상 운행');

    withClock(Clock.fixed(DateTime(2026, 12, 23)), () {
      final detailed = _facility(description: '1번 출구 앞');
      expect(detailed.cardSemanticLabel, contains('시설 상세 보기'));
    });
  });
}
