/**
 * SMS Service - Handles reading and syncing SMS messages
 * Uses simNumber (phone number) for API calls
 *
 * API: POST /sms/sync
 * Body: { simNumber: "+919175745760", messages: [...] }
 */

import { Platform } from 'react-native';
import { smsApi } from '../api/index';
import { DeviceSMS, APISMS, toAPISMS, SMSSyncResult } from '../models/index';
import { StorageService } from './StorageService';
import { SIMManager } from './SIMManager';
import SMSModule from '../native/SMSModule';

// Storage key for last SMS sync (deprecated - using StorageService now)
const LAST_SMS_SYNC_KEY = 'last_sms_sync_timestamp';

// Maximum messages per API request (reduced to prevent timeouts)
const MAX_MESSAGES_PER_REQUEST = 50;

// Sync lock to prevent multiple simultaneous syncs
let isSyncInProgress = false;
let syncLockTime = 0;
const SYNC_LOCK_TIMEOUT = 2 * 60 * 1000; // 2 minutes timeout for sync lock (reduced from 5)

/**
 * Reset the sync lock (for recovery from stuck state)
 * Can be called manually if sync appears stuck
 */
export const resetSyncLock = () => {
  isSyncInProgress = false;
  syncLockTime = 0;
};

/**
 * Check if sync is currently in progress
 */
export const isSyncing = () => isSyncInProgress;

/**
 * SMS Service for reading and syncing SMS messages
 */
export const SMSService = {
  /**
   * Check if SMS permissions are granted
   */
  async checkPermissions(): Promise<{ readSms: boolean; readPhoneState: boolean }> {
    if (Platform.OS !== 'android') {
      return { readSms: false, readPhoneState: false };
    }
    return await SMSModule.checkPermissions();
  },

  /**
   * Request SMS permissions
   */
  async requestPermissions(): Promise<{ readSms: boolean; readPhoneState: boolean }> {
    if (Platform.OS !== 'android') {
      return { readSms: false, readPhoneState: false };
    }
    return await SMSModule.requestPermissions();
  },

  /**
   * Get SMS messages from device
   * @param lastSyncTimestamp - Optional timestamp to filter messages after this time (prevents duplicates)
   */
  async getSMSMessages(lastSyncTimestamp?: number): Promise<DeviceSMS[]> {
    if (Platform.OS !== 'android') {
      console.warn('[SMSService] SMS reading is only available on Android');
      return [];
    }

    try {
      // Check permissions first
      const permissions = await this.checkPermissions();
      if (!permissions.readSms) {
        console.warn('[SMSService] READ_SMS permission not granted. Please grant SMS permission in app settings.');
        console.warn('[SMSService] To grant: Go to Settings > Apps > SIM Management > Permissions > SMS');
        return [];
      }

      // First check total SMS count on device
      const totalCount = await SMSModule.getSMSCount();

      if (totalCount === 0) {
        return [];
      }

      // Use timestamp filtering to prevent duplicate syncs
      // Pass lastSyncTimestamp to native module for SQL-level filtering
      console.log('[SMSService] Fetching SMS with timestamp filter:', lastSyncTimestamp ? new Date(lastSyncTimestamp).toISOString() : 'none');

      const messages = await SMSModule.getSMSMessages(lastSyncTimestamp);

      // Log sample messages for debugging
      if (messages.length > 0) {
        // Log slot distribution
        const slotDistribution: Record<number, number> = {};
        for (const msg of messages) {
          const slot = msg.simSlotIndex ?? -1;
          slotDistribution[slot] = (slotDistribution[slot] || 0) + 1;
        }
        console.log('[SMSService] SMS simSlotIndex distribution:', slotDistribution);
        console.log('[SMSService] Fetched messages count:', messages.length);

        // Log first 3 messages
        messages.slice(0, 3).forEach((msg, idx) => {
          console.log(`[SMSService] Message ${idx + 1}:`, {
            id: msg._id,
            sender: msg.sender,
            subId: msg.subscriptionId,
            slot: msg.simSlotIndex,
            type: msg.type,
            timestamp: new Date(msg.timestamp).toISOString(),
          });
        });
      } else {
        console.log('[SMSService] No new SMS messages to sync (filtered by timestamp or no messages available)');
      }

      // Convert native timestamp (number in ms) to ISO string for DeviceSMS
      return messages.map(msg => ({
        _id: msg._id,
        sender: msg.sender,
        message: msg.message,
        timestamp: new Date(msg.timestamp).toISOString(),
        type: msg.type,
        simSlotIndex: msg.simSlotIndex,
        subscriptionId: msg.subscriptionId,
      }));
    } catch (error: any) {
      console.error('[SMSService] Error getting SMS messages:', error);
      return [];
    }
  },

  /**
   * Get total SMS count on device
   */
  async getSMSCount(): Promise<number> {
    if (Platform.OS !== 'android') {
      return 0;
    }
    return await SMSModule.getSMSCount();
  },

  /**
   * Get SMS counts by type (total, inbox, sent)
   * Efficient method that doesn't require fetching all messages
   */
  async getSMSCounts(): Promise<{ total: number; inbox: number; sent: number }> {
    if (Platform.OS !== 'android') {
      return { total: 0, inbox: 0, sent: 0 };
    }

    try {
      const counts = await SMSModule.getSMSCounts();
      return counts;
    } catch (error) {
      console.error('[SMSService] Error getting SMS counts:', error);
      return { total: 0, inbox: 0, sent: 0 };
    }
  },

  /**
   * Get SMS messages filtered by SIM slot indices
   * Only returns messages from SIMs that are registered/authorized
   * @param slotIndices - Array of SIM slot indices to filter by
   */
  async getSMSMessagesBySlotIndices(slotIndices: number[]): Promise<DeviceSMS[]> {
    const allMessages = await this.getSMSMessages();

    // If no slot indices provided, return all messages (fallback)
    if (slotIndices.length === 0) {
      console.log('[SMSService] No slot indices provided, returning all messages');
      return allMessages;
    }

    // Debug: Log distribution
    const distribution: Record<number, number> = {};
    for (const msg of allMessages) {
      const slot = msg.simSlotIndex ?? -1;
      distribution[slot] = (distribution[slot] || 0) + 1;
    }
    console.log('[SMSService] SMS simSlotIndex distribution:', distribution);

    // Filter messages by slot indices
    const filteredMessages = allMessages.filter(msg => {
      const slotIndex = msg.simSlotIndex ?? -1;
      return slotIndices.includes(slotIndex);
    });

    console.log(`[SMSService] Filtered ${filteredMessages.length} of ${allMessages.length} messages for slot indices: ${slotIndices.join(', ')}`);

    // If filtering returned 0 results and all messages have simSlotIndex: -1,
    // the device cannot determine which SIM each message belongs to.
    // In this case, return ALL messages with a warning - user should still be able to see their messages.
    if (filteredMessages.length === 0 && allMessages.length > 0) {
      const unknownSlotCount = distribution[-1] || 0;
      const totalWithKnownSlot = allMessages.length - unknownSlotCount;

      if (unknownSlotCount === allMessages.length || totalWithKnownSlot === 0) {
        // All messages have unknown slot (-1)
        // Device cannot determine which SIM each message belongs to
        // Return ALL messages with a warning - better UX than showing nothing
        console.warn('[SMSService] WARNING: Device cannot determine SMS SIM slot. Showing all messages.');
        return allMessages;
      }
    }

    return filteredMessages;
  },

  /**
   * Get SMS counts filtered by SIM slot indices
   * Uses efficient native query instead of fetching all messages
   * @param slotIndices - Array of SIM slot indices to filter by
   */
  async getSMSCountsBySlotIndices(slotIndices: number[]): Promise<{ total: number; inbox: number; sent: number }> {
    if (Platform.OS !== 'android') {
      return { total: 0, inbox: 0, sent: 0 };
    }

    try {
      // Convert slot indices array to comma-separated string for native module
      const slotIndicesStr = slotIndices.join(',');
      console.log('[SMSService] Getting SMS counts for slot indices:', slotIndicesStr);

      // Use native method for efficient counting
      const counts = await SMSModule.getSMSCountsBySlotIndices(slotIndicesStr);
      console.log('[SMSService] SMS counts from native:', counts);
      return counts;
    } catch (error) {
      console.error('[SMSService] Error getting SMS counts by slot indices:', error);
      // Fallback: calculate from loaded messages
      const filteredMessages = await this.getSMSMessagesBySlotIndices(slotIndices);
      return {
        total: filteredMessages.length,
        inbox: filteredMessages.filter(m => m.type === 'inbox').length,
        sent: filteredMessages.filter(m => m.type === 'sent').length,
      };
    }
  },

  /**
   * Sync SMS messages to backend for all active SIMs
   * API: POST /sms/sync
   *
   * Syncs for all physical SIMs, but filters messages by SIM slot to prevent duplicates.
   * Each SIM only gets messages that belong to it (based on simSlotIndex).
   * Messages with unknown slot index (-1) are synced ONLY ONCE with the first SIM.
   *
   * Uses phone number from company SIM data as identifier.
   */
  async sync(): Promise<SMSSyncResult> {

    // Check if data sync is disabled for this user
    const dataSyncEnabled = await StorageService.isDataSyncEnabled();
    if (!dataSyncEnabled) {
      return {
        success: false,
        synced: 0,
        failed: 0,
        message: 'Data sync is disabled for your account. Contact your admin to re-enable it.',
      };
    }

    // Check if sync lock is stale (stuck for more than timeout)
    const now = Date.now();
    if (isSyncInProgress && syncLockTime > 0) {
      const lockAge = now - syncLockTime;

      if (lockAge > SYNC_LOCK_TIMEOUT) {
        isSyncInProgress = false;
        syncLockTime = 0;
      }
    }

    // Prevent multiple simultaneous syncs
    if (isSyncInProgress) {
      return {
        success: false,
        synced: 0,
        failed: 0,
        message: 'SMS sync already in progress. Please wait.',
      };
    }

    // Acquire sync lock
    isSyncInProgress = true;
    syncLockTime = Date.now();

    if (Platform.OS !== 'android') {
      isSyncInProgress = false;
      syncLockTime = 0;
      return {
        success: false,
        synced: 0,
        failed: 0,
        message: 'SMS sync only available on Android',
      };
    }

    try {
      // Check permissions FIRST
      const permissions = await this.checkPermissions();

      if (!permissions.readSms) {
        console.error('[SMSService] READ_SMS permission NOT granted');
        return {
          success: false,
          synced: 0,
          failed: 0,
          message: 'READ_SMS permission not granted. Grant SMS permission in app settings.',
        };
      }


      // Get matched SIMs
      const matchedSIMs = await SIMManager.getMatchedSIMs();

      if (matchedSIMs.length === 0) {
        return {
          success: false,
          synced: 0,
          failed: 0,
          message: 'No SIMs available for SMS sync.',
        };
      }

      // ONLY sync for physical SIMs (isFromDevice: true)
      // Virtual SIMs (isFromDevice: false) should NOT be synced
      // because the registered SIM is not physically present in the device
      const physicalSIMs = matchedSIMs.filter(sim => sim.isActive && sim.isFromDevice);
      const virtualSIMs = matchedSIMs.filter(sim => sim.isActive && !sim.isFromDevice);

      console.log('[SMSService] Physical SIMs:', physicalSIMs.length, 'Virtual SIMs:', virtualSIMs.length);

      if (virtualSIMs.length > 0) {
        console.warn('[SMSService] WARNING: Virtual SIMs detected (registered SIM not in device). These will NOT be synced.');
      }

      if (physicalSIMs.length === 0) {
        const hasVirtualSIMs = virtualSIMs.length > 0;
        return {
          success: false,
          synced: 0,
          failed: 0,
          message: hasVirtualSIMs
            ? 'Your registered SIM is not detected in this device. Please insert the correct SIM to sync SMS.'
            : 'No active SIMs available for SMS sync. Please ensure SIMs are registered.',
        };
      }

      // Track synced messages with unknown slot index to prevent duplicates
      // Messages with unknown slot (-1) will only be synced once with the first SIM
      let unknownSlotMessagesSynced = false;

      // Sync for each physical SIM
      let totalSynced = 0;
      let totalFailed = 0;
      let hasErrors = false;

      for (const sim of physicalSIMs) {
        const result = await this.syncBySimNumber(sim.phoneNumber, sim.slotIndex, unknownSlotMessagesSynced);

        // After first SIM syncs unknown slot messages, don't sync them again
        if (result.syncedUnknown) {
          unknownSlotMessagesSynced = true;
        }

        if (result.success) {
          totalSynced += result.synced;
        } else {
          totalFailed += result.failed;
          hasErrors = true;
        }
      }

      return {
        success: !hasErrors,
        synced: totalSynced,
        failed: totalFailed,
        message: hasErrors
          ? `Synced ${totalSynced} SMS, ${totalFailed} failed`
          : `Successfully synced ${totalSynced} SMS messages`,
      };
    } catch (error: any) {
      console.error('[SMSService] ========== SMS SYNC ERROR ==========');
      console.error('[SMSService] Error:', error?.message || error);
      console.error('[SMSService] Stack:', error?.stack);

      // If server returns 403 (data sync disabled), update local state
      if (error.response?.status === 403) {
        console.warn('[SMSService] Data sync is disabled (403), updating local state');
        await StorageService.setDataSyncEnabled(false);
        return {
          success: false,
          synced: 0,
          failed: 0,
          message: 'Data sync is disabled for your account. Contact your admin to re-enable it.',
        };
      }

      return {
        success: false,
        synced: 0,
        failed: 0,
        message: 'Failed to sync SMS: ' + (error?.message || 'Unknown error'),
        error: error?.message,
      };
    } finally {
      // Always release sync lock
      isSyncInProgress = false;
      syncLockTime = 0;
    }
  },

  /**
   * Sync SMS messages for a specific SIM using simNumber
   * API: POST /sms/sync
   * FIXED: Uses "sync started" timestamp to prevent duplicates and message loss
   * FIXED: Filters messages by SIM slot to prevent syncing same message for multiple SIMs
   *
   * @param simNumber - The phone number of the SIM to sync for
   * @param slotIndex - The slot index of this SIM (0 for SIM1, 1 for SIM2, -1 if unknown)
   * @param excludeUnknownSlot - If true, skip messages with unknown slot index (-1)
   *                              This prevents syncing the same "unknown" messages for multiple SIMs
   */
  async syncBySimNumber(
    simNumber: string,
    slotIndex: number = -1,
    excludeUnknownSlot: boolean = false
  ): Promise<SMSSyncResult & { syncedUnknown?: boolean }> {
    try {
      // Check if data sync is disabled before syncing
      const dataSyncEnabled = await StorageService.isDataSyncEnabled();
      if (!dataSyncEnabled) {
        return {
          success: false,
          synced: 0,
          failed: 0,
          message: 'Data sync is disabled for your account.',
        };
      }

      console.log(`[SMSService] ========== SYNC BY SIM NUMBER: ${simNumber} ==========`);
      console.log(`[SMSService] Slot index: ${slotIndex}, Exclude unknown: ${excludeUnknownSlot}`);

      // Step 1: Get last sync timestamp for this SIM
      const lastSyncTimestamp = await StorageService.getLastSMSSyncTimestamp(simNumber);
      console.log(`[SMSService] Last sync timestamp for ${simNumber}:`, lastSyncTimestamp ? new Date(lastSyncTimestamp).toISOString() : 'none');

      // Step 2: Record the "sync started" time BEFORE fetching messages
      // This prevents missing messages that arrive during sync
      const syncStartedAt = Date.now();
      console.log(`[SMSService] Sync started at: ${new Date(syncStartedAt).toISOString()}`);

      // Step 3: Get SMS messages from device (filtered by timestamp)
      let deviceMessages: DeviceSMS[] = [];
      try {
        deviceMessages = await this.getSMSMessages(lastSyncTimestamp || undefined);
      } catch (fetchError: any) {
        console.error(`[SMSService] Error fetching SMS:`, fetchError.message);
        return {
          success: false,
          synced: 0,
          failed: 0,
          message: 'Failed to read SMS from device: ' + fetchError.message,
          syncedUnknown: false,
        };
      }

      if (deviceMessages.length === 0) {
        console.log(`[SMSService] No new SMS messages to sync for ${simNumber}`);
        // Still update the timestamp so we don't keep checking old messages
        await StorageService.setLastSMSSyncTimestamp(syncStartedAt, simNumber);
        return {
          success: true,
          synced: 0,
          failed: 0,
          message: 'No new SMS messages to sync.',
          syncedUnknown: false,
        };
      }

      console.log(`[SMSService] Fetched ${deviceMessages.length} messages from device`);

      // Step 4: Filter messages by SIM slot index
      // This is the KEY fix to prevent duplicates:
      // - Messages with known slot index (0, 1, etc.) are synced only for their matching SIM
      // - Messages with unknown slot (-1) are synced only ONCE with the first SIM
      let filteredBySIM = deviceMessages;
      let hasUnknownSlotMessages = false;

      if (slotIndex >= 0) {
        // We have a valid slot index, filter by it
        const beforeFilter = deviceMessages.length;
        filteredBySIM = deviceMessages.filter(msg => {
          const msgSlotIndex = msg.simSlotIndex ?? -1;

          // Message has known slot - only include if it matches this SIM
          if (msgSlotIndex >= 0) {
            return msgSlotIndex === slotIndex;
          }

          // Message has unknown slot (-1)
          // If excludeUnknownSlot is true, skip these (they were synced by first SIM)
          // If excludeUnknownSlot is false, include them (this is the first SIM)
          if (excludeUnknownSlot) {
            return false; // Skip unknown slot messages
          } else {
            hasUnknownSlotMessages = true;
            return true; // Include unknown slot messages
          }
        });
        console.log(`[SMSService] Filtered ${beforeFilter} messages to ${filteredBySIM.length} for SIM slot ${slotIndex}`);
        if (hasUnknownSlotMessages) {
          console.log(`[SMSService] Included unknown slot messages (will not sync again for other SIMs)`);
        }
      } else {
        // No slot index available - sync all messages
        console.log(`[SMSService] No slot index available, syncing all ${deviceMessages.length} messages`);
      }

      // Step 5: Filter out any messages with timestamp >= syncStartedAt
      // These are messages that arrived after we started syncing - they'll be synced next time
      const messagesToSync = filteredBySIM.filter(msg => {
        const msgTimestamp = new Date(msg.timestamp).getTime();
        return msgTimestamp < syncStartedAt;
      });

      console.log(`[SMSService] After timestamp filter: ${messagesToSync.length} messages to sync`);

      if (messagesToSync.length === 0) {
        // Still update timestamp to prevent re-checking
        await StorageService.setLastSMSSyncTimestamp(syncStartedAt, simNumber);
        return {
          success: true,
          synced: 0,
          failed: 0,
          message: 'No new SMS messages to sync.',
          syncedUnknown: hasUnknownSlotMessages,
        };
      }

      // Limit to 100 messages to prevent timeout issues
      const limitedMessages = messagesToSync.slice(0, 100);

      // Convert to API format
      const messages: APISMS[] = limitedMessages.map(toAPISMS);

      // Step 6: Sync with timeout
      let totalSynced = 0;
      let hasError = false;
      let errorMessage = '';

      try {
        // Add timeout wrapper
        const timeoutPromise = new Promise<null>((_, reject) => {
          setTimeout(() => reject(new Error('SMS sync timeout')), 60000);
        });

        const response = await Promise.race([
          smsApi.sync(simNumber, messages),
          timeoutPromise
        ]) as any;

        if (response && response.success) {
          totalSynced = response.data?.synced || response.data?.inserted || limitedMessages.length;

          // Step 7: Update last sync timestamp to "sync started" time on successful sync
          await StorageService.setLastSMSSyncTimestamp(syncStartedAt, simNumber);
          console.log(`[SMSService] Updated last sync timestamp for ${simNumber} to ${new Date(syncStartedAt).toISOString()}`);
        } else {
          hasError = true;
          errorMessage = response?.message || 'API returned error';
          console.error(`[SMSService] Sync failed:`, errorMessage);
        }
      } catch (syncError: any) {
        console.error(`[SMSService] Sync error:`, syncError.message);
        hasError = true;
        errorMessage = syncError.message || 'Sync failed';
      }

      return {
        success: !hasError,
        synced: totalSynced,
        failed: hasError ? limitedMessages.length - totalSynced : 0,
        message: hasError
          ? `Sync failed: ${errorMessage}`
          : `Successfully synced ${totalSynced} SMS messages`,
        syncedUnknown: hasUnknownSlotMessages,
      };
    } catch (error: any) {
      console.error(`[SMSService] ========== SYNC ERROR ==========`);
      console.error(`[SMSService] Error:`, error.message);

      // If server returns 403 (data sync disabled), update local state
      if (error.response?.status === 403) {
        console.warn('[SMSService] Data sync is disabled (403), updating local state');
        await StorageService.setDataSyncEnabled(false);
        return {
          success: false,
          synced: 0,
          failed: 0,
          message: 'Data sync is disabled for your account. Contact your admin to re-enable it.',
        };
      }

      return {
        success: false,
        synced: 0,
        failed: 0,
        message: 'SMS sync failed: ' + (error.message || 'Unknown error'),
        error: error.message,
        syncedUnknown: false,
      };
    }
  },

  /**
   * Sync provided SMS messages (for manual/testing purposes)
   * Use this when you have SMS data from another source
   */
  async syncMessages(simNumber: string, messages: DeviceSMS[]): Promise<SMSSyncResult> {

    try {
      if (messages.length === 0) {
        return {
          success: true,
          synced: 0,
          failed: 0,
          message: 'No SMS messages to sync.',
        };
      }

      // Convert to API format
      const apiMessages = messages.map(toAPISMS);

      // Batch messages if needed
      const batches = this.batchMessages(apiMessages, MAX_MESSAGES_PER_REQUEST);
      let totalSynced = 0;
      let totalFailed = 0;
      let hasError = false;

      for (const batch of batches) {
        const response = await smsApi.sync(simNumber, batch);

        if (response.success) {
          totalSynced += response.data?.synced || batch.length;
        } else {
          totalFailed += batch.length;
          hasError = true;
        }
      }

      return {
        success: !hasError,
        synced: totalSynced,
        failed: totalFailed,
        message: hasError
          ? `Partially synced: ${totalSynced} success, ${totalFailed} failed`
          : `Successfully synced SMS messages`,
      };
    } catch (error: any) {
      console.error(`[SMSService] Sync messages error:`, error);
      // If server returns 403 (data sync disabled), update local state
      if (error.response?.status === 403) {
        console.warn('[SMSService] Data sync is disabled (403), updating local state');
        await StorageService.setDataSyncEnabled(false);
        return {
          success: false,
          synced: 0,
          failed: 0,
          message: 'Data sync is disabled for your account. Contact your admin to re-enable it.',
        };
      }
      return {
        success: false,
        synced: 0,
        failed: messages.length,
        message: error.message || 'SMS sync failed',
        error: error.message,
      };
    }
  },

  /**
   * Batch messages into groups of specified size
   */
  batchMessages(messages: APISMS[], batchSize: number): APISMS[][] {
    const batches: APISMS[][] = [];
    for (let i = 0; i < messages.length; i += batchSize) {
      batches.push(messages.slice(i, i + batchSize));
    }
    return batches;
  },

  /**
   * Get last SMS sync timestamp for a specific SIM
   */
  async getLastSMSSyncTimestamp(simNumber?: string): Promise<number | null> {
    return StorageService.getLastSMSSyncTimestamp(simNumber);
  },

  /**
   * Set last SMS sync timestamp for a specific SIM
   */
  async setLastSMSSyncTimestamp(timestamp: number, simNumber?: string): Promise<void> {
    return StorageService.setLastSMSSyncTimestamp(timestamp, simNumber);
  },

  /**
   * Clear last SMS sync timestamp (useful for testing or if corrupted)
   */
  async clearLastSMSSyncTimestamp(simNumber?: string): Promise<void> {
    return StorageService.removeLastSMSSyncTimestamp(simNumber);
  },

  /**
   * Get last SMS sync timestamp (legacy method - kept for backward compatibility)
   * @deprecated Use getLastSMSSyncTimestamp instead
   */
  async getLastSync(): Promise<number | null> {
    const timestamp = await StorageService.getItem(LAST_SMS_SYNC_KEY);
    return timestamp ? parseInt(timestamp, 10) : null;
  },

  /**
   * Clear last SMS sync timestamp (legacy method)
   * @deprecated Use clearLastSMSSyncTimestamp instead
   */
  async clearLastSync(): Promise<void> {
    await StorageService.removeItem(LAST_SMS_SYNC_KEY);
  },

  /**
   * Format last sync time for display
   */
  formatLastSync(timestamp: number | null): string {
    if (!timestamp) return 'Never';

    const date = new Date(timestamp);
    const now = new Date();
    const diffMs = now.getTime() - date.getTime();
    const diffMins = Math.floor(diffMs / 60000);
    const diffHours = Math.floor(diffMins / 60);
    const diffDays = Math.floor(diffHours / 24);

    if (diffMins < 1) return 'Just now';
    if (diffMins < 60) return `${diffMins} min ago`;
    if (diffHours < 24) return `${diffHours} hour${diffHours > 1 ? 's' : ''} ago`;
    if (diffDays < 7) return `${diffDays} day${diffDays > 1 ? 's' : ''} ago`;

    return date.toLocaleDateString();
  },

  /**
   * NEW: Sync SMS only for the registered/authenticated SIM
   * This function gets the registered SIM number from WiFi or Call Automation
   * and syncs SMS only for that specific SIM, not all SIMs.
   *
   * @returns Promise<SMSSyncResult> - Result of the sync operation
   */
  async syncForRegisteredSimOnly(): Promise<SMSSyncResult> {
    console.log('[SMSService] ========== SYNC FOR REGISTERED SIM ONLY ==========');

    // Check if data sync is disabled for this user
    const dataSyncEnabled = await StorageService.isDataSyncEnabled();
    if (!dataSyncEnabled) {
      return {
        success: false,
        synced: 0,
        failed: 0,
        message: 'Data sync is disabled for your account.',
      };
    }

    // Check if sync is already in progress
    const now = Date.now();
    if (isSyncInProgress) {
      const lockAge = now - syncLockTime;
      if (lockAge < 60000) {
        console.log('[SMSService] Sync already in progress, skipping...');
        return {
          success: false,
          synced: 0,
          failed: 0,
          message: 'SMS sync already in progress. Please wait.',
        };
      } else {
        // Lock is stale, reset it
        isSyncInProgress = false;
        syncLockTime = 0;
      }
    }

    try {
      // Acquire sync lock
      isSyncInProgress = true;
      syncLockTime = Date.now();

      // Check permissions
      const permissions = await this.checkPermissions();
      if (!permissions.readSms) {
        console.error('[SMSService] READ_SMS permission NOT granted');
        isSyncInProgress = false;
        syncLockTime = 0;
        return {
          success: false,
          synced: 0,
          failed: 0,
          message: 'READ_SMS permission not granted. Grant SMS permission in app settings.',
        };
      }

      // Step 1: Get the registered SIM number
      const registeredSimNumber = await this.getRegisteredSimNumber();

      if (!registeredSimNumber) {
        console.log('[SMSService] No registered SIM found, falling back to sync all SIMs');
        isSyncInProgress = false;
        syncLockTime = 0;
        // Fallback to regular sync if no registered SIM
        return this.sync();
      }

      console.log('[SMSService] Registered SIM number:', registeredSimNumber);

      // Step 2: Verify this SIM is in matched SIMs
      const matchedSIMs = await SIMManager.getMatchedSIMs();
      const registeredSIM = matchedSIMs.find(
        sim => this.normalizePhoneNumber(sim.phoneNumber) === this.normalizePhoneNumber(registeredSimNumber)
      );

      if (!registeredSIM) {
        console.warn('[SMSService] Registered SIM not found in matched SIMs');
        console.log('[SMSService] Available matched SIMs:', matchedSIMs.map(s => s.phoneNumber));
        isSyncInProgress = false;
        syncLockTime = 0;
        return {
          success: false,
          synced: 0,
          failed: 0,
          message: 'Registered SIM not found in device. Please re-authenticate.',
        };
      }

      if (!registeredSIM.isActive) {
        console.warn('[SMSService] Registered SIM is not active');
        isSyncInProgress = false;
        syncLockTime = 0;
        return {
          success: false,
          synced: 0,
          failed: 0,
          message: 'Registered SIM is not active.',
        };
      }

      console.log('[SMSService] Syncing SMS for registered SIM only:', registeredSIM.phoneNumber);
      console.log('[SMSService] SIM slot index:', registeredSIM.slotIndex);

      // Step 3: Sync only for the registered SIM
      // Pass slotIndex and excludeUnknownSlot=false (this is the only SIM being synced, so include all messages)
      const result = await this.syncBySimNumber(registeredSIM.phoneNumber, registeredSIM.slotIndex, false);

      // Release sync lock
      isSyncInProgress = false;
      syncLockTime = 0;

      return result;

    } catch (error: any) {
      console.error('[SMSService] Sync for registered SIM error:', error);
      isSyncInProgress = false;
      syncLockTime = 0;

      // If server returns 403 (data sync disabled), update local state
      if (error.response?.status === 403) {
        console.warn('[SMSService] Data sync is disabled (403), updating local state');
        await StorageService.setDataSyncEnabled(false);
        return {
          success: false,
          synced: 0,
          failed: 0,
          message: 'Data sync is disabled for your account. Contact your admin to re-enable it.',
        };
      }

      return {
        success: false,
        synced: 0,
        failed: 0,
        message: 'Failed to sync SMS: ' + (error?.message || 'Unknown error'),
        error: error?.message,
      };
    }
  },

  /**
   * Get the registered/authenticated SIM number
   * Checks WiFi authentication first, then Call Automation
   *
   * @returns Promise<string | null> - The registered SIM number or null if not found
   */
  async getRegisteredSimNumber(): Promise<string | null> {
    try {
      // First, try to get from WiFi authentication
      const wifiSimNumber = await this.getWifiRegisteredSim();
      if (wifiSimNumber) {
        console.log('[SMSService] Found registered SIM from WiFi:', wifiSimNumber);
        return wifiSimNumber;
      }

      // Second, try to get from Call Automation
      const callAutoSimNumber = await this.getCallAutomationSim();
      if (callAutoSimNumber) {
        console.log('[SMSService] Found registered SIM from Call Automation:', callAutoSimNumber);
        return callAutoSimNumber;
      }

      console.log('[SMSService] No registered SIM found from WiFi or Call Automation');
      return null;

    } catch (error: any) {
      console.error('[SMSService] Error getting registered SIM:', error);
      return null;
    }
  },

  /**
   * Get registered SIM from WiFi authentication
   */
  async getWifiRegisteredSim(): Promise<string | null> {
    try {
      // Import WiFiService dynamically to avoid circular dependency
      const { WiFiService } = require('./WiFiService');
      const selectedSim = await WiFiService.getSelectedSimData();

      if (selectedSim && selectedSim.simNumber) {
        console.log('[SMSService] WiFi registered SIM:', selectedSim.simNumber);
        return selectedSim.simNumber;
      }

      return null;
    } catch (error: any) {
      console.log('[SMSService] No WiFi registered SIM:', error.message);
      return null;
    }
  },

  /**
   * Get registered SIM from Call Automation
   */
  async getCallAutomationSim(): Promise<string | null> {
    try {
      // Import CallAutomationService dynamically to avoid circular dependency
      const CallAutomationService = require('./CallAutomationService').default;
      const status = await CallAutomationService.getStatus();

      if (status && status.simPhoneNumber) {
        console.log('[SMSService] Call Automation SIM:', status.simPhoneNumber);
        return status.simPhoneNumber;
      }

      return null;
    } catch (error: any) {
      console.log('[SMSService] No Call Automation SIM:', error.message);
      return null;
    }
  },

  /**
   * Normalize phone number for comparison
   */
  normalizePhoneNumber(phoneNumber: string | null): string {
    if (!phoneNumber) return '';

    // Remove all non-numeric characters
    let cleaned = phoneNumber.replace(/[^0-9]/g, '');

    // Remove leading country code
    if (cleaned.length > 10) {
      if (cleaned.startsWith('91') && cleaned.length === 12) {
        cleaned = cleaned.substring(2);
      } else if (cleaned.startsWith('1') && cleaned.length === 11) {
        cleaned = cleaned.substring(1);
      } else {
        cleaned = cleaned.slice(-10);
      }
    }

    return cleaned;
  },

  /**
   * Reset the sync lock (for recovery from stuck state)
   * Call this if SMS sync appears stuck
   */
  resetSyncLock,

  /**
   * Check if sync is currently in progress
   */
  isSyncing,
};

export default SMSService;