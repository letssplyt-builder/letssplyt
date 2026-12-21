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
import type { GroupListItem, GroupListRole, GroupStatus } from '@letssplyt/shared/group.types';
import { AuthGradientLayout } from '../../components/auth/AuthGradientLayout';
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
import { formatEventDate } from '../../utils/events';

type Props = CompositeScreenProps<
  NativeStackScreenProps<GroupsStackParamList, 'Groups'>,
  BottomTabScreenProps<MainTabParamList>
>;

type GroupsTab = 'active' | 'settled';

const GROUPS_TABS = ['active', 'settled'] as const;

const GROUPS_TAB_LABELS: Record<GroupsTab, string> = {
  active: 'Active',
  settled: 'Settled',
};

function isSettledStatus(status: GroupStatus): boolean {
  return status === 'settled' || status === 'archived';
}

function filterBySegment(groups: GroupListItem[], segment: GroupsTab): GroupListItem[] {
  return groups.filter((group) =>
    segment === 'settled' ? isSettledStatus(group.status) : !isSettledStatus(group.status),
  );
}

function filterByRole(groups: GroupListItem[], role: GroupListRole): GroupListItem[] {
  return groups.filter((group) => group.role === role);
}

function statusLabel(status: GroupStatus): string {
  switch (status) {
    case 'open':
      return 'Open';
    case 'sent':
      return 'Sent';
    case 'settled':
      return 'Settled';
    case 'archived':
      return 'Archived';
    default:
      return status;
  }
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

  const [tab, setTab] = useState<GroupsTab>('active');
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
        ) : tab === 'active' ? (
          <>
            <GroupSection
              title="Trips you created"
              emptyMessage="You haven't created any trips yet. Tap + to start one."
              groups={activeCreated}
              onPress={handleGroupPress}
            />
            <GroupSection
              title="Trips you joined"
              emptyMessage="You haven't joined any trips yet."
              groups={activeJoined}
              onPress={handleGroupPress}
            />
          </>
        ) : (
          <>
            <GroupSection
              title="Trips you created"
              emptyMessage="No settled trips you've created yet."
              groups={settledCreated}
              onPress={handleGroupPress}
            />
            <GroupSection
              title="Trips you joined"
              emptyMessage="No settled trips you've joined yet."
              groups={settledJoined}
              onPress={handleGroupPress}
            />
          </>
        )}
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

function GroupSection({
  title,
  emptyMessage,
  groups,
  onPress,
}: {
  title: string;
  emptyMessage: string;
  groups: GroupListItem[];
  onPress: (group: GroupListItem) => void;
}) {
  const { theme } = useTheme();
  const themed = useThemedStyles();

  return (
    <View style={styles.section}>
      <Text style={themed.sectionTitle}>
        {title} · {groups.length}
      </Text>
      {groups.length === 0 ? (
        <Text style={[styles.empty, { color: theme.ink2 }]}>{emptyMessage}</Text>
      ) : (
        groups.map((group) => (
          <Pressable
            key={group.id}
            accessibilityRole="button"
            accessibilityLabel={`${group.title}, ${statusLabel(group.status)}`}
            onPress={() => onPress(group)}
          >
            <ThemedSurface
              style={[styles.card, { borderLeftColor: theme.accent, borderLeftWidth: 3 }]}
            >
              <Text style={[styles.cardTitle, { color: theme.ink }]} numberOfLines={1}>
                {group.title}
              </Text>
              <Text style={[styles.cardMeta, { color: theme.ink2 }]}>
                {formatEventDate(group.created_at)} · {statusLabel(group.status)}
              </Text>
            </ThemedSurface>
          </Pressable>
        ))
      )}
    </View>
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
  section: {
    marginBottom: 20,
  },
  empty: {
    fontSize: 13,
    lineHeight: 18,
    marginBottom: 4,
  },
  card: {
    paddingVertical: 14,
    paddingHorizontal: 14,
    marginBottom: 8,
  },
  cardTitle: {
    fontSize: 16,
    fontWeight: '700',
    marginBottom: 4,
  },
  cardMeta: {
    fontSize: 13,
  },
});
