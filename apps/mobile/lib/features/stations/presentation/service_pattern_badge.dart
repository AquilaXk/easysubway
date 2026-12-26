import 'package:flutter/material.dart';

import '../../../accessible_design.dart';
import '../../../design_tokens.dart';
import '../../../core/l10n/l10n.dart';
import '../domain/station_models.dart';

/// 운행 정보 배지.
///
/// 일반/급행/ITX-청춘은 선택 컨트롤이 아니라 실제 운행 정보다.
/// - `serviceClass=ITX_CHEONGCHUN` 출발 행에는 현지화된 ITX-청춘 배지를 노출한다.
/// - `serviceClass=SUBWAY`이고 `servicePattern=EXPRESS`인 출발 행에는 `급행` 배지를
///   노출한다.
/// - 일반 전동차(`SUBWAY/LOCAL`)에는 아무 배지도 붙이지 않는다.
///
/// 시간표 화면과 노선도 하단 패널이 같은 배지를 공유해 표시 규칙을 일치시킨다.
///
/// 시각 원칙: 무채색 중립 아웃라인 pill(각진 radius 8, 그림자 0). 눌러도 상태가
/// 바뀌지 않으며 toggle/chip/filter semantics를 갖지 않는다. 배지는 장식이므로
/// semantics에서 제외하고, TalkBack용 라벨은 행/leg semanticLabel이 한 번만 제공한다.
class ServicePatternBadge extends StatelessWidget {
  const ServicePatternBadge({required this.departure, super.key})
    : _forcedExpress = false,
      _forcedItx = false;

  /// 시간표 출발 행이 아닌 곳(노선도 하단 패널 등)에서 급행 배지를 재사용하기 위한
  /// 생성자. 호출부가 `serviceClass=SUBWAY && servicePattern=EXPRESS`를 이미 판정한
  /// 뒤 항상 배지를 그린다. 시각·semantics 규칙은 시간표 배지와 동일하다.
  const ServicePatternBadge.express({super.key})
    : departure = null,
      _forcedExpress = true,
      _forcedItx = false;

  /// 시간표 출발 행 등에서 ITX-청춘 좌석 지정 서비스를 같은 중립 pill로 식별 표시하는
  /// 생성자. 호출부가 `serviceClass=ITX_CHEONGCHUN`을 이미 판정한 뒤 항상 배지를
  /// 그린다. 일반 전동차와 화면상 구분되지 않으면 오인 위험이 있어 별도 표시한다.
  const ServicePatternBadge.itxCheongchun({super.key})
    : departure = null,
      _forcedExpress = false,
      _forcedItx = true;

  static const Key _expressBadgeKey = Key('servicePatternExpressBadge');
  static const Key _itxCheongchunBadgeKey = Key(
    'servicePatternItxCheongchunBadge',
  );

  final StationTimetableDeparture? departure;
  final bool _forcedExpress;
  final bool _forcedItx;

  @override
  Widget build(BuildContext context) {
    final isItx = _forcedItx || (departure?.isItxCheongchun ?? false);
    final isExpress =
        !isItx && (_forcedExpress || (departure?.isExpress ?? false));
    if (!isItx && !isExpress) {
      return const SizedBox.shrink();
    }
    final label = isItx
        ? context.l10n.serviceClassItxCheongchun
        : context.l10n.stationTimetableFilterExpress;
    final badgeKey = isItx ? _itxCheongchunBadgeKey : _expressBadgeKey;
    return ExcludeSemantics(
      child: Container(
        key: badgeKey,
        decoration: BoxDecoration(
          color: EasySubwayPalette.of(context).surface,
          borderRadius: BorderRadius.circular(EasySubwayRadius.control),
          border: Border.all(color: EasySubwayPalette.of(context).line),
        ),
        padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 2),
        child: Text(
          label,
          style: Theme.of(context).textTheme.labelLarge?.copyWith(
            fontWeight: EasySubwayFontWeight.emphasis,
            color: EasySubwayPalette.of(context).secondaryText,
            height: 1.2,
          ),
        ),
      ),
    );
  }
}
