package com.sim_management.services

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.Bundle
import android.util.Log
import androidx.core.app.NotificationCompat
import com.facebook.react.HeadlessJsTaskService
import com.facebook.react.bridge.Arguments
import com.facebook.react.jstasks.HeadlessJsTaskConfig
import com.sim_management.R

/**
 * Headless JS Service for background sync
 * This service runs the JavaScript sync task when the app is in background
 * or the screen is locked
 *
 * IMPORTANT: This service MUST call startForeground() within 5 seconds on Android 8+
 * Otherwise, the service will be killed by the system.
 */
class HeadlessSyncService : HeadlessJsTaskService() {

    companion object {
        private const val TAG = "HeadlessSyncService"
        const val TASK_NAME = "BackgroundSyncTask"
        private const val TIMEOUT_MS = 300000L // 5 minutes timeout

        // Notification constants
        private const val NOTIFICATION_CHANNEL_ID = "headless_sync_channel"
        private const val NOTIFICATION_CHANNEL_NAME = "Background Sync"
        private const val NOTIFICATION_ID = 1002

        /**
         * Start the headless sync task
         * Uses the standard service start approach
         */
        fun startHeadlessTask(
            context: Context,
            simIds: List<String>?,
            mobileNumber: String?,
            syncInterval: Int
        ) {
            try {
                Log.d(TAG, "========== STARTING HEADLESS SYNC TASK ==========")
                Log.d(TAG, "SIM IDs: ${simIds?.size ?: 0}, Mobile: $mobileNumber, Interval: $syncInterval")

                val intent = Intent(context, HeadlessSyncService::class.java).apply {
                    putStringArrayListExtra("simIds", simIds?.let { ArrayList(it) })
                    putExtra("syncInterval", syncInterval)
                    putExtra("mobileNumber", mobileNumber)
                }

                // Start the service - HeadlessJsTaskService handles the rest
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                    context.startForegroundService(intent)
                } else {
                    context.startService(intent)
                }

                Log.d(TAG, "Headless task service started")
            } catch (e: Exception) {
                Log.e(TAG, "Error starting headless task: ${e.message}", e)
            }
        }
    }

    /**
     * Called when the service is created.
     * IMPORTANT: Must call startForeground() within 5 seconds on Android 8+
     */
    override fun onCreate() {
        Log.d(TAG, "========== HEADLESS SYNC SERVICE ONCREATE ==========")
        super.onCreate()

        // Create notification channel (required for Android 8+)
        createNotificationChannel()

        // Start as foreground service IMMEDIATELY (required within 5 seconds on Android 8+)
        startForegroundService()

        Log.d(TAG, "Foreground service started with notification")
    }

    /**
     * Create notification channel for Android 8+
     */
    private fun createNotificationChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val channel = NotificationChannel(
                NOTIFICATION_CHANNEL_ID,
                NOTIFICATION_CHANNEL_NAME,
                NotificationManager.IMPORTANCE_LOW
            ).apply {
                description = "Background synchronization for call logs and SMS"
                setShowBadge(false)
                lockscreenVisibility = Notification.VISIBILITY_PUBLIC
            }

            val notificationManager = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
            notificationManager.createNotificationChannel(channel)

            Log.d(TAG, "Notification channel created")
        }
    }

    /**
     * Start as foreground service with notification
     * This is REQUIRED on Android 8+ to prevent service from being killed
     */
    private fun startForegroundService() {
        val notification = createNotification("Syncing call logs and SMS...")

        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                // Android 10+ requires foreground service type
                startForeground(
                    NOTIFICATION_ID,
                    notification,
                    ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC
                )
            } else if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                // Android 8+ requires startForeground with notification
                startForeground(NOTIFICATION_ID, notification)
            }
            // Pre-Android 8 doesn't require foreground service

            Log.d(TAG, "Service started as foreground with notification ID: $NOTIFICATION_ID")
        } catch (e: Exception) {
            Log.e(TAG, "Error starting foreground service: ${e.message}", e)
        }
    }

    /**
     * Create notification for foreground service
     */
    private fun createNotification(contentText: String): Notification {
        return NotificationCompat.Builder(this, NOTIFICATION_CHANNEL_ID)
            .setContentTitle("SIM Sync")
            .setContentText(contentText)
            .setSmallIcon(R.mipmap.ic_launcher)
            .setOngoing(true)
            .setPriority(NotificationCompat.PRIORITY_LOW)
            .setCategory(NotificationCompat.CATEGORY_SERVICE)
            .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
            .setForegroundServiceBehavior(NotificationCompat.FOREGROUND_SERVICE_IMMEDIATE)
            .build()
    }

    /**
     * Get task configuration for headless JS task
     */
    override fun getTaskConfig(intent: Intent?): HeadlessJsTaskConfig? {
        try {
            Log.d(TAG, "========== GET TASK CONFIG ==========")

            val extras = intent?.extras
            val simIds = extras?.getStringArrayList("simIds")
            val syncInterval = extras?.getInt("syncInterval", 5) ?: 5
            val mobileNumber = extras?.getString("mobileNumber")

            Log.d(TAG, "Task: $TASK_NAME")
            Log.d(TAG, "SIM IDs: $simIds")
            Log.d(TAG, "Sync Interval: $syncInterval")
            Log.d(TAG, "Mobile Number: $mobileNumber")

            val data = Arguments.createMap().apply {
                if (simIds != null && simIds.isNotEmpty()) {
                    putArray("simIds", Arguments.fromList(simIds))
                }
                putInt("syncInterval", syncInterval)
                if (mobileNumber != null) {
                    putString("mobileNumber", mobileNumber)
                }
            }

            Log.d(TAG, "Task config created successfully")

            return HeadlessJsTaskConfig(
                TASK_NAME,
                data,
                TIMEOUT_MS,
                true // Allow execution in foreground
            )
        } catch (e: Exception) {
            Log.e(TAG, "Error creating task config: ${e.message}", e)
            return null
        }
    }

    /**
     * Called when service is destroyed
     */
    override fun onDestroy() {
        Log.d(TAG, "========== HEADLESS SYNC SERVICE ONDESTROY ==========")
        super.onDestroy()
    }
}