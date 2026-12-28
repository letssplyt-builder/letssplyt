import { useEffect, useMemo, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import type { GroupRosterMember } from '@letssplyt/shared/group.types';
import { CenteredCardModal } from '../layout/CenteredCardModal';
import { PrimaryButton } from '../PrimaryButton';
import { useTheme } from '../../theme/ThemeContext';
import type { Theme } from '../../theme/types';

interface GroupExpensePeopleSheetProps {
  visible: boolean;
  expenseTitle: string;
  members: GroupRosterMember[];
  onExpenseIds: string[];
  submitting: boolean;
  onClose: () => void;
  onSubmit: (memberIds: string[]) => void;
}

function sameIdSet(a: Set<string>, b: Set<string>): boolean {
  if (a.size !== b.size) {
    return false;
  }
  for (const id of a) {
    if (!b.has(id)) {
      return false;
    }
  }
  return true;
}

export function GroupExpensePeopleSheet({
  visible,
  expenseTitle,
  members,
  onExpenseIds,
  submitting,
  onClose,
  onSubmit,
}: GroupExpensePeopleSheetProps) {
  const { theme } = useTheme();
  const styles = useMemo(() => makeStyles(theme), [theme]);
  const organiserId = members.find((member) => member.is_organiser)?.id;
  const initialIds = useMemo(() => {
    const next = new Set(onExpenseIds);
    if (organiserId) {
      next.add(organiserId);
    }
    return next;
  }, [onExpenseIds, organiserId]);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set(initialIds));

  useEffect(() => {
    if (visible) {
      setSelectedIds(new Set(initialIds));
    }
  }, [visible, initialIds]);

  const toggle = (memberId: string, locked: boolean) => {
    if (locked) {
      return;
    }
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(memberId)) {
        next.delete(memberId);
      } else {
        next.add(memberId);
      }
      if (organiserId) {
        next.add(organiserId);
      }
      return next;
    });
  };

  const hasChanges = !sameIdSet(selectedIds, initialIds);

  return (
    <CenteredCardModal
      visible={visible}
      onClose={onClose}
      dismissLabel="Close expense people"
    >
      <Text style={styles.title}>Who's on {expenseTitle}</Text>
      <Text style={styles.hint}>
        Checked people are on this expense. Uncheck to remove. The organiser stays on.
      </Text>
      <ScrollView style={styles.list} keyboardShouldPersistTaps="handled">
        {members.map((member) => {
          const selected = selectedIds.has(member.id);
          const locked = member.is_organiser;
          return (
            <Pressable
              key={member.id}
              accessibilityRole="checkbox"
              accessibilityState={{ checked: selected, disabled: locked }}
              accessibilityLabel={
                locked
                  ? `${member.display_name}, organiser, always included`
                  : member.display_name
              }
              onPress={() => toggle(member.id, locked)}
              style={styles.row}
            >
              <View style={[styles.checkbox, selected && styles.checkboxSelected]}>
                {selected ? <Text style={styles.checkmark}>✓</Text> : null}
              </View>
              <View style={styles.text}>
                <Text style={styles.name}>{member.display_name}</Text>
                {locked ? <Text style={styles.meta}>Organiser</Text> : null}
              </View>
            </Pressable>
          );
        })}
      </ScrollView>
      <PrimaryButton
        label={hasChanges ? 'Save' : 'No changes'}
        disabled={!hasChanges || submitting}
        loading={submitting}
        onPress={() => onSubmit([...selectedIds])}
        accessibilityLabel="Save people on this expense"
      />
    </CenteredCardModal>
  );
}

function makeStyles(theme: Theme) {
  return StyleSheet.create({
    title: {
      fontSize: 18,
      fontWeight: '800',
      color: theme.ink,
      marginBottom: 6,
      fontFamily: theme.fontDisplay,
    },
    hint: {
      fontSize: 13,
      color: theme.ink2,
      marginBottom: 12,
      lineHeight: 18,
      fontFamily: theme.fontBody,
    },
    list: {
      maxHeight: 280,
      marginBottom: 16,
    },
    row: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 12,
      paddingVertical: 10,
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
    text: {
      flex: 1,
    },
    name: {
      fontSize: 16,
      fontWeight: '600',
      color: theme.ink,
      fontFamily: theme.fontBody,
    },
    meta: {
      fontSize: 12,
      color: theme.ink2,
      marginTop: 2,
      fontFamily: theme.fontBody,
    },
  });
}
