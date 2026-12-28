import { useCallback, useEffect, useMemo, useState } from 'react';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { StatusBar } from 'expo-status-bar';
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import {
  GROUP_EVENT_CATEGORY_CHOICES,
  type GroupEventCategoryChoice,
} from '@letssplyt/shared/group.types';
import { AuthGradientLayout } from '../../components/auth/AuthGradientLayout';
import { SelectMenu } from '../../components/forms/SelectMenu';
import { ScreenTopBar } from '../../components/navigation/ScreenTopBar';
import { PrimaryButton } from '../../components/PrimaryButton';
import { SCREEN_HORIZONTAL_PADDING } from '../../constants/layout';
import { useAppInsets } from '../../hooks/useAppInsets';
import { useThemedStyles } from '../../hooks/useThemedStyles';
import { useTheme } from '../../theme/ThemeContext';
import { ThemedSurface } from '../../theme/ThemedSurface';
import type { GroupsStackParamList } from '../../navigation/types';
import { createGroupEvent } from '../../services/group.service';
import { isApiRequestError } from '../../services/api';
import { useEventStore } from '../../store/eventStore';
import { useGroupStore } from '../../store/groupStore';
import { groupCategoryLabel } from '../../utils/groupCategory';

type Props = NativeStackScreenProps<GroupsStackParamList, 'GroupAddExpense'>;

type CategoryChoice = GroupEventCategoryChoice | 'none';

const CATEGORY_OPTIONS: { value: CategoryChoice; label: string }[] = [
  { value: 'none', label: 'None' },
  ...GROUP_EVENT_CATEGORY_CHOICES.map((slug) => ({
    value: slug,
    label: groupCategoryLabel(slug),
  })),
];

export function GroupAddExpenseScreen({ navigation, route }: Props) {
  const { groupId } = route.params;
  const { theme } = useTheme();
  const themed = useThemedStyles();
  const { screenScrollBottomPadding } = useAppInsets();
  const styles = useMemo(() => makeStyles(theme), [theme]);
  const currentGroup = useGroupStore((s) => s.currentGroup);
  const loadGroupDetail = useGroupStore((s) => s.loadGroupDetail);
  const setActiveExpenseGroupId = useGroupStore((s) => s.setActiveExpenseGroupId);

  const [title, setTitle] = useState('');
  const [category, setCategory] = useState<CategoryChoice>('none');
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [initializedMembers, setInitializedMembers] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (currentGroup?.id !== groupId) {
      void loadGroupDetail(groupId, 'creator').catch(() => undefined);
    }
  }, [currentGroup?.id, groupId, loadGroupDetail]);

  const members = currentGroup?.id === groupId ? currentGroup.members : [];
  const organiser = members.find((member) => member.is_organiser);

  useEffect(() => {
    if (initializedMembers || !organiser) {
      return;
    }
    setSelectedIds(new Set([organiser.id]));
    setInitializedMembers(true);
  }, [initializedMembers, organiser]);

  const toggleMember = useCallback(
    (memberId: string, isOrganiser: boolean) => {
      if (isOrganiser) {
        return;
      }
      setSelectedIds((prev) => {
        const next = new Set(prev);
        if (next.has(memberId)) {
          next.delete(memberId);
        } else {
          next.add(memberId);
        }
        if (organiser) {
          next.add(organiser.id);
        }
        return next;
      });
    },
    [organiser],
  );

  const canSubmit = title.trim().length > 0 && !submitting;

  const handleContinue = async (mode: 'scan' | 'manual') => {
    const trimmed = title.trim();
    if (!trimmed) {
      return;
    }
    setError(null);
    setSubmitting(true);
    try {
      const created = await createGroupEvent(groupId, {
        title: trimmed,
        category: category === 'none' ? null : category,
        member_ids: [...selectedIds],
      });
      setActiveExpenseGroupId(groupId);
      await useEventStore.getState().loadEventDetail(created.id).catch(() => undefined);
      navigation.replace('GroupExpenseDetail', {
        eventId: created.id,
        groupId,
        start: mode === 'manual' ? 'enter' : 'scan',
      });
    } catch (err) {
      setError(
        isApiRequestError(err) ? err.message : "Couldn't create expense. Try again.",
      );
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <AuthGradientLayout contentStyle={styles.layout}>
      <StatusBar style="light" />
      <ScreenTopBar
        title="Add expense"
        subtitle={currentGroup?.id === groupId ? currentGroup.title : undefined}
        titleAlign="start"
        onBack={() => navigation.goBack()}
      />
      <ScrollView
        contentContainerStyle={[styles.content, { paddingBottom: screenScrollBottomPadding + 24 }]}
        keyboardShouldPersistTaps="handled"
      >
        <Text style={themed.sectionTitle}>Title</Text>
        <TextInput
          value={title}
          onChangeText={setTitle}
          placeholder="Hotel, dinner, taxi…"
          placeholderTextColor={theme.ink3}
          style={styles.input}
          accessibilityLabel="Expense title"
          maxLength={100}
        />

        <Text style={[themed.sectionTitle, styles.sectionLabel]}>Category (optional)</Text>
        <SelectMenu
          title="Category"
          accessibilityLabel="Expense category"
          value={category}
          options={CATEGORY_OPTIONS}
          onChange={setCategory}
        />

        <Text style={[themed.sectionTitle, styles.sectionLabel]}>Who's on this expense</Text>
        <Text style={styles.hint}>The organiser is always included.</Text>
        {members.length === 0 ? (
          <ActivityIndicator color={theme.ink} style={styles.loader} />
        ) : (
          <ThemedSurface style={styles.memberCard}>
            {members.map((member) => {
              const selected = selectedIds.has(member.id);
              const locked = member.is_organiser;
              return (
                <Pressable
                  key={member.id}
                  onPress={() => toggleMember(member.id, member.is_organiser)}
                  style={styles.memberRow}
                  accessibilityRole="checkbox"
                  accessibilityState={{ checked: selected, disabled: locked }}
                  accessibilityLabel={
                    locked
                      ? `${member.display_name}, organiser, always included`
                      : member.display_name
                  }
                >
                  <View style={[styles.checkbox, selected && styles.checkboxSelected]}>
                    {selected ? <Text style={styles.checkmark}>✓</Text> : null}
                  </View>
                  <View style={styles.memberText}>
                    <Text style={styles.memberName}>{member.display_name}</Text>
                    {locked ? <Text style={styles.memberMeta}>Organiser</Text> : null}
                  </View>
                </Pressable>
              );
            })}
          </ThemedSurface>
        )}

        {error ? <Text style={styles.error}>{error}</Text> : null}

        <View style={styles.ctaRow}>
          <PrimaryButton
            label="Scan receipt"
            onPress={() => {
              void handleContinue('scan');
            }}
            loading={submitting}
            disabled={!canSubmit}
            accessibilityLabel="Scan receipt for itemised split"
            style={styles.ctaButton}
          />
          <PrimaryButton
            label="Enter total"
            variant="inverse"
            onPress={() => {
              void handleContinue('manual');
            }}
            loading={submitting}
            disabled={!canSubmit}
            accessibilityLabel="Enter total for custom split"
            style={styles.ctaButton}
          />
        </View>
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
    input: {
      borderWidth: 1.5,
      borderColor: theme.line,
      borderRadius: theme.radiusSm,
      paddingHorizontal: 16,
      paddingVertical: 12,
      fontSize: 16,
      color: theme.ink,
      backgroundColor: theme.modalInset,
      marginBottom: 8,
      fontFamily: theme.fontBody,
    },
    sectionLabel: {
      marginTop: 16,
    },
    hint: {
      fontSize: 13,
      color: theme.ink2,
      marginBottom: 10,
      fontFamily: theme.fontBody,
    },
    memberCard: {
      paddingVertical: 4,
    },
    memberRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 12,
      paddingHorizontal: 12,
      paddingVertical: 12,
    },
    checkbox: {
      width: 24,
      height: 24,
      borderRadius: 8,
      borderWidth: 1.5,
      borderColor: theme.line,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: theme.surface,
    },
    checkboxSelected: {
      backgroundColor: theme.accent,
      borderColor: theme.accent,
    },
    checkmark: {
      fontSize: 14,
      fontWeight: '800',
      color: theme.accentInk,
    },
    memberText: {
      flex: 1,
    },
    memberName: {
      fontSize: 16,
      fontWeight: '600',
      color: theme.ink,
      fontFamily: theme.fontBody,
    },
    memberMeta: {
      fontSize: 12,
      color: theme.ink2,
      marginTop: 2,
      fontFamily: theme.fontBody,
    },
    loader: {
      marginVertical: 16,
    },
    error: {
      fontSize: 13,
      color: theme.bad,
      marginTop: 12,
      fontFamily: theme.fontBody,
    },
    ctaRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 10,
      marginTop: 20,
    },
    ctaButton: {
      flex: 1,
    },
  });
}
