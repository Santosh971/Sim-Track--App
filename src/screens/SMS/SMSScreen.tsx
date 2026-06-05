/**
 * SMS Screen - View synced SMS messages
 * With infinite scroll for better performance
 * FILTERED: Only shows SMS from registered/authorized SIMs
 */

import React, { useState, useEffect, useCallback } from 'react';
import {
  View,
  Text,
  StyleSheet,
  FlatList,
  ActivityIndicator,
  RefreshControl,
  TouchableOpacity,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useFocusEffect } from '@react-navigation/native';
import COLORS from '../../constants/colors';
import { SPACING, FONT_SIZE, BORDER_RADIUS } from '../../constants/spacing';
import { SMSService } from '../../services/SMSService';
import { SIMManager } from '../../services/SIMManager';
import { MatchedSIM } from '../../models/SIM';
import { DeviceSMS } from '../../models/SMS';

type SMSType = 'all' | 'sent' | 'inbox';

interface SMSCounts {
  total: number;
  inbox: number;
  sent: number;
}

const BATCH_SIZE = 20; // Number of items to load per batch

const SMSScreen: React.FC = () => {
  const [allMessages, setAllMessages] = useState<DeviceSMS[]>([]);
  const [displayedMessages, setDisplayedMessages] = useState<DeviceSMS[]>([]);
  const [counts, setCounts] = useState<SMSCounts>({ total: 0, inbox: 0, sent: 0 });
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [activeFilter, setActiveFilter] = useState<SMSType>('all');
  const [hasMore, setHasMore] = useState(true);
  const [currentPage, setCurrentPage] = useState(0);
  const [matchedSIMs, setMatchedSIMs] = useState<MatchedSIM[]>([]);
  const [matchedSlotIndices, setMatchedSlotIndices] = useState<number[]>([]);

  // Calculated counts from loaded messages (what's actually displayed)
  const calculatedCounts: SMSCounts = {
    total: allMessages.length,
    inbox: allMessages.filter(msg => msg.type === 'inbox').length,
    sent: allMessages.filter(msg => msg.type === 'sent').length,
  };

  // Refresh data when screen gains focus
  useFocusEffect(
    useCallback(() => {
      loadMessages();
    }, [])
  );

  useEffect(() => {
    filterAndPaginateMessages(activeFilter, 0, true);
  }, [activeFilter, allMessages]);

  const loadMessages = useCallback(async () => {
    try {
      console.log('[SMSScreen] Loading SMS messages...');

      // Step 1: Get matched SIMs (registered/authorized SIMs)
      let sims = await SIMManager.getMatchedSIMs();

      // If no matched SIMs found, try to detect them
      if (sims.length === 0) {
        console.log('[SMSScreen] No matched SIMs found, attempting detection...');
        const result = await SIMManager.detectAndMatchSIMs();
        sims = result.matchedSIMs;
        console.log('[SMSScreen] Detection result:', sims.length, 'matched SIMs');
      }

      setMatchedSIMs(sims);

      // Determine slot indices to filter by
      let activeSlots: number[] = [];

      // Priority 1: Use SIMs that are both active AND detected from device
      const deviceDetectedSlots = sims
        .filter(sim => sim.isActive && sim.isFromDevice)
        .map(sim => sim.slotIndex);

      if (deviceDetectedSlots.length > 0) {
        activeSlots = deviceDetectedSlots;
        console.log('[SMSScreen] Using device-detected SIM slots:', activeSlots);
      } else {
        // Priority 2: Fallback to all active SIMs (virtual match case)
        const allActiveSlots = sims
          .filter(sim => sim.isActive)
          .map(sim => sim.slotIndex);

        if (allActiveSlots.length > 0) {
          activeSlots = allActiveSlots;
          console.log('[SMSScreen] Using active SIM slots (virtual match):', activeSlots);
        } else {
          // Priority 3: Last resort - show all SMS if no matched SIMs
          console.log('[SMSScreen] No matched SIMs, will show all SMS');
          activeSlots = [];
        }
      }

      setMatchedSlotIndices(activeSlots);

      // Step 2: Load SMS messages
      let smsMessages: DeviceSMS[] = [];
      let smsCounts: { total: number; inbox: number; sent: number };

      if (activeSlots.length > 0) {
        // Filter SMS by matched SIM slots
        [smsMessages, smsCounts] = await Promise.all([
          SMSService.getSMSMessagesBySlotIndices(activeSlots),
          SMSService.getSMSCountsBySlotIndices(activeSlots),
        ]);
        console.log('[SMSScreen] Filtered SMS:', smsMessages.length, 'for slots:', activeSlots);
      } else {
        // No matched SIMs - load ALL SMS as fallback
        [smsMessages, smsCounts] = await Promise.all([
          SMSService.getSMSMessages(),
          SMSService.getSMSCounts(),
        ]);
        console.log('[SMSScreen] Loaded all SMS (no SIM filter):', smsMessages?.length || 0);
      }

      setAllMessages(smsMessages || []);
      setCounts(smsCounts);
    } catch (error) {
      console.error('[SMSScreen] Error loading messages:', error);
      setAllMessages([]);
      setCounts({ total: 0, inbox: 0, sent: 0 });
    } finally {
      setLoading(false);
    }
  }, []);

  const loadCounts = async () => {
    try {
      const smsCounts = await SMSService.getSMSCounts();
      console.log('[SMSScreen] SMS counts from device:', smsCounts);
      setCounts(smsCounts);
    } catch (error) {
      console.error('[SMSScreen] Error loading SMS counts:', error);
      setCounts({ total: 0, inbox: 0, sent: 0 });
    }
  };

  // Filter messages and paginate
  const filterAndPaginateMessages = (filter: SMSType, page: number, reset: boolean = false) => {
    const filtered = filter === 'all'
      ? allMessages
      : allMessages.filter(msg => msg.type === filter);

    const startIndex = 0;
    const endIndex = (page + 1) * BATCH_SIZE;
    const batch = filtered.slice(startIndex, endIndex);

    setDisplayedMessages(batch);
    setHasMore(endIndex < filtered.length);
    setCurrentPage(page);
  };

  // Load more messages when scrolling
  const loadMoreMessages = () => {
    if (loadingMore || !hasMore) return;

    setLoadingMore(true);

    // Simulate async loading for smooth UI
    setTimeout(() => {
      const nextPage = currentPage + 1;
      const filtered = activeFilter === 'all'
        ? allMessages
        : allMessages.filter(msg => msg.type === activeFilter);

      const startIndex = 0;
      const endIndex = (nextPage + 1) * BATCH_SIZE;
      const batch = filtered.slice(startIndex, endIndex);

      setDisplayedMessages(batch);
      setHasMore(endIndex < filtered.length);
      setCurrentPage(nextPage);
      setLoadingMore(false);
    }, 100);
  };

  const onRefresh = async () => {
    setRefreshing(true);
    setCurrentPage(0);
    setHasMore(true);
    await loadMessages();
    setRefreshing(false);
  };

  const formatTimestamp = (timestamp: string): string => {
    const date = new Date(timestamp);
    const now = new Date();
    const isToday = date.toDateString() === now.toDateString();

    if (isToday) {
      return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    }
    return date.toLocaleDateString() + ' ' + date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  };

  const truncateText = (text: string, maxLength: number): string => {
    if (text.length <= maxLength) return text;
    return text.substring(0, maxLength) + '...';
  };

  const filters: SMSType[] = ['all', 'inbox', 'sent'];

  const renderMessageItem = ({ item, index }: { item: DeviceSMS; index: number }) => (
    <View key={item._id || index} style={styles.messageItem}>
      <View style={[
        styles.messageTypeIndicator,
        { backgroundColor: item.type === 'sent' ? COLORS.primary : COLORS.success }
      ]} />
      <View style={styles.messageContent}>
        <View style={styles.messageHeader}>
          <Text style={styles.messageAddress}>
            {item.sender}
          </Text>
          <Text style={styles.messageTime}>
            {formatTimestamp(item.timestamp)}
          </Text>
        </View>
        <Text style={styles.messageBody}>
          {truncateText(item.message, 80)}
        </Text>
        <View style={styles.messageFooter}>
          <Text style={[
            styles.messageType,
            { color: item.type === 'sent' ? COLORS.primary : COLORS.success }
          ]}>
            {item.type}
          </Text>
        </View>
      </View>
    </View>
  );

  const renderFooter = () => {
    if (!loadingMore) return null;
    return (
      <View style={styles.footer}>
        <ActivityIndicator size="small" color={COLORS.primary} />
        <Text style={styles.footerText}>Loading more messages...</Text>
      </View>
    );
  };

  const renderEmpty = () => (
    <View style={styles.emptyContainer}>
      <Text style={styles.emptyIcon}>💬</Text>
      {matchedSIMs.length === 0 ? (
        <>
          <Text style={styles.emptyText}>No Registered SIM</Text>
          <Text style={styles.emptySubtext}>
            Your SIM is not yet detected. Pull down to refresh.
          </Text>
        </>
      ) : allMessages.length === 0 ? (
        <>
          <Text style={styles.emptyText}>No messages found</Text>
          <Text style={styles.emptySubtext}>
            {activeFilter !== 'all'
              ? `No ${activeFilter} messages`
              : 'SMS messages will appear here'}
          </Text>
        </>
      ) : (
        <>
          <Text style={styles.emptyText}>No messages from registered SIM</Text>
          <Text style={styles.emptySubtext}>
            {activeFilter !== 'all'
              ? `No ${activeFilter} messages from your registered SIM`
              : 'SMS messages from your registered SIM will appear here'}
          </Text>
        </>
      )}
    </View>
  );

  if (loading) {
    return (
      <SafeAreaView style={styles.container}>
        <View style={styles.loadingContainer}>
          <ActivityIndicator size="large" color={COLORS.primary} />
        </View>
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={styles.container}>
      {/* Filter Tabs */}
      <View style={styles.filterContainer}>
        {filters.map(filter => (
          <TouchableOpacity
            key={filter}
            style={[
              styles.filterTab,
              activeFilter === filter && styles.filterTabActive,
            ]}
            onPress={() => {
              setActiveFilter(filter);
              setCurrentPage(0);
              setHasMore(true);
            }}
          >
            <Text
              style={[
                styles.filterTabText,
                activeFilter === filter && styles.filterTabTextActive,
              ]}
            >
              {filter === 'all' ? 'All' : filter.charAt(0).toUpperCase() + filter.slice(1)}
            </Text>
          </TouchableOpacity>
        ))}
      </View>

      {/* Stats Summary - Shows counts for registered SIMs only */}
      <View style={styles.statsContainer}>
        <View style={styles.statItem}>
          <Text style={styles.statNumber}>{counts.total}</Text>
          <Text style={styles.statLabel}>Total SMS</Text>
        </View>
        <View style={styles.statItem}>
          <Text style={[styles.statNumber, { color: COLORS.success }]}>
            {counts.inbox}
          </Text>
          <Text style={styles.statLabel}>Inbox</Text>
        </View>
        <View style={styles.statItem}>
          <Text style={[styles.statNumber, { color: COLORS.primary }]}>
            {counts.sent}
          </Text>
          <Text style={styles.statLabel}>Sent</Text>
        </View>
      </View>

      {/* Messages List with Infinite Scroll */}
      <FlatList
        data={displayedMessages}
        renderItem={renderMessageItem}
        keyExtractor={(item, index) => item._id || `sms-${index}`}
        contentContainerStyle={styles.listContent}
        refreshControl={
          <RefreshControl refreshing={refreshing} onRefresh={onRefresh} />
        }
        onEndReached={loadMoreMessages}
        onEndReachedThreshold={0.5}
        ListFooterComponent={renderFooter}
        ListEmptyComponent={renderEmpty}
        showsVerticalScrollIndicator={true}
      />
    </SafeAreaView>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: COLORS.background,
  },
  loadingContainer: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
  },
  filterContainer: {
    flexDirection: 'row',
    paddingHorizontal: SPACING.lg,
    paddingVertical: SPACING.md,
    backgroundColor: COLORS.surface,
    borderBottomWidth: 1,
    borderBottomColor: COLORS.border,
  },
  filterTab: {
    paddingHorizontal: SPACING.lg,
    paddingVertical: SPACING.sm,
    borderRadius: BORDER_RADIUS.full,
    marginRight: SPACING.sm,
    backgroundColor: COLORS.background,
  },
  filterTabActive: {
    backgroundColor: COLORS.primary,
  },
  filterTabText: {
    fontSize: FONT_SIZE.sm,
    color: COLORS.textLight,
    fontWeight: '500',
  },
  filterTabTextActive: {
    color: COLORS.textWhite,
    fontWeight: '600',
  },
  statsContainer: {
    flexDirection: 'row',
    backgroundColor: COLORS.surface,
    borderRadius: BORDER_RADIUS.lg,
    padding: SPACING.lg,
    margin: SPACING.lg,
    marginBottom: SPACING.sm,
  },
  statItem: {
    flex: 1,
    alignItems: 'center',
  },
  statNumber: {
    fontSize: FONT_SIZE['2xl'],
    fontWeight: 'bold',
    color: COLORS.text,
  },
  statLabel: {
    fontSize: FONT_SIZE.xs,
    color: COLORS.textLight,
    marginTop: SPACING.xs,
  },
  listContent: {
    paddingHorizontal: SPACING.lg,
    paddingBottom: SPACING.xl,
  },
  messageItem: {
    flexDirection: 'row',
    backgroundColor: COLORS.surface,
    borderRadius: BORDER_RADIUS.lg,
    marginBottom: SPACING.sm,
    overflow: 'hidden',
  },
  messageTypeIndicator: {
    width: 4,
  },
  messageContent: {
    flex: 1,
    padding: SPACING.lg,
  },
  messageHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: SPACING.sm,
  },
  messageAddress: {
    fontSize: FONT_SIZE.md,
    fontWeight: '600',
    color: COLORS.text,
    flex: 1,
  },
  messageTime: {
    fontSize: FONT_SIZE.xs,
    color: COLORS.textLight,
    marginLeft: SPACING.sm,
  },
  messageBody: {
    fontSize: FONT_SIZE.sm,
    color: COLORS.textLight,
    lineHeight: 20,
  },
  messageFooter: {
    marginTop: SPACING.sm,
  },
  messageType: {
    fontSize: FONT_SIZE.xs,
    fontWeight: '500',
    textTransform: 'capitalize',
  },
  emptyContainer: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: SPACING['5xl'],
  },
  emptyIcon: {
    fontSize: 48,
    marginBottom: SPACING.lg,
  },
  emptyText: {
    fontSize: FONT_SIZE.lg,
    fontWeight: '600',
    color: COLORS.text,
    marginBottom: SPACING.sm,
  },
  emptySubtext: {
    fontSize: FONT_SIZE.md,
    color: COLORS.textLight,
    textAlign: 'center',
  },
  footer: {
    flexDirection: 'row',
    justifyContent: 'center',
    alignItems: 'center',
    paddingVertical: SPACING.lg,
  },
  footerText: {
    fontSize: FONT_SIZE.sm,
    color: COLORS.textLight,
    marginLeft: SPACING.sm,
  },
});

export default SMSScreen;