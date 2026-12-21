import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useFocusEffect, useIsFocused } from '@react-navigation/native';
import type { CompositeScreenProps } from '@react-navigation/native';
import type { BottomTabScreenProps } from '@react-navigation/bottom-tabs';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { StatusBar } from 'expo-status-bar';
import {
  ActivityIndicator,
  Pressable,
  RefreshControl,
  ScrollView,
  Share,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import QRCode from 'react-native-qrcode-svg';
import * as Clipboard from 'expo-clipboard';
import { AuthGradientLayout } from '../../components/auth/AuthGradientLayout';
import { EventMemberRow } from '../../components/events/EventMemberRow';
import { ScreenTopBar } from '../../components/navigation/ScreenTopBar';
import { PrimaryButton } from '../../components/PrimaryButton';
import { SCREEN_HORIZONTAL_PADDING } from '../../constants/layout';
import { useAppInsets } from '../../hooks/useAppInsets';
import { useThemedStyles } from '../../hooks/useThemedStyles';
import { useTheme } from '../../theme/ThemeContext';
import { ThemedSurface } from '../../theme/ThemedSurface';
import { getSupabase } from '../../lib/supabase';
import type { GroupsStackParamList, MainTabParamList } from '../../navigation/types';
import { useGroupStore } from '../../store/groupStore';
import { formatMoney } from '../../utils/events';

type Props = CompositeScreenProps<
  NativeStackScreenProps<GroupsStackParamList, 'GroupDetail'>,
  BottomTabScreenProps<MainTabParamList>
>;

export function GroupDetailScreen({ navigation, route }: Props) {
  const { groupId, role: routeRole } = route.params;
  const { theme } = useTheme();
  const themed = useThemedStyles();
  const { screenScrollBottomPadding } = useAppInsets();
  const styles = useMemo(() => makeStyles(theme), [theme]);
  const { currentGroup, viewerRole, isLoadingDetail, loadGroupDetail } = useGroupStore();
  const [fetchError, setFetchError] = useState(false);
  const [copied, setCopied] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const realtimeRefreshTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const isFocused = useIsFocused();

  const refreshDetail = useCallback(async () => {
    setFetchError(false);
    try {
      await loadGroupDetail(groupId, routeRole);
    } catch {
      setFetchError(true);
    }
  }, [groupId, loadGroupDetail, routeRole]);

  useFocusEffect(
    useCallback(() => {
      void refreshDetail();
    }, [refreshDetail]),
  );

  useEffect(() => {
    if (!isFocused) return undefined;

    const supabase = getSupabase();
    if (!supabase) return undefined;

    const channel = supabase
      .channel(`group-members:${groupId}`)
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'group_members',
          filter: `group_id=eq.${groupId}`,
        },
        () => {
          if (realtimeRefreshTimerRef.current) {
            clearTimeout(realtimeRefreshTimerRef.current);
          }
          realtimeRefreshTimerRef.current = setTimeout(() => {
            void loadGroupDetail(groupId, routeRole).catch(() => {
              // Realtime refresh failures must not surface as unhandled rejections.
            });
          }, 400);
        },
      )
      .subscribe();

    return () => {
      if (realtimeRefreshTimerRef.current) {
        clearTimeout(realtimeRefreshTimerRef.current);
        realtimeRefreshTimerRef.current = null;
      }
      channel.unsubscribe();
      supabase.removeChannel(channel);
    };
  }, [groupId, isFocused, loadGroupDetail, routeRole]);

  const detail = currentGroup?.id === groupId ? currentGroup : null;
  const isOwner = (routeRole ?? viewerRole) === 'creator';
  const joinUrl = isOwner ? detail?.join_url ?? null : null;
  const showQr = Boolean(isOwner && joinUrl);

  const handleCopy = async () => {
    if (!joinUrl) return;
    await Clipboard.setStringAsync(joinUrl);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const handleShare = async () => {
    if (!joinUrl) return;
    await Share.share({ message: joinUrl, url: joinUrl });
  };

  const incompleteIds = new Set((detail?.incomplete_events ?? []).map((event) => event.id));

  return (
    <AuthGradientLayout contentStyle={styles.layout}>
      <StatusBar style="light" />
      <ScreenTopBar
        title={detail?.title ?? 'Trip'}
        titleAlign="start"
        onBack={() => navigation.goBack()}
        trailing={
          isOwner ? (
            <View style={[styles.openChip, { backgroundColor: theme.accentSoft }]}>
              <Text style={[styles.openChipText, { color: theme.accent }]}>Organiser</Text>
            </View>
          ) : null
        }
      />
      <ScrollView
        contentContainerStyle={[
          styles.content,
          { paddingBottom: screenScrollBottomPadding },
        ]}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            tintColor={theme.ink}
            onRefresh={() => {
              setRefreshing(true);
              void refreshDetail().finally(() => setRefreshing(false));
            }}
          />
        }
        showsVerticalScrollIndicator={false}
      >
        {isLoadingDetail && !detail ? (
          <ActivityIndicator color={theme.ink} style={styles.loader} />
        ) : fetchError && !detail ? (
          <Text style={themed.errorText}>Could not load this trip. Pull to retry.</Text>
        ) : detail ? (
          <>
            {showQr && joinUrl ? (
              <ThemedSurface strong style={styles.qrCard}>
                <Text style={themed.sectionTitle}>Scan to join this trip</Text>
                <View
                  style={[
                    styles.qrFrame,
                    { backgroundColor: theme.accentSoft, borderColor: theme.accentSoft },
                  ]}
                >
                  <QRCode
                    value={joinUrl}
                    size={180}
                    backgroundColor="transparent"
                    color={theme.ink}
                  />
                </View>
                <Text style={styles.joinUrl} numberOfLines={1}>
                  {joinUrl}
                </Text>
                <View style={styles.qrActions}>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel="Copy join link"
                    onPress={() => void handleCopy()}
                    style={[styles.outlineButton, { borderColor: theme.line }]}
                  >
                    <Text style={[styles.outlineButtonText, { color: theme.ink }]}>
                      {copied ? 'Copied!' : 'Copy'}
                    </Text>
                  </Pressable>
                  <PrimaryButton
                    label="Share"
                    onPress={() => void handleShare()}
                    style={styles.shareButton}
                  />
                </View>
              </ThemedSurface>
            ) : null}

            <Text style={themed.sectionTitle}>People · {detail.members.length}</Text>
            {detail.members.map((member) => (
              <EventMemberRow
                key={member.id}
                displayName={member.display_name}
                joinMethod={member.join_method}
                isOrganiser={member.is_organiser}
                amountOwed={member.amount_owed}
                currency={detail.currency}
                showAmount
                variant="participant"
              />
            ))}

            <Text style={[themed.sectionTitle, styles.eventsHeading]}>
              Expenses · {detail.events.length}
            </Text>
            {detail.events.length === 0 ? (
              <Text style={[styles.empty, { color: theme.ink2 }]}>
                No expenses yet.
              </Text>
            ) : (
              detail.events.map((event) => {
                const incomplete = incompleteIds.has(event.id) || !event.split_complete;
                return (
                  <ThemedSurface key={event.id} style={styles.eventCard}>
                    <View style={styles.eventRow}>
                      <View style={styles.eventInfo}>
                        <Text style={[styles.eventTitle, { color: theme.ink }]}>
                          {event.title}
                        </Text>
                        {event.category ? (
                          <Text style={[styles.eventMeta, { color: theme.ink2 }]}>
                            {event.category}
                          </Text>
                        ) : null}
                      </View>
                      <View style={styles.eventTrailing}>
                        <Text style={[styles.eventAmount, { color: theme.ink }]}>
                          {formatMoney(event.total_amount, event.currency)}
                        </Text>
                        {incomplete ? (
                          <View
                            style={[styles.incompleteBadge, { backgroundColor: theme.warnSoft }]}
                            accessibilityLabel="Incomplete"
                          >
                            <Text style={[styles.incompleteBadgeText, { color: theme.warn }]}>
                              Incomplete
                            </Text>
                          </View>
                        ) : null}
                      </View>
                    </View>
                  </ThemedSurface>
                );
              })
            )}

            {isOwner ? (
              <PrimaryButton
                label="Add expense →"
                onPress={() => undefined}
                accessibilityLabel="Add expense"
                style={styles.addExpense}
              />
            ) : null}
          </>
        ) : null}
      </ScrollView>
    </AuthGradientLayout>
  );
}

function makeStyles(theme: ReturnType<typeof useTheme>['theme']) {
  return StyleSheet.create({
    layout: {
      paddingHorizontal: 0,
    },
    content: {
      paddingHorizontal: SCREEN_HORIZONTAL_PADDING,
      paddingTop: 8,
    },
    loader: {
      marginTop: 32,
    },
    openChip: {
      paddingHorizontal: 10,
      paddingVertical: 5,
      borderRadius: 100,
    },
    openChipText: {
      fontSize: 12,
      fontWeight: '700',
      fontFamily: theme.fontBody,
    },
    qrCard: {
      padding: 20,
      alignItems: 'center',
      marginBottom: 20,
    },
    qrFrame: {
      padding: 16,
      borderRadius: theme.radiusSm,
      borderWidth: 1,
      marginBottom: 12,
    },
    joinUrl: {
      fontSize: 12,
      color: theme.ink2,
      marginBottom: 12,
      fontFamily: theme.fontBody,
    },
    qrActions: {
      flexDirection: 'row',
      gap: 10,
      width: '100%',
    },
    outlineButton: {
      flex: 1,
      borderWidth: 1.5,
      borderRadius: theme.radiusSm,
      alignItems: 'center',
      justifyContent: 'center',
      paddingVertical: 12,
    },
    outlineButtonText: {
      fontSize: 14,
      fontWeight: '700',
      fontFamily: theme.fontBody,
    },
    shareButton: {
      flex: 1,
    },
    eventsHeading: {
      marginTop: 16,
    },
    empty: {
      fontSize: 13,
      lineHeight: 18,
      marginBottom: 12,
      fontFamily: theme.fontBody,
    },
    eventCard: {
      paddingVertical: 12,
      paddingHorizontal: 14,
      marginBottom: 8,
    },
    eventRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 12,
    },
    eventInfo: {
      flex: 1,
    },
    eventTitle: {
      fontSize: 15,
      fontWeight: '700',
      fontFamily: theme.fontBody,
    },
    eventMeta: {
      fontSize: 12,
      marginTop: 2,
      fontFamily: theme.fontBody,
      textTransform: 'capitalize',
    },
    eventTrailing: {
      alignItems: 'flex-end',
      gap: 4,
    },
    eventAmount: {
      fontSize: 15,
      fontWeight: '700',
      fontFamily: theme.fontBody,
    },
    incompleteBadge: {
      paddingHorizontal: 8,
      paddingVertical: 2,
      borderRadius: 100,
    },
    incompleteBadgeText: {
      fontSize: 10,
      fontWeight: '700',
      fontFamily: theme.fontBody,
    },
    addExpense: {
      marginTop: 16,
    },
  });
}
