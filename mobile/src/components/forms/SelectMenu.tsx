import { useMemo, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text } from 'react-native';
import { CenteredCardModal } from '../layout/CenteredCardModal';
import { useTheme } from '../../theme/ThemeContext';
import type { Theme } from '../../theme/types';

export type SelectMenuOption<T extends string> = {
  value: T;
  label: string;
};

interface SelectMenuProps<T extends string> {
  value: T;
  options: readonly SelectMenuOption<T>[];
  onChange: (value: T) => void;
  accessibilityLabel: string;
  title?: string;
  compact?: boolean;
}

export function SelectMenu<T extends string>({
  value,
  options,
  onChange,
  accessibilityLabel,
  title = 'Choose',
  compact = false,
}: SelectMenuProps<T>) {
  const { theme } = useTheme();
  const styles = useMemo(() => makeStyles(theme), [theme]);
  const [open, setOpen] = useState(false);
  const selected = options.find((option) => option.value === value);

  return (
    <>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={accessibilityLabel}
        accessibilityState={{ expanded: open }}
        onPress={() => setOpen(true)}
        style={({ pressed }) => [
          styles.trigger,
          compact && styles.triggerCompact,
          pressed && styles.triggerPressed,
        ]}
      >
        <Text
          style={[styles.triggerLabel, compact && styles.triggerLabelCompact]}
          numberOfLines={1}
        >
          {selected?.label ?? 'Select'}
        </Text>
        <Text style={styles.chevron}>▾</Text>
      </Pressable>

      <CenteredCardModal
        visible={open}
        onClose={() => setOpen(false)}
        dismissLabel="Close category menu"
      >
        <Text style={styles.menuTitle}>{title}</Text>
        <ScrollView style={styles.optionList} keyboardShouldPersistTaps="handled">
          {options.map((option) => {
            const active = option.value === value;
            return (
              <Pressable
                key={option.value}
                accessibilityRole="button"
                accessibilityLabel={option.label}
                accessibilityState={{ selected: active }}
                onPress={() => {
                  onChange(option.value);
                  setOpen(false);
                }}
                style={({ pressed }) => [
                  styles.optionRow,
                  active && styles.optionRowSelected,
                  pressed && styles.optionRowPressed,
                ]}
              >
                <Text style={[styles.optionLabel, active && styles.optionLabelSelected]}>
                  {option.label}
                </Text>
                {active ? <Text style={styles.check}>✓</Text> : null}
              </Pressable>
            );
          })}
        </ScrollView>
      </CenteredCardModal>
    </>
  );
}

function makeStyles(theme: Theme) {
  return StyleSheet.create({
    trigger: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 8,
      borderWidth: 1.5,
      borderColor: theme.line,
      borderRadius: theme.radiusSm,
      paddingHorizontal: 16,
      paddingVertical: 12,
      backgroundColor: theme.modalInset,
    },
    triggerCompact: {
      paddingHorizontal: 12,
      paddingVertical: 8,
      minWidth: 140,
      flexShrink: 1,
    },
    triggerPressed: {
      opacity: 0.88,
    },
    triggerLabel: {
      flex: 1,
      fontSize: 16,
      fontWeight: '600',
      color: theme.ink,
      fontFamily: theme.fontBody,
    },
    triggerLabelCompact: {
      fontSize: 13,
    },
    chevron: {
      fontSize: 12,
      color: theme.ink2,
      marginTop: 1,
    },
    menuTitle: {
      fontSize: 18,
      fontWeight: '800',
      color: theme.ink,
      marginBottom: 12,
      fontFamily: theme.fontDisplay,
    },
    optionList: {
      maxHeight: 360,
    },
    optionRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 12,
      paddingVertical: 12,
      paddingHorizontal: 12,
      borderRadius: theme.radiusSm,
      marginBottom: 6,
      backgroundColor: theme.modalInset,
      borderWidth: 1.5,
      borderColor: theme.line,
    },
    optionRowSelected: {
      borderColor: theme.accent,
      backgroundColor: theme.accentSoft,
    },
    optionRowPressed: {
      opacity: 0.9,
    },
    optionLabel: {
      flex: 1,
      fontSize: 15,
      fontWeight: '600',
      color: theme.ink,
      fontFamily: theme.fontBody,
    },
    optionLabelSelected: {
      fontWeight: '700',
    },
    check: {
      fontSize: 14,
      fontWeight: '800',
      color: theme.accent,
    },
  });
}
