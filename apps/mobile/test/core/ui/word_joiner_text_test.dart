import 'package:easysubway_mobile/core/ui/word_joiner_text.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  test('어절 안 글자 사이에만 WORD JOINER를 넣어 어절 중간 줄바꿈을 막는다', () {
    expect(keepWordsWhole('고장 운행 2호기'), '고\u2060장 운\u2060행 2\u2060호\u2060기');
    expect(
      keepWordsWhole('(최대 1000자)'),
      '(\u2060최\u2060대 1\u20600\u20600\u20600\u2060자\u2060)',
    );
    expect(keepWordsWhole('한 글자 A B'), '한 글\u2060자 A B');
  });

  test('이미 조합 문자가 있는 어절과 줄바꿈은 그대로 둔다', () {
    expect(keepWordsWhole('고\u2060장\n운행'), '고\u2060장\n운\u2060행');
  });
}
