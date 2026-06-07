/**
 * Sync Service - Orchestrates call log synchronization by SIM
 * Uses simId (MongoDB ObjectId) for API calls
 *
 * API: POST /call-logs/sync
 * Body: { simId: "69e5dff3d62bf4c942ea733f", callLogs: [...] }
 * Max call logs per request: 500
 */

import { callLogApi } from '../api/index';
import { StorageService } from './StorageService';
import { CallLogService } from './CallLogService';
import { SIMManager } from './SIMManager';
import { OfflineQueue } from '../storage/index';
import { toAPICallLog, APICallLog, DeviceCallLog, MatchedSIM } from '../models/index';
import BackgroundSync from '../native/BackgroundSyncModule';

// Maximum call logs per API request (backend limit)
const MAX_LOGS_PER_REQUEST = 500;

// Sync lock to prevent multiple simultaneous syncs
let isSyncInProgress = false;
let syncLockTime = 0;
const SYNC_LOCK_TIMEOUT = 5 * 60 * 1000; // 5 minutes timeout for sync lock

export interface SyncResult {
  success: boolean;
  synced: number;
  failed: number;
  message: string;
  error?: string;
  simResults?: Record<string, SyncResult>;
}

/**
 * Sync Service for call log synchronization by SIM
 */
export const SyncService = {
  /**
   * Sync call logs to backend by SIM
   * Syncs call logs for each matched SIM separately using simId
   */
  async sync(): Promise<SyncResult> {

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

    // Check if sync lock is stale (stuck for more than 5 minutes)
    const now = Date.now();
    if (isSyncInProgress && (now - syncLockTime) > SYNC_LOCK_TIMEOUT) {
      isSyncInProgress = false;
    }

    // Prevent multiple simultaneous syncs
    if (isSyncInProgress) {
      return {
        success: false,
        synced: 0,
        failed: 0,
        message: 'Sync already in progress. Please wait.',
      };
    }

    // Acquire sync lock
    isSyncInProgress = true;
    syncLockTime = Date.now();

    try {
      // Get matched SIMs
      const matchedSIMs = await SIMManager.getMatchedSIMs();
    

      if (matchedSIMs.length === 0) {
        // Fall back to legacy sync if no matched SIMs
        return this.legacySync();
      }

      // Sync each SIM using simId
      return this.syncAllSIMs(matchedSIMs);
    } catch (error: any) {
      console.error('[SyncService] Sync error:', error);

      // If server returns 403 (data sync disabled), update local state
      if (error.response?.status === 403) {
        console.warn('[SyncService] Data sync is disabled (403), updating local state');
        await StorageService.setDataSyncEnabled(false);
        return {
          success: false,
          synced: 0,
          failed: 0,
          message: 'Data sync is disabled for your account. Contact your admin to re-enable it.',
        };
      }

      const pendingCount = await OfflineQueue.getPendingCount();

      return {
        success: false,
        synced: 0,
        failed: pendingCount,
        message: 'Failed to sync call logs.',
        error: error.message || 'Unknown error',
      };
    } finally {
      // Release sync lock
      isSyncInProgress = false;
    }
  },

  /**
   * Sync call logs for all matched SIMs individually
   * Uses simId (MongoDB ObjectId) for API calls
   *
   * IMPORTANT: Only syncs for PHYSICAL SIMs (isFromDevice: true)
   * Virtual SIMs are NOT synced to prevent data from wrong device
   */
  async syncAllSIMs(matchedSIMs: MatchedSIM[]): Promise<SyncResult> {
    const simResults: Record<string, SyncResult> = {};
    let totalSynced = 0;
    let totalFailed = 0;
    let hasErrors = false;

    // ONLY sync for physical SIMs (isFromDevice: true)
    // Virtual SIMs (isFromDevice: false) should NOT be synced
    // because the registered SIM is not physically present in the device
    const physicalSIMs = matchedSIMs.filter(sim => sim.isActive && sim.isFromDevice);
    const virtualSIMs = matchedSIMs.filter(sim => sim.isActive && !sim.isFromDevice);

    console.log('[SyncService] Physical SIMs:', physicalSIMs.length, 'Virtual SIMs:', virtualSIMs.length);

    if (virtualSIMs.length > 0) {
      console.warn('[SyncService] WARNING: Virtual SIMs detected (registered SIM not in device). These will NOT be synced.');
    }

    if (physicalSIMs.length === 0) {
      const hasVirtualSIMs = virtualSIMs.length > 0;
      return {
        success: false,
        synced: 0,
        failed: 0,
        message: hasVirtualSIMs
          ? 'Your registered SIM is not detected in this device. Please insert the correct SIM to sync data.'
          : 'No active SIMs available for sync. Please ensure SIMs are registered.',
      };
    }

    // Sync for each physical SIM only
    for (const sim of physicalSIMs) {
      const result = await this.syncBySIM(sim);
      simResults[sim.simId] = result;

      if (result.success) {
        totalSynced += result.synced;
      } else {
        totalFailed += result.failed;
        hasErrors = true;
      }
    }

    // Update last sync timestamp
    await StorageService.setLastSync(Date.now());

    return {
      success: !hasErrors,
      synced: totalSynced,
      failed: totalFailed,
      message: hasErrors
        ? `Synced ${totalSynced} logs, ${totalFailed} failed`
        : `Successfully synced call logs`,
      simResults,
    };
  },

  /**
   * Sync call logs for a specific SIM using simId
   * API: POST /call-logs/sync
   * Batches logs into groups of 500 to avoid network errors
   *
   * FIXED: Filters call logs by SIM slot index to prevent duplicates
   */
  async syncBySIM(sim: MatchedSIM): Promise<SyncResult> {
    try {
      // Check if data sync is disabled before syncing
      const dataSyncEnabled = await StorageService.isDataSyncEnabled();
      if (!dataSyncEnabled) {
        return {
          success: false,
          synced: 0,
          failed: 0,
          message: 'Data sync is disabled for your account. Contact your admin to re-enable it.',
        };
      }

      console.log(`[SyncService] ========== SYNC BY SIM: ${sim.simId} ==========`);
      console.log(`[SyncService] SIM: ${sim.mobileNumber}, Slot Index: ${sim.slotIndex}`);

      // Step 1: Get last sync timestamp for this SIM
      const lastSyncTimestamp = await StorageService.getLastSync(sim.simId);
      console.log(`[SyncService] Last sync timestamp:`, lastSyncTimestamp ? new Date(lastSyncTimestamp).toISOString() : 'none');

      // Step 2: Record the "sync started" time BEFORE fetching logs
      const syncStartedAt = Date.now();
      console.log(`[SyncService] Sync started at: ${new Date(syncStartedAt).toISOString()}`);

      // Step 3: Get new call logs from device (filtered by SIM slot)
      // Use getCallLogsBySlotIndices to filter logs by SIM slot
      const slotIndex = sim.slotIndex ?? -1;
      console.log(`[SyncService] Fetching call logs for slot index: ${slotIndex}`);

      let newLogs: DeviceCallLog[] = [];
      try {
        if (slotIndex >= 0) {
          // Filter by specific SIM slot
          newLogs = await CallLogService.getCallLogsBySlotIndices([slotIndex], lastSyncTimestamp);
        } else {
          // Unknown slot - fetch all logs and filter out those with known slots
          const allLogs = await CallLogService.getCallLogs(lastSyncTimestamp);
          // Only include logs with unknown slot index (-1)
          newLogs = allLogs.filter(log => (log.simSlotIndex ?? -1) === -1);
        }
      } catch (fetchError: any) {
        console.error(`[SyncService] Error fetching call logs:`, fetchError.message);
        return {
          success: false,
          synced: 0,
          failed: 0,
          message: 'Failed to read call logs from device: ' + fetchError.message,
        };
      }

      console.log(`[SyncService] Fetched ${newLogs.length} new call logs for SIM ${sim.mobileNumber}`);

      // Step 4: Filter out any logs with timestamp >= syncStartedAt
      // These are logs that arrived during sync - they'll be synced next time
      const filteredLogs = newLogs.filter(log => {
        const logTimestamp = log.timestamp;
        return logTimestamp < syncStartedAt;
      });

      console.log(`[SyncService] After timestamp filter: ${filteredLogs.length} logs to sync`);

      if (filteredLogs.length === 0) {
        // Update last sync time even if no logs
        await StorageService.setLastSync(syncStartedAt, sim.simId);
        return {
          success: true,
          synced: 0,
          failed: 0,
          message: 'No new call logs to sync.',
        };
      }

      // Get offline queue (these are already filtered by SIM)
      const queuedLogs = await OfflineQueue.getAPIQueue();

      // Convert to API format
      const allLogs: APICallLog[] = [
        ...queuedLogs,
        ...filteredLogs.map(log => toAPICallLog(log)),
      ];

      // Use simId (MongoDB ObjectId) for API call
      const simId = sim.simId;

      // Batch logs to avoid network errors (max 500 per request)
      const batches = this.batchLogs(allLogs, MAX_LOGS_PER_REQUEST);

      let totalSynced = 0;
      let totalFailed = 0;
      let hasError = false;

      for (let i = 0; i < batches.length; i++) {
        const batch = batches[i];
        console.log(`[SyncService] Processing batch ${i + 1}/${batches.length} with ${batch.length} logs`);

        try {
          // Call API with simId (MongoDB ObjectId)
          const response = await callLogApi.sync(simId, batch);

          if (response.success) {
            totalSynced += response.data?.synced || batch.length;
            console.log(`[SyncService] Batch ${i + 1} synced: ${response.data?.synced || batch.length} logs`);
          } else {
            totalFailed += batch.length;
            hasError = true;
            console.error(`[SyncService] Batch ${i + 1} failed:`, response.message);
          }
        } catch (error: any) {
          // If server returns 403 (data sync disabled), update local state and stop syncing
          if (error.response?.status === 403) {
            console.warn('[SyncService] Data sync is disabled (403), updating local state');
            await StorageService.setDataSyncEnabled(false);
            return {
              success: false,
              synced: 0,
              failed: 0,
              message: 'Data sync is disabled for your account. Contact your admin to re-enable it.',
            };
          }
          totalFailed += batch.length;
          hasError = true;
          console.error(`[SyncService] Batch ${i + 1} error:`, error.message);
        }
      }

      // Clear offline queue on success
      if (totalSynced > 0) {
        await OfflineQueue.clear();
      }

      // Update last sync timestamp for this SIM
      await StorageService.setLastSync(syncStartedAt, sim.simId);
      console.log(`[SyncService] Updated last sync for ${sim.mobileNumber} to ${new Date(syncStartedAt).toISOString()}`);

      return {
        success: !hasError,
        synced: totalSynced,
        failed: totalFailed,
        message: hasError
          ? `Partially synced: ${totalSynced} success, ${totalFailed} failed`
          : `Successfully synced ${totalSynced} call logs`,
      };
    } catch (error: any) {
      console.error(`[SyncService] Sync error for SIM ${sim.simId}:`, error);
      // If server returns 403 (data sync disabled), update local state
      if (error.response?.status === 403) {
        console.warn('[SyncService] Data sync is disabled (403), updating local state');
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
        message: error.message || 'Sync failed',
        error: error.message,
      };
    }
  },

  /**
   * Batch logs into groups of specified size
   */
  batchLogs(logs: APICallLog[], batchSize: number): APICallLog[][] {
    const batches: APICallLog[][] = [];
    for (let i = 0; i < logs.length; i += batchSize) {
      batches.push(logs.slice(i, i + batchSize));
    }
    return batches;
  },

  /**
   * Legacy sync for backwards compatibility
   * Uses simId from first available SIM
   */
  async legacySync(): Promise<SyncResult> {
    console.log('[SyncService] Using legacy sync...');
    try {
      // Try to get simId from stored matched SIMs
      const matchedSIMs = await SIMManager.getMatchedSIMs();
      let simId: string | null = null;

      if (matchedSIMs.length > 0) {
        simId = matchedSIMs[0].simId;
      }

      if (!simId) {
        console.log('[SyncService] No simId available for sync');
        return {
          success: false,
          synced: 0,
          failed: 0,
          message: 'No SIM ID available. Cannot sync. Please login again to detect SIMs.',
        };
      }

      // Get offline queue first
      const queuedLogs = await OfflineQueue.getAPIQueue();

      // Get new call logs from device since last sync
      const lastSyncTimestamp = await StorageService.getLastSync();
      const newLogs = await CallLogService.getCallLogs(lastSyncTimestamp);

      // Combine queued and new logs
      const allLogsToSync: APICallLog[] = [...queuedLogs, ...newLogs.map(toAPICallLog)];

      if (allLogsToSync.length === 0) {
        // Update last sync time even if no logs
        await StorageService.setLastSync(Date.now());
        return {
          success: true,
          synced: 0,
          failed: 0,
          message: 'No new call logs to sync.',
        };
      }

      console.log(`[SyncService] Legacy syncing ${allLogsToSync.length} logs for SIM ${simId}`);

      // Batch logs
      const batches = this.batchLogs(allLogsToSync, MAX_LOGS_PER_REQUEST);
      let totalSynced = 0;
      let totalFailed = 0;
      let hasError = false;

      for (let i = 0; i < batches.length; i++) {
        const batch = batches[i];
        console.log(`[SyncService] Legacy batch ${i + 1}/${batches.length}`);

        try {
          const response = await callLogApi.sync(simId, batch);

          if (response.success) {
            totalSynced += response.data?.synced || batch.length;
          } else {
            totalFailed += batch.length;
            hasError = true;
          }
        } catch (error: any) {
          // If server returns 403 (data sync disabled), update local state and stop syncing
          if (error.response?.status === 403) {
            console.warn('[SyncService] Data sync is disabled (403) in legacy sync, updating local state');
            await StorageService.setDataSyncEnabled(false);
            return {
              success: false,
              synced: 0,
              failed: 0,
              message: 'Data sync is disabled for your account. Contact your admin to re-enable it.',
            };
          }
          totalFailed += batch.length;
          hasError = true;
          console.error(`[SyncService] Legacy batch error:`, error.message);
        }
      }

      // Clear offline queue on success
      if (totalSynced > 0) {
        await OfflineQueue.clear();
      }

      // Update last sync timestamp
      await StorageService.setLastSync(Date.now());

      return {
        success: !hasError,
        synced: totalSynced,
        failed: totalFailed,
        message: hasError
          ? `Partially synced: ${totalSynced} success, ${totalFailed} failed`
          : `Successfully synced  call logs`,
      };
    } catch (error: any) {
      console.error('[SyncService] Legacy sync error:', error);

      // If server returns 403 (data sync disabled), update local state
      if (error.response?.status === 403) {
        console.warn('[SyncService] Data sync is disabled (403) in legacy sync, updating local state');
        await StorageService.setDataSyncEnabled(false);
        return {
          success: false,
          synced: 0,
          failed: 0,
          message: 'Data sync is disabled for your account. Contact your admin to re-enable it.',
        };
      }

      const pendingCount = await OfflineQueue.getPendingCount();

      return {
        success: false,
        synced: 0,
        failed: pendingCount,
        message: 'Failed to sync call logs.',
        error: error.message || 'Unknown error',
      };
    }
  },

  /**
   * Initialize SIM-based sync
   * Should be called after login to set up SIM IDs for background sync
   */
  async initializeSIMSync(): Promise<void> {
    try {
      console.log('[SyncService] Initializing SIM sync...');

      // Detect and match SIMs
      const result = await SIMManager.detectAndMatchSIMs();

      // Store SIM IDs for background sync
      const simIds = result.matchedSIMs
        .filter(m => m.isActive)
        .map(m => m.simId);

      // Store in native preferences for background sync
      if (simIds.length > 0) {
        await BackgroundSync.setValidSIMIds(simIds);
        console.log('[SyncService] Set', simIds.length, 'SIM IDs for background sync:', simIds);
      }
    } catch (error) {
      console.error('[SyncService] Error initializing SIM sync:', error);
    }
  },

  /**
   * Get pending logs count
   */
  async getPendingCount(): Promise<number> {
    return OfflineQueue.getPendingCount();
  },

  /**
   * Get last sync timestamp
   */
  async getLastSync(): Promise<number | null> {
    return StorageService.getLastSync();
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
   * Clear sync data (for debugging)
   */
  async clearSyncData(): Promise<void> {
    await StorageService.removeLastSync();
    await OfflineQueue.clear();
  },
};

export default SyncService;