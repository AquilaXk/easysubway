import 'package:easysubway_mobile/features/stations/data/station_search_index.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  test('prefix lookup은 lower-bound부터 startsWith 후보만 모은다', () {
    final index = StationSearchIndex.build(const [
      StationSearchIndexStationRow(
        stationId: 'a',
        koreanTerms: ['가산', '가산역'],
        englishTerms: ['gasan'],
        subnameTerms: [],
        chosungTerms: ['ㄱㅅ'],
      ),
      StationSearchIndexStationRow(
        stationId: 'b',
        koreanTerms: ['상록수', '상록수역'],
        englishTerms: ['sangnoksu'],
        subnameTerms: [],
        chosungTerms: ['ㅅㄹㅅ'],
      ),
      StationSearchIndexStationRow(
        stationId: 'c',
        koreanTerms: ['산본', '산본역'],
        englishTerms: ['sanbon'],
        subnameTerms: [],
        chosungTerms: ['ㅅㅂ'],
      ),
    ]);

    expect(index.lookupNamePrefix('상'), {'b'});
    expect(index.lookupNamePrefix('sang'), {'b'});
    expect(index.lookupChosungPrefix('ㅅ'), {'b', 'c'});
    expect(index.lookupChosungPrefix('ㅅㅂ'), {'c'});
    expect(index.lookupNamePrefix('없는'), isEmpty);
  });

  test('일본어·중국어 이름 term도 prefix 조회에 포함한다', () {
    final index = StationSearchIndex.build(const [
      StationSearchIndexStationRow(
        stationId: 'seoul',
        koreanTerms: ['서울역'],
        englishTerms: ['seoulstation'],
        japaneseTerms: ['ソウル駅'],
        chineseTerms: ['首尔站', '首爾驛'],
        subnameTerms: [],
        chosungTerms: ['ㅅㅇ'],
      ),
    ]);

    expect(index.lookupNamePrefix('ソウル'), {'seoul'});
    expect(index.lookupNamePrefix('ソウル駅'), {'seoul'});
    expect(index.lookupNamePrefix('首尔'), {'seoul'});
    expect(index.lookupNamePrefix('首爾'), {'seoul'});
  });

  test('동일 역의 여러 term은 station id로 중복 제거된다', () {
    final index = StationSearchIndex.build(const [
      StationSearchIndexStationRow(
        stationId: 'gongneung',
        koreanTerms: ['공릉', '공릉역'],
        englishTerms: [],
        subnameTerms: ['서울과학기술대'],
        chosungTerms: ['ㄱㄹ', 'ㅅㅇㄱㅎㄱㅅㄷ'],
      ),
    ]);

    expect(index.lookupNamePrefix('공'), {'gongneung'});
    expect(index.lookupNamePrefix('서울'), {'gongneung'});
  });

  test('별칭(aliasTerms)도 prefix 조회에 포함한다', () {
    final index = StationSearchIndex.build(const [
      StationSearchIndexStationRow(
        stationId: 'station-yongin',
        koreanTerms: ['용인중앙시장', '용인중앙시장역'],
        englishTerms: [],
        subnameTerms: [],
        aliasTerms: ['운동장송담대', '운동장·송담대'],
        chosungTerms: ['ㅇㅇㅈㅇㅅㅈ', 'ㅇㄷㅈㅅㄷㄷ'],
      ),
    ]);

    expect(index.lookupNamePrefix('운동장'), {'station-yongin'});
    expect(index.lookupChosungPrefix('ㅇㄷㅈ'), {'station-yongin'});
  });

  test('computeSearchBloom64는 1글자 거짓 음성을 내지 않고 2-gram 두 해시가 독립적이다', () {
    int popcount64(int value) {
      var x = value;
      var count = 0;
      while (x != 0) {
        x &= x - 1;
        count++;
      }
      return count;
    }

    // 0·1글자 질의는 0을 반환해 2-gram 대상 마스크와 AND 비교 시 절대 기각되지 않는다.
    expect(computeSearchBloom64(''), 0);
    expect(computeSearchBloom64('남'), 0);
    expect(computeSearchBloom64('g'), 0);

    final gangnam = computeSearchBloom64('강남');
    expect(gangnam, isNot(0));
    expect(
      popcount64(gangnam),
      2,
      reason: '단일 2-gram "강남"은 서로 다른 두 비트를 세팅해야 한다',
    );
    expect(gangnam & computeSearchBloom64('남'), computeSearchBloom64('남'));

    // 모든 부분 문자열(1글자 포함)은 원본 Bloom64의 부분집합이어야 한다(거짓 음성 0%).
    const samples = ['강남구청', '상록수역', '서울과학기술대', 'sangnoksu', '동대문역사문화공원'];
    for (final sample in samples) {
      final targetMask = computeSearchBloom64(sample);
      for (var start = 0; start < sample.length; start++) {
        for (var end = start + 1; end <= sample.length; end++) {
          final sub = sample.substring(start, end);
          final qMask = computeSearchBloom64(sub);
          expect(
            targetMask & qMask,
            qMask,
            reason: '"$sub" in "$sample" must never false-negative',
          );
        }
      }
    }

    // 2-gram 해시 붕괴율(h1 == h2)이 과거 25%가 아니라 이론치(~1/64) 수준임을 검증한다.
    const alphabet =
        '가강고구국기남대도동력록마명문방부북산상서선성수신아안양역영오옥왕용우원유은의이인일잠장정종주중지창천청초추충태판평포하학한합해행혜호홍화효흥';
    var totalBigrams = 0;
    var singleBitCollisions = 0;
    for (var i = 0; i < alphabet.length; i++) {
      for (var j = 0; j < alphabet.length; j++) {
        final pair = '${alphabet[i]}${alphabet[j]}';
        totalBigrams++;
        if (popcount64(computeSearchBloom64(pair)) == 1) {
          singleBitCollisions++;
        }
      }
    }
    expect(
      singleBitCollisions / totalBigrams,
      lessThan(0.05),
      reason: 'h1·h2 독립 해시는 1-bit 붕괴율이 5% 미만이어야 한다',
    );
  });

  test('computeSearchUnigramBloom64는 1글자 포함 모든 부분문자열에서 거짓 음성 0%다', () {
    expect(computeSearchUnigramBloom64(''), 0);
    const samples = ['강남구청', '상록수역', '서울과학기술대', 'sangnoksu', 'ソウル駅', '首尔站'];
    for (final sample in samples) {
      final targetMask = computeSearchUnigramBloom64(sample);
      expect(targetMask, isNot(0));
      for (var i = 0; i < sample.length; i++) {
        final singleChar = sample.substring(i, i + 1);
        final qMask = computeSearchUnigramBloom64(singleChar);
        expect(
          targetMask & qMask,
          qMask,
          reason: '1-char "$singleChar" in "$sample" must never false-negative',
        );
      }
      for (var start = 0; start < sample.length; start++) {
        for (var end = start + 1; end <= sample.length; end++) {
          final sub = sample.substring(start, end);
          final qMask = computeSearchUnigramBloom64(sub);
          expect(
            targetMask & qMask,
            qMask,
            reason: '"$sub" in "$sample" must never false-negative',
          );
        }
      }
    }
    // 1글자 질의 '강'은 '상록수'에서 기각되어야 한다(단일 문자 판별력 확인).
    final sangnoksu = computeSearchUnigramBloom64('상록수');
    final gang = computeSearchUnigramBloom64('강');
    expect(sangnoksu & gang, isNot(gang));
  });
}
