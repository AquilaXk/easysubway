import 'package:easysubway_mobile/features/train_search/domain/train_duration_formatter.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  group('TrainDurationFormatter', () {
    test('1시간 미만은 소요시간 N분으로 표기한다', () {
      expect(TrainDurationFormatter.formatLabel(1), '소요시간 1분');
      expect(TrainDurationFormatter.formatLabel(45), '소요시간 45분');
      expect(TrainDurationFormatter.formatLabel(59), '소요시간 59분');
      expect(TrainDurationFormatter.formatBody(45), '45분');
      expect(TrainDurationFormatter.formatSemantics(59), '59분 소요');
    });

    test('정각은 소요시간 N시간으로 표기하고 0분을 붙이지 않는다', () {
      expect(TrainDurationFormatter.formatLabel(60), '소요시간 1시간');
      expect(TrainDurationFormatter.formatLabel(120), '소요시간 2시간');
      expect(TrainDurationFormatter.formatLabel(180), '소요시간 3시간');
      expect(TrainDurationFormatter.formatBody(120), '2시간');
      expect(TrainDurationFormatter.formatSemantics(120), '2시간 소요');
    });

    test('시와 분이 모두 있으면 시:분 콜론 없이 소요시간 H시간 M분으로 표기한다', () {
      expect(TrainDurationFormatter.formatLabel(61), '소요시간 1시간 1분');
      expect(TrainDurationFormatter.formatLabel(121), '소요시간 2시간 1분');
      expect(TrainDurationFormatter.formatLabel(130), '소요시간 2시간 10분');
      expect(TrainDurationFormatter.formatBody(130), '2시간 10분');
      expect(TrainDurationFormatter.formatSemantics(130), '2시간 10분 소요');

      for (final minutes in const [1, 45, 59, 60, 61, 120, 121, 130]) {
        expect(
          TrainDurationFormatter.formatLabel(minutes),
          isNot(contains(':')),
          reason: '$minutes분 표기에 시:분 콜론 형식이 섞이면 안 된다.',
        );
      }
    });

    test('0분·음수·결측(null)은 추정 표기하지 않고 null로 fail-closed 처리한다', () {
      for (final invalid in const <int?>[null, 0, -1, -60]) {
        expect(TrainDurationFormatter.formatBody(invalid), isNull);
        expect(TrainDurationFormatter.formatLabel(invalid), isNull);
        expect(TrainDurationFormatter.formatSemantics(invalid), isNull);
      }
    });
  });
}
