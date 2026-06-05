/**
 * SIM Selection Screen - Manual SIM selection when auto-detection fails
 * Shows all detected SIMs and lets user select which one is assigned to them
 */

import React, { useState, useEffect } from 'react';
import {
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
  ScrollView,
  ActivityIndicator,
  Alert,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { NativeStackScreenProps } from '@react-navigation/native-stack';
import { useAuth } from '../../context/AuthContext';
import { SIMManager } from '../../services/SIMManager';
import { StorageService } from '../../services/StorageService';
import { RootStackParamList } from '../../App';

type Props = NativeStackScreenProps<RootStackParamList, 'SIMSelection'>;

interface DeviceSIMInfo {
  slotIndex: number;
  carrierName: string | null;
  phoneNumber: string | null;
  iccid: string | null;
}

const SIMSelectionScreen: React.FC<Props> = ({ route, navigation }) => {
  const { assignedMobile, onSIMSelected } = route.params;
  const { verifyOTPWithSIM, pendingUserData, clearPendingUserData } = useAuth();
  const [deviceSIMs, setDeviceSIMs] = useState<DeviceSIMInfo[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [selectedSlot, setSelectedSlot] = useState<number | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  useEffect(() => {
    loadDeviceSIMs();
  }, []);

  const loadDeviceSIMs = async () => {
    setIsLoading(true);
    try {
      // Get all device SIMs with slot and carrier info
      const sims = await SIMManager.getDeviceSIMs();

      if (sims.length === 0) {
        // No SIMs detected at all
        Alert.alert(
          'No SIM Detected',
          'No SIM cards were detected in this device. Please insert a SIM card and try again.',
          [
            {
              text: 'Try Again',
              onPress: () => loadDeviceSIMs(),
            },
            {
              text: 'Go Back',
              style: 'cancel',
              onPress: () => navigation.goBack(),
            },
          ]
        );
      } else {
        setDeviceSIMs(sims);
      }
    } catch (error) {
      console.error('[SIMSelection] Error loading SIMs:', error);
      Alert.alert(
        'Error',
        'Failed to detect SIM cards. Please try again.',
        [
          {
            text: 'Try Again',
            onPress: () => loadDeviceSIMs(),
          },
          {
            text: 'Go Back',
            style: 'cancel',
            onPress: () => navigation.goBack(),
          },
        ]
      );
    } finally {
      setIsLoading(false);
    }
  };

  const handleSelectSIM = async (slotIndex: number) => {
    setSelectedSlot(slotIndex);
  };

  const handleConfirmSelection = async () => {
    if (selectedSlot === null) {
      Alert.alert('Select SIM', 'Please select a SIM to continue.');
      return;
    }

    setIsSubmitting(true);

    try {
      const selectedSIM = deviceSIMs.find(sim => sim.slotIndex === selectedSlot);

      if (selectedSIM) {
        // Store the selected SIM info locally
        await StorageService.setSelectedSIM({
          slotIndex: selectedSIM.slotIndex,
          carrierName: selectedSIM.carrierName,
          iccid: selectedSIM.iccid,
        });

        // Complete the login with the selected SIM
        if (pendingUserData) {
          const result = await verifyOTPWithSIM('', selectedSIM);

          if (result.success) {
            // Navigation will be handled automatically by App.tsx
            // when user state changes
            console.log('[SIMSelection] Login successful with selected SIM');
          } else {
            Alert.alert('Error', result.message || 'Failed to complete login. Please try again.');
          }
        } else {
          // Call the callback to notify that SIM is selected
          if (onSIMSelected) {
            onSIMSelected(selectedSIM);
          }
          // Navigate back - the auth flow will continue
          navigation.goBack();
        }
      }
    } catch (error) {
      console.error('[SIMSelection] Error saving selection:', error);
      Alert.alert('Error', 'Failed to save SIM selection. Please try again.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleNoneOfMine = () => {
    Alert.alert(
      'Contact Administrator',
      'None of the detected SIMs appear to be your assigned SIM. Please contact your administrator to update your SIM assignment or insert the correct SIM card.',
      [
        {
          text: 'Try Again',
          onPress: () => loadDeviceSIMs(),
        },
        {
          text: 'Go Back',
          style: 'cancel',
          onPress: () => navigation.goBack(),
        },
      ]
    );
  };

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

  if (isLoading) {
    return (
      <SafeAreaView style={styles.container}>
        <View style={styles.loadingContainer}>
          <ActivityIndicator size="large" color="#3B82F6" />
          <Text style={styles.loadingText}>Detecting SIM cards...</Text>
        </View>
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={styles.container}>
      <ScrollView contentContainerStyle={styles.scrollContent}>
        {/* Header */}
        <View style={styles.header}>
          <Text style={styles.title}>Select Your SIM</Text>
          <Text style={styles.subtitle}>
            We couldn't automatically detect your assigned SIM.
            {'\n'}Please select which SIM is assigned to you.
          </Text>
          {assignedMobile && (
            <Text style={styles.assignedInfo}>
              Your assigned number: {maskMobileNumber(assignedMobile)}
            </Text>
          )}
        </View>

        {/* SIM List */}
        <View style={styles.simList}>
          {deviceSIMs.map((sim) => (
            <TouchableOpacity
              key={sim.slotIndex}
              style={[
                styles.simCard,
                selectedSlot === sim.slotIndex && styles.simCardSelected,
              ]}
              onPress={() => handleSelectSIM(sim.slotIndex)}
              activeOpacity={0.7}
            >
              <View style={styles.simHeader}>
                <View style={styles.simIconContainer}>
                  <Text style={styles.simIcon}>SIM</Text>
                </View>
                <Text style={styles.slotLabel}>Slot {sim.slotIndex + 1}</Text>
              </View>

              <View style={styles.simDetails}>
                <View style={styles.detailRow}>
                  <Text style={styles.detailLabel}>Carrier:</Text>
                  <Text style={styles.detailValue}>{sim.carrierName || 'Unknown'}</Text>
                </View>

                {sim.phoneNumber && (
                  <View style={styles.detailRow}>
                    <Text style={styles.detailLabel}>Number:</Text>
                    <Text style={styles.detailValue}>{sim.phoneNumber}</Text>
                  </View>
                )}

                {sim.iccid && (
                  <View style={styles.detailRow}>
                    <Text style={styles.detailLabel}>ICCID:</Text>
                    <Text style={styles.detailValueSmall}>
                      {sim.iccid.substring(0, 4)}****{sim.iccid.substring(sim.iccid.length - 4)}
                    </Text>
                  </View>
                )}
              </View>

              <View style={styles.selectIndicator}>
                {selectedSlot === sim.slotIndex ? (
                  <View style={styles.checkedCircle}>
                    <Text style={styles.checkmark}>✓</Text>
                  </View>
                ) : (
                  <View style={styles.uncheckedCircle} />
                )}
              </View>
            </TouchableOpacity>
          ))}
        </View>

        {/* Actions */}
        <View style={styles.actions}>
          <TouchableOpacity
            style={[
              styles.confirmButton,
              selectedSlot === null && styles.confirmButtonDisabled,
            ]}
            onPress={handleConfirmSelection}
            disabled={selectedSlot === null || isSubmitting}
          >
            {isSubmitting ? (
              <ActivityIndicator color="#FFFFFF" />
            ) : (
              <Text style={styles.confirmButtonText}>Confirm Selection</Text>
            )}
          </TouchableOpacity>

          <TouchableOpacity
            style={styles.noneButton}
            onPress={handleNoneOfMine}
          >
            <Text style={styles.noneButtonText}>
              None of these are my SIM
            </Text>
          </TouchableOpacity>
        </View>
      </ScrollView>
    </SafeAreaView>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#F8FAFC',
  },
  scrollContent: {
    flexGrow: 1,
    paddingHorizontal: 24,
    paddingTop: 24,
    paddingBottom: 40,
  },
  loadingContainer: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
  },
  loadingText: {
    marginTop: 16,
    fontSize: 16,
    color: '#64748B',
  },
  header: {
    marginBottom: 24,
  },
  title: {
    fontSize: 24,
    fontWeight: '700',
    color: '#1E293B',
    textAlign: 'center',
    marginBottom: 12,
  },
  subtitle: {
    fontSize: 14,
    color: '#64748B',
    textAlign: 'center',
    lineHeight: 22,
    marginBottom: 8,
  },
  assignedInfo: {
    fontSize: 13,
    color: '#3B82F6',
    textAlign: 'center',
    fontWeight: '500',
  },
  simList: {
    marginBottom: 24,
  },
  simCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    padding: 16,
    marginBottom: 12,
    borderWidth: 2,
    borderColor: '#E2E8F0',
    flexDirection: 'row',
    alignItems: 'center',
  },
  simCardSelected: {
    borderColor: '#3B82F6',
    backgroundColor: '#EFF6FF',
  },
  simHeader: {
    alignItems: 'center',
    marginRight: 16,
  },
  simIconContainer: {
    width: 48,
    height: 48,
    borderRadius: 12,
    backgroundColor: '#DBEAFE',
    justifyContent: 'center',
    alignItems: 'center',
    marginBottom: 4,
  },
  simIcon: {
    fontSize: 12,
    fontWeight: '700',
    color: '#3B82F6',
  },
  slotLabel: {
    fontSize: 11,
    color: '#64748B',
    fontWeight: '500',
  },
  simDetails: {
    flex: 1,
  },
  detailRow: {
    flexDirection: 'row',
    marginBottom: 4,
  },
  detailLabel: {
    fontSize: 12,
    color: '#94A3B8',
    width: 60,
  },
  detailValue: {
    fontSize: 14,
    color: '#1E293B',
    fontWeight: '500',
    flex: 1,
  },
  detailValueSmall: {
    fontSize: 12,
    color: '#64748B',
    flex: 1,
  },
  selectIndicator: {
    marginLeft: 8,
  },
  uncheckedCircle: {
    width: 24,
    height: 24,
    borderRadius: 12,
    borderWidth: 2,
    borderColor: '#CBD5E1',
  },
  checkedCircle: {
    width: 24,
    height: 24,
    borderRadius: 12,
    backgroundColor: '#3B82F6',
    justifyContent: 'center',
    alignItems: 'center',
  },
  checkmark: {
    color: '#FFFFFF',
    fontSize: 14,
    fontWeight: '700',
  },
  actions: {
    marginTop: 'auto',
  },
  confirmButton: {
    backgroundColor: '#3B82F6',
    borderRadius: 12,
    paddingVertical: 16,
    alignItems: 'center',
    marginBottom: 12,
  },
  confirmButtonDisabled: {
    backgroundColor: '#94A3B8',
  },
  confirmButtonText: {
    color: '#FFFFFF',
    fontSize: 16,
    fontWeight: '600',
  },
  noneButton: {
    paddingVertical: 12,
    alignItems: 'center',
  },
  noneButtonText: {
    color: '#EF4444',
    fontSize: 14,
    fontWeight: '500',
  },
});

export default SIMSelectionScreen;