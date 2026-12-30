import 'dart:convert';
import 'dart:io';

import 'package:easysubway_mobile/features/stations/data/station_facility_status_api_repository.dart';
import 'package:easysubway_mobile/features/stations/domain/station_repositories.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  test('역 시설 상태 공개 API를 호출하고 실시간 관측만 파싱한다', () async {
    final server = await HttpServer.bind(InternetAddress.loopbackIPv4, 0);
    addTearDown(server.close);
    late Uri requestedUri;
    server.listen((request) async {
      requestedUri = request.uri;
      request.response
        ..statusCode = HttpStatus.ok
        ..headers.contentType = ContentType.json
        ..write(
          jsonEncode({
            'success': true,
            'data': {
              'stationId': 'station-sangnoksu',
              'facilities': [
                {
                  'facilityId': 'facility-sangnoksu-elevator-1',
                  'status': 'BROKEN',
                  'statusOrigin': 'REALTIME',
                },
                {
                  'facilityId': 'facility-sangnoksu-escalator-1',
                  'status': 'UNKNOWN',
                  'statusOrigin': 'STATIC',
                },
              ],
            },
          }),
        );
      await request.response.close();
    });
    final repository = StationFacilityStatusApiRepository(
      baseUri: Uri.parse('http://${server.address.host}:${server.port}'),
    );

    final statuses = await repository.listStationFacilityStatuses(
      'station-sangnoksu',
    );

    expect(
      requestedUri.path,
      '/api/v1/stations/station-sangnoksu/facility-statuses',
    );
    expect(statuses, hasLength(2));
    expect(statuses.first.facilityId, 'facility-sangnoksu-elevator-1');
    expect(statuses.first.status, 'BROKEN');
    expect(statuses.first.isRealtime, isTrue);
    expect(statuses.last.isRealtime, isFalse);
  });

  test('역 시설 상태 공개 API가 실패하면 StationFacilityStatusException으로 닫는다', () async {
    final server = await HttpServer.bind(InternetAddress.loopbackIPv4, 0);
    addTearDown(server.close);
    server.listen((request) async {
      request.response.statusCode = HttpStatus.notFound;
      await request.response.close();
    });
    final repository = StationFacilityStatusApiRepository(
      baseUri: Uri.parse('http://${server.address.host}:${server.port}'),
    );

    await expectLater(
      repository.listStationFacilityStatuses('station-does-not-exist'),
      throwsA(isA<StationFacilityStatusException>()),
    );
  });
}
