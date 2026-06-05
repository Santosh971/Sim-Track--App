/**
 * SIM Warning Banner
 * Shows a warning when the registered SIM is not detected or inactive
 */

import React from 'react';
import { View, Text, StyleSheet, TouchableOpacity } from 'react-native';
import Icon from 'react-native-vector-icons/Feather';
import COLORS from '../constants/colors';
import { SPACING, FONT_SIZE, BORDER_RADIUS } from '../constants/spacing';
import { useSIMValidation } from '../context/SIMValidationContext';

interface SIMWarningBannerProps {
  onRefresh?: () => void;
  showDetails?: boolean;
}

export const SIMWarningBanner: React.FC<SIMWarningBannerProps> = ({
  onRefresh,
  showDetails = false,
}) => {
  const { isValid, isChecking, physicalSIMs, virtualSIMs, matchedSIMs } = useSIMValidation();

  // Don't show if SIM is valid or still checking
  if (isValid || isChecking) {
    return null;
  }

  // Don't show if no SIMs are matched at all (different issue)
  if (matchedSIMs.length === 0) {
    return null;
  }

  // Count active vs inactive SIMs
  const activeSIMs = matchedSIMs.filter(sim => sim.isActive);
  const inactiveSIMs = matchedSIMs.filter(sim => !sim.isActive);
  const hasVirtualSIMs = virtualSIMs.length > 0;
  const hasPhysicalSIMs = physicalSIMs.length > 0;

  // If we have physical SIMs, don't show warning
  if (hasPhysicalSIMs) {
    return null;
  }

  // Determine the appropriate message
  let title = 'SIM Not Detected';
  let message = 'No SIM card detected. Please insert your registered SIM.';

  if (inactiveSIMs.length > 0 && activeSIMs.length === 0) {
    // All registered SIMs are inactive (admin marked them as inactive)
    title = 'SIM Inactive';
    message = 'Your registered SIM has been deactivated. Please contact your administrator.';
  } else if (hasVirtualSIMs) {
    // SIM is registered but not physically detected
    message = 'Your registered SIM is not detected in this device. Data sync is disabled.';
  }

  return (
    <View style={styles.container}>
      <View style={styles.iconContainer}>
        <Icon name="alert-triangle" size={24} color={COLORS.warning} />
      </View>
      <View style={styles.content}>
        <Text style={styles.title}>{title}</Text>
        <Text style={styles.message}>{message}</Text>
        {showDetails && (
          <Text style={styles.details}>
            Registered SIMs: {matchedSIMs.length} | Active: {activeSIMs.length} | Detected: {physicalSIMs.length}
          </Text>
        )}
      </View>
      {onRefresh && (
        <TouchableOpacity style={styles.refreshButton} onPress={onRefresh}>
          <Icon name="refresh-cw" size={18} color={COLORS.primary} />
        </TouchableOpacity>
      )}
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: COLORS.warningLight || '#FFF3CD',
    borderRadius: BORDER_RADIUS.md,
    padding: SPACING.md,
    marginHorizontal: SPACING.md,
    marginVertical: SPACING.sm,
    borderWidth: 1,
    borderColor: COLORS.warning,
  },
  iconContainer: {
    marginRight: SPACING.sm,
  },
  content: {
    flex: 1,
  },
  title: {
    fontSize: FONT_SIZE.md,
    fontWeight: '600',
    color: COLORS.warningDark || '#856404',
    marginBottom: 2,
  },
  message: {
    fontSize: FONT_SIZE.sm,
    color: COLORS.warningDark || '#856404',
  },
  details: {
    fontSize: FONT_SIZE.xs,
    color: COLORS.textLight,
    marginTop: SPACING.xs,
  },
  refreshButton: {
    padding: SPACING.sm,
  },
});

export default SIMWarningBanner;