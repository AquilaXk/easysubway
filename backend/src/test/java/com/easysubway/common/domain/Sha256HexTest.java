package com.easysubway.common.domain;

import static org.assertj.core.api.Assertions.assertThat;

import org.junit.jupiter.api.Test;

class Sha256HexTest {

	private static final String LOWER_64 = "0123456789abcdef".repeat(4);
	private static final String MIXED_64 = "0123456789abcdefABCDEF0123456789abcdefABCDEF0123456789abcdef0123";
	private static final String LOWER_40 = "0123456789abcdef".repeat(2) + "01234567";

	@Test
	void lowercaseHex64AcceptsOnlyExactLowercase64Hex() {
		assertThat(Sha256Hex.isLowercaseHex64(LOWER_64)).isTrue();
		assertThat(Sha256Hex.isLowercaseHex64(null)).isFalse();
		assertThat(Sha256Hex.isLowercaseHex64("")).isFalse();
		assertThat(Sha256Hex.isLowercaseHex64(LOWER_64.substring(0, 63))).isFalse();
		assertThat(Sha256Hex.isLowercaseHex64(LOWER_64 + "0")).isFalse();
		assertThat(Sha256Hex.isLowercaseHex64(MIXED_64)).isFalse();
		assertThat(Sha256Hex.isLowercaseHex64("g" + LOWER_64.substring(1))).isFalse();
		assertThat(Sha256Hex.isLowercaseHex64("/" + LOWER_64.substring(1))).isFalse();
		assertThat(Sha256Hex.isLowercaseHex64(":" + LOWER_64.substring(1))).isFalse();
		assertThat(Sha256Hex.isLowercaseHex64("`" + LOWER_64.substring(1))).isFalse();
		assertThat(Sha256Hex.isLowercaseHex64("\u0161" + LOWER_64.substring(1))).isFalse();
	}

	@Test
	void hex64AcceptsLowercaseAndUppercaseOnly() {
		assertThat(Sha256Hex.isHex64(LOWER_64)).isTrue();
		assertThat(Sha256Hex.isHex64(MIXED_64)).isTrue();
		assertThat(Sha256Hex.isHex64("ABCDEF0123456789".repeat(4))).isTrue();
		assertThat(Sha256Hex.isHex64(null)).isFalse();
		assertThat(Sha256Hex.isHex64(MIXED_64.substring(0, 63))).isFalse();
		assertThat(Sha256Hex.isHex64(MIXED_64 + "A")).isFalse();
		assertThat(Sha256Hex.isHex64("@" + LOWER_64.substring(1))).isFalse();
		assertThat(Sha256Hex.isHex64("G" + LOWER_64.substring(1))).isFalse();
		assertThat(Sha256Hex.isHex64("!" + LOWER_64.substring(1))).isFalse();
		assertThat(Sha256Hex.isHex64("\u0141" + LOWER_64.substring(1))).isFalse();
	}

	@Test
	void prefixedLowercaseSha256RequiresExactPrefixAnd64LowercaseHex() {
		assertThat(Sha256Hex.isPrefixedLowercaseSha256("sha256:" + LOWER_64)).isTrue();
		assertThat(Sha256Hex.isPrefixedLowercaseSha256(null)).isFalse();
		assertThat(Sha256Hex.isPrefixedLowercaseSha256(LOWER_64)).isFalse();
		assertThat(Sha256Hex.isPrefixedLowercaseSha256("SHA256:" + LOWER_64)).isFalse();
		assertThat(Sha256Hex.isPrefixedLowercaseSha256("sha256:" + MIXED_64)).isFalse();
		assertThat(Sha256Hex.isPrefixedLowercaseSha256("sha256:" + LOWER_64.substring(0, 63))).isFalse();
		assertThat(Sha256Hex.isPrefixedLowercaseSha256("sha256:" + LOWER_64 + "0")).isFalse();
	}

	@Test
	void lowercaseHex40AcceptsOnlyExact40LowercaseHex() {
		assertThat(Sha256Hex.isLowercaseHex40(LOWER_40)).isTrue();
		assertThat(Sha256Hex.isLowercaseHex40(null)).isFalse();
		assertThat(Sha256Hex.isLowercaseHex40(LOWER_40.substring(0, 39))).isFalse();
		assertThat(Sha256Hex.isLowercaseHex40(LOWER_40 + "0")).isFalse();
		assertThat(Sha256Hex.isLowercaseHex40("A" + LOWER_40.substring(1))).isFalse();
	}

	@Test
	void bitChecksMatchAsciiHexExhaustivelyAcrossAllChars() {
		String prefix = "0".repeat(63);
		for (int code = 0; code <= 0xFFFF; code++) {
			char c = (char) code;
			boolean expectedLower = (c >= '0' && c <= '9') || (c >= 'a' && c <= 'f');
			boolean expectedAny = expectedLower || (c >= 'A' && c <= 'F');
			String candidate = prefix + c;
			assertThat(Sha256Hex.isLowercaseHex64(candidate)).isEqualTo(expectedLower);
			assertThat(Sha256Hex.isHex64(candidate)).isEqualTo(expectedAny);
		}
	}
}
