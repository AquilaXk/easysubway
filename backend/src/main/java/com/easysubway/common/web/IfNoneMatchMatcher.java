package com.easysubway.common.web;

/**
 * RFC 9110 Section 13.1.2 {@code If-None-Match} matcher using weak entity-tag comparison
 * (RFC 9110 Section 8.8.3.2).
 */
public final class IfNoneMatchMatcher {

	private IfNoneMatchMatcher() {
	}

	public static boolean matches(String[] headerValues, String currentEtag) {
		if (headerValues == null || headerValues.length == 0) {
			return false;
		}
		String currentOpaqueTag = extractOpaqueTag(currentEtag);
		if (currentOpaqueTag == null) {
			return false;
		}
		for (String headerValue : headerValues) {
			if (headerValue != null && matchesHeaderValue(headerValue, currentOpaqueTag)) {
				return true;
			}
		}
		return false;
	}

	private static boolean matchesHeaderValue(String headerValue, String currentOpaqueTag) {
		int length = headerValue.length();
		int tokenStart = 0;
		boolean inQuotes = false;
		for (int i = 0; i <= length; i++) {
			char ch = i < length ? headerValue.charAt(i) : ',';
			if (ch == '"') {
				inQuotes = !inQuotes;
			} else if (ch == ',' && !inQuotes) {
				if (matchesToken(headerValue, tokenStart, i, currentOpaqueTag)) {
					return true;
				}
				tokenStart = i + 1;
			}
		}
		return false;
	}

	private static boolean matchesToken(String source, int start, int end, String currentOpaqueTag) {
		int left = start;
		int right = end;
		while (left < right && isOws(source.charAt(left))) {
			left++;
		}
		while (right > left && isOws(source.charAt(right - 1))) {
			right--;
		}
		if (left == right) {
			return false;
		}
		if (right - left == 1 && source.charAt(left) == '*') {
			return true;
		}
		String candidateOpaqueTag = extractOpaqueTag(source.substring(left, right));
		return currentOpaqueTag.equals(candidateOpaqueTag);
	}

	private static String extractOpaqueTag(String rawEtag) {
		if (rawEtag == null) {
			return null;
		}
		int start = 0;
		int end = rawEtag.length();
		while (start < end && isOws(rawEtag.charAt(start))) {
			start++;
		}
		while (end > start && isOws(rawEtag.charAt(end - 1))) {
			end--;
		}
		if (end - start >= 2 && rawEtag.charAt(start) == 'W' && rawEtag.charAt(start + 1) == '/') {
			start += 2;
		}
		if (end - start < 2 || rawEtag.charAt(start) != '"' || rawEtag.charAt(end - 1) != '"') {
			return null;
		}
		for (int i = start + 1; i < end - 1; i++) {
			char ch = rawEtag.charAt(i);
			if (ch == '"' || ch < 0x21 || ch == 0x7F) {
				return null;
			}
		}
		return rawEtag.substring(start, end);
	}

	private static boolean isOws(char ch) {
		return ch == ' ' || ch == '\t';
	}
}
