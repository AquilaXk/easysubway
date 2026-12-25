/// 역 상세 방향 바와 실시간 도착 방면 제목에 쓰는 같은 노선의 이전·다음 역.
///
/// 노선도 저장소처럼 역 메타데이터를 가진 쪽에서 채운다. 문맥을 얻지 못한
/// 노선은 도착 열차의 행선지나 `열차 도착`으로만 묶는다. 역 id가 있으면 방향 바
/// 이전·다음 역 버튼으로 인접 역 상세를 열 수 있다.
class StationDirectionContext {
  const StationDirectionContext({
    this.previousStation,
    this.previousStationEn = '',
    this.previousStationJa = '',
    this.previousStationZhHans = '',
    this.previousStationZhHant = '',
    this.nextStation,
    this.nextStationEn = '',
    this.nextStationJa = '',
    this.nextStationZhHans = '',
    this.nextStationZhHant = '',
    this.previousStationId,
    this.nextStationId,
  });

  final String? previousStation;
  final String previousStationEn;
  final String previousStationJa;
  final String previousStationZhHans;
  final String previousStationZhHant;
  final String? nextStation;
  final String nextStationEn;
  final String nextStationJa;
  final String nextStationZhHans;
  final String nextStationZhHant;
  final String? previousStationId;
  final String? nextStationId;

  bool get isEmpty =>
      (previousStation?.trim().isEmpty ?? true) &&
      (nextStation?.trim().isEmpty ?? true);

  StationDirectionContext reversed() {
    return StationDirectionContext(
      previousStation: nextStation,
      previousStationEn: nextStationEn,
      previousStationJa: nextStationJa,
      previousStationZhHans: nextStationZhHans,
      previousStationZhHant: nextStationZhHant,
      nextStation: previousStation,
      nextStationEn: previousStationEn,
      nextStationJa: previousStationJa,
      nextStationZhHans: previousStationZhHans,
      nextStationZhHant: previousStationZhHant,
      previousStationId: nextStationId,
      nextStationId: previousStationId,
    );
  }
}
