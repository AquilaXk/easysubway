package com.easysubway.common.web;

import static org.assertj.core.api.Assertions.assertThat;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

@DisplayName("RFC 9110 If-None-Match ETag 매처")
class IfNoneMatchMatcherTest {

	@Test
	@DisplayName("정확한 strong ETag, weak ETag(W/), 콤마 다중 목록, 다중 헤더, 와일드카드(*)를 매칭한다")
	void matchesValidRfc9110IfNoneMatchHeaders() {
		String strong = "\"abc123\"";
		String weak = "W/\"abc123\"";

		assertThat(IfNoneMatchMatcher.matches(new String[] {"\"abc123\""}, strong)).isTrue();
		assertThat(IfNoneMatchMatcher.matches(new String[] {"W/\"abc123\""}, strong)).isTrue();
		assertThat(IfNoneMatchMatcher.matches(new String[] {"\"abc123\""}, weak)).isTrue();
		assertThat(IfNoneMatchMatcher.matches(new String[] {"W/\"abc123\""}, weak)).isTrue();
		assertThat(IfNoneMatchMatcher.matches(new String[] {"\"other\", W/\"abc123\", \"third\""}, strong)).isTrue();
		assertThat(IfNoneMatchMatcher.matches(new String[] {"\"a,b\", \"abc123\""}, strong)).isTrue();
		assertThat(IfNoneMatchMatcher.matches(new String[] {"\"a,b\""}, "\"a,b\"")).isTrue();
		assertThat(IfNoneMatchMatcher.matches(new String[] {"\"other\"", "W/\"abc123\""}, strong)).isTrue();
		assertThat(IfNoneMatchMatcher.matches(new String[] {"*"}, strong)).isTrue();
		assertThat(IfNoneMatchMatcher.matches(new String[] {"  *  "}, strong)).isTrue();
		assertThat(IfNoneMatchMatcher.matches(new String[] {"\t\"abc123\"\t"}, strong)).isTrue();
	}

	@Test
	@DisplayName("불일치·소문자 w/·비인용·빈 헤더·제어문자 포함 ETag는 거부한다")
	void rejectsNonMatchingAndMalformedHeaders() {
		String strong = "\"abc123\"";

		assertThat(IfNoneMatchMatcher.matches(null, strong)).isFalse();
		assertThat(IfNoneMatchMatcher.matches(new String[0], strong)).isFalse();
		assertThat(IfNoneMatchMatcher.matches(new String[] {null}, strong)).isFalse();
		assertThat(IfNoneMatchMatcher.matches(new String[] {""}, strong)).isFalse();
		assertThat(IfNoneMatchMatcher.matches(new String[] {"\"other\""}, strong)).isFalse();
		assertThat(IfNoneMatchMatcher.matches(new String[] {"w/\"abc123\""}, strong)).isFalse();
		assertThat(IfNoneMatchMatcher.matches(new String[] {"W/ \"abc123\""}, strong)).isFalse();
		assertThat(IfNoneMatchMatcher.matches(new String[] {"abc123"}, strong)).isFalse();
		assertThat(IfNoneMatchMatcher.matches(new String[] {"\"abc\"123\""}, strong)).isFalse();
		assertThat(IfNoneMatchMatcher.matches(new String[] {"\"abc 123\""}, "\"abc 123\"")).isFalse();
		assertThat(IfNoneMatchMatcher.matches(new String[] {"\"abc123\""}, null)).isFalse();
		assertThat(IfNoneMatchMatcher.matches(new String[] {"\"abc123\""}, "unquoted")).isFalse();
	}
}
