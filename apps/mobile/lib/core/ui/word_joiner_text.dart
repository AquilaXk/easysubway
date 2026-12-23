/// 줄바꿈이 어절 사이 공백에서만 일어나도록 단어 안 글자 사이에 WORD JOINER를
/// 둔다. 큰 글자에서 `고장`·`운행`·`2호기`·`최대`처럼 한 어절이 중간에서
/// 끊기는 것을 막는다.
String keepWordsWhole(String text) {
  return text
      .split('\n')
      .map(
        (line) => line
            .split(' ')
            .map(
              (word) => word.length <= 1 || word.contains('\u2060')
                  ? word
                  : word.split('').join('\u2060'),
            )
            .join(' '),
      )
      .join('\n');
}
