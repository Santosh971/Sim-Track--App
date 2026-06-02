/**
 * SIM Warning Banner
 * Shows a warning when the registered SIM is not detected in the device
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

  const hasVirtualSIMs = virtualSIMs.length > 0;
  const hasPhysicalSIMs = physicalSIMs.length > 0;

  // If we have physical SIMs, don't show warning
  if (hasPhysicalSIMs) {
    return null;
  }

  return (
    <View style={styles.container}>
      <View style={styles.iconContainer}>
        <Icon name="alert-triangle" size={24} color={COLORS.warning} />
      </View>
      <View style={styles.content}>
        <Text style={styles.title}>SIM Not Detected</Text>
        <Text style={styles.message}>
          {hasVirtualSIMs
            ? 'Your registered SIM is not detected in this device. Data sync is disabled.'
            : 'No SIM card detected. Please insert your registered SIM.'}
        </Text>
        {showDetails && (
          <Text style={styles.details}>
            Registered SIMs: {matchedSIMs.length} | Detected: {physicalSIMs.length}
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