package com.sim_management.modules

import android.Manifest
import android.content.pm.PackageManager
import android.net.Uri
import android.provider.Telephony
import android.telephony.SubscriptionManager
import android.util.Log
import com.facebook.react.bridge.*
import com.facebook.react.modules.core.PermissionAwareActivity

class SMSModule(reactContext: ReactApplicationContext) : ReactContextBaseJavaModule(reactContext) {

    companion object {
        private const val PERMISSIONS_REQUEST_CODE = 1002
        const val NAME = "SMSModule"
        private const val TAG = "SMSModule"
    }

    override fun getName(): String = NAME

    /**
     * Check if required permissions are granted
     */
    @ReactMethod
    fun checkPermissions(promise: Promise) {
        try {
            val hasReadSms = reactApplicationContext.checkSelfPermission(Manifest.permission.READ_SMS) == PackageManager.PERMISSION_GRANTED
            val hasReadPhoneState = reactApplicationContext.checkSelfPermission(Manifest.permission.READ_PHONE_STATE) == PackageManager.PERMISSION_GRANTED

            val result = Arguments.createMap().apply {
                putBoolean("readSms", hasReadSms)
                putBoolean("readPhoneState", hasReadPhoneState)
            }
            promise.resolve(result)
        } catch (e: Exception) {
            promise.reject("ERROR", "Failed to check permissions: ${e.message}")
        }
    }

    /**
     * Request required permissions
     */
    @ReactMethod
    fun requestPermissions(promise: Promise) {
        try {
            val activity = reactApplicationContext.currentActivity
            if (activity == null) {
                promise.reject("ERROR", "No activity available")
                return
            }

            val permissions = arrayOf(
                Manifest.permission.READ_SMS,
                Manifest.permission.READ_PHONE_STATE
            )

            // Check current permission status first
            val hasReadSms = reactApplicationContext.checkSelfPermission(Manifest.permission.READ_SMS) == PackageManager.PERMISSION_GRANTED
            val hasReadPhoneState = reactApplicationContext.checkSelfPermission(Manifest.permission.READ_PHONE_STATE) == PackageManager.PERMISSION_GRANTED

            // If activity is PermissionAwareActivity, request permissions properly
            if (activity is PermissionAwareActivity) {
                activity.requestPermissions(permissions, PERMISSIONS_REQUEST_CODE)
            }

            // Return current permission status
            val result = Arguments.createMap().apply {
                putBoolean(Manifest.permission.READ_SMS, hasReadSms)
                putBoolean(Manifest.permission.READ_PHONE_STATE, hasReadPhoneState)
            }
            promise.resolve(result)
        } catch (e: Exception) {
            promise.reject("ERROR", "Failed to request permissions: ${e.message}")
        }
    }

    /**
     * Get SMS messages from device with SIM slot information
     * @param lastSyncTimestamp - Optional timestamp to filter messages after this time (in milliseconds)
     */
    @ReactMethod
    fun getSMSMessages(lastSyncTimestamp: Double?, promise: Promise) {
        Log.d(TAG, "===== getSMSMessages STARTED =====")
        Log.d(TAG, "lastSyncTimestamp parameter: $lastSyncTimestamp")

        try {
            // Check permissions first
            if (reactApplicationContext.checkSelfPermission(Manifest.permission.READ_SMS) != PackageManager.PERMISSION_GRANTED) {
                Log.e(TAG, "READ_SMS permission not granted")
                promise.reject("PERMISSION_DENIED", "READ_SMS permission not granted")
                return
            }

            Log.d(TAG, "READ_SMS permission GRANTED")

            // Build SIM slot mapping for determining which SIM each SMS belongs to
            val simSlotMap = buildSIMSlotMap()
            Log.d(TAG, "SIM slot map built with ${simSlotMap.size} entries")

            val contentResolver = reactApplicationContext.contentResolver
            val uri = Uri.parse("content://sms")

            // Build selection clause for timestamp filtering
            val selectionClause = if (lastSyncTimestamp != null && lastSyncTimestamp > 0) {
                "date > ?"
            } else {
                null
            }
            val selectionArgs = if (lastSyncTimestamp != null && lastSyncTimestamp > 0) {
                arrayOf((lastSyncTimestamp.toLong()).toString())
            } else {
                null
            }

            Log.d(TAG, "Timestamp filter: selectionClause=$selectionClause, selectionArgs=${selectionArgs?.contentToString()}")

            // Try with subscription_id column first, fallback without if it doesn't exist
            var cursor: android.database.Cursor? = null
            var hasSubscriptionIdColumn = false
            var subIdColumnName: String? = null

            // First try with subscription_id (column name varies by Android version)
            // Try different column names: "subscription_id", "sub_id", "sim_id"
            val columnNames = arrayOf("subscription_id", "sub_id", "sim_id")

            for (columnName in columnNames) {
                try {
                    val projectionWithSubId = arrayOf(
                        "_id", "address", "body", "date", "type", columnName
                    )
                    cursor = contentResolver.query(uri, projectionWithSubId, selectionClause, selectionArgs, "date DESC")
                    if (cursor != null) {
                        // Check if column exists
                        val subIdColumnIndex = cursor.getColumnIndex(columnName)
                        if (subIdColumnIndex >= 0) {
                            hasSubscriptionIdColumn = true
                            subIdColumnName = columnName
                            Log.d(TAG, "Query successful with column: $columnName")
                            break
                        } else {
                            cursor.close()
                            cursor = null
                        }
                    }
                } catch (e: Exception) {
                    Log.w(TAG, "Query with $columnName failed: ${e.message}")
                    cursor?.close()
                    cursor = null
                }
            }

            // Fallback without subscription_id if all attempts failed
            if (cursor == null) {
                try {
                    val projectionWithoutSubId = arrayOf(
                        "_id", "address", "body", "date", "type"
                    )
                    cursor = contentResolver.query(uri, projectionWithoutSubId, selectionClause, selectionArgs, "date DESC")
                    hasSubscriptionIdColumn = false
                    Log.d(TAG, "Query successful without subscription column")
                } catch (e2: Exception) {
                    Log.e(TAG, "Query without subscription column also failed: ${e2.message}")
                }
            }

            if (cursor == null) {
                Log.e(TAG, "Failed to query SMS - cursor is null after all attempts")
                promise.resolve(Arguments.createArray())
                return
            }

            val cursorCount = cursor.count
            Log.d(TAG, "Cursor count: $cursorCount, hasSubscriptionIdColumn: $hasSubscriptionIdColumn")

            if (cursorCount == 0) {
                Log.w(TAG, "Cursor returned 0 rows")
                cursor.close()
                promise.resolve(Arguments.createArray())
                return
            }

            val idIndex = cursor.getColumnIndex("_id")
            val addressIndex = cursor.getColumnIndex("address")
            val bodyIndex = cursor.getColumnIndex("body")
            val dateIndex = cursor.getColumnIndex("date")
            val typeIndex = cursor.getColumnIndex("type")
            val subIdIndex = if (hasSubscriptionIdColumn && subIdColumnName != null) {
                cursor.getColumnIndex(subIdColumnName)
            } else {
                -1
            }

            Log.d(TAG, "Column indices: id=$idIndex, address=$addressIndex, body=$bodyIndex, date=$dateIndex, type=$typeIndex, subId=$subIdIndex (column: $subIdColumnName)")

            // Track SIM slot distribution for debugging
            val slotDistribution = mutableMapOf<Int, Int>()
            val subIdDistribution = mutableMapOf<Long, Int>()
            val messages = Arguments.createArray()

            // Limit to 100 messages
            val maxMessages = 100
            var processedCount = 0

            while (cursor.moveToNext() && processedCount < maxMessages) {
                processedCount++
                val messageId = if (idIndex >= 0) cursor.getString(idIndex) else ""
                val address = if (addressIndex >= 0) cursor.getString(addressIndex) ?: "" else ""
                val body = if (bodyIndex >= 0) cursor.getString(bodyIndex) ?: "" else ""
                val timestamp = if (dateIndex >= 0) cursor.getDouble(dateIndex) else 0.0
                val type = if (typeIndex >= 0) cursor.getInt(typeIndex) else 0

                // Get subscription ID and map to SIM slot
                val subscriptionId = if (subIdIndex >= 0) {
                    try {
                        cursor.getLong(subIdIndex)
                    } catch (e: Exception) {
                        -1L
                    }
                } else {
                    -1L
                }

                // Track subscription ID distribution
                subIdDistribution[subscriptionId] = (subIdDistribution[subscriptionId] ?: 0) + 1

                // Map subscription ID to SIM slot index
                val simSlotIndex = when {
                    subscriptionId > 0 && simSlotMap.containsKey(subscriptionId.toString()) -> {
                        simSlotMap[subscriptionId.toString()]!!
                    }
                    subscriptionId == 0L && simSlotMap.containsKey("0") -> {
                        // Some devices use subscriptionId = 0 for default/first SIM
                        simSlotMap["0"]!!
                    }
                    else -> -1
                }

                // Track distribution
                slotDistribution[simSlotIndex] = (slotDistribution[simSlotIndex] ?: 0) + 1

                // Map type to string
                val messageType = when (type) {
                    Telephony.Sms.MESSAGE_TYPE_INBOX -> "inbox"
                    Telephony.Sms.MESSAGE_TYPE_SENT -> "sent"
                    1 -> "inbox"
                    2 -> "sent"
                    else -> "inbox"
                }

                // Log first few messages
                if (processedCount <= 5) {
                    Log.d(TAG, "SMS $processedCount: subId=$subscriptionId, slot=$simSlotIndex, sender=$address, timestamp=$timestamp")
                }

                messages.pushMap(Arguments.createMap().apply {
                    putString("_id", messageId)
                    putString("sender", address)
                    putString("message", body)
                    putDouble("timestamp", timestamp)
                    putString("type", messageType)
                    putInt("simSlotIndex", simSlotIndex)
                    putLong("subscriptionId", subscriptionId)
                })
            }

            cursor.close()

            Log.d(TAG, "Subscription ID distribution: $subIdDistribution")
            Log.d(TAG, "SIM slot distribution: $slotDistribution")
            Log.d(TAG, "SIM slot map used: $simSlotMap")
            Log.d(TAG, "Returning ${messages.size()} SMS messages (filtered by timestamp: ${lastSyncTimestamp != null})")

            promise.resolve(messages)
        } catch (e: Exception) {
            Log.e(TAG, "Failed to read SMS messages", e)
            promise.reject("ERROR", "Failed to read SMS messages: ${e.message}")
        }
    }

    /**
     * Get total SMS message count
     */
    @ReactMethod
    fun getSMSCount(promise: Promise) {
        try {
            if (reactApplicationContext.checkSelfPermission(Manifest.permission.READ_SMS) != PackageManager.PERMISSION_GRANTED) {
                promise.reject("PERMISSION_DENIED", "READ_SMS permission not granted")
                return
            }

            val contentResolver = reactApplicationContext.contentResolver
            val uri = Uri.parse("content://sms")
            val cursor = contentResolver.query(
                uri,
                arrayOf("_id"),
                null,
                null,
                null
            )

            val count = if (cursor != null) {
                try {
                    cursor.count
                } finally {
                    cursor.close()
                }
            } else {
                0
            }
            promise.resolve(count)
        } catch (e: Exception) {
            promise.reject("ERROR", "Failed to get SMS count: ${e.message}")
        }
    }

    /**
     * Get SMS counts by type (total, inbox, sent)
     * Returns efficient count query without fetching all messages
     */
    @ReactMethod
    fun getSMSCounts(promise: Promise) {
        try {
            if (reactApplicationContext.checkSelfPermission(Manifest.permission.READ_SMS) != PackageManager.PERMISSION_GRANTED) {
                promise.reject("PERMISSION_DENIED", "READ_SMS permission not granted")
                return
            }

            val contentResolver = reactApplicationContext.contentResolver
            val uri = Uri.parse("content://sms")

            // Get total count
            val totalCursor = contentResolver.query(uri, arrayOf("_id"), null, null, null)
            val total = if (totalCursor != null) {
                try { totalCursor.count } finally { totalCursor.close() }
            } else { 0 }

            // Get inbox count (type = 1)
            val inboxCursor = contentResolver.query(uri, arrayOf("_id"), "type = ?", arrayOf("1"), null)
            val inbox = if (inboxCursor != null) {
                try { inboxCursor.count } finally { inboxCursor.close() }
            } else { 0 }

            // Get sent count (type = 2)
            val sentCursor = contentResolver.query(uri, arrayOf("_id"), "type = ?", arrayOf("2"), null)
            val sent = if (sentCursor != null) {
                try { sentCursor.count } finally { sentCursor.close() }
            } else { 0 }

            val result = Arguments.createMap().apply {
                putInt("total", total)
                putInt("inbox", inbox)
                putInt("sent", sent)
            }
            promise.resolve(result)
        } catch (e: Exception) {
            promise.reject("ERROR", "Failed to get SMS counts: ${e.message}")
        }
    }

    /**
     * Get SMS counts filtered by SIM slot indices
     * Only counts SMS from registered/authorized SIMs
     * @param slotIndices - Comma-separated string of slot indices (e.g., "0,1")
     */
    @ReactMethod
    fun getSMSCountsBySlotIndices(slotIndices: String, promise: Promise) {
        try {
            if (reactApplicationContext.checkSelfPermission(Manifest.permission.READ_SMS) != PackageManager.PERMISSION_GRANTED) {
                promise.reject("PERMISSION_DENIED", "READ_SMS permission not granted")
                return
            }

            // Parse slot indices
            val slots = if (slotIndices.isNotEmpty()) {
                slotIndices.split(",").mapNotNull { it.trim().toIntOrNull() }.toSet()
            } else {
                emptySet()
            }

            Log.d(TAG, "getSMSCountsBySlotIndices: filtering by slots $slots")

            // If no slots specified, return all counts
            if (slots.isEmpty()) {
                getSMSCounts(promise)
                return
            }

            // Build SIM slot mapping
            val simSlotMap = buildSIMSlotMap()
            Log.d(TAG, "SIM slot map: $simSlotMap")

            val contentResolver = reactApplicationContext.contentResolver
            val uri = Uri.parse("content://sms")

            // Try to get subscription_id column
            var total = 0
            var inbox = 0
            var sent = 0

            // Try different column names for subscription_id
            val columnNames = arrayOf("subscription_id", "sub_id", "sim_id")
            var cursor: android.database.Cursor? = null
            var subIdColumnName: String? = null

            for (columnName in columnNames) {
                try {
                    val projection = arrayOf("_id", "type", columnName)
                    cursor = contentResolver.query(uri, projection, null, null, null)
                    if (cursor != null) {
                        val subIdIndex = cursor.getColumnIndex(columnName)
                        if (subIdIndex >= 0) {
                            subIdColumnName = columnName
                            break
                        } else {
                            cursor.close()
                            cursor = null
                        }
                    }
                } catch (e: Exception) {
                    cursor?.close()
                    cursor = null
                }
            }

            if (cursor != null && subIdColumnName != null) {
                // We have subscription_id column - filter by it
                val typeIndex = cursor.getColumnIndex("type")
                val subIdIndex = cursor.getColumnIndex(subIdColumnName)

                while (cursor.moveToNext()) {
                    val type = if (typeIndex >= 0) cursor.getInt(typeIndex) else 0
                    val subscriptionId = if (subIdIndex >= 0) {
                        try { cursor.getLong(subIdIndex) } catch (e: Exception) { -1L }
                    } else { -1L }

                    // Map subscription ID to slot index
                    val simSlotIndex = when {
                        subscriptionId > 0 && simSlotMap.containsKey(subscriptionId.toString()) -> {
                            simSlotMap[subscriptionId.toString()]!!
                        }
                        subscriptionId == 0L && simSlotMap.containsKey("0") -> {
                            simSlotMap["0"]!!
                        }
                        else -> -1
                    }

                    // Only count if slot is in our filter list
                    if (slots.contains(simSlotIndex)) {
                        total++
                        when (type) {
                            1 -> inbox++
                            2 -> sent++
                        }
                    }
                }
                cursor.close()
                Log.d(TAG, "SMS counts by slot indices: total=$total, inbox=$inbox, sent=$sent")
            } else {
                // No subscription_id column - cannot filter by SIM
                // Return all counts with a warning
                cursor?.close()
                Log.w(TAG, "Cannot filter SMS by slot - subscription_id column not available")

                // Fallback: return all counts
                val totalCursor = contentResolver.query(uri, arrayOf("_id"), null, null, null)
                total = if (totalCursor != null) {
                    try { totalCursor.count } finally { totalCursor.close() }
                } else { 0 }

                val inboxCursor = contentResolver.query(uri, arrayOf("_id"), "type = ?", arrayOf("1"), null)
                inbox = if (inboxCursor != null) {
                    try { inboxCursor.count } finally { inboxCursor.close() }
                } else { 0 }

                val sentCursor = contentResolver.query(uri, arrayOf("_id"), "type = ?", arrayOf("2"), null)
                sent = if (sentCursor != null) {
                    try { sentCursor.count } finally { sentCursor.close() }
                } else { 0 }
            }

            val result = Arguments.createMap().apply {
                putInt("total", total)
                putInt("inbox", inbox)
                putInt("sent", sent)
            }
            promise.resolve(result)

        } catch (e: Exception) {
            Log.e(TAG, "Failed to get SMS counts by slot indices", e)
            promise.reject("ERROR", "Failed to get SMS counts by slot indices: ${e.message}")
        }
    }

    /**
     * Build mapping from subscription ID to SIM slot index
     */
    private fun buildSIMSlotMap(): Map<String, Int> {
        val slotMap = mutableMapOf<String, Int>()

        try {
            if (reactApplicationContext.checkSelfPermission(Manifest.permission.READ_PHONE_STATE) != PackageManager.PERMISSION_GRANTED) {
                Log.w(TAG, "READ_PHONE_STATE permission not granted for SIM slot map")
                return slotMap
            }

            val subscriptionManager = reactApplicationContext.getSystemService(android.content.Context.TELEPHONY_SUBSCRIPTION_SERVICE)
                as? SubscriptionManager

            if (subscriptionManager == null) {
                Log.w(TAG, "SubscriptionManager not available")
                return slotMap
            }

            @Suppress("DEPRECATION")
            val subscriptionInfoList = subscriptionManager.activeSubscriptionInfoList

            if (subscriptionInfoList == null || subscriptionInfoList.isEmpty()) {
                Log.w(TAG, "No active subscriptions found")
                return slotMap
            }

            Log.d(TAG, "Found ${subscriptionInfoList.size} active subscriptions")

            for (info in subscriptionInfoList) {
                val subscriptionId = info.subscriptionId
                val slotIndex = info.simSlotIndex
                val iccId = info.iccId

                slotMap[subscriptionId.toString()] = slotIndex

                // Also map by ICCID for fallback
                if (iccId != null) {
                    slotMap[iccId] = slotIndex
                }

                Log.d(TAG, "SIM Slot Map: subId=$subscriptionId, slotIndex=$slotIndex, iccId=$iccId")
            }

            Log.d(TAG, "SIM slot map built with ${slotMap.size} entries")
        } catch (e: Exception) {
            Log.e(TAG, "Could not build SIM slot map: ${e.message}")
            e.printStackTrace()
        }

        return slotMap
    }
}