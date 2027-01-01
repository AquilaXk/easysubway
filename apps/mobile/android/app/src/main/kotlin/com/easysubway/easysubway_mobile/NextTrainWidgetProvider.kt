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
        internal const val EXTRA_MANUAL_REFRESH =
            NextTrainWidgetIntentFactory.EXTRA_MANUAL_REFRESH
        internal const val MANUAL_REFRESH_UNIQUE_WORK_NAME =
            NextTrainWidgetIntentFactory.MANUAL_REFRESH_UNIQUE_WORK_NAME
        internal const val REFRESH_DART_TASK_NAME =
            NextTrainWidgetIntentFactory.REFRESH_DART_TASK_NAME

        internal fun enqueueManualRefresh(context: Context) {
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
    }

    override fun onReceive(context: Context, intent: Intent) {
        if (NextTrainWidgetIntentFactory.isManualRefreshBroadcast(
                action = intent.action,
                expectedAction = AppWidgetManager.ACTION_APPWIDGET_UPDATE,
                manualRefreshExtra = intent.getBooleanExtra(EXTRA_MANUAL_REFRESH, false),
            )
        ) {
            enqueueManualRefresh(context)
        }
        super.onReceive(context, intent)
    }

    override fun onDeleted(context: Context, appWidgetIds: IntArray) {
        super.onDeleted(context, appWidgetIds)
        val widgetData = HomeWidgetPlugin.getData(context)
        val keysToDelete = NextTrainWidgetIntentFactory.preferenceKeysToDelete(
            existingKeys = widgetData.all.keys,
            deletedWidgetIds = appWidgetIds,
        )
        if (keysToDelete.isNotEmpty()) {
            val editor = widgetData.edit()
            for (key in keysToDelete) {
                editor.remove(key)
            }
            editor.apply()
        }
    }

    override fun onDisabled(context: Context) {
        super.onDisabled(context)
        val workManager = WorkManager.getInstance(context)
        workManager.cancelUniqueWork(NextTrainWidgetIntentFactory.PERIODIC_REFRESH_UNIQUE_WORK_NAME)
        workManager.cancelUniqueWork(MANUAL_REFRESH_UNIQUE_WORK_NAME)
    }

    override fun onUpdate(
        context: Context,
        appWidgetManager: AppWidgetManager,
        appWidgetIds: IntArray,
        widgetData: SharedPreferences,
    ) {
        val selectStationFallback = context.getString(R.string.next_train_widget_select_station)
        val unavailableStatusFallback =
            context.getString(R.string.next_train_widget_status_unavailable)
        val pendingIntentFlags = NextTrainWidgetIntentFactory.pendingIntentFlags(
            sdkInt = Build.VERSION.SDK_INT,
            flagUpdateCurrent = PendingIntent.FLAG_UPDATE_CURRENT,
            flagImmutable = PendingIntent.FLAG_IMMUTABLE,
        )
        appWidgetIds.forEach { widgetId ->
            val prefix = "widget_${widgetId}_"
            val renderState = NextTrainWidgetIntentFactory.resolveRenderState(
                stationId = NextTrainWidgetIntentFactory.readSafeString {
                    widgetData.getString("${prefix}station_id", "")
                },
                lineId = NextTrainWidgetIntentFactory.readSafeString {
                    widgetData.getString("${prefix}line_id", "")
                },
                stationName = NextTrainWidgetIntentFactory.readSafeString {
                    widgetData.getString(
                        "widget_${widgetId}_station_name",
                        selectStationFallback,
                    )
                },
                lineName = NextTrainWidgetIntentFactory.readSafeString {
                    widgetData.getString("${prefix}line_name", "")
                },
                direction1 = NextTrainWidgetIntentFactory.readSafeString {
                    widgetData.getString("${prefix}direction_1", "")
                },
                departure1 = NextTrainWidgetIntentFactory.readSafeString {
                    widgetData.getString("${prefix}departure_1", "")
                },
                direction2 = NextTrainWidgetIntentFactory.readSafeString {
                    widgetData.getString("${prefix}direction_2", "")
                },
                departure2 = NextTrainWidgetIntentFactory.readSafeString {
                    widgetData.getString("${prefix}departure_2", "")
                },
                status = NextTrainWidgetIntentFactory.readSafeString {
                    widgetData.getString("${prefix}status", "timetableUnavailable")
                },
                statusLabel = NextTrainWidgetIntentFactory.readSafeString {
                    widgetData.getString(
                        "${prefix}status_label",
                        context.getString(R.string.next_train_widget_status_unavailable),
                    )
                },
                updatedAtIso = NextTrainWidgetIntentFactory.readSafeString {
                    widgetData.getString("${prefix}updated_at", null)
                },
                selectStationFallback = selectStationFallback,
                unavailableStatusFallback = unavailableStatusFallback,
            )
            val clickIntent = if (renderState.configured) {
                val detailUri = Uri.parse(
                    NextTrainWidgetIntentFactory.buildStationDetailUriString(
                        renderState.stationId,
                        renderState.lineId,
                    ),
                )
                HomeWidgetLaunchIntent.getActivity(context, MainActivity::class.java, detailUri)
            } else {
                val configIntent = Intent(context, WidgetConfigurationActivity::class.java).apply {
                    action = AppWidgetManager.ACTION_APPWIDGET_CONFIGURE
                    putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, widgetId)
                    data = Uri.parse(
                        NextTrainWidgetIntentFactory.buildConfigureUriString(widgetId),
                    )
                }
                PendingIntent.getActivity(context, widgetId, configIntent, pendingIntentFlags)
            }
            val refreshIntent = Intent(context, NextTrainWidgetRefreshReceiver::class.java).apply {
                action = AppWidgetManager.ACTION_APPWIDGET_UPDATE
                putExtra(AppWidgetManager.EXTRA_APPWIDGET_IDS, intArrayOf(widgetId))
                putExtra(EXTRA_MANUAL_REFRESH, true)
            }
            val refreshPendingIntent = PendingIntent.getBroadcast(
                context,
                NextTrainWidgetIntentFactory.refreshRequestCode(widgetId),
                refreshIntent,
                pendingIntentFlags,
            )
            val views = RemoteViews(context.packageName, R.layout.next_train_widget).apply {
                setTextViewText(R.id.widget_station_name, renderState.stationName)
                setTextViewText(R.id.widget_line_name, renderState.lineName)
                setTextViewText(R.id.widget_direction_1, renderState.direction1)
                setTextViewText(R.id.widget_departure_1, renderState.departure1)
                setTextViewText(R.id.widget_direction_2, renderState.direction2)
                setTextViewText(R.id.widget_departure_2, renderState.departure2)
                setViewVisibility(
                    R.id.widget_direction_column_2,
                    if (renderState.showDirection2) View.VISIBLE else View.GONE,
                )
                setTextViewText(R.id.widget_status, renderState.statusText)
                setViewVisibility(
                    R.id.widget_departures,
                    if (renderState.showDepartures) View.VISIBLE else View.GONE,
                )
                setViewVisibility(
                    R.id.widget_refresh_button,
                    if (renderState.showRefreshButton) View.VISIBLE else View.GONE,
                )
                setOnClickPendingIntent(R.id.widget_refresh_button, refreshPendingIntent)
                setOnClickPendingIntent(R.id.widget_container, clickIntent)
            }
            appWidgetManager.updateAppWidget(widgetId, views)
        }
    }
}
