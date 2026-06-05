/**
 * Profile Screen - User account information
 * Shows registered SIMs with device detection status
 * Fully responsive for all mobile screen sizes
 */

import React, { useState, useEffect, useCallback, useRef } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  ActivityIndicator,
  RefreshControl,
  Dimensions,
  PixelRatio,
  Platform,
  AppState,
  AppStateStatus,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useFocusEffect } from '@react-navigation/native';
import { useAuth } from '../../context/AuthContext';
import { useSIMValidation } from '../../context/SIMValidationContext';
import { authApi, simApi } from '../../api/index';
import { SIMManager } from '../../services/SIMManager';
import COLORS from '../../constants/colors';
import { SPACING, FONT_SIZE, BORDER_RADIUS } from '../../constants/spacing';

// ─── Responsive helpers ───────────────────────────────────────────────────────
const { width: SCREEN_W } = Dimensions.get('window');

// Scale relative to 375px baseline (iPhone SE / standard)
const scale = (size: number) => Math.round((SCREEN_W / 375) * size);

// Font scale — clamp so it never blows up on large phones/tablets
const fontScale = PixelRatio.getFontScale();
const fs = (size: number) => Math.min(scale(size) / fontScale, size * 1.4);

// Spacing scale
const sp = (size: number) => Math.round(scale(size));

const isSmall = SCREEN_W < 360;   // Galaxy A-series, old iPhones
const isTablet = SCREEN_W >= 600; // Tablets
// ─────────────────────────────────────────────────────────────────────────────

interface UserSIM {
  id: string;
  phoneNumber: string;
  carrier?: string;
  isActive: boolean;
}

const ProfileScreen: React.FC = () => {
  const { user, refreshUserProfile } = useAuth();
  const { checkSIMStatus } = useSIMValidation();
  const [simCards, setSimCards] = useState<UserSIM[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const appStateRef = useRef(AppState.currentState);

  const loadProfileData = useCallback(async () => {
    try {
      // First, refresh SIM status from server to get latest isActive values
      await SIMManager.refreshSIMStatus();

      // Fetch user's SIMs from server (always fresh)
      const sims = await simApi.getMySIMs();

      // Get matched SIMs to determine which are detected in device
      const detectedSIMs = await SIMManager.getMatchedSIMs();
      const physicalSIMIds = detectedSIMs
        .filter(s => s.isFromDevice && s.isActive)  // Only active AND detected SIMs
        .map(s => s.simId);

      // Only show SIMs that are physically detected in device AND active
      const detectedSIMCards = sims
        .filter(sim => physicalSIMIds.includes(sim.id) && sim.isActive)
        .map(sim => ({
          id: sim.id,
          phoneNumber: sim.phoneNumber,
          carrier: sim.carrier,
          isActive: sim.isActive,
        }));

      setSimCards(detectedSIMCards);
    } catch (error) {
      console.error('[ProfileScreen] Error loading profile:', error);
    } finally {
      setLoading(false);
    }
  }, []);

  // Refresh all data from server
  const refreshAllData = useCallback(async () => {
    console.log('[ProfileScreen] Refreshing all data from server...');
    try {
      // Refresh user profile from server
      await refreshUserProfile();
      // Refresh SIM status
      await checkSIMStatus();
      // Reload profile data
      await loadProfileData();
      console.log('[ProfileScreen] Data refresh complete');
    } catch (error) {
      console.error('[ProfileScreen] Error refreshing data:', error);
    }
  }, [refreshUserProfile, checkSIMStatus, loadProfileData]);

  // Initial load
  useEffect(() => {
    loadProfileData();
  }, [loadProfileData]);

  // Refresh data when screen gains focus (navigation)
  useFocusEffect(
    useCallback(() => {
      console.log('[ProfileScreen] Screen focused - refreshing data');
      refreshAllData();
    }, [refreshAllData])
  );

  // Refresh data when app comes to foreground
  useEffect(() => {
    const handleAppStateChange = (nextAppState: AppStateStatus) => {
      if (appStateRef.current.match(/inactive|background/) && nextAppState === 'active') {
        console.log('[ProfileScreen] App came to foreground - refreshing data');
        refreshAllData();
      }
      appStateRef.current = nextAppState;
    };

    const subscription = AppState.addEventListener('change', handleAppStateChange);
    return () => {
      subscription.remove();
    };
  }, [refreshAllData]);

  const onRefresh = async () => {
    setRefreshing(true);
    await refreshAllData();
    setRefreshing(false);
  };

  const getRoleBadge = (role: string) => {
    switch (role) {
      case 'super_admin':
        return { text: 'Super Admin', color: COLORS.error };
      case 'admin':
        return { text: 'Admin', color: COLORS.primary };
      default:
        return { text: 'User', color: COLORS.success };
    }
  };

  if (loading) {
    return (
      <SafeAreaView style={styles.container}>
        <View style={styles.loadingContainer}>
          <ActivityIndicator size="large" color={COLORS.primary} />
        </View>
      </SafeAreaView>
    );
  }

  const roleBadge = user ? getRoleBadge(user.role) : null;

  return (
    <SafeAreaView style={styles.container}>
      <ScrollView
        contentContainerStyle={styles.scrollContent}
        refreshControl={
          <RefreshControl refreshing={refreshing} onRefresh={onRefresh} />
        }
      >
        {/* Profile Header */}
        <View style={styles.profileHeader}>
          <View style={styles.avatar}>
            <Text style={styles.avatarText}>
              {user?.name?.charAt(0).toUpperCase() || 'U'}
            </Text>
          </View>
          <Text style={styles.userName}>{user?.name || 'User'}</Text>
          <Text style={styles.userEmail}>{user?.email}</Text>
          {roleBadge && (
            <View style={[styles.roleBadge, { backgroundColor: roleBadge.color }]}>
              <Text style={styles.roleBadgeText}>{roleBadge.text}</Text>
            </View>
          )}
        </View>

        {/* Account Info */}
        <View style={styles.section}>
          <Text style={styles.sectionTitle}>Account Information</Text>
          <View style={styles.card}>
            <View style={styles.infoRow}>
              <Text style={styles.infoLabel}>Email ID :</Text>
              <Text style={styles.infoValue}>{user?.email}</Text>
            </View>
            <View style={styles.divider} />
            <View style={styles.infoRow}>
              <Text style={styles.infoLabel}>Contact Number :</Text>
              <Text style={styles.infoValue}>{user?.mobileNumber || 'Not set'}</Text>
            </View>
            <View style={styles.divider} />
            <View style={styles.infoRow}>
              <Text style={styles.infoLabel}>Email Verified :</Text>
              <Text style={[
                styles.infoValue,
                { color: user?.emailVerified ? COLORS.success : COLORS.warning }
              ]}>
                {user?.emailVerified ? 'Yes' : 'No'}
              </Text>
            </View>
            <View style={styles.divider} />
            <View style={styles.infoRow}>
              <Text style={styles.infoLabel}>Account Status :</Text>
              <Text style={[
                styles.infoValue,
                { color: user?.isActive ? COLORS.success : COLORS.error }
              ]}>
                {user?.isActive ? 'Active' : 'Inactive'}
              </Text>
            </View>
       
          </View>
        </View>

        {/* Registered SIMs */}
        <View style={styles.section}>
          <Text style={styles.sectionTitle}>Registered SIM Cards ({simCards.length})</Text>
          {simCards.length === 0 ? (
            <View style={styles.card}>
              <Text style={styles.emptyText}>No SIM cards detected in device</Text>
            </View>
          ) : (
            simCards.map((sim, index) => (
              <View key={sim.id} style={styles.card}>
                <View style={styles.simRow}>
                  <View style={styles.simIcon}>
                    <Text style={styles.simIconText}>📱</Text>
                  </View>
                  <View style={styles.simInfo}>
                    <Text style={styles.simNumber}>{sim.phoneNumber}</Text>
                    <Text style={styles.simCarrier}>{sim.carrier || 'Unknown Carrier'}</Text>
                  </View>
                  <View style={[
                    styles.simStatus,
                    { backgroundColor: sim.isActive ? COLORS.successLight : COLORS.errorLight }
                  ]}>
                    <Text style={styles.simStatusText}>
                      {sim.isActive ? 'Active' : 'Inactive'}
                    </Text>
                  </View>
                </View>
                {index < simCards.length - 1 && <View style={styles.divider} />}
              </View>
            ))
          )}
        </View>
      </ScrollView>
    </SafeAreaView>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: COLORS.background,
  },
  scrollContent: {
    padding: sp(16),
    paddingBottom: sp(40),
  },
  loadingContainer: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
  },
  // ── Profile Header ──────────────────────────────────────────────────────
  profileHeader: {
    alignItems: 'center',
    marginBottom: sp(32),
  },
  avatar: {
    width: sp(80),
    height: sp(80),
    borderRadius: sp(40),
    backgroundColor: COLORS.primary,
    justifyContent: 'center',
    alignItems: 'center',
    marginBottom: sp(16),
  },
  avatarText: {
    fontSize: fs(32),
    fontWeight: 'bold',
    color: COLORS.textWhite,
  },
  userName: {
    fontSize: fs(isSmall ? 20 : 24),
    fontWeight: 'bold',
    color: COLORS.text,
    marginBottom: sp(4),
    textAlign: 'center',
  },
  userEmail: {
    fontSize: fs(14),
    color: COLORS.textLight,
    marginBottom: sp(12),
    textAlign: 'center',
  },
  roleBadge: {
    paddingHorizontal: sp(16),
    paddingVertical: sp(6),
    borderRadius: sp(20),
  },
  roleBadgeText: {
    fontSize: fs(12),
    fontWeight: '600',
    color: COLORS.textWhite,
  },
  // ── Section ────────────────────────────────────────────────────────────────
  section: {
    marginBottom: sp(24),
  },
  sectionTitle: {
    fontSize: fs(16),
    fontWeight: '600',
    color: COLORS.text,
    marginBottom: sp(12),
  },
  // ── Card ──────────────────────────────────────────────────────────────────
  card: {
    backgroundColor: COLORS.surface,
    borderRadius: sp(14),
    padding: sp(16),
    marginBottom: sp(12),
    ...Platform.select({
      ios: {
        shadowColor: '#000',
        shadowOffset: { width: 0, height: 1 },
        shadowOpacity: 0.07,
        shadowRadius: 4,
      },
      android: { elevation: 2 },
    }),
  },
  // ── Info Row ──────────────────────────────────────────────────────────────
  infoRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    paddingVertical: sp(12),
    gap: sp(12),
  },
  infoLabel: {
    fontSize: fs(14),
    color: COLORS.textLight,
    flexShrink: 0,
    maxWidth: '40%',
  },
  infoValue: {
    fontSize: fs(14),
    color: COLORS.text,
    fontWeight: '500',
    flexShrink: 1,
    textAlign: 'right',
    maxWidth: '60%',
  },
  divider: {
    height: StyleSheet.hairlineWidth,
    backgroundColor: COLORS.border,
  },
  // ── SIM Card ──────────────────────────────────────────────────────────────
  simRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  simIcon: {
    width: sp(40),
    height: sp(40),
    borderRadius: sp(20),
    backgroundColor: COLORS.primary + '20',
    justifyContent: 'center',
    alignItems: 'center',
    marginRight: sp(12),
  },
  simIconText: {
    fontSize: fs(20),
  },
  simInfo: {
    flex: 1,
    minWidth: 0,
  },
  simNumber: {
    fontSize: fs(15),
    fontWeight: '600',
    color: COLORS.text,
  },
  simCarrier: {
    fontSize: fs(13),
    color: COLORS.textLight,
    marginTop: sp(2),
  },
  simStatus: {
    paddingHorizontal: sp(10),
    paddingVertical: sp(4),
    borderRadius: sp(8),
  },
  simStatusText: {
    fontSize: fs(12),
    fontWeight: '600',
  },
  emptyText: {
    fontSize: fs(14),
    color: COLORS.textLight,
    textAlign: 'center',
    paddingVertical: sp(8),
  },
});

export default ProfileScreen;