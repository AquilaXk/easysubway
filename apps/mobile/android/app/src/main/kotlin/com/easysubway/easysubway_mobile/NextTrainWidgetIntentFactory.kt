package com.easysubway.easysubway_mobile

import java.time.Duration
import java.time.Instant
import java.time.LocalDateTime
import java.time.OffsetDateTime
import java.time.ZoneId
import java.time.format.DateTimeFormatter

internal data class NextTrainWidgetRenderState(
    val configured: Boolean,
    val stationId: String,
    val lineId: String,
    val stationName: String,
    val lineName: String,
    val direction1: String,
    val departure1: String,
    val direction2: String,
    val departure2: String,
    val showDepartures: Boolean,
    val showDirection2: Boolean,
    val showRefreshButton: Boolean,
    val statusText: String,
)

internal object NextTrainWidgetIntentFactory {
    private val seoulZone: ZoneId = ZoneId.of("Asia/Seoul")
    private val clockFormatter: DateTimeFormatter = DateTimeFormatter.ofPattern("HH:mm")

    const val REFRESH_REQUEST_CODE_OFFSET = 100_000
    const val EXTRA_MANUAL_REFRESH =
        "com.easysubway.easysubway_mobile.EXTRA_MANUAL_REFRESH"
    const val MANUAL_REFRESH_UNIQUE_WORK_NAME = "next-train-widget-manual-refresh"
    const val PERIODIC_REFRESH_UNIQUE_WORK_NAME = "next-train-widget-refresh"
    const val REFRESH_DART_TASK_NAME = "nextTrainWidgetRefresh"

    const val STATUS_AVAILABLE = "available"
    const val STATUS_UNAVAILABLE = "timetableUnavailable"

    // 실측·제약 기반(주기 WorkManager 갱신 30분의 2배): OS Doze 지연 1회까지 허용하되
    // 60분 초과 스냅샷은 만료로 판정해 지난 출발 시각을 현재 열차처럼 노출하지 않는다.
    const val SNAPSHOT_MAX_AGE_MINUTES = 60L

    // 임의(휴리스틱) 값: 기기 시계 오차(NTP 동기화 직전 등) 5분 이내는 허용하고 그 이상 미래 시각은 거부한다.
    const val MAX_FUTURE_SKEW_MINUTES = 5L

    fun readSafeString(read: () -> String?): String? =
        try {
            read()
        } catch (_: ClassCastException) {
            null
        }

    fun isSnapshotExpired(
        updatedAtIso: String?,
        now: Instant,
        localZone: ZoneId = ZoneId.systemDefault(),
    ): Boolean {
        val updatedAt = parseUpdatedInstant(updatedAtIso, localZone) ?: return true
        val age = Duration.between(updatedAt, now)
        if (age.isNegative && age.abs() > Duration.ofMinutes(MAX_FUTURE_SKEW_MINUTES)) {
            return true
        }
        return age > Duration.ofMinutes(SNAPSHOT_MAX_AGE_MINUTES)
    }

    fun resolveRenderState(
        stationId: String?,
        lineId: String?,
        stationName: String?,
        lineName: String?,
        direction1: String?,
        departure1: String?,
        direction2: String?,
        departure2: String?,
        status: String?,
        statusLabel: String?,
        updatedAtIso: String?,
        selectStationFallback: String,
        unavailableStatusFallback: String,
        now: Instant = Instant.now(),
        localZone: ZoneId = ZoneId.systemDefault(),
    ): NextTrainWidgetRenderState {
        val safeStationId = stationId?.trim().orEmpty()
        val safeLineId = lineId?.trim().orEmpty()
        val configured = DeepLinkValidator.isValidIdentifier(safeStationId) &&
            DeepLinkValidator.isValidIdentifier(safeLineId)

        if (!configured) {
            return NextTrainWidgetRenderState(
                configured = false,
                stationId = "",
                lineId = "",
                stationName = selectStationFallback,
                lineName = "",
                direction1 = "",
                departure1 = "",
                direction2 = "",
                departure2 = "",
                showDepartures = false,
                showDirection2 = false,
                showRefreshButton = false,
                statusText = unavailableStatusFallback,
            )
        }

        val safeStationName = stationName?.trim().orEmpty().ifEmpty { selectStationFallback }
        val safeLineName = lineName?.trim().orEmpty()
        val safeDirection1 = direction1?.trim().orEmpty()
        val safeDeparture1 = departure1?.trim().orEmpty()
        val safeDirection2 = direction2?.trim().orEmpty()
        val safeDeparture2 = departure2?.trim().orEmpty()
        val safeStatus = status?.trim().orEmpty()
        val safeStatusLabel = statusLabel?.trim().orEmpty()

        val hasPrimaryDeparture = safeDirection1.isNotEmpty() && safeDeparture1.isNotEmpty()
        val isFreshAvailable = safeStatus == STATUS_AVAILABLE &&
            hasPrimaryDeparture &&
            !isSnapshotExpired(updatedAtIso, now, localZone)

        if (!isFreshAvailable) {
            // available이 아닌 상태이거나(미지원·만료·결측·알 수 없는 값), available을 표방해도
            // 출발 시각이 비어 있거나 만료됐다면 Fail-Closed로 출발 영역을 숨기고 불가 문구를 표시한다.
            val fallbackLabel = if (safeStatus == STATUS_UNAVAILABLE && safeStatusLabel.isNotEmpty()) {
                safeStatusLabel
            } else {
                unavailableStatusFallback
            }
            return NextTrainWidgetRenderState(
                configured = true,
                stationId = safeStationId,
                lineId = safeLineId,
                stationName = safeStationName,
                lineName = safeLineName,
                direction1 = "",
                departure1 = "",
                direction2 = "",
                departure2 = "",
                showDepartures = false,
                showDirection2 = false,
                showRefreshButton = true,
                statusText = formatStatusWithUpdatedAt(
                    statusLabel = fallbackLabel,
                    updatedAtIso = updatedAtIso,
                ),
            )
        }

        val showDirection2 = safeDirection2.isNotEmpty() && safeDeparture2.isNotEmpty()
        return NextTrainWidgetRenderState(
            configured = true,
            stationId = safeStationId,
            lineId = safeLineId,
            stationName = safeStationName,
            lineName = safeLineName,
            direction1 = safeDirection1,
            departure1 = safeDeparture1,
            direction2 = if (showDirection2) safeDirection2 else "",
            departure2 = if (showDirection2) safeDeparture2 else "",
            showDepartures = true,
            showDirection2 = showDirection2,
            showRefreshButton = true,
            statusText = formatStatusWithUpdatedAt(
                statusLabel = safeStatusLabel.ifEmpty { unavailableStatusFallback },
                updatedAtIso = updatedAtIso,
            ),
        )
    }

    fun refreshRequestCode(widgetId: Int): Int = REFRESH_REQUEST_CODE_OFFSET + widgetId

    fun pendingIntentFlags(
        sdkInt: Int,
        flagUpdateCurrent: Int,
        flagImmutable: Int,
        marshmallowApiLevel: Int = 23,
    ): Int {
        return flagUpdateCurrent or if (sdkInt >= marshmallowApiLevel) flagImmutable else 0
    }

    fun isManualRefreshBroadcast(
        action: String?,
        expectedAction: String,
        manualRefreshExtra: Boolean,
    ): Boolean = action == expectedAction && manualRefreshExtra

    fun buildStationDetailUriString(stationId: String, lineId: String): String {
        val encodedStationId = DeepLinkValidator.encodeQueryComponent(stationId)
        val encodedLineId = DeepLinkValidator.encodeQueryComponent(lineId)
        return "${DeepLinkValidator.SCHEME}://station/detail?stationId=$encodedStationId&lineId=$encodedLineId"
    }

    fun buildConfigureUriString(widgetId: Int): String =
        "${DeepLinkValidator.SCHEME}://widget/configure?widgetId=$widgetId"

    fun preferenceKeysToDelete(
        existingKeys: Set<String>,
        deletedWidgetIds: IntArray,
    ): List<String> {
        val keys = mutableListOf<String>()
        for (widgetId in deletedWidgetIds) {
            val prefix = "widget_${widgetId}_"
            for (key in existingKeys) {
                if (key.startsWith(prefix)) {
                    keys.add(key)
                    keys.add("home_widget.double.$key")
                }
            }
        }
        return keys
    }

    fun formatStatusWithUpdatedAt(statusLabel: String, updatedAtIso: String?): String {
        val label = statusLabel.trim()
        val raw = updatedAtIso?.trim().orEmpty()
        if (label.isEmpty() || raw.isEmpty()) {
            return statusLabel
        }
        val clock = parseUpdatedClock(raw) ?: return statusLabel
        return "$label · $clock"
    }

    private fun parseUpdatedInstant(rawIso: String?, localZone: ZoneId): Instant? {
        val raw = rawIso?.trim().orEmpty()
        if (raw.isEmpty()) {
            return null
        }
        runCatching {
            return Instant.parse(raw)
        }
        runCatching {
            return OffsetDateTime.parse(raw).toInstant()
        }
        runCatching {
            return LocalDateTime.parse(raw).atZone(localZone).toInstant()
        }
        return null
    }

    private fun parseUpdatedClock(raw: String): String? {
        runCatching {
            return Instant.parse(raw).atZone(seoulZone).format(clockFormatter)
        }
        runCatching {
            return OffsetDateTime.parse(raw).atZoneSameInstant(seoulZone).format(clockFormatter)
        }
        runCatching {
            return LocalDateTime.parse(raw).format(clockFormatter)
        }
        return null
    }
}
