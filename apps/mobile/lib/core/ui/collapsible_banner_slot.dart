/// 하단 배너 슬롯이 렌더 자체를 접어 안전영역을 예약하지 않아도 되는지 알려 주는 계약.
/// 기능 경계를 넘지 않도록 광고 기능은 이 중립 인터페이스를 구현하고, 지도 화면은 이 계약만 본다.
abstract interface class CollapsibleBannerSlot {
  bool get collapses;
}
