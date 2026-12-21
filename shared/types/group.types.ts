/** Group / trip types — shared between mobile and backend. Spec: docs/14-Groups.md */

import type { JoinMethod, PaymentStatus } from './participant.types';

export type GroupStatus = 'open' | 'sent' | 'settled' | 'archived';

/** Same settlement enum as event participants — grain is group_members, not events. */
export type GroupMemberPaymentStatus = PaymentStatus;

/** Optional in-group event category slugs (docs/14-Groups.md §9). Additive only. */
export const GROUP_EVENT_CATEGORIES = [
  'food',
  'drinks',
  'coffee',
  'groceries',
  'snacks',
  'accommodation',
  'hotel',
  'airbnb',
  'flight',
  'train',
  'bus',
  'ferry',
  'car_rental',
  'taxi',
  'rideshare',
  'fuel',
  'parking',
  'tolls',
  'activities',
  'tickets',
  'nightlife',
  'shopping',
  'gifts',
  'insurance',
  'fees',
  'tips',
  'other',
] as const;

export type GroupCategory = (typeof GROUP_EVENT_CATEGORIES)[number];

export interface Group {
  id: string;
  payer_id: string;
  title: string;
  currency: string;
  status: GroupStatus;
  messages_sent_at: string | null;
  fully_settled_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface GroupMember {
  id: string;
  group_id: string;
  user_id: string | null;
  display_name: string;
  join_method: JoinMethod;
  amount_owed: number | null;
  payment_status: GroupMemberPaymentStatus;
  breakdown_token: string | null;
  dispute_reason: string | null;
  created_at: string;
  updated_at: string;
}

export interface InGroupEventSummary {
  id: string;
  title: string;
  category: GroupCategory | null;
  total_amount: number | null;
  split_complete: boolean;
  currency: string;
  created_at: string;
}
