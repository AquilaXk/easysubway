package com.easysubway.easysubway_mobile

internal object NextTrainWidgetIntentFactory {
    const val REFRESH_REQUEST_CODE_OFFSET = 100_000
    const val EXTRA_MANUAL_REFRESH =
        "com.easysubway.easysubway_mobile.EXTRA_MANUAL_REFRESH"
    const val MANUAL_REFRESH_UNIQUE_WORK_NAME = "next-train-widget-manual-refresh"
    const val PERIODIC_REFRESH_UNIQUE_WORK_NAME = "next-train-widget-refresh"
    const val REFRESH_DART_TASK_NAME = "nextTrainWidgetRefresh"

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
}
