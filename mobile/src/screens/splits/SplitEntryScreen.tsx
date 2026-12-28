import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import type { ReceiptDiscountLine } from '@letssplyt/shared/receipt.types';
import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { AuthGradientLayout } from '../../components/auth/AuthGradientLayout';
import { ScreenTopBar } from '../../components/navigation/ScreenTopBar';
import { CustomSplitPanel } from '../../components/splits/CustomSplitPanel';
import { ItemisedSplitPanel } from '../../components/splits/ItemisedSplitPanel';
import { SplitPathToggle, type SplitPath } from '../../components/splits/SplitPathToggle';
import { PrimaryButton } from '../../components/PrimaryButton';
import { splitActionBarFooterStyle } from '../../constants/layout';
import { useAppInsets } from '../../hooks/useAppInsets';
import type { ReceiptSplitFlowParamList } from '../../navigation/types';
import * as eventService from '../../services/event.service';
import * as splitsService from '../../services/splits.service';
import { useSplitStore } from '../../store/splitStore';
import { useTheme } from '../../theme/ThemeContext';
import type { Theme } from '../../theme/types';
import {
  assignmentsFromApiRows,
  hydrateSplitEntryState,
} from './splitEntry.hydrate';
import {
  amountsFromPercents,
  attachLineDiscountsToFoodItems,
  buildSplitPersonExplainers,
  computeEvenAmounts,
  formatSplitMoney,
  hasBillScopedDiscounts,
  isPercentTotalValid,
  isWithinMoneyTolerance,
  parseNumericInput,
  parsePortionInput,
  toPricedSplitItems,
  type SplitEntryTab,
  type SplitFoodItem,
  allItemsAssigned,
} from './splitEntry.utils';

type Props = NativeStackScreenProps<ReceiptSplitFlowParamList, 'SplitEntry'>;

function makeStyles(theme: Theme) {
  return StyleSheet.create({
    layout: {
      paddingHorizontal: 0,
    },
    loading: {
      flex: 1,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: theme.bgGradient[0],
    },
    keyboardWrap: {
      flex: 1,
    },
    scrollView: {
      flex: 1,
    },
    scroll: {
      paddingHorizontal: 20,
      paddingTop: 2,
      flexGrow: 1,
    },
    hero: {
      marginBottom: 14,
    },
    eyebrow: {
      fontSize: 11,
      fontWeight: '700',
      letterSpacing: 0.8,
      textTransform: 'uppercase',
      color: theme.ink3,
      marginBottom: 4,
      fontFamily: theme.fontBody,
    },
    title: {
      fontSize: 22,
      fontWeight: '800',
      color: theme.ink,
      letterSpacing: -0.3,
      lineHeight: 28,
      marginBottom: 10,
      fontFamily: theme.fontDisplay,
    },
    totalPill: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      backgroundColor: theme.surface,
      borderWidth: 1,
      borderColor: theme.line,
      borderRadius: theme.radiusSm,
      paddingVertical: 10,
      paddingHorizontal: 14,
    },
    totalLabel: {
      fontSize: 12,
      fontWeight: '600',
      color: theme.ink2,
      fontFamily: theme.fontBody,
    },
    totalValue: {
      fontSize: 18,
      fontWeight: '800',
      color: theme.ink,
      letterSpacing: -0.5,
      fontFamily: theme.fontDisplay,
    },
    totalInputBlock: {
      backgroundColor: theme.surface,
      borderWidth: 1,
      borderColor: theme.line,
      borderRadius: theme.radiusSm,
      paddingVertical: 10,
      paddingHorizontal: 14,
    },
    totalInput: {
      fontSize: 22,
      fontWeight: '800',
      color: theme.ink,
      letterSpacing: -0.3,
      paddingVertical: 2,
      marginTop: 2,
      fontFamily: theme.fontDisplay,
    },
    error: {
      marginTop: 16,
      color: theme.bad,
      fontSize: 14,
      fontWeight: '600',
      textAlign: 'center',
      fontFamily: theme.fontBody,
    },
  });
}

export function SplitEntryScreen({ navigation, route }: Props) {
  const { eventId, mode = 'itemised' } = route.params;
  const setCalculated = useSplitStore((s) => s.setCalculated);
  const { rawBottom } = useAppInsets();
  const { theme } = useTheme();
  const styles = useMemo(() => makeStyles(theme), [theme]);

  const [loading, setLoading] = useState(true);
  const [participants, setParticipants] = useState<
    Array<{ id: string; display_name: string }>
  >([]);
  const [currency, setCurrency] = useState('USD');
  const [billTotal, setBillTotal] = useState(0);
  const [manualTotalInput, setManualTotalInput] = useState('');
  const [foodItems, setFoodItems] = useState<SplitFoodItem[]>([]);
  const [receiptDiscounts, setReceiptDiscounts] = useState<ReceiptDiscountLine[]>([]);

  const hasReceiptItems = foodItems.length > 0;
  const [splitPath, setSplitPath] = useState<SplitPath>(
    mode === 'manual' && !hasReceiptItems ? 'custom' : mode === 'manual' ? 'custom' : 'itemised',
  );

  const [activeTab, setActiveTab] = useState<SplitEntryTab>('even');
  const [amountInputs, setAmountInputs] = useState<Record<string, string>>({});
  const [percentInputs, setPercentInputs] = useState<Record<string, string>>({});
  const [portionInputs, setPortionInputs] = useState<Record<string, string>>({});
  const [assignments, setAssignments] = useState<Map<string, string[]>>(new Map());
  const [calculateLoading, setCalculateLoading] = useState(false);
  const [calculateError, setCalculateError] = useState<string | null>(null);

  const loadEvent = useCallback(async () => {
    setLoading(true);
    try {
      const detail = await eventService.fetchEventById(eventId);
      const rows = detail.participants.map((p) => ({
        id: p.id,
        display_name: p.display_name,
      }));
      setParticipants(rows);

      const eventCurrency = detail.event.currency ?? 'USD';
      setCurrency(eventCurrency);

      const review = detail.receipt_review;
      let hasItems = false;
      if (review) {
        const baseItems = review.items
          .filter((item) => item.id)
          .map((item) => ({
            id: item.id!,
            name: item.name,
            unit_price: item.unit_price,
            quantity: item.quantity,
          }));
        const discounts = review.discounts ?? [];
        const items = attachLineDiscountsToFoodItems(baseItems, discounts);
        hasItems = items.length > 0;
        setFoodItems(items);
        setReceiptDiscounts(discounts);
        const subtotal = review.items.reduce(
          (sum, item) => sum + item.unit_price * item.quantity,
          0,
        );
        const fees = review.additional_charges.reduce((sum, c) => sum + c.amount, 0);
        const total =
          detail.event.total_amount ??
          subtotal + review.tax_amount + review.tip_amount + fees;
        setBillTotal(Number(total.toFixed(2)));
      } else {
        setFoodItems([]);
        setReceiptDiscounts([]);
        const total = detail.event.total_amount ?? 0;
        setBillTotal(total);
        setManualTotalInput(total > 0 ? String(total) : '');
      }

      const storedSplit = useSplitStore.getState();
      const storedSplits =
        storedSplit.eventId === eventId && storedSplit.splits.length > 0
          ? storedSplit.splits
          : undefined;

      const hydrated = hydrateSplitEntryState({
        participants: detail.participants,
        splitMode: detail.event.split_mode,
        aiStage: detail.event.ai_stage,
        currency: eventCurrency,
        hasReceiptItems: hasItems,
        storedSplits,
      });

      setAmountInputs(hydrated.amountInputs);
      setPercentInputs(hydrated.percentInputs);
      setPortionInputs(hydrated.portionInputs);
      setActiveTab(hydrated.activeTab);
      setSplitPath(hydrated.splitPath);

      if (hydrated.splitPath === 'itemised' && hasItems) {
        try {
          const { assignments: assignmentRows } = await splitsService.fetchSplitAssignments(
            eventId,
          );
          if (assignmentRows.length > 0) {
            setAssignments(assignmentsFromApiRows(assignmentRows));
          }
        } catch {
          // Assignments optional — user can re-assign if fetch fails.
        }
      }
    } catch {
      Alert.alert('Could not load event', 'Check your connection and try again.');
      navigation.goBack();
    } finally {
      setLoading(false);
    }
  }, [eventId, navigation]);

  useEffect(() => {
    void loadEvent();
  }, [loadEvent]);

  const effectiveTotal = useMemo(() => {
    if (!hasReceiptItems) {
      const parsed = parseNumericInput(manualTotalInput);
      return parsed > 0 ? parsed : billTotal;
    }
    return billTotal;
  }, [billTotal, hasReceiptItems, manualTotalInput]);

  const evenAmounts = useMemo(
    () => computeEvenAmounts(effectiveTotal, participants.length, currency),
    [effectiveTotal, participants.length, currency],
  );

  const amountSum = useMemo(
    () =>
      participants.reduce((sum, p) => sum + parseNumericInput(amountInputs[p.id] ?? ''), 0),
    [amountInputs, participants],
  );

  const percentValues = useMemo(
    () => participants.map((p) => parseNumericInput(percentInputs[p.id] ?? '')),
    [percentInputs, participants],
  );

  const percentAmounts = useMemo(
    () => amountsFromPercents(percentValues, effectiveTotal, currency),
    [percentValues, effectiveTotal, currency],
  );

  const portionSum = useMemo(
    () =>
      participants.reduce((sum, p) => sum + parsePortionInput(portionInputs[p.id] ?? '1'), 0),
    [portionInputs, participants],
  );

  const assignedCount = useMemo(() => {
    return foodItems.filter((item) => (assignments.get(item.id) ?? []).length > 0).length;
  }, [assignments, foodItems]);

  const itemisedReady =
    foodItems.length > 0 && allItemsAssigned(foodItems.map((i) => i.id), assignments);

  const customCanReview = useMemo(() => {
    if (participants.length === 0 || effectiveTotal <= 0) return false;
    switch (activeTab) {
      case 'even':
        return true;
      case 'amount':
        return isWithinMoneyTolerance(amountSum, effectiveTotal, currency);
      case 'percent':
        return isPercentTotalValid(percentValues);
      case 'portion':
        return portionSum > 0;
      default:
        return false;
    }
  }, [
    activeTab,
    amountSum,
    currency,
    effectiveTotal,
    participants.length,
    percentValues,
    portionSum,
  ]);

  const canReview =
    splitPath === 'itemised' && hasReceiptItems
      ? itemisedReady && effectiveTotal > 0
      : customCanReview;

  const allocationLabel = useMemo(() => {
    if (activeTab === 'amount') {
      const balanced = isWithinMoneyTolerance(amountSum, effectiveTotal, currency);
      return {
        text: `${formatSplitMoney(amountSum, currency)} of ${formatSplitMoney(effectiveTotal, currency)} allocated`,
        balanced,
        ratio: effectiveTotal > 0 ? amountSum / effectiveTotal : 0,
      };
    }
    if (activeTab === 'percent') {
      const sum = percentValues.reduce((a, b) => a + b, 0);
      const valid = isPercentTotalValid(percentValues);
      return { text: `Total: ${sum.toFixed(0)}%`, balanced: valid, ratio: sum / 100 };
    }
    if (activeTab === 'even') {
      const share = evenAmounts[0] ?? 0;
      return {
        text: `${participants.length} people — ${formatSplitMoney(share, currency)} each`,
        balanced: true,
        ratio: 1,
      };
    }
    return {
      text: `${portionSum} total portions`,
      balanced: portionSum > 0,
      ratio: portionSum > 0 ? 1 : 0,
    };
  }, [
    activeTab,
    amountSum,
    currency,
    effectiveTotal,
    evenAmounts,
    participants.length,
    percentValues,
    portionSum,
  ]);

  const foodItemsWithPrice = useMemo(() => toPricedSplitItems(foodItems), [foodItems]);
  const showBillDiscountNote = useMemo(
    () => hasBillScopedDiscounts(foodItems, receiptDiscounts),
    [foodItems, receiptDiscounts],
  );

  const onReview = async () => {
    setCalculateLoading(true);
    setCalculateError(null);
    try {
      let response: splitsService.SplitCalculateResponse;

      if (splitPath === 'itemised' && itemisedReady) {
        const assignmentRows = foodItems.map((item) => ({
          item_id: item.id,
          participant_ids: assignments.get(item.id) ?? [],
        }));
        response = await splitsService.calculateSplit(eventId, {
          split_mode: 'itemised',
          assignments: assignmentRows,
        });
      } else if (activeTab === 'even') {
        response = await splitsService.calculateSplit(eventId, {
          split_mode: 'equal',
          ...(!hasReceiptItems ? { manual_total: effectiveTotal } : {}),
        });
      } else {
        const manual_splits =
          activeTab === 'amount'
            ? participants.map((p) => ({
                participant_id: p.id,
                value: parseNumericInput(amountInputs[p.id] ?? '0'),
              }))
            : activeTab === 'percent'
              ? participants.map((p, i) => ({
                  participant_id: p.id,
                  value: percentValues[i],
                }))
              : participants.map((p) => ({
                  participant_id: p.id,
                  value: parsePortionInput(portionInputs[p.id] ?? '1'),
                }));

        response = await splitsService.calculateSplit(eventId, {
          split_mode: 'portion',
          manual_splits,
          ...(!hasReceiptItems ? { manual_total: effectiveTotal } : {}),
        });
      }

      const explainers =
        splitPath === 'itemised' && itemisedReady
          ? buildSplitPersonExplainers(foodItemsWithPrice, assignments, currency)
          : [];
      const hasItemDiscounts = foodItemsWithPrice.some((item) => item.lineDiscount > 0);

      setCalculated(
        eventId,
        currency,
        effectiveTotal,
        response.splits,
        response.total_check,
        explainers,
        hasItemDiscounts,
      );
      navigation.navigate('SplitReview', { eventId });
    } catch {
      setCalculateError("Couldn't calculate split. Check your connection and try again.");
    } finally {
      setCalculateLoading(false);
    }
  };

  if (loading) {
    return (
      <View style={styles.loading}>
        <ActivityIndicator size="large" color={theme.accent} />
      </View>
    );
  }

  return (
    <AuthGradientLayout
      contentStyle={styles.layout}
      footerStyle={splitActionBarFooterStyle(rawBottom)}
      footer={
        <PrimaryButton
          label="Review split →"
          loading={calculateLoading}
          disabled={!canReview}
          onPress={() => void onReview()}
          accessibilityLabel="Review split"
          variant="inverse"
        />
      }
    >
      <StatusBar style="light" />
      <ScreenTopBar title="Split bill" titleAlign="start" onBack={() => navigation.goBack()} />
      <KeyboardAvoidingView
        style={styles.keyboardWrap}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
      <ScrollView
        style={styles.scrollView}
        contentContainerStyle={[styles.scroll, { paddingBottom: 48 }]}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="interactive"
        automaticallyAdjustKeyboardInsets
        showsVerticalScrollIndicator={false}
      >
        <View style={styles.hero}>
          <Text style={styles.eyebrow}>Fair play</Text>
          <Text style={styles.title}>Lets Splyt</Text>
          {hasReceiptItems ? (
            <View style={styles.totalPill}>
              <Text style={styles.totalLabel}>Bill total</Text>
              <Text style={styles.totalValue}>
                {formatSplitMoney(effectiveTotal, currency)}
              </Text>
            </View>
          ) : (
            <View style={styles.totalInputBlock}>
              <Text style={styles.totalLabel}>Bill Total</Text>
              <TextInput
                accessibilityLabel="Bill total"
                keyboardType="decimal-pad"
                value={manualTotalInput}
                onChangeText={setManualTotalInput}
                style={styles.totalInput}
                placeholder="0.00"
                placeholderTextColor={theme.ink3}
              />
            </View>
          )}
        </View>

        <SplitPathToggle
          value={splitPath}
          onChange={setSplitPath}
          showItemised={hasReceiptItems}
        />

        {splitPath === 'itemised' && hasReceiptItems ? (
          <ItemisedSplitPanel
            items={foodItemsWithPrice}
            currency={currency}
            assignedCount={assignedCount}
            participants={participants}
            assignments={assignments}
            showBillDiscountNote={showBillDiscountNote}
            onAssignItem={(itemId, participantIds) =>
              setAssignments((prev) => {
                const next = new Map(prev);
                next.set(itemId, participantIds);
                return next;
              })
            }
          />
        ) : (
          <CustomSplitPanel
            participants={participants}
            currency={currency}
            activeTab={activeTab}
            onTabChange={setActiveTab}
            evenAmounts={evenAmounts}
            amountInputs={amountInputs}
            onAmountChange={(id, text) =>
              setAmountInputs((prev) => ({ ...prev, [id]: text }))
            }
            percentInputs={percentInputs}
            onPercentChange={(id, text) =>
              setPercentInputs((prev) => ({ ...prev, [id]: text }))
            }
            percentAmounts={percentAmounts}
            portionInputs={portionInputs}
            onPortionChange={(id, text) =>
              setPortionInputs((prev) => ({ ...prev, [id]: text }))
            }
            allocationLabel={allocationLabel.text}
            allocationBalanced={allocationLabel.balanced}
            progressRatio={allocationLabel.ratio}
          />
        )}

        {calculateError ? <Text style={styles.error}>{calculateError}</Text> : null}
      </ScrollView>
      </KeyboardAvoidingView>

    </AuthGradientLayout>
  );
}
