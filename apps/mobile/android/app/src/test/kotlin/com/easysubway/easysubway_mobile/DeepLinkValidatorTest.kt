package com.easysubway.easysubway_mobile

import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class DeepLinkValidatorTest {
    @Test
    fun acceptsValidJourneyDeepLinks() {
        val plain = DeepLinkValidator.parseRawUri(
            "easysubway://journey?origin=station-sadang&dest=station-gangnam",
        )
        val withRootSlash = DeepLinkValidator.parseRawUri(
            "easysubway://journey/?origin=st_1.2:a&dest=st_3-4",
        )
        assertTrue(DeepLinkValidator.isValidJourneyDeepLink(plain))
        assertTrue(DeepLinkValidator.isValidJourneyDeepLink(withRootSlash))
    }

    @Test
    fun rejectsMalformedOrDisallowedJourneyDeepLinks() {
        val rejected = listOf(
            null,
            "",
            "easysubway:journey?origin=a&dest=b", // opaque non-hierarchical
            "https://journey?origin=a&dest=b",
            "easysubway://other?origin=a&dest=b",
            "easysubway://journey/extra?origin=a&dest=b",
            "easysubway://user@journey?origin=a&dest=b",
            "easysubway://journey:8080?origin=a&dest=b",
            "easysubway://journey?origin=a&dest=b#frag",
            "easysubway://journey?origin=a&dest=a",
            "easysubway://journey?origin=a&dest=b&extra=1",
            "easysubway://journey?origin=&dest=b",
            "easysubway://journey?origin=${"a".repeat(65)}&dest=b",
            "easysubway://journey?origin=../etc&dest=b",
        )
        for (raw in rejected) {
            assertFalse(
                "Expected rejected journey URI: $raw",
                DeepLinkValidator.isValidJourneyDeepLink(DeepLinkValidator.parseRawUri(raw)),
            )
        }
    }

    @Test
    fun validatesStationDetailDeepLinks() {
        assertTrue(
            DeepLinkValidator.isValidStationDetailDeepLink(
                DeepLinkValidator.parseRawUri(
                    "easysubway://station/detail?stationId=station-sadang&lineId=seoul-2",
                ),
            ),
        )
        assertTrue(
            DeepLinkValidator.isValidStationDetailDeepLink(
                DeepLinkValidator.parseRawUri(
                    "easysubway://station/detail?stationId=station-sadang",
                ),
            ),
        )
        val rejected = listOf(
            "easysubway://station/other?stationId=station-sadang",
            "easysubway://station/detail?lineId=seoul-2",
            "easysubway://station/detail?stationId=station-sadang&lineId=../bad",
            "easysubway://station/detail?stationId=station-sadang&foo=bar",
            "easysubway://station/detail?stationId=station-sadang#sec",
            "https://station/detail?stationId=station-sadang",
        )
        for (raw in rejected) {
            assertFalse(
                "Expected rejected station detail URI: $raw",
                DeepLinkValidator.isValidStationDetailDeepLink(DeepLinkValidator.parseRawUri(raw)),
            )
        }
    }

    @Test
    fun validatesWidgetConfigureUriAllowlist() {
        assertTrue(DeepLinkValidator.isValidWidgetConfigureUri(null, expectedWidgetId = 42))
        val valid = DeepLinkValidator.parseRawUri(
            NextTrainWidgetIntentFactory.buildConfigureUriString(42),
        )
        assertNotNull(valid)
        assertTrue(DeepLinkValidator.isValidWidgetConfigureUri(valid, expectedWidgetId = 42))
        assertFalse(DeepLinkValidator.isValidWidgetConfigureUri(valid, expectedWidgetId = 43))
        assertFalse(
            DeepLinkValidator.isValidWidgetConfigureUri(
                DeepLinkValidator.parseRawUri("https://widget/configure?widgetId=42"),
                expectedWidgetId = 42,
            ),
        )
        assertNull(DeepLinkValidator.parseRawUri(":::not a valid uri:::"))
    }
}
