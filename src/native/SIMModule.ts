/**
 * Native module interface for SIM detection
 * This is the TypeScript interface for the Android native SIM module
 */

import { NativeModules, Platform } from 'react-native';
import { DeviceSIM } from '../models/SIM';

/**
 * Result of checking if a mobile number exists in device
 */
interface MobileNumberCheckResult {
  found: boolean;
  slotIndex?: number;
  phoneNumber?: string;
  carrierName?: string;
  message: string;
  deviceSIMNumbers?: string[];
}

/**
 * SIM info with phone number details
 */
interface SIMPhoneNumberInfo {
  slotIndex: number;
  phoneNumber: string | null;
  normalizedNumber: string | null;
  carrierName: string | null;
  hasNumber: boolean;
}

/**
 * Native SIM module interface
 */
interface SIMModuleInterface {
  /**
   * Get all SIM cards currently in the device
   */
  getDeviceSIMs(): Promise<DeviceSIM[]>;

  /**
   * Check if device has dual SIM capability
   */
  isDualSIMDevice(): Promise<boolean>;

  /**
   * Get count of active SIM cards
   */
  getActiveSIMCount(): Promise<number>;

  /**
   * Check if a specific mobile number exists in the device SIMs
   */
  checkMobileNumberInDevice(targetNumber: string): Promise<MobileNumberCheckResult>;

  /**
   * Get all phone numbers from device SIMs
   */
  getAllSIMPhoneNumbers(): Promise<SIMPhoneNumberInfo[]>;
}

// Get the native module
const { SIMModule } = NativeModules;

/**
 * SIM Detection Service
 */
export const SIMDetection = {
  /**
   * Get all SIM cards in the device
   */
  getDeviceSIMs: async (): Promise<DeviceSIM[]> => {
    if (Platform.OS !== 'android') {
      console.warn('SIM detection is only supported on Android');
      return [];
    }

    if (!SIMModule) {
      console.error('SIMModule native module not available');
      return [];
    }

    try {
      const sims = await SIMModule.getDeviceSIMs();
      return sims || [];
    } catch (error) {
      console.error('Error getting device SIMs:', error);
      return [];
    }
  },

  /**
   * Check if device has dual SIM capability
   */
  isDualSIMDevice: async (): Promise<boolean> => {
    if (Platform.OS !== 'android') {
      return false;
    }

    if (!SIMModule) {
      return false;
    }

    try {
      return await SIMModule.isDualSIMDevice();
    } catch (error) {
      console.error('Error checking dual SIM:', error);
      return false;
    }
  },

  /**
   * Get count of active SIM cards
   */
  getActiveSIMCount: async (): Promise<number> => {
    if (Platform.OS !== 'android') {
      return 0;
    }

    if (!SIMModule) {
      return 0;
    }

    try {
      return await SIMModule.getActiveSIMCount();
    } catch (error) {
      console.error('Error getting SIM count:', error);
      return 0;
    }
  },

  /**
   * Check if a specific mobile number exists in the device SIMs
   * Used for login validation to ensure user's assigned SIM is in the device
   */
  checkMobileNumberInDevice: async (targetNumber: string): Promise<MobileNumberCheckResult> => {
    if (Platform.OS !== 'android') {
      return {
        found: false,
        message: 'SIM detection is only supported on Android',
      };
    }

    if (!SIMModule) {
      return {
        found: false,
        message: 'SIM module not available',
      };
    }

    try {
      const result = await SIMModule.checkMobileNumberInDevice(targetNumber);
      return result;
    } catch (error: any) {
      console.error('Error checking mobile number in device:', error);
      return {
        found: false,
        message: error.message || 'Failed to check mobile number',
      };
    }
  },

  /**
   * Get all phone numbers from device SIMs
   */
  getAllSIMPhoneNumbers: async (): Promise<SIMPhoneNumberInfo[]> => {
    if (Platform.OS !== 'android') {
      return [];
    }

    if (!SIMModule) {
      return [];
    }

    try {
      const result = await SIMModule.getAllSIMPhoneNumbers();
      return result || [];
    } catch (error) {
      console.error('Error getting all SIM phone numbers:', error);
      return [];
    }
  },
};

export default SIMDetection;