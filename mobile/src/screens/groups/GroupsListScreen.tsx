import { useCallback, useMemo, useRef, useState } from 'react';
import { useFocusEffect } from '@react-navigation/native';
import type { CompositeScreenProps } from '@react-navigation/native';
import type { BottomTabScreenProps } from '@react-navigation/bottom-tabs';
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
import type { EventStatus } from '@letssplyt/shared/event.types';
import type { GroupListItem, GroupListRole, GroupStatus } from '@letssplyt/shared/group.types';
import { AuthGradientLayout } from '../../components/auth/AuthGradientLayout';
import { CollapsibleRoleSection } from '../../components/events/CollapsibleRoleSection';
import { CreateEventModal } from '../../components/events/CreateEventModal';
import { EventFab } from '../../components/events/EventFab';
import { NotificationBellButton } from '../../components/notifications/NotificationBellButton';
import { ScreenTopBar } from '../../components/navigation/ScreenTopBar';
import { SegmentedControl } from '../../components/events/SegmentedControl';
import { SCREEN_HORIZONTAL_PADDING } from '../../constants/layout';
import { useAppInsets } from '../../hooks/useAppInsets';
import { useThemedStyles } from '../../hooks/useThemedStyles';
import { useTheme } from '../../theme/ThemeContext';
import { ThemedSurface } from '../../theme/ThemedSurface';
import type { GroupsStackParamList, MainTabParamList } from '../../navigation/types';
import { useGroupStore } from '../../store/groupStore';
import { eventStatusVisual, formatEventDate, statusChipLabel } from '../../utils/events';

type Props = CompositeScreenProps<
  NativeStackScreenProps<GroupsStackParamList, 'Groups'>,
  BottomTabScreenProps<MainTabParamList>
>;

type GroupsTab = 'created' | 'participated' | 'settled';

const GROUPS_TABS = ['created', 'participated', 'settled'] as const;

const GROUPS_TAB_LABELS: Record<GroupsTab, string> = {
  created: 'You created',
  participated: 'You joined',
  settled: 'Settled',
};

const EMPTY_MESSAGES: Record<Exclude<GroupsTab, 'settled'>, string> = {
  created: "You haven't created any trips yet. Tap + to start one.",
  participated: "You haven't joined any trips yet.",
};

const SETTLED_EMPTY_MESSAGE = 'No settled trips yet.';

const SETTLED_CREATED_SECTION = {
  title: 'Trips you created',
  subtitle: 'All settled — everyone has paid their share',
  emptyMessage: "No settled trips you've created yet.",
} as const;

const SETTLED_JOINED_SECTION = {
  title: 'Trips you joined',
  subtitle: 'Settled — your share is paid',
  emptyMessage: "No settled trips you've joined yet.",
} as const;

const ACTIVE_GROUP_STATUS_ORDER: Array<Extract<GroupStatus, 'open' | 'sent'>> = [
  'open',
  'sent',
];

function isSettledStatus(status: GroupStatus): boolean {
  return status === 'settled' || status === 'archived';
}

function filterBySegment(groups: GroupListItem[], segment: 'active' | 'settled'): GroupListItem[] {
  return groups.filter((group) =>
    segment === 'settled' ? isSettledStatus(group.status) : !isSettledStatus(group.status),
  );
}

function filterByRole(groups: GroupListItem[], role: GroupListRole): GroupListItem[] {
  return groups.filter((group) => group.role === role);
}

function eventRoleForGroup(role: GroupListRole) {
  return role === 'creator' ? 'creator' : 'participant';
}

function groupStatusAsEventStatus(status: GroupStatus): EventStatus {
  return status as EventStatus;
}

function tripStatusLabel(group: GroupListItem): string {
  return statusChipLabel(groupStatusAsEventStatus(group.status), {
    role: eventRoleForGroup(group.role),
  });
}

function groupActiveTripsByStatus(groups: GroupListItem[]): Array<{
  status: Extract<GroupStatus, 'open' | 'sent'>;
  label: string;
  accent: string;
  groups: GroupListItem[];
}> {
  const buckets = new Map<Extract<GroupStatus, 'open' | 'sent'>, GroupListItem[]>();
  for (const group of groups) {
    if (group.status !== 'open' && group.status !== 'sent') continue;
    const bucket = buckets.get(group.status) ?? [];
    bucket.push(group);
    buckets.set(group.status, bucket);
  }

  return ACTIVE_GROUP_STATUS_ORDER.filter((status) => buckets.has(status)).map((status) => {
    const bucket = buckets.get(status)!;
    const sample = bucket[0]!;
    return {
      status,
      label: tripStatusLabel(sample),
      accent: eventStatusVisual(groupStatusAsEventStatus(status), {
        role: eventRoleForGroup(sample.role),
      }).cardAccent,
      groups: bucket,
    };
  });
}

function renderActiveTripsByStatus(
  groups: GroupListItem[],
  emptyMessage: string,
  onPress: (group: GroupListItem) => void,
) {
  if (groups.length === 0) {
    return <Text style={styles.emptyTab}>{emptyMessage}</Text>;
  }

  return groupActiveTripsByStatus(groups).map((bucket) => (
    <CollapsibleRoleSection
      key={bucket.status}
      title={bucket.label}
      titleAccentColor={bucket.accent}
      count={bucket.groups.length}
      itemNoun="trip"
      emptyMessage=""
    >
      {bucket.groups.map((group) => (
        <GroupCard key={group.id} group={group} onPress={() => onPress(group)} />
      ))}
    </CollapsibleRoleSection>
  ));
}

type PropsGroupCard = {
  group: GroupListItem;
  onPress: () => void;
};

function GroupCard({ group, onPress }: PropsGroupCard) {
  const { theme } = useTheme();
  const statusLabel = tripStatusLabel(group);
  const accent = eventStatusVisual(groupStatusAsEventStatus(group.status), {
    role: eventRoleForGroup(group.role),
  }).cardAccent;
  const dateLabel = formatEventDate(group.created_at);
  const isSettled = isSettledStatus(group.status);

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${group.title}, ${dateLabel}, ${statusLabel}`}
      onPress={onPress}
    >
      <ThemedSurface
        style={[styles.card, { borderLeftColor: accent, borderLeftWidth: 3 }]}
      >
        <View style={styles.cardRow}>
          <View style={styles.cardInfo}>
            <Text style={[styles.cardTitle, { color: theme.ink }]} numberOfLines={1}>
              {group.title}
            </Text>
            <Text style={[styles.cardMeta, { color: theme.ink2 }]}>{dateLabel}</Text>
          </View>
          {isSettled ? (
            <View style={[styles.settledChip, { backgroundColor: theme.accentSoft }]}>
              <Text style={[styles.settledChipText, { color: theme.accent }]}>✓ Settled</Text>
            </View>
          ) : (
            <Text style={[styles.statusHint, { color: theme.ink3 }]}>
              {statusLabel.toLowerCase()}
            </Text>
          )}
        </View>
      </ThemedSurface>
    </Pressable>
  );
}

export function GroupsListScreen({ navigation }: Props) {
  const { theme } = useTheme();
  const themed = useThemedStyles();
  const { screenScrollBottomPadding } = useAppInsets();
  const {
    groups,
    isLoadingGroups,
    isCreating,
    loadError,
    createError,
    createModalOpen,
    loadGroups,
    createGroup,
    openCreateModal,
    closeCreateModal,
  } = useGroupStore();

  const [tab, setTab] = useState<GroupsTab>('created');
  const [titleDraft, setTitleDraft] = useState('');
  const [refreshing, setRefreshing] = useState(false);
  const hasLoadedListRef = useRef(false);

  const activeCreated = useMemo(
    () => filterByRole(filterBySegment(groups, 'active'), 'creator'),
    [groups],
  );
  const activeJoined = useMemo(
    () => filterByRole(filterBySegment(groups, 'active'), 'member'),
    [groups],
  );
  const settledCreated = useMemo(
    () => filterByRole(filterBySegment(groups, 'settled'), 'creator'),
    [groups],
  );
  const settledJoined = useMemo(
    () => filterByRole(filterBySegment(groups, 'settled'), 'member'),
    [groups],
  );
  const settledTabIsEmpty = settledCreated.length === 0 && settledJoined.length === 0;

  const refreshList = useCallback(async () => {
    try {
      await loadGroups(true);
      hasLoadedListRef.current = true;
    } catch {
      hasLoadedListRef.current = true;
    }
  }, [loadGroups]);

  useFocusEffect(
    useCallback(() => {
      void refreshList();
    }, [refreshList]),
  );

  const handleCreate = async () => {
    const trimmed = titleDraft.trim();
    if (!trimmed) return;
    try {
      const created = await createGroup(trimmed);
      setTitleDraft('');
      navigation.navigate('GroupDetail', { groupId: created.id, role: 'creator' });
    } catch {
      // createError is set on the store
    }
  };

  const handleGroupPress = (group: GroupListItem) => {
    navigation.navigate('GroupDetail', { groupId: group.id, role: group.role });
  };

  const showLoader = isLoadingGroups && !hasLoadedListRef.current;

  return (
    <AuthGradientLayout contentStyle={styles.layout}>
      <StatusBar style="light" />
      <ScreenTopBar
        leading={<Text style={themed.heading}>Groups</Text>}
        trailing={
          <NotificationBellButton onPress={() => navigation.navigate('Notifications')} />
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
              void refreshList().finally(() => setRefreshing(false));
            }}
          />
        }
        showsVerticalScrollIndicator={false}
      >
        <View style={styles.header}>
          <SegmentedControl
            compact
            segments={GROUPS_TABS}
            labels={GROUPS_TAB_LABELS}
            value={tab}
            onChange={setTab}
          />
          {loadError ? (
            <Text style={themed.errorText}>Something went wrong. Pull to retry.</Text>
          ) : null}
        </View>

        {showLoader ? (
          <ActivityIndicator color={theme.ink} style={styles.loader} />
        ) : tab === 'settled' ? (
          settledTabIsEmpty ? (
            <Text style={styles.emptyTab}>{SETTLED_EMPTY_MESSAGE}</Text>
          ) : (
            <>
              <CollapsibleRoleSection
                title={SETTLED_CREATED_SECTION.title}
                subtitle={SETTLED_CREATED_SECTION.subtitle}
                count={settledCreated.length}
                itemNoun="trip"
                emptyMessage={SETTLED_CREATED_SECTION.emptyMessage}
              >
                {settledCreated.map((group) => (
                  <GroupCard
                    key={group.id}
                    group={group}
                    onPress={() => handleGroupPress(group)}
                  />
                ))}
              </CollapsibleRoleSection>
              <CollapsibleRoleSection
                title={SETTLED_JOINED_SECTION.title}
                subtitle={SETTLED_JOINED_SECTION.subtitle}
                count={settledJoined.length}
                itemNoun="trip"
                emptyMessage={SETTLED_JOINED_SECTION.emptyMessage}
              >
                {settledJoined.map((group) => (
                  <GroupCard
                    key={group.id}
                    group={group}
                    onPress={() => handleGroupPress(group)}
                  />
                ))}
              </CollapsibleRoleSection>
            </>
          )
        ) : tab === 'created' ? (
          renderActiveTripsByStatus(activeCreated, EMPTY_MESSAGES.created, handleGroupPress)
        ) : tab === 'participated' ? (
          renderActiveTripsByStatus(
            activeJoined,
            EMPTY_MESSAGES.participated,
            handleGroupPress,
          )
        ) : null}
      </ScrollView>

      <EventFab
        onPress={openCreateModal}
        label="＋ New trip"
        accessibilityLabel="Create a new trip"
      />

      <CreateEventModal
        visible={createModalOpen}
        title={titleDraft}
        isCreating={isCreating}
        error={createError}
        onTitleChange={setTitleDraft}
        onClose={() => {
          closeCreateModal();
          setTitleDraft('');
        }}
        onCreate={() => void handleCreate()}
        heading="New trip"
        titleLabel="Trip title"
        placeholder="Tahoe"
        ctaLabel="Create trip →"
        dismissLabel="Dismiss create trip"
      />
    </AuthGradientLayout>
  );
}

const styles = StyleSheet.create({
  layout: {
    paddingHorizontal: 0,
  },
  content: {
    paddingHorizontal: SCREEN_HORIZONTAL_PADDING,
    paddingTop: 16,
  },
  header: {
    marginBottom: 16,
    gap: 12,
  },
  loader: {
    marginTop: 24,
  },
  emptyTab: {
    fontSize: 13,
    color: 'rgba(255,255,255,0.72)',
    lineHeight: 18,
  },
  card: {
    paddingVertical: 14,
    paddingHorizontal: 14,
    marginBottom: 8,
  },
  cardRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  cardInfo: {
    flex: 1,
    minWidth: 0,
  },
  cardTitle: {
    fontSize: 16,
    fontWeight: '700',
    marginBottom: 4,
  },
  cardMeta: {
    fontSize: 13,
  },
  statusHint: {
    fontSize: 12,
    fontWeight: '600',
    textTransform: 'lowercase',
  },
  settledChip: {
    borderRadius: 100,
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  settledChipText: {
    fontSize: 12,
    fontWeight: '700',
  },
});
