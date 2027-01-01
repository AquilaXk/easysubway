package com.easysubway.easysubway_mobile

import android.appwidget.AppWidgetManager
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent

class NextTrainWidgetRefreshReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        if (NextTrainWidgetIntentFactory.isManualRefreshBroadcast(
                action = intent.action,
                expectedAction = AppWidgetManager.ACTION_APPWIDGET_UPDATE,
                manualRefreshExtra = intent.getBooleanExtra(
                    NextTrainWidgetIntentFactory.EXTRA_MANUAL_REFRESH,
                    false,
                ),
            )
        ) {
            NextTrainWidgetProvider.enqueueManualRefresh(context)
        }
    }
}
