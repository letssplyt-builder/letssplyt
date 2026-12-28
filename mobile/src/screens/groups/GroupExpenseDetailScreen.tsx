import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useFocusEffect } from '@react-navigation/native';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { StatusBar } from 'expo-status-bar';
import {
  ActivityIndicator,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { AuthGradientLayout } from '../../components/auth/AuthGradientLayout';
import { BottomToast } from '../../components/BottomToast';
import { EventMemberRow } from '../../components/events/EventMemberRow';
import { EventSplitActionBar } from '../../components/events/EventSplitActionBar';
import { GroupExpensePeopleSheet } from '../../components/groups/GroupExpensePeopleSheet';
import { ConfirmCardModal } from '../../components/layout/ConfirmCardModal';
import { ScreenTopBar } from '../../components/navigation/ScreenTopBar';
import { SCREEN_HORIZONTAL_PADDING, splitActionBarFooterStyle } from '../../constants/layout';
import { useAppInsets } from '../../hooks/useAppInsets';
import { useThemedStyles } from '../../hooks/useThemedStyles';
import { navigateInEventFlow } from '../../navigation/eventFlowNavigation';
import type { GroupsStackParamList } from '../../navigation/types';
import { receiptReviewToParseResult } from '../receipts/itemReview.utils';
import { isApiRequestError } from '../../services/api';
import * as groupService from '../../services/group.service';
import { useAuthStore } from '../../store/authStore';
import { useEventStore } from '../../store/eventStore';
import { useGroupStore } from '../../store/groupStore';
import { useTheme } from '../../theme/ThemeContext';
import { formatMoney } from '../../utils/events';
import {
  resolveEventSplitActionMode,
  resolveSplitEntryMode,
  shouldOpenReceiptReviewBeforeSplitEdit,
} from '../../utils/eventSplitFooter';
import { groupCategoryLabel } from '../../utils/groupCategory';

type Props = NativeStackScreenProps<GroupsStackParamList, 'GroupExpenseDetail'>;

export function GroupExpenseDetailScreen({ navigation, route }: Props) {
  const { eventId, groupId, start } = route.params;
  const startConsumedRef = useRef(false);
  const { theme } = useTheme();
  const themed = useThemedStyles();
  const styles = useMemo(() => makeStyles(theme), [theme]);
  const { rawBottom, screenScrollBottomPadding } = useAppInsets();
  const authUser = useAuthStore((state) => state.user);
  const currentEvent = useEventStore((state) => state.currentEvent);
  const loadEventDetail = useEventStore((state) => state.loadEventDetail);
  const currentGroup = useGroupStore((state) => state.currentGroup);
  const loadGroupDetail = useGroupStore((state) => state.loadGroupDetail);
  const setActiveExpenseGroupId = useGroupStore((state) => state.setActiveExpenseGroupId);
  const viewerRole = useGroupStore((state) => state.viewerRole);

  const [fetchError, setFetchError] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [peopleOpen, setPeopleOpen] = useState(false);
  const [savingPeople, setSavingPeople] = useState(false);
  const [splitPrompt, setSplitPrompt] = useState<string | null>(null);

  const detailMatchesRoute = currentEvent?.event.id === eventId;
  const event = detailMatchesRoute ? currentEvent.event : undefined;
  const participants = detailMatchesRoute ? currentEvent.participants : [];
  const isOwner = Boolean(
    viewerRole === 'creator' || (authUser && event && authUser.id === event.payer_id),
  );
  const groupOpen = currentGroup?.id === groupId && currentGroup.status === 'open';
  const canManage = Boolean(isOwner && groupOpen);
  const splitActionMode = event
    ? resolveEventSplitActionMode(event.ai_stage, Boolean(currentEvent?.receipt_review))
    : 'initial';
  const expenseSummary = currentGroup?.id === groupId
    ? currentGroup.events.find((row) => row.id === eventId)
    : undefined;
  const categoryText = event?.category ? groupCategoryLabel(event.category) : null;

  const refresh = useCallback(async () => {
    setFetchError(false);
    setActiveExpenseGroupId(groupId);
    try {
      await Promise.all([
        loadEventDetail(eventId),
        loadGroupDetail(groupId, 'creator').catch(() => undefined),
      ]);
    } catch {
      setFetchError(true);
    }
  }, [eventId, groupId, loadEventDetail, loadGroupDetail, setActiveExpenseGroupId]);

  useFocusEffect(
    useCallback(() => {
      void refresh();
    }, [refresh]),
  );

  useEffect(() => {
    setActiveExpenseGroupId(groupId);
  }, [groupId, setActiveExpenseGroupId]);

  useEffect(() => {
    if (startConsumedRef.current || !start || !detailMatchesRoute) {
      return;
    }
    startConsumedRef.current = true;
    navigation.setParams({ start: undefined });
    if (start === 'scan') {
      navigation.navigate('ReceiptScan', { eventId });
      return;
    }
    navigation.navigate('SplitEntry', { eventId, mode: 'manual' });
  }, [detailMatchesRoute, eventId, navigation, start]);

  const openItemReview = (flow: 'initial' | 'edit' = 'initial') => {
    const review = currentEvent?.receipt_review;
    if (!review) {
      setToast('Receipt data is not ready yet. Pull to refresh.');
      return;
    }
    navigateInEventFlow(navigation, 'ItemReview', {
      eventId,
      storagePath: '',
      parseResult: receiptReviewToParseResult(review),
      flow,
    });
  };

  const openEditShare = async () => {
    let detail = currentEvent;
    if (!detail?.receipt_review) {
      try {
        await loadEventDetail(eventId);
        detail = useEventStore.getState().currentEvent;
      } catch {
        setToast('Could not load this expense. Try again.');
        return;
      }
    }
    const loaded = detail?.event;
    if (!loaded) {
      setToast('Could not load this expense. Try again.');
      return;
    }
    if (shouldOpenReceiptReviewBeforeSplitEdit(Boolean(detail?.receipt_review))) {
      openItemReview('edit');
      return;
    }
    navigateInEventFlow(navigation, 'SplitEntry', {
      eventId,
      mode: resolveSplitEntryMode(loaded.split_mode, loaded.ai_stage, Boolean(detail?.receipt_review)),
    });
  };

  const handleSyncExpensePeople = async (memberIds: string[]) => {
    setSavingPeople(true);
    try {
      const result = await groupService.syncGroupEventMembers(groupId, eventId, memberIds);
      setPeopleOpen(false);
      await refresh();
      const addedCount = result.added.length;
      const removedCount = result.removed.length;
      if (addedCount > 0 && removedCount > 0) {
        setToast('✓ Updated people on this expense');
      } else if (addedCount === 1) {
        setToast(`✓ ${result.added[0].display_name} added`);
      } else if (addedCount > 1) {
        setToast(`✓ Added ${addedCount} people`);
      } else if (removedCount === 1) {
        setToast(`✓ ${result.removed[0].display_name} removed`);
      } else if (removedCount > 1) {
        setToast(`✓ Removed ${removedCount} people`);
      }
      const shouldPromptSplit =
        result.split_invalidated ||
        (event?.total_amount != null && (addedCount > 0 || removedCount > 0));
      if (shouldPromptSplit) {
        setSplitPrompt(
          removedCount > 0
            ? 'People on this expense changed. Use Enter total or Edit share to assign amounts again.'
            : 'They are on the expense with no share yet. Open the split to give them an amount.',
        );
      }
    } catch (err: unknown) {
      setToast(
        isApiRequestError(err) ? err.message : 'Could not update people on this expense.',
      );
    } finally {
      setSavingPeople(false);
    }
  };

  const showSplitActions = Boolean(isOwner && event);

  return (
    <AuthGradientLayout
      contentStyle={styles.layout}
      footer={
        showSplitActions ? (
          <EventSplitActionBar
            mode={splitActionMode}
            canSendMessages={false}
            onScanReceipt={() => navigateInEventFlow(navigation, 'ReceiptScan', { eventId })}
            onEnterTotal={() =>
              navigateInEventFlow(navigation, 'SplitEntry', { eventId, mode: 'manual' })
            }
            onReviewItems={() => openItemReview('initial')}
            onEditShare={() => {
              void openEditShare();
            }}
            onSendMessages={() => undefined}
          />
        ) : undefined
      }
      footerStyle={showSplitActions ? splitActionBarFooterStyle(rawBottom) : undefined}
    >
      <StatusBar style="light" />
      <ScreenTopBar
        title={event?.title ?? 'Expense'}
        subtitle={currentGroup?.id === groupId ? currentGroup.title : undefined}
        titleAlign="start"
        onBack={() => navigation.goBack()}
      />
      <ScrollView
        contentContainerStyle={[
          styles.content,
          { paddingBottom: showSplitActions ? 24 : screenScrollBottomPadding + 24 },
        ]}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            tintColor={theme.ink}
            onRefresh={() => {
              setRefreshing(true);
              void refresh().finally(() => setRefreshing(false));
            }}
          />
        }
      >
        {fetchError ? (
          <Text style={themed.errorText}>Couldn&apos;t load this expense. Pull to retry.</Text>
        ) : null}
        {!detailMatchesRoute && !fetchError ? (
          <ActivityIndicator color={theme.ink} style={styles.loader} />
        ) : null}
        {event ? (
          <>
            <View style={styles.metaRow}>
              {categoryText ? (
                <Text style={[styles.meta, { color: theme.ink2 }]}>{categoryText}</Text>
              ) : null}
              <Text style={[styles.amount, { color: theme.ink }]}>
                {formatMoney(event.total_amount, event.currency)}
              </Text>
            </View>
            <Text style={themed.sectionTitle}>People · {participants.length}</Text>
            <View style={styles.memberList}>
              {participants.map((participant) => (
                <EventMemberRow
                  key={participant.id}
                  variant="participant"
                  displayName={participant.display_name}
                  joinMethod={participant.join_method}
                  isOrganiser={participant.is_organiser}
                  showAmount
                  amountOwed={participant.amount_owed}
                  currency={event.currency}
                />
              ))}
            </View>
            {canManage ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Edit people on this expense"
                onPress={() => setPeopleOpen(true)}
                style={styles.editPeople}
              >
                <Text style={[styles.editPeopleText, { color: theme.accent }]}>Edit people</Text>
              </Pressable>
            ) : null}
          </>
        ) : null}
      </ScrollView>
      <GroupExpensePeopleSheet
        visible={canManage && peopleOpen}
        expenseTitle={event?.title ?? ''}
        members={currentGroup?.id === groupId ? currentGroup.members : []}
        onExpenseIds={expenseSummary?.member_ids ?? []}
        submitting={savingPeople}
        onClose={() => setPeopleOpen(false)}
        onSubmit={(memberIds) => {
          void handleSyncExpensePeople(memberIds);
        }}
      />
      <ConfirmCardModal
        visible={splitPrompt != null}
        title="Update the split?"
        message={splitPrompt ?? ''}
        confirmLabel="OK"
        dismissLabel="Dismiss update split"
        onClose={() => setSplitPrompt(null)}
      />
      <BottomToast message={toast} onDismiss={() => setToast(null)} />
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
    metaRow: {
      flexDirection: 'row',
      alignItems: 'baseline',
      justifyContent: 'space-between',
      gap: 12,
      marginBottom: 20,
    },
    meta: {
      fontSize: 13,
      fontWeight: '600',
      fontFamily: theme.fontBody,
    },
    amount: {
      fontSize: 20,
      fontWeight: '800',
      fontFamily: theme.fontDisplay,
    },
    memberList: {
      marginBottom: 8,
    },
    editPeople: {
      alignSelf: 'flex-start',
      paddingVertical: 8,
    },
    editPeopleText: {
      fontSize: 14,
      fontWeight: '700',
      fontFamily: theme.fontBody,
    },
  });
}
