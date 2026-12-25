package com.easysubway.easysubway_mobile

import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.content.Context
import android.content.Intent
import android.content.SharedPreferences
import android.net.Uri
import android.os.Build
import android.view.View
import android.widget.RemoteViews
import androidx.work.Constraints
import androidx.work.Data
import androidx.work.ExistingWorkPolicy
import androidx.work.NetworkType
import androidx.work.OneTimeWorkRequest
import androidx.work.WorkManager
import dev.fluttercommunity.workmanager.BackgroundWorker
import es.antonborri.home_widget.HomeWidgetLaunchIntent
import es.antonborri.home_widget.HomeWidgetPlugin
import es.antonborri.home_widget.HomeWidgetProvider

class NextTrainWidgetProvider : HomeWidgetProvider() {
    companion object {
        private const val REFRESH_REQUEST_CODE_OFFSET = 100_000
        internal const val EXTRA_MANUAL_REFRESH =
            "com.easysubway.easysubway_mobile.EXTRA_MANUAL_REFRESH"
        internal const val MANUAL_REFRESH_UNIQUE_WORK_NAME =
            "next-train-widget-manual-refresh"
        internal const val REFRESH_DART_TASK_NAME = "nextTrainWidgetRefresh"
    }

    override fun onReceive(context: Context, intent: Intent) {
        if (intent.action == AppWidgetManager.ACTION_APPWIDGET_UPDATE &&
            intent.getBooleanExtra(EXTRA_MANUAL_REFRESH, false)
        ) {
            enqueueManualRefresh(context)
        }
        super.onReceive(context, intent)
    }

    private fun enqueueManualRefresh(context: Context) {
        val inputData = Data.Builder()
            .putString(BackgroundWorker.DART_TASK_KEY, REFRESH_DART_TASK_NAME)
            .build()
        val constraints = Constraints.Builder()
            .setRequiredNetworkType(NetworkType.NOT_REQUIRED)
            .build()
        val request = OneTimeWorkRequest.Builder(BackgroundWorker::class.java)
            .setInputData(inputData)
            .setConstraints(constraints)
            .build()
        WorkManager.getInstance(context).enqueueUniqueWork(
            MANUAL_REFRESH_UNIQUE_WORK_NAME,
            ExistingWorkPolicy.REPLACE,
            request,
        )
    }

    override fun onDeleted(context: Context, appWidgetIds: IntArray) {
        super.onDeleted(context, appWidgetIds)
        val widgetData = HomeWidgetPlugin.getData(context)
        val editor = widgetData.edit()
        var changed = false
        for (widgetId in appWidgetIds) {
            val prefix = "widget_${widgetId}_"
            for (key in widgetData.all.keys) {
                if (key.startsWith(prefix)) {
                    editor.remove(key)
                    editor.remove("home_widget.double.$key")
                    changed = true
                }
            }
        }
        if (changed) {
            editor.apply()
        }
    }

    override fun onDisabled(context: Context) {
        super.onDisabled(context)
        val workManager = WorkManager.getInstance(context)
        workManager.cancelUniqueWork("next-train-widget-refresh")
        workManager.cancelUniqueWork(MANUAL_REFRESH_UNIQUE_WORK_NAME)
    }

    override fun onUpdate(
        context: Context,
        appWidgetManager: AppWidgetManager,
        appWidgetIds: IntArray,
        widgetData: SharedPreferences,
    ) {
        appWidgetIds.forEach { widgetId ->
            val prefix = "widget_${widgetId}_"
            val stationId = widgetData.getString("${prefix}station_id", "").orEmpty()
            val lineId = widgetData.getString("${prefix}line_id", "").orEmpty()
            val stationName = widgetData.getString(
                "widget_${widgetId}_station_name",
                context.getString(R.string.next_train_widget_select_station),
            ).orEmpty()
            val lineName = widgetData.getString("${prefix}line_name", "").orEmpty()
            val status = widgetData.getString("${prefix}status", "timetableUnavailable").orEmpty()
            val configured = stationId.isNotBlank() && lineId.isNotBlank()
            val pendingIntentFlags = PendingIntent.FLAG_UPDATE_CURRENT or
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                    PendingIntent.FLAG_IMMUTABLE
                } else {
                    0
                }
            val clickIntent = if (configured) {
                val detailUri = Uri.parse("easysubway://station/detail").buildUpon()
                    .appendQueryParameter("stationId", stationId)
                    .appendQueryParameter("lineId", lineId)
                    .build()
                HomeWidgetLaunchIntent.getActivity(context, MainActivity::class.java, detailUri)
            } else {
                val configIntent = Intent(context, WidgetConfigurationActivity::class.java).apply {
                    action = AppWidgetManager.ACTION_APPWIDGET_CONFIGURE
                    putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, widgetId)
                    data = Uri.parse("easysubway://widget/configure").buildUpon()
                        .appendQueryParameter("widgetId", widgetId.toString())
                        .build()
                }
                PendingIntent.getActivity(context, widgetId, configIntent, pendingIntentFlags)
            }
            val refreshIntent = Intent(context, NextTrainWidgetProvider::class.java).apply {
                action = AppWidgetManager.ACTION_APPWIDGET_UPDATE
                putExtra(AppWidgetManager.EXTRA_APPWIDGET_IDS, intArrayOf(widgetId))
                putExtra(EXTRA_MANUAL_REFRESH, true)
            }
            val refreshPendingIntent = PendingIntent.getBroadcast(
                context,
                REFRESH_REQUEST_CODE_OFFSET + widgetId,
                refreshIntent,
                pendingIntentFlags,
            )
            val direction2 = widgetData.getString("${prefix}direction_2", "").orEmpty()
            val departure2 = widgetData.getString("${prefix}departure_2", "").orEmpty()
            val views = RemoteViews(context.packageName, R.layout.next_train_widget).apply {
                setTextViewText(R.id.widget_station_name, stationName)
                setTextViewText(R.id.widget_line_name, lineName)
                setTextViewText(R.id.widget_direction_1, widgetData.getString("${prefix}direction_1", ""))
                setTextViewText(R.id.widget_departure_1, widgetData.getString("${prefix}departure_1", ""))
                setTextViewText(R.id.widget_direction_2, direction2)
                setTextViewText(R.id.widget_departure_2, departure2)
                setViewVisibility(
                    R.id.widget_direction_column_2,
                    if (direction2.isBlank()) View.GONE else View.VISIBLE,
                )
                setTextViewText(
                    R.id.widget_status,
                    widgetData.getString(
                        "${prefix}status_label",
                        context.getString(R.string.next_train_widget_status_unavailable),
                    ),
                )
                setViewVisibility(
                    R.id.widget_departures,
                    if (status == "timetableUnavailable") View.GONE else View.VISIBLE,
                )
                setViewVisibility(
                    R.id.widget_refresh_button,
                    if (configured) View.VISIBLE else View.GONE,
                )
                setOnClickPendingIntent(R.id.widget_refresh_button, refreshPendingIntent)
                setOnClickPendingIntent(R.id.widget_container, clickIntent)
            }
            appWidgetManager.updateAppWidget(widgetId, views)
        }
    }
}
