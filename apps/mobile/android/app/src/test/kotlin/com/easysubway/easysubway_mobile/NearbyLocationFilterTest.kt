package com.easysubway.easysubway_mobile

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class NearbyLocationFilterTest {
    private val nowMillis = 1_700_000_000_000L

    @Test
    fun acceptsFreshNonMockAccurateCachedFix() {
        val fresh = CachedLocationCandidate(
            measuredAtMillis = nowMillis - 60_000L,
            isMocked = false,
            hasAccuracy = true,
            accuracyMeters = 45f,
        )
        val exactBoundary = CachedLocationCandidate(
            measuredAtMillis = nowMillis - NearbyLocationFilter.MAX_AGE_MILLIS,
            isMocked = false,
            hasAccuracy = true,
            accuracyMeters = NearbyLocationFilter.MAX_ACCURACY_METERS,
        )
        assertTrue(NearbyLocationFilter.canUseCachedForNearbySearch(fresh, nowMillis))
        assertTrue(NearbyLocationFilter.canUseCachedForNearbySearch(exactBoundary, nowMillis))
    }

    @Test
    fun rejectsStaleFutureMockOrInaccurateFixes() {
        val stale = CachedLocationCandidate(
            measuredAtMillis = nowMillis - NearbyLocationFilter.MAX_AGE_MILLIS - 1L,
            isMocked = false,
            hasAccuracy = true,
            accuracyMeters = 20f,
        )
        val future = CachedLocationCandidate(
            measuredAtMillis = nowMillis + 1_000L,
            isMocked = false,
            hasAccuracy = true,
            accuracyMeters = 20f,
        )
        val mocked = CachedLocationCandidate(
            measuredAtMillis = nowMillis - 1_000L,
            isMocked = true,
            hasAccuracy = true,
            accuracyMeters = 10f,
        )
        val missingAccuracy = CachedLocationCandidate(
            measuredAtMillis = nowMillis - 1_000L,
            isMocked = false,
            hasAccuracy = false,
            accuracyMeters = 0f,
        )
        val coarse = CachedLocationCandidate(
            measuredAtMillis = nowMillis - 1_000L,
            isMocked = false,
            hasAccuracy = true,
            accuracyMeters = NearbyLocationFilter.MAX_ACCURACY_METERS + 1f,
        )
        assertFalse(NearbyLocationFilter.canUseCachedForNearbySearch(stale, nowMillis))
        assertFalse(NearbyLocationFilter.canUseCachedForNearbySearch(future, nowMillis))
        assertFalse(NearbyLocationFilter.canUseCachedForNearbySearch(mocked, nowMillis))
        assertFalse(NearbyLocationFilter.canUseCachedForNearbySearch(missingAccuracy, nowMillis))
        assertFalse(NearbyLocationFilter.canUseCachedForNearbySearch(coarse, nowMillis))
    }

    @Test
    fun selectsUsableProvidersRespectingPermissionPrecisionAndOrder() {
        assertEquals(
            listOf("gps", "network", "passive"),
            NearbyLocationFilter.selectUsableProviders(
                enabledProviders = listOf("passive", "gps", "network", "fused"),
                hasFinePermission = true,
            ),
        )
        assertEquals(
            listOf("network", "passive"),
            NearbyLocationFilter.selectUsableProviders(
                enabledProviders = listOf("gps", "network", "passive"),
                hasFinePermission = false,
            ),
        )
        assertEquals(
            emptyList<String>(),
            NearbyLocationFilter.selectUsableProviders(
                enabledProviders = listOf("gps"),
                hasFinePermission = false,
            ),
        )
    }

    @Test
    fun selectsMostRecentUsableCandidateIndex() {
        val candidates = listOf(
            CachedLocationCandidate(nowMillis - 120_000L, false, true, 30f),
            CachedLocationCandidate(nowMillis - 10_000L, true, true, 5f), // mocked
            CachedLocationCandidate(nowMillis - 30_000L, false, true, 80f),
        )
        assertEquals(2, NearbyLocationFilter.selectMostRecentCachedIndex(candidates, nowMillis))
        assertNull(
            NearbyLocationFilter.selectMostRecentCachedIndex(
                listOf(CachedLocationCandidate(nowMillis - 999_999L, false, true, 10f)),
                nowMillis,
            ),
        )
    }
}
