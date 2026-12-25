// 로케일 무관 코드포인트(UTF-16 code unit) 비교자.
//
// `String.prototype.localeCompare`를 로케일 인자 없이 호출하면 콜레이션이 실행 환경의
// ICU 기본 로케일에 의존한다(#2390). 그 결과 정렬 순서가 빌드 머신마다 달라져
// canonicalScopeHash나 datapack/evidence 산출물의 바이트·sha가 비결정적으로 갈릴 수 있다.
// tools/ 전반의 정렬 비교는 로케일에 의존하면 안 되므로, 로케일 무관·결정적인 이 헬퍼로
// 통일한다. 사용자 표시용 한국어 콜레이션이 실제로 필요한 곳에서만 명시 로케일
// (`localeCompare(other, "ko")` 등)을 쓴다.
export function codepointCompare(left, right) {
  return left < right ? -1 : left > right ? 1 : 0;
}

// UTF-8 바이트 순서 비교자.
// Buffer.compare(Buffer.from(left), Buffer.from(right))와 모든 JS 문자열에서 수학적으로 동치다.
// U+0000..U+D7FF(ASCII·한글·CJK 등)에서는 UTF-16 code unit 순서가 UTF-8 바이트 순서와
// 단조 일치하므로 Buffer 할당 없이 비교하고, 서로게이트·PUA(>= 0xD800)에서만 Buffer.compare로 폴백한다.
export function utf8ByteCompare(left, right) {
  if (left === right) return 0;
  const minLength = Math.min(left.length, right.length);
  for (let i = 0; i < minLength; i += 1) {
    const leftCode = left.charCodeAt(i);
    const rightCode = right.charCodeAt(i);
    if (leftCode !== rightCode) {
      if (leftCode < 0xd800 && rightCode < 0xd800) {
        return leftCode < rightCode ? -1 : 1;
      }
      return Buffer.compare(Buffer.from(left), Buffer.from(right));
    }
  }
  return left.length < right.length ? -1 : 1;
}
