import { useCallback, useMemo, useState } from 'react';
import { useFocusEffect } from '@react-navigation/native';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import {
  ActivityIndicator,
  Linking,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { StatusBar } from 'expo-status-bar';
import type { GroupMemberDetailResponse } from '@letssplyt/shared/group.types';
import { AuthGradientLayout } from '../../components/auth/AuthGradientLayout';
import { ScreenTopBar } from '../../components/navigation/ScreenTopBar';
import { SCREEN_HORIZONTAL_PADDING } from '../../constants/layout';
import { useAppInsets } from '../../hooks/useAppInsets';
import { useThemedStyles } from '../../hooks/useThemedStyles';
import type { GroupsStackParamList } from '../../navigation/types';
import { isApiRequestError } from '../../services/api';
import * as groupService from '../../services/group.service';
import { useGroupStore } from '../../store/groupStore';
import { useTheme } from '../../theme/ThemeContext';
import type { Theme } from '../../theme/types';
import { formatMoney } from '../../utils/events';
import { groupCategoryLabel } from '../../utils/groupCategory';
import { rosterPaymentStatusDisplay } from '../../utils/settlementDisplay';

type Props = NativeStackScreenProps<GroupsStackParamList, 'GroupMemberDetail'>;

function makeStyles(theme: Theme) {
  return StyleSheet.create({
    layout: {
      paddingHorizontal: 0,
    },
    scroll: {
      paddingHorizontal: SCREEN_HORIZONTAL_PADDING,
      paddingBottom: 24,
    },
    hero: {
      backgroundColor: theme.surfaceStrong,
      borderRadius: theme.radius,
      borderWidth: 1,
      borderColor: theme.line,
      padding: 18,
      marginBottom: 16,
    },
    name: {
      fontSize: 22,
      fontWeight: '800',
      color: theme.ink,
      fontFamily: theme.fontDisplay,
    },
    amount: {
      fontSize: 18,
      fontWeight: '700',
      color: theme.ink,
      marginTop: 8,
      fontFamily: theme.fontDisplay,
    },
    status: {
      fontSize: 13,
      fontWeight: '700',
      marginTop: 6,
      fontFamily: theme.fontBody,
    },
    breakdownCard: {
      borderRadius: theme.radiusSm,
      backgroundColor: theme.surface,
      borderWidth: 1,
      borderColor: theme.line,
      padding: 14,
      marginBottom: 16,
    },
    breakdownCardPressed: {
      opacity: 0.8,
    },
    breakdownTitle: {
      fontSize: 13,
      fontWeight: '800',
      color: theme.ink,
      fontFamily: theme.fontBody,
    },
    breakdownSubtitle: {
      fontSize: 12,
      color: theme.ink2,
      marginTop: 4,
      fontFamily: theme.fontBody,
    },
    breakdownUrl: {
      fontSize: 11,
      color: theme.accent,
      marginTop: 8,
      fontFamily: theme.fontBody,
    },
    sectionTitle: {
      fontSize: 13,
      fontWeight: '800',
      color: theme.ink,
      marginBottom: 10,
      fontFamily: theme.fontBody,
    },
    expenseRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 12,
      paddingVertical: 12,
      paddingHorizontal: 14,
      backgroundColor: theme.surface,
      borderRadius: theme.radiusSm,
      borderWidth: 1,
      borderColor: theme.line,
      marginBottom: 8,
    },
    expenseTitle: {
      flex: 1,
      fontSize: 15,
      fontWeight: '700',
      color: theme.ink,
      fontFamily: theme.fontBody,
    },
    expenseMeta: {
      fontSize: 12,
      color: theme.ink2,
      marginTop: 2,
      fontFamily: theme.fontBody,
    },
    expenseAmount: {
      fontSize: 14,
      fontWeight: '700',
      color: theme.ink,
      fontFamily: theme.fontDisplay,
    },
    empty: {
      fontSize: 14,
      color: theme.ink2,
      lineHeight: 20,
      fontFamily: theme.fontBody,
    },
    centered: {
      flex: 1,
      alignItems: 'center',
      justifyContent: 'center',
      paddingHorizontal: 24,
    },
    errorText: {
      color: theme.bad,
      fontSize: 15,
      textAlign: 'center',
      marginBottom: 12,
      fontFamily: theme.fontBody,
    },
    retryBtn: {
      paddingVertical: 10,
      paddingHorizontal: 16,
      backgroundColor: theme.surfaceStrong,
      borderRadius: theme.radiusSm,
      borderWidth: 1,
      borderColor: theme.line,
    },
    retryText: {
      color: theme.accent,
      fontWeight: '700',
      fontFamily: theme.fontBody,
    },
  });
}

export function GroupMemberDetailScreen({ navigation, route }: Props) {
  const { groupId, memberId } = route.params;
  const { theme } = useTheme();
  const themed = useThemedStyles();
  const { screenScrollBottomPadding } = useAppInsets();
  const styles = useMemo(() => makeStyles(theme), [theme]);
  const viewerRole = useGroupStore((state) => state.viewerRole);
  const isOwner = viewerRole === 'creator';
  const [detail, setDetail] = useState<GroupMemberDetailResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const response = await groupService.fetchGroupMemberDetail(groupId, memberId);
      setDetail(response);
    } catch (err) {
      setError(
        isApiRequestError(err) ? err.message : "Couldn't load this member. Try again.",
      );
    } finally {
      setLoading(false);
    }
  }, [groupId, memberId]);

  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load]),
  );

  const statusDisplay = detail
    ? detail.is_organiser
      ? { label: 'Organiser', tone: 'muted' as const }
      : rosterPaymentStatusDisplay(detail.payment_status)
    : null;

  const openExpense = (eventId: string) => {
    if (!isOwner) return;
    navigation.navigate('GroupExpenseDetail', { eventId, groupId });
  };

  return (
    <AuthGradientLayout contentStyle={styles.layout}>
      <StatusBar style="light" />
      <ScreenTopBar title={detail?.display_name ?? 'Member'} onBack={() => navigation.goBack()} />

      {loading && !detail ? (
        <View style={styles.centered}>
          <ActivityIndicator size="large" color={theme.accent} />
        </View>
      ) : error && !detail ? (
        <View style={styles.centered}>
          <Text style={styles.errorText}>{error}</Text>
          <Pressable onPress={() => void load()} style={styles.retryBtn}>
            <Text style={styles.retryText}>Try again</Text>
          </Pressable>
        </View>
      ) : detail ? (
        <ScrollView
          contentContainerStyle={[styles.scroll, { paddingBottom: screenScrollBottomPadding }]}
          showsVerticalScrollIndicator={false}
        >
          <View style={styles.hero}>
            <Text style={styles.name}>{detail.display_name}</Text>
            <Text style={styles.amount}>
              {detail.amount_owed == null
                ? '—'
                : formatMoney(detail.amount_owed, detail.currency)}
            </Text>
            {statusDisplay ? (
              <Text
                style={[
                  styles.status,
                  {
                    color:
                      statusDisplay.tone === 'paid'
                        ? theme.good
                        : statusDisplay.tone === 'pending' || statusDisplay.tone === 'disputed'
                          ? theme.warn
                          : theme.ink3,
                  },
                ]}
              >
                {statusDisplay.label}
              </Text>
            ) : null}
          </View>

          {detail.breakdown_url ? (
            <Pressable
              accessibilityRole="link"
              accessibilityLabel={`Open split breakdown for ${detail.display_name}`}
              onPress={() => Linking.openURL(detail.breakdown_url!)}
              style={({ pressed }) => [
                styles.breakdownCard,
                pressed && styles.breakdownCardPressed,
              ]}
            >
              <Text style={styles.breakdownTitle}>Split breakdown</Text>
              <Text style={styles.breakdownSubtitle}>
                Same table sent in the payment request — their row highlighted.
              </Text>
              <Text style={styles.breakdownUrl} numberOfLines={2}>
                {detail.breakdown_url}
              </Text>
            </Pressable>
          ) : (
            <View style={styles.breakdownCard}>
              <Text style={styles.breakdownTitle}>Split breakdown</Text>
              <Text style={styles.breakdownSubtitle}>
                No split link yet. Links appear after you send payment requests.
              </Text>
            </View>
          )}

          <Text style={[themed.sectionTitle, styles.sectionTitle]}>
            Expenses · {detail.expenses.length}
          </Text>
          {detail.expenses.length === 0 ? (
            <Text style={styles.empty}>Not on any expenses in this trip yet.</Text>
          ) : (
            detail.expenses.map((expense) => (
              <Pressable
                key={expense.event_id}
                accessibilityRole="button"
                accessibilityLabel={`${expense.title}, ${
                  expense.amount_owed == null
                    ? 'no share yet'
                    : formatMoney(expense.amount_owed, expense.currency)
                }`}
                onPress={() => openExpense(expense.event_id)}
                disabled={!isOwner}
                style={styles.expenseRow}
              >
                <View style={{ flex: 1 }}>
                  <Text style={styles.expenseTitle}>{expense.title}</Text>
                  {expense.category ? (
                    <Text style={styles.expenseMeta}>{groupCategoryLabel(expense.category)}</Text>
                  ) : null}
                </View>
                <Text style={styles.expenseAmount}>
                  {expense.amount_owed == null
                    ? '—'
                    : formatMoney(expense.amount_owed, expense.currency)}
                </Text>
              </Pressable>
            ))
          )}
        </ScrollView>
      ) : null}
    </AuthGradientLayout>
  );
}
