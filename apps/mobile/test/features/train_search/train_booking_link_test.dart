import 'package:easysubway_mobile/features/train_search/domain/train_booking_link.dart';
import 'package:easysubway_mobile/features/train_search/domain/train_search_models.dart';
import 'package:easysubway_mobile/features/train_search/domain/train_search_scope_policy.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  TrainJourney journey({
    TrainSearchTrainType trainType = TrainSearchTrainType.ktx,
    String trainNumber = '101',
    String departureStationName = '서울',
    String arrivalStationName = '대전',
    String departureAt = '2026-12-22T09:05:00+09:00',
    String arrivalAt = '2026-12-22T10:07:00+09:00',
  }) => TrainJourney(
    trainNumber: trainNumber,
    trainType: trainType,
    departureStationId: 'NAT010000',
    departureStationName: departureStationName,
    departureAt: DateTime.parse(departureAt),
    arrivalStationId: 'NAT011668',
    arrivalStationName: arrivalStationName,
    arrivalAt: DateTime.parse(arrivalAt),
    durationMinutes: 62,
    adultFareWon: 23700,
  );

  test('공식 코레일 예매 URL에 출발역·도착역·날짜·시각·열차종·열차번호 파라미터를 담는다', () {
    final uri = KorailBookingLink.buildUri(journey());

    expect(KorailBookingLink.isOfficialBookingUri(uri), isTrue);
    expect(uri.scheme, 'https');
    expect(uri.host, 'www.korail.com');
    expect(uri.path, '/ticket/search/general');
    expect(uri.queryParameters, <String, String>{
      'txtGoStart': '서울',
      'txtGoEnd': '대전',
      'txtGoAbrdDt': '20261222',
      'txtGoHour': '090500',
      'selGoTrain': '00',
      'txtTrnNo': '101',
      'radJobId': '1',
    });
  });

  test('UTC 자정 경계의 출발 시각도 KST 기준 날짜와 시각으로 변환한다', () {
    // 2026-12-21T16:30:00Z == 2026-12-22T01:30:00+09:00
    final uri = KorailBookingLink.buildUri(
      journey(
        departureAt: '2026-12-21T16:30:00Z',
        arrivalAt: '2026-12-21T17:32:00Z',
      ),
    );

    expect(uri.queryParameters['txtGoAbrdDt'], '20261222');
    expect(uri.queryParameters['txtGoHour'], '013000');
  });

  test('역명과 열차번호의 앞뒤 공백을 정리한다', () {
    final uri = KorailBookingLink.buildUri(
      journey(
        departureStationName: ' 수서 ',
        arrivalStationName: ' 부산 ',
        trainNumber: ' 301 ',
        trainType: TrainSearchTrainType.ktxSancheon,
      ),
    );

    expect(uri.queryParameters['txtGoStart'], '수서');
    expect(uri.queryParameters['txtGoEnd'], '부산');
    expect(uri.queryParameters['txtTrnNo'], '301');
    expect(uri.queryParameters['selGoTrain'], '00');
  });

  test('지원하는 모든 열차종이 코레일 열차종 코드로 매핑된다', () {
    const expected = <TrainSearchTrainType, String>{
      TrainSearchTrainType.ktx: '00',
      TrainSearchTrainType.ktxSancheon: '00',
      TrainSearchTrainType.itxMaum: '18',
      TrainSearchTrainType.itxSaemaeul: '08',
      TrainSearchTrainType.saemaeul: '01',
      TrainSearchTrainType.mugunghwa: '02',
      TrainSearchTrainType.nuriro: '02',
    };
    for (final type in TrainSearchTrainType.values) {
      expect(KorailBookingLink.trainTypeCode(type), expected[type]);
    }
  });

  test('비공식 도메인이나 구 도메인은 공식 예매 URI로 인정하지 않는다', () {
    expect(
      KorailBookingLink.isOfficialBookingUri(Uri.parse('https://m.korail.com')),
      isFalse,
    );
    expect(
      KorailBookingLink.isOfficialBookingUri(
        Uri.parse('https://www.korail.com/ticket/search/list'),
      ),
      isFalse,
    );
    expect(
      KorailBookingLink.isOfficialBookingUri(
        Uri.parse('http://www.korail.com/ticket/search/general'),
      ),
      isFalse,
    );
    expect(
      KorailBookingLink.isOfficialBookingUri(
        Uri.parse('https://evil@www.korail.com/ticket/search/general'),
      ),
      isFalse,
    );
    expect(
      KorailBookingLink.isOfficialBookingUri(
        Uri.parse('https://www.korail.com:8443/ticket/search/general'),
      ),
      isFalse,
    );
  });
}
