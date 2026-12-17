/// 역 상세 실시간 도착의 방면 제목에 쓰는 같은 노선의 이전·다음 역 이름.
///
/// 노선도 저장소처럼 역 메타데이터를 가진 쪽에서 채운다. 문맥을 얻지 못한
/// 노선은 도착 열차의 행선지나 `열차 도착`으로만 묶는다.
class StationDirectionContext {
  const StationDirectionContext({this.previousStation, this.nextStation});

  final String? previousStation;
  final String? nextStation;

  bool get isEmpty =>
      (previousStation?.trim().isEmpty ?? true) &&
      (nextStation?.trim().isEmpty ?? true);
}
