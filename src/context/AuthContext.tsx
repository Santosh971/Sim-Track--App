/**
 * Authentication Context - Manages auth state for the app
 * Updated for Email OTP authentication
 * Updated: Added mobile number validation during login
 * Updated: Added manual SIM selection support
 */

import React, { createContext, useContext, useState, useEffect, useCallback, ReactNode } from 'react';
import { User } from '../models/index';
import { AuthService, AuthState } from '../services/AuthService';
import { StorageService } from '../services/StorageService';
import { SecureStorageService } from '../services/SecureStorageService';
import { SIMManager } from '../services/SIMManager';
import BackgroundSync from '../native/BackgroundSyncModule';

interface MobileValidationError {
  type: 'NO_MOBILE_ASSIGNED' | 'MOBILE_NOT_IN_DEVICE' | 'PERMISSION_DENIED' | 'UNKNOWN_ERROR';
  message: string;
  assignedMobile?: string;
  deviceSIMNumbers?: string[];
  deviceSIMs?: Array<{
    slotIndex: number;
    carrierName: string | null;
    phoneNumber: string | null;
    iccid: string | null;
  }>;
}

interface AuthContextValue extends AuthState {
  login: (email: string) => Promise<{ success: boolean; message: string; expiresAt?: string }>;
  verifyOTP: (otp: string) => Promise<{ success: boolean; message: string; user?: User; mobileValidationError?: MobileValidationError }>;
  verifyOTPWithSIM: (otp: string, selectedSIM?: { slotIndex: number; carrierName: string | null; iccid: string | null }) => Promise<{ success: boolean; message: string; user?: User; mobileValidationError?: MobileValidationError }>;
  resendOTP: () => Promise<{ success: boolean; message: string }>;
  logout: () => Promise<void>;
  refreshAuth: () => Promise<void>;
  refreshUserProfile: () => Promise<void>;
  pendingUserData: { user: User; token: string } | null;
  clearPendingUserData: () => void;
}

const AuthContext = createContext<AuthContextValue | undefined>(undefined);

interface AuthProviderProps {
  children: ReactNode;
}

export const AuthProvider: React.FC<AuthProviderProps> = ({ children }) => {
  const [user, setUser] = useState<User | null>(null);
  const [token, setToken] = useState<string | null>(null);
  const [email, setEmail] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [pendingUserData, setPendingUserData] = useState<{ user: User; token: string } | null>(null);

  // Initialize auth state from storage
  const refreshAuth = useCallback(async () => {
    try {
      const state = await AuthService.getAuthState();
      setUser(state.user);
      setToken(state.token);
      setEmail(state.email);
      // Persist dataSync flag from stored user profile to AsyncStorage
      // This ensures the sync context has the correct dataSync state on app start
      if (state.user) {
        await StorageService.setDataSyncEnabled(state.user.dataSync !== false);
      }
    } catch (error) {
      console.error('Error refreshing auth state:', error);
    } finally {
      setIsLoading(false);
    }
  }, []);

  // Fetch fresh user profile from server and update local state
  const refreshUserProfile = useCallback(async () => {
    try {
      console.log('[AuthContext] Fetching fresh user profile from server...');
      const result = await AuthService.validateSession();
      if (result.valid && result.user) {
        setUser(result.user);
        // Persist dataSync flag from server profile to AsyncStorage
        // This ensures admin changes to dataSync propagate to the mobile app
        try {
          await StorageService.setDataSyncEnabled(result.user.dataSync !== false);
        } catch (e) {
          console.error('[AuthContext] Error persisting dataSync flag:', e);
        }
        console.log('[AuthContext] User profile updated:', result.user.name, result.user.email);
      } else {
        console.log('[AuthContext] Session invalid or no user data');
      }
    } catch (error) {
      console.error('[AuthContext] Error refreshing user profile:', error);
    }
  }, []);

  useEffect(() => {
    refreshAuth();
  }, [refreshAuth]);

  // Send OTP to email
  const login = useCallback(async (emailAddress: string) => {
    try {
      const result = await AuthService.sendOTP(emailAddress);
      if (result.success) {
        setEmail(emailAddress);
      }
      return result;
    } catch (error) {
      console.error('Login error:', error);
      throw error;
    }
  }, []);

  // Verify OTP
  const verifyOTP = useCallback(async (otp: string) => {
    try {
      const result = await AuthService.verifyOTP(otp);
      if (result.success && result.user) {
        // ─── MOBILE NUMBER VALIDATION ───
        // Validate that user's assigned mobile number exists in device SIMs
        if (result.user.mobileNumber) {
          console.log('[AuthContext] Validating mobile number:', result.user.mobileNumber);

          const mobileCheck = await SIMManager.checkMobileNumberInDevice(result.user.mobileNumber);

          if (!mobileCheck.found) {
            // Mobile number not found in device - get device SIMs for manual selection
            console.warn('[AuthContext] Mobile number validation failed:', mobileCheck.message);

            // Get all device SIMs for manual selection
            const deviceSIMs = await SIMManager.getDeviceSIMs();

            // Get device SIM numbers for error message
            const deviceSIMNumbers = deviceSIMs
              .filter(sim => sim.phoneNumber)
              .map(sim => sim.phoneNumber)
              .filter((num): num is string => num !== null);

            // Store pending user data for later use after manual SIM selection
            const token = await SecureStorageService.getToken();
            setPendingUserData({ user: result.user, token: token || '' });

            return {
              success: false,
              message: `Your assigned mobile number was not found in this device. Please select your SIM manually.`,
              mobileValidationError: {
                type: 'MOBILE_NOT_IN_DEVICE' as const,
                message: mobileCheck.message,
                assignedMobile: result.user.mobileNumber,
                deviceSIMNumbers: deviceSIMNumbers.length > 0 ? deviceSIMNumbers : undefined,
                deviceSIMs: deviceSIMs.map(sim => ({
                  slotIndex: sim.slotIndex,
                  carrierName: sim.carrierName,
                  phoneNumber: sim.phoneNumber,
                  iccid: sim.iccid,
                })),
              },
            };
          }

          console.log('[AuthContext] Mobile number validated - found in SIM slot:', mobileCheck.slotIndex);
        } else {
          // User has no mobile number assigned
          // This could be admin/super_admin - allow login but warn
          console.log('[AuthContext] User has no mobile number assigned - allowing login (may be admin account)');
        }
        // ─── END MOBILE VALIDATION ───

        setUser(result.user);
        setToken(await SecureStorageService.getToken());

        // Persist dataSync flag from server profile to AsyncStorage
        try {
          await StorageService.setDataSyncEnabled(result.user.dataSync !== false);
        } catch (e) {
          console.error('[AuthContext] Error persisting dataSync flag:', e);
        }

        // Store mobile number from user profile for legacy sync fallback
        if (result.user.mobileNumber) {
          await StorageService.setMobileNumber(result.user.mobileNumber);
        }

        // Store email in AsyncStorage
        if (result.user.email) {
          await StorageService.setEmail(result.user.email);
        }

        // Store mobile number and email in native prefs IMMEDIATELY (before navigation)
        // This ensures background sync has the credentials it needs
        try {
          if (result.user.mobileNumber) {
            await BackgroundSync.setMobileNumber(result.user.mobileNumber);
            console.log('[AuthContext] Mobile number stored in native prefs');
          }
          if (result.user.email) {
            await BackgroundSync.setUserEmail(result.user.email);
            console.log('[AuthContext] Email stored in native prefs');
          }
        } catch (nativeErr) {
          console.error('[AuthContext] Error storing in native prefs:', nativeErr);
        }

        // Initialize SIM detection in background (non-blocking)
        // This prevents UI freeze after login
        AuthService.initializeSIMs()
          .then(() => {
            console.log('[AuthContext] SIM detection complete');
            // Set up background sync with SIM IDs after detection
            SIMManager.getValidSIMIds()
              .then(validSIMIds => {
                if (validSIMIds.length > 0) {
                  BackgroundSync.setValidSIMIds(validSIMIds);
                  console.log('[AuthContext] Set', validSIMIds.length, 'SIM IDs for background sync');
                }
              })
              .catch(err => console.error('[AuthContext] Error setting SIM IDs:', err));
          })
          .catch(error => console.error('[AuthContext] Error initializing SIM sync:', error));
      }
      return result;
    } catch (error) {
      console.error('Verify OTP error:', error);
      throw error;
    }
  }, []);

  // Verify OTP with manually selected SIM (for manual SIM selection flow)
  const verifyOTPWithSIM = useCallback(async (
    otp: string,
    selectedSIM?: { slotIndex: number; carrierName: string | null; iccid: string | null }
  ) => {
    try {
      // If we have pending user data from a previous OTP verification, use it
      if (pendingUserData && selectedSIM) {
        console.log('[AuthContext] Using pending user data with selected SIM:', selectedSIM);

        // Store the selected SIM info
        await StorageService.setSelectedSIM(selectedSIM);

        // Set user and token
        setUser(pendingUserData.user);
        setToken(pendingUserData.token);

        // Persist dataSync flag from server profile to AsyncStorage
        try {
          await StorageService.setDataSyncEnabled(pendingUserData.user.dataSync !== false);
        } catch (e) {
          console.error('[AuthContext] Error persisting dataSync flag:', e);
        }

        // Store mobile number from user profile
        if (pendingUserData.user.mobileNumber) {
          await StorageService.setMobileNumber(pendingUserData.user.mobileNumber);
        }

        // Store email in AsyncStorage
        if (pendingUserData.user.email) {
          await StorageService.setEmail(pendingUserData.user.email);
        }

        // Store mobile number and email in native prefs IMMEDIATELY (before navigation)
        try {
          if (pendingUserData.user.mobileNumber) {
            await BackgroundSync.setMobileNumber(pendingUserData.user.mobileNumber);
            console.log('[AuthContext] Mobile number stored in native prefs (manual SIM)');
          }
          if (pendingUserData.user.email) {
            await BackgroundSync.setUserEmail(pendingUserData.user.email);
            console.log('[AuthContext] Email stored in native prefs (manual SIM)');
          }
        } catch (nativeErr) {
          console.error('[AuthContext] Error storing in native prefs (manual SIM):', nativeErr);
        }

        // Initialize SIM detection in background
        AuthService.initializeSIMs()
          .then(() => {
            console.log('[AuthContext] SIM detection complete');
            SIMManager.getValidSIMIds()
              .then(validSIMIds => {
                if (validSIMIds.length > 0) {
                  BackgroundSync.setValidSIMIds(validSIMIds);
                  console.log('[AuthContext] Set', validSIMIds.length, 'SIM IDs for background sync');
                }
              })
              .catch(err => console.error('[AuthContext] Error setting SIM IDs:', err));
          })
          .catch(error => console.error('[AuthContext] Error initializing SIM sync:', error));

        // Clear pending data
        setPendingUserData(null);

        return { success: true, message: 'Login successful', user: pendingUserData.user };
      }

      // Otherwise, do a fresh OTP verification
      return await verifyOTP(otp);
    } catch (error) {
      console.error('Verify OTP with SIM error:', error);
      throw error;
    }
  }, [pendingUserData, verifyOTP]);

  // Clear pending user data
  const clearPendingUserData = useCallback(() => {
    setPendingUserData(null);
  }, []);

  /**
   * Mask mobile number for privacy (show first 2 and last 2 digits)
   */
  const maskMobileNumber = (mobile: string): string => {
    if (!mobile) return '';
    const cleaned = mobile.replace(/[^0-9]/g, '');
    if (cleaned.length <= 4) return cleaned;
    const firstPart = cleaned.slice(0, 2);
    const lastPart = cleaned.slice(-2);
    const middleLength = cleaned.length - 4;
    const maskedPart = 'X'.repeat(Math.min(middleLength, 6));
    return `${firstPart}${maskedPart}${lastPart}`;
  };

  // Resend OTP
  const resendOTP = useCallback(async () => {
    return AuthService.resendOTP();
  }, []);

  // Logout - Clear auth data but keep SIM data for background sync
  const logout = useCallback(async () => {
    try {
      await AuthService.logout();
      setUser(null);
      setToken(null);
      // Keep email for background sync functionality
    } catch (error) {
      console.error('Logout error:', error);
      // Still clear local state even if API fails
      setUser(null);
      setToken(null);
    }
  }, []);

  const value: AuthContextValue = {
    user,
    token,
    isAuthenticated: !!token && !!user,
    isLoading,
    email,
    login,
    verifyOTP,
    verifyOTPWithSIM,
    resendOTP,
    logout,
    refreshAuth,
    refreshUserProfile,
    pendingUserData,
    clearPendingUserData,
  };

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
};

export const useAuth = (): AuthContextValue => {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
};

export default AuthContext;