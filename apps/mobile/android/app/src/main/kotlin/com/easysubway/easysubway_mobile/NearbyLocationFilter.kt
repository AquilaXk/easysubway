package com.easysubway.easysubway_mobile

internal data class CachedLocationCandidate(
    val measuredAtMillis: Long,
    val isMocked: Boolean,
    val hasAccuracy: Boolean,
    val accuracyMeters: Float,
)

internal object NearbyLocationFilter {
    /** Product policy: cached fix older than 5 minutes is treated as stale. */
    const val MAX_AGE_MILLIS = 5 * 60 * 1000L

    /** Product policy: cached fix coarser than 500 m is rejected for nearby station lookup. */
    const val MAX_ACCURACY_METERS = 500f

    fun canUseCachedForNearbySearch(
        candidate: CachedLocationCandidate,
        nowMillis: Long,
    ): Boolean {
        val ageMillis = nowMillis - candidate.measuredAtMillis
        return ageMillis in 0..MAX_AGE_MILLIS &&
            !candidate.isMocked &&
            candidate.hasAccuracy &&
            candidate.accuracyMeters <= MAX_ACCURACY_METERS
    }

    fun selectUsableProviders(
        enabledProviders: List<String>,
        hasFinePermission: Boolean,
        gpsProvider: String = "gps",
        networkProvider: String = "network",
        passiveProvider: String = "passive",
    ): List<String> {
        val preferredProviders = if (hasFinePermission) {
            listOf(gpsProvider, networkProvider, passiveProvider)
        } else {
            listOf(networkProvider, passiveProvider)
        }
        return preferredProviders.filter { provider -> enabledProviders.contains(provider) }
    }

    fun selectMostRecentCachedIndex(
        candidates: List<CachedLocationCandidate>,
        nowMillis: Long,
    ): Int? {
        var bestIndex: Int? = null
        var bestTimestamp = Long.MIN_VALUE
        for (index in candidates.indices) {
            val candidate = candidates[index]
            if (!canUseCachedForNearbySearch(candidate, nowMillis)) {
                continue
            }
            if (bestIndex == null || candidate.measuredAtMillis > bestTimestamp) {
                bestIndex = index
                bestTimestamp = candidate.measuredAtMillis
            }
        }
        return bestIndex
    }
}
