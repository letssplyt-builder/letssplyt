import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useFocusEffect, useIsFocused } from '@react-navigation/native';
import type { CompositeScreenProps } from '@react-navigation/native';
import type { BottomTabScreenProps } from '@react-navigation/bottom-tabs';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { Ionicons } from '@expo/vector-icons';
import { StatusBar } from 'expo-status-bar';
import {
  ActivityIndicator,
  Alert,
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
import { BottomToast } from '../../components/BottomToast';
import {
  AddMembersSheet,
  type AddMembersBatchResult,
} from '../../components/events/AddMembersSheet';
import type { GroupBuilderSubmitPayload } from '../../components/events/groupBuilder.utils';
import { EventMemberRow } from '../../components/events/EventMemberRow';
import { SettlementRosterRow } from '../../components/settlement/SettlementRosterRow';
import { SegmentedControl } from '../../components/events/SegmentedControl';
import { SelectMenu } from '../../components/forms/SelectMenu';
import { ScreenTopBar } from '../../components/navigation/ScreenTopBar';
import { CenteredCardModal } from '../../components/layout/CenteredCardModal';
import { ConfirmCardModal } from '../../components/layout/ConfirmCardModal';
import { PrimaryButton } from '../../components/PrimaryButton';
import { SCREEN_HORIZONTAL_PADDING, splitActionBarFooterStyle } from '../../constants/layout';
import { useAppInsets } from '../../hooks/useAppInsets';
import { useThemedStyles } from '../../hooks/useThemedStyles';
import { useTheme } from '../../theme/ThemeContext';
import { ThemedSurface } from '../../theme/ThemedSurface';
import { getSupabase } from '../../lib/supabase';
import { closeGroupDetailToList } from '../../navigation/eventNavigation';
import type { GroupsStackParamList, MainTabParamList } from '../../navigation/types';
import { getApiErrorCode, isApiRequestError } from '../../services/api';
import * as eventService from '../../services/event.service';
import * as groupService from '../../services/group.service';
import { useEventStore } from '../../store/eventStore';
import { useGroupStore } from '../../store/groupStore';
import { useSplitStore } from '../../store/splitStore';
import { formatMoney } from '../../utils/events';
import {
  canonicalGroupCategory,
  filterGroupEventsByCategory,
  groupCategoryLabel,
  usedGroupCategories,
  type GroupExpenseCategoryFilter,
} from '../../utils/groupCategory';

type Props = CompositeScreenProps<
  NativeStackScreenProps<GroupsStackParamList, 'GroupDetail'>,
  BottomTabScreenProps<MainTabParamList>
>;

type GroupDetailTab = 'members' | 'expenses';

const GROUP_DETAIL_TABS = ['members', 'expenses'] as const;

const GROUP_DETAIL_TAB_LABELS: Record<GroupDetailTab, string> = {
  members: 'Members',
  expenses: 'Expenses',
};

export function GroupDetailScreen({ navigation, route }: Props) {
  const { groupId, role: routeRole } = route.params;
  const { theme } = useTheme();
  const themed = useThemedStyles();
  const { screenScrollBottomPadding, rawBottom } = useAppInsets();
  const styles = useMemo(() => makeStyles(theme), [theme]);
  const { currentGroup, viewerRole, isLoadingDetail, loadGroupDetail, setActiveExpenseGroupId } =
    useGroupStore();
  const [fetchError, setFetchError] = useState(false);
  const [copied, setCopied] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [addMembersOpen, setAddMembersOpen] = useState(false);
  const [isAdding, setIsAdding] = useState(false);
  const [addError, setAddError] = useState<string | null>(null);
  const [removingMemberId, setRemovingMemberId] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [deletingExpenseId, setDeletingExpenseId] = useState<string | null>(null);
  const [tab, setTab] = useState<GroupDetailTab>('members');
  const [categoryFilter, setCategoryFilter] = useState<GroupExpenseCategoryFilter>('all');
  const [qrOpen, setQrOpen] = useState(false);
  const [sendNotice, setSendNotice] = useState<{ title: string; message: string } | null>(
    null,
  );
  const [settlementActionLoading, setSettlementActionLoading] = useState<
    Record<string, string>
  >({});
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
  const canManageMembers = Boolean(isOwner && detail?.status === 'open');
  const showOrganiserCollectionActions = Boolean(
    isOwner && detail?.messages_sent_at,
  );

  const openMemberDetail = (memberId: string) => {
    navigation.navigate('GroupMemberDetail', { groupId, memberId });
  };

  const runSettlementAction = async (
    memberId: string,
    actionKey: string,
    action: () => Promise<unknown>,
    successMessage?: string,
  ): Promise<void> => {
    setSettlementActionLoading((prev) => ({ ...prev, [memberId]: actionKey }));
    try {
      await action();
      if (successMessage) setToast(successMessage);
      await loadGroupDetail(groupId, routeRole);
    } catch {
      setToast('Could not update payment. Try again.');
    } finally {
      setSettlementActionLoading((prev) => {
        const next = { ...prev };
        delete next[memberId];
        return next;
      });
    }
  };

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

  const handleAddMembersBatch = async (
    entries: GroupBuilderSubmitPayload[],
  ): Promise<AddMembersBatchResult> => {
    setIsAdding(true);
    setAddError(null);

    const added: GroupBuilderSubmitPayload[] = [];
    const failed: AddMembersBatchResult['failed'] = [];

    try {
      for (const entry of entries) {
        try {
          await groupService.addManualGroupMember(groupId, entry);
          added.push(entry);
        } catch (err: unknown) {
          const code = isApiRequestError(err) ? err.code : getApiErrorCode(err);
          const message =
            code === 'DUPLICATE_PHONE'
              ? 'Already on this trip'
              : `Failed to add ${entry.display_name}`;
          failed.push({ entry, message });
        }
      }

      if (added.length > 0) {
        const label =
          failed.length > 0
            ? `✓ Added ${added.length} members · ${failed.length} could not be added`
            : added.length === 1
              ? `✓ ${added[0]!.display_name} added`
              : `✓ Added ${added.length} members`;
        setToast(label);
        await loadGroupDetail(groupId, routeRole);
      }

      if (failed.length > 0 && added.length === 0) {
        setAddError(failed.map((item) => item.message).join(' · '));
      }
    } finally {
      setIsAdding(false);
    }

    return { added, failed };
  };

  const handleRemoveMember = (memberId: string, displayName: string) => {
    Alert.alert(
      `Remove ${displayName} from this trip?`,
      'They will need to scan the QR or use the link again to rejoin.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Remove',
          style: 'destructive',
          onPress: () => {
            setRemovingMemberId(memberId);
            void groupService
              .deleteGroupMember(groupId, memberId)
              .then(async () => {
                setToast(`✓ ${displayName} removed`);
                await loadGroupDetail(groupId, routeRole);
              })
              .catch((err: unknown) => {
                const code = isApiRequestError(err) ? err.code : getApiErrorCode(err);
                if (code === 'MEMBER_ON_EVENTS') {
                  Alert.alert(
                    'Still on expenses',
                    isApiRequestError(err)
                      ? err.message
                      : 'Remove this person from in-group events first.',
                  );
                  return;
                }
                if (code === 'CANNOT_REMOVE_ORGANISER') {
                  setToast('The organiser cannot be removed.');
                  return;
                }
                setToast('Could not remove member. Try again.');
              })
              .finally(() => {
                setRemovingMemberId(null);
              });
          },
        },
      ],
    );
  };

  const handleDeleteExpense = (eventId: string, eventTitle: string) => {
    Alert.alert(
      `Delete ${eventTitle} from this trip?`,
      'This removes the expense and any receipt data. People stay in the trip.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Delete',
          style: 'destructive',
          onPress: () => {
            setDeletingExpenseId(eventId);
            void eventService
              .deleteEvent(eventId)
              .then(async () => {
                if (useSplitStore.getState().eventId === eventId) {
                  useSplitStore.getState().clear();
                }
                useEventStore.getState().removeEvent(eventId);
                setToast(`✓ ${eventTitle} deleted`);
                await loadGroupDetail(groupId, routeRole);
              })
              .catch((err: unknown) => {
                const code = isApiRequestError(err) ? err.code : getApiErrorCode(err);
                if (code === 'GROUP_NOT_OPEN' || code === 'EVENT_MESSAGES_ALREADY_SENT') {
                  Alert.alert(
                    'Cannot delete',
                    'This expense can only be removed while the trip is still open.',
                  );
                  return;
                }
                setToast('Could not delete expense. Try again.');
              })
              .finally(() => {
                setDeletingExpenseId(null);
              });
          },
        },
      ],
    );
  };

  const handleOpenExpense = (eventId: string) => {
    if (!isOwner) {
      return;
    }
    setActiveExpenseGroupId(groupId);
    const params = { eventId, groupId };
    if (typeof navigation.push === 'function') {
      navigation.push('GroupExpenseDetail', params);
      return;
    }
    navigation.navigate('GroupExpenseDetail', params);
  };

  const incompleteEvents = detail?.incomplete_events ?? [];
  const hasCompletedExpense = (detail?.events ?? []).some((event) => event.split_complete);
  const canSendGroup = Boolean(isOwner && detail?.status === 'open' && hasCompletedExpense);
  const sendBlockedReason =
    (detail?.events.length ?? 0) === 0
      ? 'Add at least one expense before sending.'
      : incompleteEvents.length > 0
        ? `Finish these expenses before sending: ${incompleteEvents.map((event) => event.title).join(', ')}`
        : null;

  const handleSendPress = () => {
    if (!canSendGroup) return;
    if (sendBlockedReason) {
      setSendNotice({ title: 'Cannot send yet', message: sendBlockedReason });
      return;
    }
    navigation.navigate('GroupMessagePreview', { groupId });
  };

  const incompleteIds = new Set((detail?.incomplete_events ?? []).map((event) => event.id));
  const usedCategories = usedGroupCategories(detail?.events ?? []);
  const hasUncategorized = (detail?.events ?? []).some((event) => event.category == null);
  const showCategoryFilter = usedCategories.length > 0;
  const categoryFilterOptions = [
    { value: 'all' as const, label: 'All categories' },
    ...usedCategories.map((slug) => ({
      value: slug,
      label: groupCategoryLabel(slug),
    })),
    ...(hasUncategorized ? [{ value: 'uncategorized' as const, label: 'Uncategorized' }] : []),
  ];
  const filterIsValid =
    categoryFilter === 'all' ||
    (categoryFilter === 'uncategorized' && hasUncategorized) ||
    (categoryFilter !== 'uncategorized' && usedCategories.includes(categoryFilter));
  const appliedFilter = filterIsValid ? categoryFilter : 'all';
  const visibleEvents = filterGroupEventsByCategory(detail?.events ?? [], appliedFilter);

  useEffect(() => {
    setCategoryFilter('all');
  }, [groupId]);

  return (
    <AuthGradientLayout
      contentStyle={styles.layout}
      footer={
        canSendGroup ? (
          <View>
            {sendBlockedReason ? (
              <Text style={[styles.sendHint, { color: theme.ink2 }]}>{sendBlockedReason}</Text>
            ) : null}
            <PrimaryButton
              label="Send payment requests"
              onPress={handleSendPress}
              accessibilityLabel="Send payment requests"
              variant="inverse"
            />
          </View>
        ) : undefined
      }
      footerStyle={canSendGroup ? splitActionBarFooterStyle(rawBottom) : undefined}
    >
      <StatusBar style="light" />
      <ScreenTopBar
        title={detail?.title ?? 'Trip'}
        titleAlign="start"
        onBack={() => closeGroupDetailToList(navigation)}
        trailing={
          isOwner ? (
            <View style={[styles.openChip, { backgroundColor: theme.accentSoft }]}>
              <Text style={[styles.openChipText, { color: theme.accent }]}>Organiser</Text>
            </View>
          ) : null
        }
      />
      {detail ? (
        <View style={styles.header}>
          <SegmentedControl
            compact
            segments={GROUP_DETAIL_TABS}
            labels={GROUP_DETAIL_TAB_LABELS}
            value={tab}
            onChange={setTab}
          />
        </View>
      ) : null}
      <ScrollView
        key={tab}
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
          tab === 'members' ? (
              <>
                <View style={styles.peopleHeader}>
                  <Text style={[themed.sectionTitle, styles.peopleCount]}>
                    People · {detail.members.length}
                  </Text>
                  {showQr && joinUrl ? (
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel="Show join QR code"
                      onPress={() => setQrOpen(true)}
                      style={[styles.qrIconButton, { backgroundColor: theme.accentSoft }]}
                    >
                      <Ionicons name="qr-code-outline" size={18} color={theme.ink} />
                    </Pressable>
                  ) : null}
                </View>
                {detail.members.map((member) =>
                  showOrganiserCollectionActions ? (
                    <SettlementRosterRow
                      key={member.id}
                      displayName={member.display_name}
                      paymentStatus={member.payment_status}
                      amountOwed={member.amount_owed}
                      currency={detail.currency}
                      userId={member.user_id}
                      selfReportedMethod={member.self_reported_method}
                      isOrganiser={member.is_organiser}
                      loadingAction={settlementActionLoading[member.id]}
                      onPress={() => openMemberDetail(member.id)}
                      onDispute={
                        member.is_organiser
                          ? undefined
                          : () =>
                              void runSettlementAction(
                                member.id,
                                'dispute',
                                () =>
                                  groupService.disputeGroupMemberPayment(groupId, member.id),
                                'Payment disputed',
                              )
                      }
                      onMarkCash={
                        member.is_organiser
                          ? undefined
                          : () =>
                              void runSettlementAction(
                                member.id,
                                'mark-cash',
                                () => groupService.markGroupMemberPaid(groupId, member.id, 'cash'),
                                'Marked as paid',
                              )
                      }
                    />
                  ) : (
                    <EventMemberRow
                      key={member.id}
                      displayName={member.display_name}
                      joinMethod={member.join_method}
                      isOrganiser={member.is_organiser}
                      amountOwed={member.amount_owed}
                      currency={detail.currency}
                      showAmount
                      showRemove={canManageMembers && !member.is_organiser}
                      isRemoving={removingMemberId === member.id}
                      onRemove={() => handleRemoveMember(member.id, member.display_name)}
                      onPress={() => openMemberDetail(member.id)}
                      variant="participant"
                    />
                  ),
                )}

                {canManageMembers ? (
                  <PrimaryButton
                    label="+ Add manually"
                    variant="inverse"
                    onPress={() => setAddMembersOpen(true)}
                    accessibilityLabel="Add members manually"
                    style={styles.addButton}
                  />
                ) : null}
              </>
            ) : (
              <>
                {canManageMembers ? (
                  <PrimaryButton
                    label="Add expense →"
                    onPress={() => navigation.navigate('GroupAddExpense', { groupId })}
                    accessibilityLabel="Add expense"
                    style={styles.addExpense}
                  />
                ) : null}

                <View style={styles.expenseHeader}>
                  <Text style={[themed.sectionTitle, styles.expenseCount]}>
                    Expenses · {detail.events.length}
                  </Text>
                  {showCategoryFilter ? (
                    <SelectMenu
                      compact
                      title="Category"
                      accessibilityLabel="Filter expenses by category"
                      value={appliedFilter}
                      options={categoryFilterOptions}
                      onChange={setCategoryFilter}
                    />
                  ) : null}
                </View>

                {detail.events.length === 0 ? (
                  <Text style={[styles.empty, { color: theme.ink2 }]}>
                    No expenses yet.
                  </Text>
                ) : visibleEvents.length === 0 ? (
                  <Text style={[styles.empty, { color: theme.ink2 }]}>
                    No expenses in this category.
                  </Text>
                ) : (
                  visibleEvents.map((event) => {
                    const incomplete = incompleteIds.has(event.id) || !event.split_complete;
                    const deleting = deletingExpenseId === event.id;
                    const categorySlug = canonicalGroupCategory(event.category);
                    const categoryText = categorySlug
                      ? groupCategoryLabel(categorySlug)
                      : null;
                    return (
                      <ThemedSurface key={event.id} style={styles.eventCard}>
                        <View style={styles.eventRow}>
                          {isOwner ? (
                            <Pressable
                              accessibilityRole="button"
                              accessibilityLabel={
                                incomplete ? `${event.title}, incomplete` : event.title
                              }
                              disabled={deleting}
                              onPress={() => {
                                handleOpenExpense(event.id);
                              }}
                              style={styles.eventMain}
                            >
                              <View style={styles.eventInfo}>
                                <Text style={[styles.eventTitle, { color: theme.ink }]}>
                                  {event.title}
                                </Text>
                                {categoryText ? (
                                  <Text style={[styles.eventMeta, { color: theme.ink2 }]}>
                                    {categoryText}
                                  </Text>
                                ) : null}
                              </View>
                              <View style={styles.eventTrailing}>
                                <Text style={[styles.eventAmount, { color: theme.ink }]}>
                                  {formatMoney(event.total_amount, event.currency)}
                                </Text>
                                {incomplete ? (
                                  <View
                                    style={[
                                      styles.incompleteBadge,
                                      { backgroundColor: theme.warnSoft },
                                    ]}
                                    accessibilityLabel="Incomplete"
                                  >
                                    <Text
                                      style={[styles.incompleteBadgeText, { color: theme.warn }]}
                                    >
                                      Incomplete
                                    </Text>
                                  </View>
                                ) : null}
                              </View>
                            </Pressable>
                          ) : (
                            <>
                              <View style={styles.eventInfo}>
                                <Text style={[styles.eventTitle, { color: theme.ink }]}>
                                  {event.title}
                                </Text>
                                {categoryText ? (
                                  <Text style={[styles.eventMeta, { color: theme.ink2 }]}>
                                    {categoryText}
                                  </Text>
                                ) : null}
                              </View>
                              <View style={styles.eventTrailing}>
                                <Text style={[styles.eventAmount, { color: theme.ink }]}>
                                  {formatMoney(event.total_amount, event.currency)}
                                </Text>
                                {incomplete ? (
                                  <View
                                    style={[
                                      styles.incompleteBadge,
                                      { backgroundColor: theme.warnSoft },
                                    ]}
                                    accessibilityLabel="Incomplete"
                                  >
                                    <Text
                                      style={[styles.incompleteBadgeText, { color: theme.warn }]}
                                    >
                                      Incomplete
                                    </Text>
                                  </View>
                                ) : null}
                              </View>
                            </>
                          )}
                          {canManageMembers ? (
                            <Pressable
                              accessibilityRole="button"
                              accessibilityLabel={`Delete ${event.title}`}
                              disabled={deletingExpenseId !== null}
                              onPress={() => handleDeleteExpense(event.id, event.title)}
                              style={({ pressed }) => [
                                styles.deleteButton,
                                pressed && !deleting && styles.deleteButtonPressed,
                              ]}
                            >
                              {deleting ? (
                                <ActivityIndicator size="small" color={theme.bad} />
                              ) : (
                                <Text style={styles.deleteIcon}>×</Text>
                              )}
                            </Pressable>
                          ) : null}
                        </View>
                      </ThemedSurface>
                    );
                  })
                )}
              </>
            )
        ) : null}
      </ScrollView>

      <AddMembersSheet
        visible={canManageMembers && addMembersOpen}
        isSubmitting={isAdding}
        submitError={addError}
        existingParticipants={detail?.members.map((member) => ({
          display_name: member.display_name,
        })) ?? []}
        onClose={() => {
          setAddMembersOpen(false);
          setAddError(null);
        }}
        onSubmitBatch={handleAddMembersBatch}
      />
      <BottomToast message={toast} onDismiss={() => setToast(null)} />
      {showQr && joinUrl && qrOpen ? (
        <CenteredCardModal
          visible
          onClose={() => setQrOpen(false)}
          dismissLabel="Close join QR"
        >
          <Text style={[themed.sectionTitle, styles.qrModalTitle]}>Scan to join</Text>
          <View style={styles.qrModalBody}>
            <View
              style={[
                styles.qrFrame,
                { backgroundColor: theme.accentSoft, borderColor: theme.accentSoft },
              ]}
            >
              <QRCode
                value={joinUrl}
                size={220}
                backgroundColor="transparent"
                color={theme.ink}
              />
            </View>
          </View>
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
        </CenteredCardModal>
      ) : null}
      <ConfirmCardModal
        visible={sendNotice != null}
        title={sendNotice?.title ?? ''}
        message={sendNotice?.message ?? ''}
        confirmLabel="OK"
        onClose={() => setSendNotice(null)}
      />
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
    header: {
      paddingHorizontal: SCREEN_HORIZONTAL_PADDING,
      paddingTop: 4,
      paddingBottom: 8,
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
    qrModalBody: {
      alignItems: 'center',
    },
    qrFrame: {
      padding: 16,
      borderRadius: theme.radiusSm,
      borderWidth: 1,
      marginBottom: 12,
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
    addButton: {
      marginTop: 8,
      marginBottom: 8,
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
    eventMain: {
      flex: 1,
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
    deleteButton: {
      width: 30,
      height: 30,
      borderRadius: 9,
      backgroundColor: theme.warnSoft,
      borderWidth: 1,
      borderColor: theme.bad,
      alignItems: 'center',
      justifyContent: 'center',
    },
    deleteButtonPressed: {
      opacity: 0.85,
      transform: [{ scale: 0.96 }],
    },
    deleteIcon: {
      fontSize: 18,
      lineHeight: 20,
      fontWeight: '600',
      color: theme.bad,
      marginTop: -1,
    },
    addExpense: {
      marginBottom: 16,
    },
    sendHint: {
      fontSize: 13,
      lineHeight: 18,
      marginBottom: 10,
      fontFamily: theme.fontBody,
    },
    peopleHeader: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 12,
      marginBottom: 8,
    },
    peopleCount: {
      flex: 1,
    },
    qrIconButton: {
      width: 36,
      height: 36,
      borderRadius: 12,
      alignItems: 'center',
      justifyContent: 'center',
    },
    qrModalTitle: {
      marginBottom: 12,
    },
    expenseHeader: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 12,
      marginBottom: 8,
    },
    expenseCount: {
      flex: 1,
      marginBottom: 0,
    },
  });
}
