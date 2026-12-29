package com.easysubway.easysubway_mobile

import java.time.Instant
import java.time.ZoneId
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class NextTrainWidgetIntentFactoryTest {
    private val seoulZone: ZoneId = ZoneId.of("Asia/Seoul")
    private val selectFallback = "역을 선택해 주세요"
    private val unavailableFallback = "시간표를 확인할 수 없어요."
    private val baseNow: Instant = Instant.parse("2026-07-10T00:30:00Z")

    @Test
    fun buildsValidStationDetailAndConfigureUris() {
        val detailRaw = NextTrainWidgetIntentFactory.buildStationDetailUriString(
            stationId = "station-sadang",
            lineId = "seoul-2",
        )
        assertEquals(
            "easysubway://station/detail?stationId=station-sadang&lineId=seoul-2",
            detailRaw,
        )
        assertTrue(
            DeepLinkValidator.isValidStationDetailDeepLink(
                DeepLinkValidator.parseRawUri(detailRaw),
            ),
        )

        val configureRaw = NextTrainWidgetIntentFactory.buildConfigureUriString(17)
        assertEquals("easysubway://widget/configure?widgetId=17", configureRaw)
        assertTrue(
            DeepLinkValidator.isValidWidgetConfigureUri(
                DeepLinkValidator.parseRawUri(configureRaw),
                expectedWidgetId = 17,
            ),
        )
    }

    @Test
    fun computesRefreshRequestCodeAndPendingIntentFlags() {
        assertEquals(100_042, NextTrainWidgetIntentFactory.refreshRequestCode(42))
        assertEquals(
            0x08000000 or 0x04000000,
            NextTrainWidgetIntentFactory.pendingIntentFlags(
                sdkInt = 35,
                flagUpdateCurrent = 0x08000000,
                flagImmutable = 0x04000000,
            ),
        )
        assertEquals(
            0x08000000,
            NextTrainWidgetIntentFactory.pendingIntentFlags(
                sdkInt = 22,
                flagUpdateCurrent = 0x08000000,
                flagImmutable = 0x04000000,
            ),
        )
    }

    @Test
    fun detectsManualRefreshBroadcastAndDeletesScopedWidgetKeys() {
        assertTrue(
            NextTrainWidgetIntentFactory.isManualRefreshBroadcast(
                action = "android.appwidget.action.APPWIDGET_UPDATE",
                expectedAction = "android.appwidget.action.APPWIDGET_UPDATE",
                manualRefreshExtra = true,
            ),
        )
        assertFalse(
            NextTrainWidgetIntentFactory.isManualRefreshBroadcast(
                action = "android.appwidget.action.APPWIDGET_UPDATE",
                expectedAction = "android.appwidget.action.APPWIDGET_UPDATE",
                manualRefreshExtra = false,
            ),
        )
        assertFalse(
            NextTrainWidgetIntentFactory.isManualRefreshBroadcast(
                action = "other.action",
                expectedAction = "android.appwidget.action.APPWIDGET_UPDATE",
                manualRefreshExtra = true,
            ),
        )

        val keysToRemove = NextTrainWidgetIntentFactory.preferenceKeysToDelete(
            existingKeys = setOf(
                "widget_7_station_id",
                "widget_7_line_id",
                "widget_8_station_id",
                "other_pref",
            ),
            deletedWidgetIds = intArrayOf(7),
        )
        assertEquals(
            setOf(
                "widget_7_station_id",
                "home_widget.double.widget_7_station_id",
                "widget_7_line_id",
                "home_widget.double.widget_7_line_id",
            ),
            keysToRemove.toSet(),
        )
    }

    @Test
    fun formatsStatusLabelWithUpdatedAtClock() {
        assertEquals(
            "시간표 기준 · 09:00",
            NextTrainWidgetIntentFactory.formatStatusWithUpdatedAt(
                statusLabel = "시간표 기준",
                updatedAtIso = "2026-07-10T00:00:00Z",
            ),
        )
        assertEquals(
            "시간표 기준 · 14:15",
            NextTrainWidgetIntentFactory.formatStatusWithUpdatedAt(
                statusLabel = "시간표 기준",
                updatedAtIso = "2026-07-10T14:15:00+09:00",
            ),
        )
        assertEquals(
            "시간표 기준 · 09:05",
            NextTrainWidgetIntentFactory.formatStatusWithUpdatedAt(
                statusLabel = "시간표 기준",
                updatedAtIso = "2026-07-10T09:05:00.000",
            ),
        )
        assertEquals(
            "시간표를 확인할 수 없어요.",
            NextTrainWidgetIntentFactory.formatStatusWithUpdatedAt(
                statusLabel = "시간표를 확인할 수 없어요.",
                updatedAtIso = null,
            ),
        )
        assertEquals(
            "시간표 기준",
            NextTrainWidgetIntentFactory.formatStatusWithUpdatedAt(
                statusLabel = "시간표 기준",
                updatedAtIso = "invalid",
            ),
        )
    }

    @Test
    fun readSafeStringRecoversFromClassCastExceptionWithoutCrashing() {
        assertEquals("station-sadang", NextTrainWidgetIntentFactory.readSafeString { "station-sadang" })
        assertNull(
            NextTrainWidgetIntentFactory.readSafeString {
                throw ClassCastException("java.lang.Long cannot be cast to java.lang.String")
            },
        )
    }

    @Test
    fun resolvesFreshAvailableTwoDirectionAndSingleDirectionRenderStates() {
        val twoDir = NextTrainWidgetIntentFactory.resolveRenderState(
            stationId = "station-sadang",
            lineId = "seoul-4",
            stationName = "사당",
            lineName = "수도권 4호선",
            direction1 = "상록수 방면",
            departure1 = "09:12",
            direction2 = "사당 방면",
            departure2 = "09:18",
            status = "available",
            statusLabel = "시간표 기준",
            updatedAtIso = "2026-07-10T00:00:00Z",
            selectStationFallback = selectFallback,
            unavailableStatusFallback = unavailableFallback,
            now = baseNow,
            localZone = seoulZone,
        )
        assertTrue(twoDir.configured)
        assertTrue(twoDir.showDepartures)
        assertTrue(twoDir.showDirection2)
        assertTrue(twoDir.showRefreshButton)
        assertEquals("사당", twoDir.stationName)
        assertEquals("수도권 4호선", twoDir.lineName)
        assertEquals("상록수 방면", twoDir.direction1)
        assertEquals("09:12", twoDir.departure1)
        assertEquals("사당 방면", twoDir.direction2)
        assertEquals("09:18", twoDir.departure2)
        assertEquals("시간표 기준 · 09:00", twoDir.statusText)

        // 두 번째 방면의 출발 시각이 비어 있으면 두 번째 칸을 숨긴다.
        val partialSecondDir = NextTrainWidgetIntentFactory.resolveRenderState(
            stationId = "station-sadang",
            lineId = "seoul-4",
            stationName = "사당",
            lineName = "수도권 4호선",
            direction1 = "상록수 방면",
            departure1 = "09:12",
            direction2 = "사당 방면",
            departure2 = "   ",
            status = "available",
            statusLabel = "시간표 기준",
            updatedAtIso = "2026-07-10T09:00:00.000",
            selectStationFallback = selectFallback,
            unavailableStatusFallback = unavailableFallback,
            now = baseNow,
            localZone = seoulZone,
        )
        assertTrue(partialSecondDir.showDepartures)
        assertFalse(partialSecondDir.showDirection2)
        assertEquals("", partialSecondDir.direction2)
        assertEquals("", partialSecondDir.departure2)
        assertEquals("시간표 기준 · 09:00", partialSecondDir.statusText)
    }

    @Test
    fun fallsBackWithoutBlankScreenWhenDataMissingOrIdsCorrupted() {
        val emptyState = NextTrainWidgetIntentFactory.resolveRenderState(
            stationId = null,
            lineId = null,
            stationName = "   ",
            lineName = null,
            direction1 = null,
            departure1 = null,
            direction2 = null,
            departure2 = null,
            status = null,
            statusLabel = "",
            updatedAtIso = null,
            selectStationFallback = selectFallback,
            unavailableStatusFallback = unavailableFallback,
            now = baseNow,
            localZone = seoulZone,
        )
        assertFalse(emptyState.configured)
        assertFalse(emptyState.showDepartures)
        assertFalse(emptyState.showDirection2)
        assertFalse(emptyState.showRefreshButton)
        assertEquals(selectFallback, emptyState.stationName)
        assertEquals("", emptyState.lineName)
        assertEquals(unavailableFallback, emptyState.statusText)

        // 손상된 ID(딥링크 검증 불가)는 빈 클릭 대신 재설정 상태로 폴백한다.
        val corruptIdState = NextTrainWidgetIntentFactory.resolveRenderState(
            stationId = "../bad-station",
            lineId = "seoul-4",
            stationName = "사당",
            lineName = "수도권 4호선",
            direction1 = "상록수 방면",
            departure1 = "09:12",
            direction2 = "",
            departure2 = "",
            status = "available",
            statusLabel = "시간표 기준",
            updatedAtIso = "2026-07-10T00:00:00Z",
            selectStationFallback = selectFallback,
            unavailableStatusFallback = unavailableFallback,
            now = baseNow,
            localZone = seoulZone,
        )
        assertFalse(corruptIdState.configured)
        assertFalse(corruptIdState.showDepartures)
        assertFalse(corruptIdState.showRefreshButton)
        assertEquals(selectFallback, corruptIdState.stationName)
        assertEquals(unavailableFallback, corruptIdState.statusText)
    }

    @Test
    fun failsClosedOnExpiredMissingOrFutureSkewedSnapshots() {
        // 정확히 60분 경과는 아직 유효, 60분 1초 경과는 만료로 숨긴다.
        assertFalse(
            NextTrainWidgetIntentFactory.isSnapshotExpired(
                updatedAtIso = "2026-07-10T00:00:00Z",
                now = Instant.parse("2026-07-10T01:00:00Z"),
                localZone = seoulZone,
            ),
        )
        assertTrue(
            NextTrainWidgetIntentFactory.isSnapshotExpired(
                updatedAtIso = "2026-07-10T00:00:00Z",
                now = Instant.parse("2026-07-10T01:00:01Z"),
                localZone = seoulZone,
            ),
        )

        val expired = NextTrainWidgetIntentFactory.resolveRenderState(
            stationId = "station-sadang",
            lineId = "seoul-4",
            stationName = "사당",
            lineName = "수도권 4호선",
            direction1 = "상록수 방면",
            departure1 = "09:12",
            direction2 = "사당 방면",
            departure2 = "09:18",
            status = "available",
            statusLabel = "시간표 기준",
            updatedAtIso = "2026-07-09T22:00:00Z",
            selectStationFallback = selectFallback,
            unavailableStatusFallback = unavailableFallback,
            now = baseNow,
            localZone = seoulZone,
        )
        assertTrue(expired.configured)
        assertFalse(expired.showDepartures)
        assertFalse(expired.showDirection2)
        assertTrue(expired.showRefreshButton)
        assertEquals("", expired.direction1)
        assertEquals("", expired.departure1)
        assertEquals("$unavailableFallback · 07:00", expired.statusText)

        for (badUpdatedAt in listOf(null, "", "not-a-date", "2026-07-10T01:00:00Z")) {
            val state = NextTrainWidgetIntentFactory.resolveRenderState(
                stationId = "station-sadang",
                lineId = "seoul-4",
                stationName = "",
                lineName = "수도권 4호선",
                direction1 = "상록수 방면",
                departure1 = "09:12",
                direction2 = "",
                departure2 = "",
                status = "available",
                statusLabel = "시간표 기준",
                updatedAtIso = badUpdatedAt,
                selectStationFallback = selectFallback,
                unavailableStatusFallback = unavailableFallback,
                now = baseNow,
                localZone = seoulZone,
            )
            assertFalse("badUpdatedAt=$badUpdatedAt", state.showDepartures)
            assertEquals(selectFallback, state.stationName)
            assertTrue("badUpdatedAt=$badUpdatedAt", state.statusText.startsWith(unavailableFallback))
        }
    }

    @Test
    fun failsClosedOnUnavailableUnknownStatusOrEmptyDepartures() {
        val unavailable = NextTrainWidgetIntentFactory.resolveRenderState(
            stationId = "station-deleted",
            lineId = "seoul-4",
            stationName = "삭제된 역",
            lineName = "수도권 4호선",
            direction1 = "",
            departure1 = "",
            direction2 = "",
            departure2 = "",
            status = "timetableUnavailable",
            statusLabel = "시간표를 확인할 수 없어요.",
            updatedAtIso = "2026-07-10T00:25:00Z",
            selectStationFallback = selectFallback,
            unavailableStatusFallback = unavailableFallback,
            now = baseNow,
            localZone = seoulZone,
        )
        assertTrue(unavailable.configured)
        assertFalse(unavailable.showDepartures)
        assertTrue(unavailable.showRefreshButton)
        assertEquals("삭제된 역", unavailable.stationName)
        assertEquals("시간표를 확인할 수 없어요. · 09:25", unavailable.statusText)

        // 알 수 없는 상태나 출발 시각이 비어 있는 available 스냅샷은 불가 폴백으로 내려앉는다.
        val unknownStatus = NextTrainWidgetIntentFactory.resolveRenderState(
            stationId = "station-sadang",
            lineId = "seoul-4",
            stationName = "사당",
            lineName = "수도권 4호선",
            direction1 = "상록수 방면",
            departure1 = "09:12",
            direction2 = "",
            departure2 = "",
            status = "corruptedStatus",
            statusLabel = "시간표 기준",
            updatedAtIso = "2026-07-10T00:25:00Z",
            selectStationFallback = selectFallback,
            unavailableStatusFallback = unavailableFallback,
            now = baseNow,
            localZone = seoulZone,
        )
        assertFalse(unknownStatus.showDepartures)
        assertEquals("$unavailableFallback · 09:25", unknownStatus.statusText)

        val missingPrimaryDeparture = NextTrainWidgetIntentFactory.resolveRenderState(
            stationId = "station-sadang",
            lineId = "seoul-4",
            stationName = "사당",
            lineName = "수도권 4호선",
            direction1 = "상록수 방면",
            departure1 = "",
            direction2 = "사당 방면",
            departure2 = "09:18",
            status = "available",
            statusLabel = "시간표 기준",
            updatedAtIso = "2026-07-10T00:25:00Z",
            selectStationFallback = selectFallback,
            unavailableStatusFallback = unavailableFallback,
            now = baseNow,
            localZone = seoulZone,
        )
        assertFalse(missingPrimaryDeparture.showDepartures)
        assertFalse(missingPrimaryDeparture.showDirection2)
        assertEquals("$unavailableFallback · 09:25", missingPrimaryDeparture.statusText)
    }
}
