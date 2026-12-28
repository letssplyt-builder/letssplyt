import { describe, expect, it } from '@jest/globals';
import type { EventDetailResponse } from '@letssplyt/shared/event.types';
import { resolveGroupExpenseResumeTarget } from '../../../utils/resumeGroupExpense';

function detail(
  overrides: Partial<EventDetailResponse['event']> & {
    receipt_review?: EventDetailResponse['receipt_review'];
  } = {},
): EventDetailResponse {
  const { receipt_review, ...eventOverrides } = overrides;
  return {
    event: {
      id: 'event-1',
      payer_id: 'user-1',
      title: 'Hotel',
      event_date: null,
      total_amount: null,
      currency: 'USD',
      group_id: 'group-1',
      status: 'open',
      split_mode: null,
      ai_stage: 'none',
      locale: 'en-US',
      locked_at: null,
      messages_sent_at: null,
      fully_settled_at: null,
      created_at: '2026-12-21T00:00:00.000Z',
      updated_at: '2026-12-21T00:00:00.000Z',
      payer: { id: 'user-1', display_name: 'Alex', avatar_colour: '#6366F1' },
      ...eventOverrides,
    },
    participants: [],
    join_token: null,
    summary: null,
    receipt_review,
  };
}

describe('resolveGroupExpenseResumeTarget', () => {
  it('offers scan or enter total when nothing has been recorded', () => {
    expect(resolveGroupExpenseResumeTarget(detail())).toEqual({ type: 'chooser' });
  });

  it('resumes Item Review after a receipt parse', () => {
    expect(
      resolveGroupExpenseResumeTarget(
        detail({
          ai_stage: 'parsed',
          receipt_review: {
            items: [],
            additional_charges: [],
            discounts: [],
            tax_amount: 0,
            tip_amount: 0,
            fees_amount: 0,
            discount_amount: 0,
            currency: 'USD',
          },
        }),
      ),
    ).toEqual({ type: 'itemReview', flow: 'initial' });
  });

  it('resumes Split Entry for a calculated manual total', () => {
    expect(
      resolveGroupExpenseResumeTarget(
        detail({ ai_stage: 'calculated', split_mode: 'equal', total_amount: 80 }),
      ),
    ).toEqual({ type: 'splitEntry', mode: 'manual' });
  });
});
