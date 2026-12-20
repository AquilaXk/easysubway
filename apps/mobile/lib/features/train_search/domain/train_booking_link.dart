import 'train_search_models.dart';
import 'train_search_scope_policy.dart';

/// 코레일 공식 승차권 예매 페이지 연동 URL 빌더.
///
/// 코레일 통합 개편 이후 공식 예매 경로(`https://www.korail.com/ticket/search/general`)로
/// 연결하며, 출발역·도착역·출발일시(KST)·열차종 코드·열차번호를 표준 쿼리 파라미터로 넘긴다.
abstract final class KorailBookingLink {
  static const officialScheme = 'https';
  static const officialHost = 'www.korail.com';
  static const officialSearchPath = '/ticket/search/general';

  static Uri buildUri(TrainJourney journey) {
    final koreaDeparture = journey.departureAt.toUtc().add(
      const Duration(hours: 9),
    );
    final departureDate =
        '${koreaDeparture.year.toString().padLeft(4, '0')}'
        '${koreaDeparture.month.toString().padLeft(2, '0')}'
        '${koreaDeparture.day.toString().padLeft(2, '0')}';
    final departureTime =
        '${koreaDeparture.hour.toString().padLeft(2, '0')}'
        '${koreaDeparture.minute.toString().padLeft(2, '0')}00';

    return Uri(
      scheme: officialScheme,
      host: officialHost,
      path: officialSearchPath,
      queryParameters: <String, String>{
        'txtGoStart': journey.departureStationName.trim(),
        'txtGoEnd': journey.arrivalStationName.trim(),
        'txtGoAbrdDt': departureDate,
        'txtGoHour': departureTime,
        'selGoTrain': trainTypeCode(journey.trainType),
        'txtTrnNo': journey.trainNumber.trim(),
        'radJobId': '1',
      },
    );
  }

  static bool isOfficialBookingUri(Uri uri) =>
      uri.scheme == officialScheme &&
      uri.host == officialHost &&
      !uri.hasPort &&
      uri.userInfo.isEmpty &&
      uri.path == officialSearchPath;

  static String trainTypeCode(TrainSearchTrainType type) => switch (type) {
    TrainSearchTrainType.ktx => '00',
    TrainSearchTrainType.ktxSancheon => '00',
    TrainSearchTrainType.itxMaum => '18',
    TrainSearchTrainType.itxSaemaeul => '08',
    TrainSearchTrainType.saemaeul => '01',
    TrainSearchTrainType.mugunghwa => '02',
    TrainSearchTrainType.nuriro => '02',
  };
}
