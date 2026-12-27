package com.easysubway.easysubway_mobile

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class NextTrainWidgetIntentFactoryTest {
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
}
