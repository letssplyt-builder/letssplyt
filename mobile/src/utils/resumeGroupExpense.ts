import type { EventDetailResponse } from '@letssplyt/shared/event.types';
import {
  resolveEventSplitActionMode,
  resolveSplitEntryMode,
  shouldOpenReceiptReviewBeforeSplitEdit,
} from './eventSplitFooter';

export type GroupExpenseResumeTarget =
  | { type: 'chooser' }
  | { type: 'itemReview'; flow: 'initial' | 'edit' }
  | { type: 'splitEntry'; mode: 'itemised' | 'manual' };

/** Where to send the organiser when they reopen an in-group expense. */
export function resolveGroupExpenseResumeTarget(
  detail: EventDetailResponse,
): GroupExpenseResumeTarget {
  const hasReview = Boolean(detail.receipt_review);
  const actionMode = resolveEventSplitActionMode(detail.event.ai_stage, hasReview);

  if (actionMode === 'review' && hasReview) {
    return { type: 'itemReview', flow: 'initial' };
  }

  if (actionMode === 'edit') {
    if (shouldOpenReceiptReviewBeforeSplitEdit(hasReview) && hasReview) {
      return { type: 'itemReview', flow: 'edit' };
    }
    return {
      type: 'splitEntry',
      mode: resolveSplitEntryMode(
        detail.event.split_mode,
        detail.event.ai_stage,
        hasReview,
      ),
    };
  }

  return { type: 'chooser' };
}
