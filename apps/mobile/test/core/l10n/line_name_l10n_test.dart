import 'package:easysubway_mobile/core/l10n/l10n.dart';
import 'package:easysubway_mobile/core/l10n/line_name_l10n.dart';
import 'package:easysubway_mobile/core/l10n/station_name_l10n.dart';
import 'package:easysubway_mobile/features/home_widget/next_train_widget_repository.dart';
import 'package:easysubway_mobile/features/journey/presentation/result/journey_result_view_model.dart';
import 'package:easysubway_mobile/features/network_map/application/network_map_route_draft_station_projection.dart';
import 'package:easysubway_mobile/features/network_map/domain/network_map_models.dart';
import 'package:easysubway_mobile/features/network_map/domain/route_map_line_choices.dart';
import 'package:easysubway_mobile/features/stations/domain/station_line.dart';
import 'package:easysubway_mobile/features/stations/domain/station_models.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  final ko = lookupAppLocalizations(const Locale('ko'));
  final en = lookupAppLocalizations(const Locale('en'));
  final ja = lookupAppLocalizations(const Locale('ja'));
  final zh = lookupAppLocalizations(const Locale('zh'));

  test('전국 36개 활성 노선 공식 일본어·중국어(간체) 사전이 완전하고 한글이 섞이지 않는다', () {
    expect(officialLineI18nNamesById.length, 36);
    final hangul = RegExp(r'[\u1100-\u11ff\u3130-\u318f\uac00-\ud7a3]');
    for (final entry in officialLineI18nNamesById.entries) {
      expect(entry.value.nameJa.trim(), isNotEmpty, reason: entry.key);
      expect(entry.value.nameZhHans.trim(), isNotEmpty, reason: entry.key);
      expect(hangul.hasMatch(entry.value.nameJa), isFalse, reason: entry.key);
      expect(
        hangul.hasMatch(entry.value.nameZhHans),
        isFalse,
        reason: entry.key,
      );
      expect(
        localizedOfficialLineNameForId(ja, entry.key),
        entry.value.nameJa,
        reason: entry.key,
      );
      expect(
        localizedOfficialLineNameForId(zh, entry.key),
        entry.value.nameZhHans,
        reason: entry.key,
      );
      expect(localizedOfficialLineNameForId(ko, entry.key), isNull);
      expect(localizedOfficialLineNameForId(en, entry.key), isNull);
    }
  });

  test('DB 열(name_ja·name_zh_hans)을 우선 사용하고 빈 구버전 행은 공식 사전으로 폴백한다', () {
    expect(
      resolveLocalizedLineName(
        ja,
        '수도권 2호선',
        lineId: 'seoul-2',
        nameEn: 'Seoul Subway Line 2',
        nameJa: 'ソウル地下鉄2号線(DB)',
        nameZhHans: '首尔地铁2号线(DB)',
      ),
      'ソウル地下鉄2号線(DB)',
    );
    expect(
      resolveLocalizedLineName(
        zh,
        '수도권 2호선',
        lineId: 'seoul-2',
        nameEn: 'Seoul Subway Line 2',
        nameJa: 'ソウル地下鉄2号線(DB)',
        nameZhHans: '首尔地铁2号线(DB)',
      ),
      '首尔地铁2号线(DB)',
    );
    expect(
      resolveLocalizedLineName(
        ja,
        '수도권 2호선',
        lineId: 'seoul-2',
        nameEn: 'Seoul Subway Line 2',
      ),
      'ソウル地下鉄2号線',
    );
    expect(
      resolveLocalizedLineName(
        zh,
        '수도권 2호선',
        lineId: 'seoul-2',
        nameEn: 'Seoul Subway Line 2',
      ),
      '首尔地铁2号线',
    );
    expect(
      resolveLocalizedLineName(
        ko,
        '수도권 2호선',
        lineId: 'seoul-2',
        nameEn: 'Seoul Subway Line 2',
        nameJa: 'ソウル地下鉄2号線',
        nameZhHans: '首尔地铁2号线',
      ),
      '수도권 2호선',
    );
    expect(
      resolveLocalizedLineName(
        en,
        '수도권 2호선',
        lineId: 'seoul-2',
        nameEn: 'Seoul Subway Line 2',
        nameJa: 'ソウル地下鉄2号線',
        nameZhHans: '首尔地铁2号线',
      ),
      'Seoul Subway Line 2',
    );
    expect(localizedLineName(ja, '미등록선', lineId: 'line-unknown'), '미등록선');
    expect(officialLineI18nNamesForId('   '), isNull);
    expect(officialLineI18nNamesForId('SEOUL-2')?.nameJa, 'ソウル地下鉄2号線');
    expect(officialLineI18nNamesForId('korail-gyeongchun')?.nameZhHans, '京春线');
    expect(officialLineI18nNamesForId('line-unknown'), isNull);
  });

  test('역·노선도·경로 draft·연락처·위젯·여정 모델이 일본어·중국어 노선명을 표시한다', () {
    final searchLine = StationSearchLine.fromJson(const {
      'id': 'line-54a7b980b7c3',
      'name': '경춘선',
      'nameEn': 'Gyeongchun Line',
      'nameJa': '京春線',
      'nameZhHans': '京春线',
      'color': '#0C8E72',
      'stationCode': 'P120',
    });
    expect(searchLine.displayNameOf(ko), '경춘선');
    expect(searchLine.displayNameOf(en), 'Gyeongchun Line');
    expect(searchLine.displayNameOf(ja), '京春線');
    expect(searchLine.displayNameOf(zh), '京春线');

    final mapLine = NetworkMapLine.fromJson(const {
      'id': 'line-8604048b6430',
      'name': 'GTX-A',
      'nameEn': 'GTX-A',
      'nameJa': 'GTX-A線',
      'nameZhHans': 'GTX-A线',
      'color': '#9A6292',
      'region': '수도권',
    });
    expect(mapLine.displayNameOf(ja), 'GTX-A線');
    expect(mapLine.displayNameOf(zh), 'GTX-A线');

    final choice = RouteMapLineChoice.fromLine(mapLine);
    expect(choice.displayNameOf(ja), 'GTX-A線');
    expect(choice.displayNameOf(zh), 'GTX-A线');

    final draft = networkMapRouteDraftStation(
      const NetworkMapStation(
        id: 'station-suseo',
        nameKo: '수서',
        nameEn: 'Suseo',
        region: '수도권',
        lineId: 'line-8604048b6430',
        stationCode: 'X108',
        sequence: 1,
        position: NetworkMapPosition(
          x: 100,
          y: 100,
          labelDx: 0,
          labelDy: 0,
          upPath: '',
          downPath: '',
          sourceId: 'src',
        ),
      ),
      NetworkMapData(
        selectedRegion: '수도권',
        regions: const [NetworkMapRegion(name: '수도권')],
        lines: [mapLine],
        stations: const [],
        edges: const [],
        positionSources: const [],
      ),
    );
    expect(draft.lineDisplayNameOf(ja), 'GTX-A線');
    expect(draft.lineDisplayNameOf(zh), 'GTX-A线');

    final contact = StationContact.fromJson(const {
      'lineId': 'line-e9e9a5b520a4',
      'lineName': '공항철도',
      'lineNameEn': 'Airport Railroad',
      'lineNameJa': '空港鉄道',
      'lineNameZhHans': '机场铁路',
      'phone': '02-0000-0000',
    });
    expect(contact.lineDisplayNameOf(ja), '空港鉄道');
    expect(contact.lineDisplayNameOf(zh), '机场铁路');

    final option = SubwayLineOption.fromJson(const {
      'id': 'shinbundang',
      'name': '신분당선',
      'nameEn': 'Shinbundang Line',
      'nameJa': '新盆唐線',
      'nameZhHans': '新盆唐线',
      'color': '#D4003B',
      'region': '수도권',
      'lineCode': 'D',
      'active': true,
    });
    expect(option.displayNameOf(ja), '新盆唐線');
    expect(option.displayNameOf(zh), '新盆唐线');
    expect(option.badgeLine.displayNameOf(ja), '新盆唐線');
    expect(option.badgeLine.displayNameOf(zh), '新盆唐线');

    const widgetSelection = WidgetStationSelection(
      stationId: 'station-sadang',
      lineId: 'seoul-2',
      stationName: '사당',
      lineName: '수도권 2호선',
      lineNameEn: 'Seoul Subway Line 2',
      lineNameJa: 'ソウル地下鉄2号線',
      lineNameZhHans: '首尔地铁2号线',
    );
    expect(widgetSelection.lineDisplayNameOf(ja), 'ソウル地下鉄2号線');
    expect(widgetSelection.lineDisplayNameOf(zh), '首尔地铁2号线');

    expect(journeyLineName('seoul-2', l10n: ja), 'ソウル地下鉄2号線');
    expect(journeyLineName('seoul-2', l10n: zh), '首尔地铁2号线');
    expect(journeyLineName('line-54a7b980b7c3', l10n: ja), '京春線');
    expect(journeyLineName('line-54a7b980b7c3', l10n: zh), '京春线');
    expect(journeyLineName('line-2', l10n: ko), '2호선');
    expect(journeyLineName('line-2', l10n: en), 'Line 2');
    expect(journeyLineName('line-private', l10n: ja), ja.journeyLineUnknown);
  });
}
