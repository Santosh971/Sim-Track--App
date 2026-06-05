/**
 * WiFi Context - Manages WiFi speed monitoring state
 * UPDATED: Works with SIM-based auto-authentication
 * UPDATED: Includes battery optimization check for reliable background execution
 */

import React, { createContext, useContext, useState, useEffect, useCallback, useRef, ReactNode } from 'react';
import { WiFiService } from '../services/WiFiService';
import {
  WiFiStatus,
  SpeedTestResult,
  WiFiContextValue,
} from '../models/index';
import { checkAndPromptBatteryOptimization, isIgnoringBatteryOptimizations } from '../utils/batteryOptimization';

const WiFiContext = createContext<WiFiContextValue | undefined>(undefined);

interface WiFiProviderProps {
  children: ReactNode;
}

export const WiFiProvider: React.FC<WiFiProviderProps> = ({ children }) => {
  // State (UNCHANGED - backward compatible)
  const [deviceId, setDeviceId] = useState<string | null>(null);
  const [isActive, setIsActive] = useState(false);
  const [wifiId, setWifiId] = useState<string | null>(null);
  const [wifiName, setWifiName] = useState<string | null>(null);
  const [isMonitoring, setIsMonitoring] = useState(false);
  const [lastSpeedTest, setLastSpeedTest] = useState<SpeedTestResult | null>(null);
  const [status, setStatus] = useState<WiFiStatus>('idle');
  const [error, setError] = useState<string | null>(null);

  // NEW: Battery optimization state
  const [isBatteryOptimized, setIsBatteryOptimized] = useState(false);

  // NEW: Track if current WiFi is registered for this user/SIM
  const [isCurrentWifiRegistered, setIsCurrentWifiRegistered] = useState<boolean | null>(null);
  const [currentWifiSSID, setCurrentWifiSSID] = useState<string | null>(null);

  // NEW: Track if WiFi is connected but SSID unavailable (Location permission issue on Android 10+)
  const [isWifiConnectedButNoSSID, setIsWifiConnectedButNoSSID] = useState(false);

  // Track if initialized
  const initializedRef = useRef(false);
  const companyIdRef = useRef<string | null>(null);

  /**
   * Initialize WiFi monitoring
   * UPDATED: Uses SIM-based auto-authentication internally
   * UPDATED: Checks battery optimization status
   * UPDATED: Accepts optional preferredSimNumber for reinitialization
   * @param companyId - Company ID (kept for backward compatibility, not used in new flow)
   * @param preferredSimNumber - Optional SIM number to try first during authentication
   */
  const initialize = useCallback(async (companyId: string, preferredSimNumber?: string) => {

    setStatus('idle');
    setError(null);
    companyIdRef.current = companyId;

    try {
      // NEW: Check battery optimization status
      const batteryStatus = await checkAndPromptBatteryOptimization();
      setIsBatteryOptimized(!batteryStatus.isIgnoring);
      if (!batteryStatus.isIgnoring) {
        console.warn('[WiFiContext] Battery optimization is enabled. Background WiFi speed tests may be interrupted.');
      }

      // Call the updated WiFiService.initialize()
      // This now uses SIM-based auto-auth internally
      // Pass preferredSimNumber if provided (useful for reinitialization)
      const result = await WiFiService.initialize(companyId, preferredSimNumber);

      if (result.success) {
        // Get device info
        const deviceInfo = await WiFiService.getDeviceInfo();
        setDeviceId(deviceInfo.deviceId);
        setWifiId(deviceInfo.wifiId);

        if (result.isActive) {
          // Device is authenticated and active
          setIsActive(true);
          setStatus('active');

          // Get WiFi name from stored config
          const selectedSim = await WiFiService.getSelectedSimData();
          if (selectedSim && selectedSim.wifiConfig && selectedSim.wifiConfig.length > 0) {
            setWifiName(selectedSim.wifiConfig[0].wifiName || 'WiFi Network');
          }

          // Validate current WiFi against registered config
          await validateCurrentWifi();

        } else {
          // Authentication failed or not allowed
          setIsActive(false);
          setStatus('error');
          setError(result.message);
        }

        // Get last speed test if available
        const lastTest = await WiFiService.getLastSpeedTest();
        if (lastTest) {
          setLastSpeedTest(lastTest);
        }
      } else {
        setStatus('error');
        setError(result.message);
        setIsActive(false);
      }
    } catch (err: any) {
      console.error('[WiFiContext] Initialization error:', err);
      setStatus('error');
      setError(err.message || 'Failed to initialize WiFi monitoring');
      setIsActive(false);
    }

    initializedRef.current = true;
  }, []);

  /**
   * Validate current WiFi against registered config
   * Returns true if current WiFi is registered for this user/SIM
   */
  const validateCurrentWifi = useCallback(async (): Promise<{
    isRegistered: boolean;
    ssid: string | null;
    matchedConfig: any | null;
  }> => {
    console.log('[WiFiContext] Validating current WiFi...');

    try {
      // Get current WiFi info from device
      const wifiInfo = await WiFiService.getCurrentWiFiInfo();
      console.log('[WiFiContext] Current WiFi info:', {
        ssid: wifiInfo.ssid,
        bssid: wifiInfo.bssid,
        isConnected: wifiInfo.isConnected,
        hasValidSSID: wifiInfo.hasValidSSID,
      });

      // Check if connected to WiFi
      if (!wifiInfo.isConnected) {
        console.log('[WiFiContext] Not connected to WiFi');
        setIsCurrentWifiRegistered(false);
        setCurrentWifiSSID(null);
        setIsWifiConnectedButNoSSID(false);
        return { isRegistered: false, ssid: null, matchedConfig: null };
      }

      // Get registered WiFi config from stored SIM data
      const selectedSim = await WiFiService.getSelectedSimData();

      if (!selectedSim || !selectedSim.wifiConfig || selectedSim.wifiConfig.length === 0) {
        console.log('[WiFiContext] No WiFi config registered');
        setIsCurrentWifiRegistered(false);
        setCurrentWifiSSID(null);
        setIsWifiConnectedButNoSSID(false);
        return { isRegistered: false, ssid: null, matchedConfig: null };
      }

      // WiFi is connected and we have a registered config
      // Check if we have SSID (may be unavailable due to Location permission on Android 10+)
      if (!wifiInfo.hasValidSSID || !wifiInfo.ssid) {
        // WiFi is connected but SSID is unavailable (likely Location permission issue on Android 10+)
        // Since we have a registered WiFi config and WiFi is connected, consider it active
        // The WiFi service will use the registered config for metrics
        console.log('[WiFiContext] WiFi connected but SSID unavailable - using registered config');
        console.log('[WiFiContext] Registered WiFi config exists, considering as Active');
        setIsCurrentWifiRegistered(true);
        setCurrentWifiSSID(selectedSim.wifiConfig[0].ssid || selectedSim.wifiConfig[0].wifiName || 'WiFi Network');
        setIsWifiConnectedButNoSSID(true);
        return {
          isRegistered: true,
          ssid: selectedSim.wifiConfig[0].ssid || null,
          matchedConfig: selectedSim.wifiConfig[0]
        };
      }

      // WiFi is connected and we have SSID
      setIsWifiConnectedButNoSSID(false);
      setCurrentWifiSSID(wifiInfo.ssid);

      // Log registered configs for debugging
      console.log('[WiFiContext] Registered WiFi configs:', selectedSim.wifiConfig.map((c: any) => ({
        ssid: c.ssid,
        bssid: c.bssid,
        wifiName: c.wifiName,
      })));

      // Check if current WiFi matches any registered config
      const matchedConfig = WiFiService.matchWiFiWithConfig(
        wifiInfo.ssid,
        wifiInfo.bssid,
        selectedSim.wifiConfig
      );

      const isRegistered = matchedConfig !== null;
      console.log('[WiFiContext] WiFi validation result:', {
        isRegistered,
        currentSSID: wifiInfo.ssid,
        currentBSSID: wifiInfo.bssid,
        matchedSSID: matchedConfig?.ssid,
        matchedBSSID: matchedConfig?.bssid,
      });

      setIsCurrentWifiRegistered(isRegistered);
      return { isRegistered, ssid: wifiInfo.ssid, matchedConfig };
    } catch (err: any) {
      console.error('[WiFiContext] Error validating current WiFi:', err);
      setIsCurrentWifiRegistered(false);
      setIsWifiConnectedButNoSSID(false);
      return { isRegistered: false, ssid: null, matchedConfig: null };
    }
  }, []);

  /**
   * Stop background monitoring
   * FIXED: Now properly awaits the async stopBackgroundMonitoring
   * NOTE: Defined before reinitialize to avoid "used before declaration" error
   */
  const stopMonitoring = useCallback(async () => {
    console.log('[WiFiContext] Stopping background monitoring...');
    setIsMonitoring(false);

    try {
      await WiFiService.stopBackgroundMonitoring();
      console.log('[WiFiContext] Background monitoring stopped successfully');
    } catch (err: any) {
      console.error('[WiFiContext] Failed to stop background monitoring:', err);
    }
  }, []);

  /**
   * Reinitialize WiFi monitoring
   * Clears all stored data and re-authenticates with the server
   * Use this when switching WiFi networks to get updated config from admin panel
   * UPDATED: Now preserves the previously used SIM number and tries it first during re-auth
   */
  const reinitialize = useCallback(async (companyId: string) => {
    console.log('[WiFiContext] Reinitializing WiFi monitoring...');

    // Stop any active monitoring
    stopMonitoring();

    // Clear current state
    setDeviceId(null);
    setWifiId(null);
    setWifiName(null);
    setIsActive(false);
    setLastSpeedTest(null);
    setStatus('idle');
    setError(null);
    setIsCurrentWifiRegistered(null);
    setCurrentWifiSSID(null);
    setIsWifiConnectedButNoSSID(false);

    try {
      // Clear stored WiFi data and get the previously used SIM number
      const previousSimNumber = await WiFiService.clearSelectedSimData();
      console.log('[WiFiContext] Cleared stored WiFi data, previous SIM:', previousSimNumber || 'none');

      // Re-initialize (will re-authenticate with server)
      // Pass the previous SIM number as preferred for re-auth
      await initialize(companyId, previousSimNumber || undefined);

      // Validate current WiFi after reinitialization
      const wifiValidation = await validateCurrentWifi();
      console.log('[WiFiContext] WiFi validation result:', wifiValidation);

      console.log('[WiFiContext] Reinitialization complete');
    } catch (err: any) {
      console.error('[WiFiContext] Reinitialization error:', err);
      setStatus('error');
      setError(err.message || 'Failed to reinitialize WiFi monitoring');
    }
  }, [initialize, stopMonitoring, validateCurrentWifi]);

  /**
   * Refresh device status
   * UPDATED: Validates token and checks SIM status
   */
  const refreshStatus = useCallback(async () => {
    if (!deviceId) return;

    try {
      // Validate device token
      const validation = await WiFiService.validateDevice();

      if (validation.valid) {
        setIsActive(true);
        setStatus('active');

        // Get WiFi name from stored config
        const selectedSim = await WiFiService.getSelectedSimData();
        if (selectedSim) {
          setWifiId(selectedSim.simId);
          if (selectedSim.wifiConfig && selectedSim.wifiConfig.length > 0) {
            setWifiName(selectedSim.wifiConfig[0].wifiName || 'WiFi Network');
          }
        }
      } else {
        setIsActive(false);
        if (status !== 'error') {
          setStatus('idle');
        }
      }
    } catch (err: any) {
      console.error('[WiFiContext] Refresh status error:', err);
    }
  }, [deviceId, status]);

  /**
   * Run a manual speed test
   * FIXED: Better error handling for WiFi connection issues
   */
  const runSpeedTest = useCallback(async (): Promise<SpeedTestResult> => {

    try {
      const result = await WiFiService.performSpeedTest();
      setLastSpeedTest(result);

      // Submit if device is active (wifiId check removed - validation is done in service)
      if (isActive) {
        const submitResult = await WiFiService.submitMetrics(result);
        if (!submitResult.success) {
          console.warn('[WiFiContext] Metrics submission failed:', submitResult.message);
          // Don't throw error here - speed test was successful, just submission failed
          // The user can see the speed test results
        } else {
          console.log('[WiFiContext] Metrics submitted successfully');
        }
      } else {
        console.warn('[WiFiContext] Device not active, skipping metrics submission');
      }

      return result;
    } catch (err: any) {
      console.error('[WiFiContext] Speed test error:', err);
      // Set error state for UI to display
      setError(err.message || 'Speed test failed');
      throw err;
    }
  }, [isActive]);

  /**
   * Start background monitoring
   * FIXED: Now properly awaits the async startBackgroundMonitoring
   */
  const startMonitoring = useCallback(async () => {
    if (!isActive) {
      console.warn('[WiFiContext] Cannot start monitoring - device not active');
      return;
    }

    console.log('[WiFiContext] Starting background monitoring...');
    setIsMonitoring(true);

    try {
      await WiFiService.startBackgroundMonitoring();
      console.log('[WiFiContext] Background monitoring started successfully');
    } catch (err: any) {
      console.error('[WiFiContext] Failed to start background monitoring:', err);
      setIsMonitoring(false);
      setError(err.message || 'Failed to start background monitoring');
    }
  }, [isActive]);

  /**
   * Start status polling (when waiting for approval)
   * @deprecated - Not needed with SIM-based auth, kept for backward compatibility
   */
  const startStatusPolling = useCallback(() => {
    console.log('[WiFiContext] Status polling called - not needed in SIM-based auth');
    // In SIM-based auth, if initialization succeeded, we're already active
    // No polling needed
  }, []);

  // Auto-start monitoring when active
  useEffect(() => {
    if (status === 'active' && !isMonitoring && initializedRef.current) {
      startMonitoring();
    }
  }, [status, isMonitoring, startMonitoring]);

  // No polling needed in SIM-based auth - removed polling effect

  // Cleanup on unmount
  useEffect(() => {
    return () => {
      WiFiService.stopBackgroundMonitoring();
      WiFiService.stopStatusPolling();
    };
  }, []);

  // Context value (backward compatible)
  const value: WiFiContextValue = {
    deviceId,
    isActive,
    wifiId,
    wifiName,
    isMonitoring,
    lastSpeedTest,
    status,
    error,
    isCurrentWifiRegistered,
    currentWifiSSID,
    isWifiConnectedButNoSSID,
    initialize,
    reinitialize,
    startMonitoring,
    stopMonitoring,
    runSpeedTest,
    refreshStatus,
    validateCurrentWifi,
  };

  return <WiFiContext.Provider value={value}>{children}</WiFiContext.Provider>;
};

/**
 * Custom hook to use WiFi context
 */
export const useWiFi = (): WiFiContextValue => {
  const context = useContext(WiFiContext);
  if (context === undefined) {
    throw new Error('useWiFi must be used within a WiFiProvider');
  }
  return context;
};