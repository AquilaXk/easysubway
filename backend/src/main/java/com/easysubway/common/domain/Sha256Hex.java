package com.easysubway.common.domain;

import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.HexFormat;
import java.util.Objects;

/**
 * 제로-정규식 고정 길이 16진 해시 문자열 검증 유틸리티.
 *
 * <p>SHA-256(64자), {@code sha256:} 접두 다이제스트(71자), Git SHA-1(40자)을
 * {@code java.util.regex.Matcher} 할당 없이 비트·범위 연산만으로 검증한다.
 */
public final class Sha256Hex {

	private static final int SHA256_HEX_LENGTH = 64;
	private static final int GIT_SHA_HEX_LENGTH = 40;
	private static final String SHA256_PREFIX = "sha256:";
	private static final int PREFIXED_SHA256_LENGTH = SHA256_PREFIX.length() + SHA256_HEX_LENGTH;

	private Sha256Hex() {
	}

	/** 소문자 64자리 SHA-256 16진수({@code [0-9a-f]{64}}) 여부를 판별한다. */
	public static boolean isLowercaseHex64(String value) {
		return value != null && value.length() == SHA256_HEX_LENGTH && isLowercaseHexRange(value, 0, SHA256_HEX_LENGTH);
	}

	/** 대소문자 무관 64자리 SHA-256 16진수({@code [0-9a-fA-F]{64}}) 여부를 판별한다. */
	public static boolean isHex64(String value) {
		return value != null && value.length() == SHA256_HEX_LENGTH && isHexRange(value, 0, SHA256_HEX_LENGTH);
	}

	/** {@code sha256:[0-9a-f]{64}} 형식의 다이제스트 여부를 판별한다. */
	public static boolean isPrefixedLowercaseSha256(String value) {
		return value != null
			&& value.length() == PREFIXED_SHA256_LENGTH
			&& value.startsWith(SHA256_PREFIX)
			&& isLowercaseHexRange(value, SHA256_PREFIX.length(), PREFIXED_SHA256_LENGTH);
	}

	/** 소문자 40자리 Git 커밋 SHA({@code [0-9a-f]{40}}) 여부를 판별한다. */
	public static boolean isLowercaseHex40(String value) {
		return value != null && value.length() == GIT_SHA_HEX_LENGTH && isLowercaseHexRange(value, 0, GIT_SHA_HEX_LENGTH);
	}

	/** 바이트 배열의 소문자 64자리 SHA-256 16진 다이제스트를 계산한다. */
	public static String digestHex(byte[] bytes) {
		Objects.requireNonNull(bytes, "bytes");
		try {
			return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(bytes));
		} catch (NoSuchAlgorithmException exception) {
			throw new IllegalStateException("SHA-256 is unavailable", exception);
		}
	}

	private static boolean isLowercaseHexRange(String value, int startInclusive, int endExclusive) {
		for (int i = startInclusive; i < endExclusive; i++) {
			char c = value.charAt(i);
			if ((char) (c - '0') > 9 && (char) (c - 'a') > 5) {
				return false;
			}
		}
		return true;
	}

	private static boolean isHexRange(String value, int startInclusive, int endExclusive) {
		for (int i = startInclusive; i < endExclusive; i++) {
			char c = value.charAt(i);
			if ((char) (c - '0') > 9 && (char) ((c | 0x20) - 'a') > 5) {
				return false;
			}
		}
		return true;
	}
}
