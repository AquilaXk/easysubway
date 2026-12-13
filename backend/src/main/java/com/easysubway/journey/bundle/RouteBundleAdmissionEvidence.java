package com.easysubway.journey.bundle;

import com.easysubway.common.domain.Sha256Hex;

/** Backend-local admission provenance, intentionally separate from the Data manifest identity. */
public record RouteBundleAdmissionEvidence(
	String manifestSha256,
	String finalEvidenceReference,
	String promotionEvidenceReference,
	String immutablePublicationReceiptIdentity,
	String activationRequestIdentity) {


	public RouteBundleAdmissionEvidence {
		if (!Sha256Hex.isLowercaseHex64(manifestSha256)) {
			throw new IllegalArgumentException("manifestSha256 must be a lowercase SHA-256 digest");
		}
		requireRawReference(finalEvidenceReference, "finalEvidenceReference");
		requireRawReference(promotionEvidenceReference, "promotionEvidenceReference");
		requireRawReference(immutablePublicationReceiptIdentity, "immutablePublicationReceiptIdentity");
		requireRawReference(activationRequestIdentity, "activationRequestIdentity");
	}

	private static void requireRawReference(String value, String field) {
		if (value == null || value.isEmpty() || !value.equals(value.strip())) {
			throw new IllegalArgumentException(field + " must be non-empty raw text without trim changes");
		}
	}
}
