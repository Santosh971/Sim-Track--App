/**
 * SIM Validation Context
 * Tracks whether the registered SIM is physically present in the device
 * Prevents data sync when SIM is not detected
 */

import React, { createContext, useContext, useState, useEffect, useCallback, ReactNode } from 'react';
import { SIMManager } from '../services/SIMManager';
import { MatchedSIM } from '../models/SIM';

export interface SIMValidationState {
  isValid: boolean;                    // true if registered SIM is physically detected
  isChecking: boolean;                 // true while checking SIM status
  matchedSIMs: MatchedSIM[];           // all matched SIMs
  physicalSIMs: MatchedSIM[];          // SIMs physically detected in device (isFromDevice: true)
  virtualSIMs: MatchedSIM[];           // Virtual SIMs (isFromDevice: false)
  lastChecked: number | null;          // timestamp of last check
  error: string | null;                // error message if any
}

interface SIMValidationContextValue extends SIMValidationState {
  checkSIMStatus: () => Promise<void>;
  hasPhysicalSIM: () => boolean;
  getPhysicalSIMSlotIndices: () => number[];
}

const SIMValidationContext = createContext<SIMValidationContextValue | undefined>(undefined);

interface SIMValidationProviderProps {
  children: ReactNode;
}

export const SIMValidationProvider: React.FC<SIMValidationProviderProps> = ({ children }) => {
  const [state, setState] = useState<SIMValidationState>({
    isValid: false,
    isChecking: true,
    matchedSIMs: [],
    physicalSIMs: [],
    virtualSIMs: [],
    lastChecked: null,
    error: null,
  });

  const checkSIMStatus = useCallback(async () => {
    setState(prev => ({ ...prev, isChecking: true, error: null }));

    try {
      // First, refresh SIM status from server to get latest isActive values
      // This ensures we have up-to-date status even if admin changed it
      let matchedSIMs = await SIMManager.refreshSIMStatus();

      // If no matched SIMs, try to detect them
      if (matchedSIMs.length === 0) {
        const result = await SIMManager.detectAndMatchSIMs();
        matchedSIMs = result.matchedSIMs;
      }

      // Separate physical and virtual SIMs
      // Physical SIMs: detected from device AND active on server
      const physicalSIMs = matchedSIMs.filter(sim => sim.isFromDevice && sim.isActive);
      const virtualSIMs = matchedSIMs.filter(sim => !sim.isFromDevice);

      // Valid if at least one physical SIM is detected AND active
      const isValid = physicalSIMs.length > 0;

      console.log('[SIMValidation] Check result:', {
        totalSIMs: matchedSIMs.length,
        physicalSIMs: physicalSIMs.length,
        virtualSIMs: virtualSIMs.length,
        isValid,
      });

      setState({
        isValid,
        isChecking: false,
        matchedSIMs,
        physicalSIMs,
        virtualSIMs,
        lastChecked: Date.now(),
        error: null,
      });
    } catch (error: any) {
      console.error('[SIMValidation] Error checking SIM status:', error);
      setState(prev => ({
        ...prev,
        isChecking: false,
        error: error.message || 'Failed to check SIM status',
      }));
    }
  }, []);

  const hasPhysicalSIM = useCallback(() => {
    return state.physicalSIMs.length > 0;
  }, [state.physicalSIMs]);

  const getPhysicalSIMSlotIndices = useCallback(() => {
    return state.physicalSIMs.map(sim => sim.slotIndex);
  }, [state.physicalSIMs]);

  // Check SIM status on mount
  useEffect(() => {
    checkSIMStatus();
  }, [checkSIMStatus]);

  const value: SIMValidationContextValue = {
    ...state,
    checkSIMStatus,
    hasPhysicalSIM,
    getPhysicalSIMSlotIndices,
  };

  return (
    <SIMValidationContext.Provider value={value}>
      {children}
    </SIMValidationContext.Provider>
  );
};

export const useSIMValidation = (): SIMValidationContextValue => {
  const context = useContext(SIMValidationContext);
  if (!context) {
    throw new Error('useSIMValidation must be used within SIMValidationProvider');
  }
  return context;
};

export default SIMValidationContext;