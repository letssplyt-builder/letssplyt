import { toMinorUnits } from '@letssplyt/shared/utils/splitCalculator';

/**
 * Finished in-group split: total set, every participant has a share, and
 * shares sum to total ± 1 minor unit (existing calculator invariant — no extra rounding).
 */
export function eventSplitIsComplete(
  totalAmount: number | null,
  amounts: Array<number | null>,
  currency: string,
): boolean {
  if (totalAmount == null) {
    return false;
  }
  if (amounts.length === 0) {
    return false;
  }
  if (amounts.some((amount) => amount == null)) {
    return false;
  }

  const totalMinor = toMinorUnits(totalAmount, currency);
  const sumMinor = amounts.reduce<number>(
    (sum, amount) => sum + toMinorUnits(amount as number, currency),
    0,
  );
  return Math.abs(sumMinor - totalMinor) <= 1;
}

export function listIncompleteGroupEvents(
  events: Array<{
    id: string;
    title: string;
    total_amount: number | null;
    currency: string;
    amounts: Array<number | null>;
  }>,
): Array<{ id: string; title: string }> {
  return events
    .filter(
      (event) =>
        !eventSplitIsComplete(event.total_amount, event.amounts, event.currency),
    )
    .map((event) => ({ id: event.id, title: event.title }));
}
