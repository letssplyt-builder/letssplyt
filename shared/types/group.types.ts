/** Group / trip types — shared between mobile and backend. Spec: docs/14-Groups.md */

import type { JoinMethod, PaymentStatus } from './participant.types';

export type GroupStatus = 'open' | 'sent' | 'settled' | 'archived';

/** Same settlement enum as event participants — grain is group_members, not events. */
export type GroupMemberPaymentStatus = PaymentStatus;

/** Optional in-group event category slugs (docs/14-Groups.md §9). Additive only — do not remove. */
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
  'transport',
] as const;

export type GroupCategory = (typeof GROUP_EVENT_CATEGORIES)[number];

/** Major types shown in the add-expense picker. */
export const GROUP_EVENT_CATEGORY_CHOICES = [
  'food',
  'drinks',
  'accommodation',
  'transport',
  'activities',
  'shopping',
  'other',
] as const;

export type GroupEventCategoryChoice = (typeof GROUP_EVENT_CATEGORY_CHOICES)[number];

/** Legacy/granular slugs fold into a picker type for display and filters. */
export const GROUP_EVENT_CATEGORY_ALIASES: Partial<
  Record<GroupCategory, GroupEventCategoryChoice>
> = {
  coffee: 'drinks',
  groceries: 'food',
  snacks: 'food',
  hotel: 'accommodation',
  airbnb: 'accommodation',
  flight: 'transport',
  train: 'transport',
  bus: 'transport',
  ferry: 'transport',
  car_rental: 'transport',
  taxi: 'transport',
  rideshare: 'transport',
  fuel: 'transport',
  parking: 'transport',
  tolls: 'transport',
  tickets: 'activities',
  nightlife: 'activities',
  gifts: 'shopping',
  insurance: 'other',
  fees: 'other',
  tips: 'other',
};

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
  /** group_members.id values currently on this expense. */
  member_ids: string[];
}

export type GroupListRole = 'creator' | 'member';

export interface CreateGroupResponse {
  id: string;
  title: string;
  status: GroupStatus;
  currency: string;
  join_url: string;
}

export interface CreateGroupEventResponse {
  id: string;
  title: string;
  status: 'open';
  group_id: string;
  category: GroupCategory | null;
  currency: string;
}

export interface GroupListItem {
  id: string;
  title: string;
  status: GroupStatus;
  currency: string;
  created_at: string;
  role: GroupListRole;
}

export interface GroupListResponse {
  groups: GroupListItem[];
  next_cursor: string | null;
  has_more: boolean;
}

export interface GroupRosterMember {
  id: string;
  display_name: string;
  join_method: JoinMethod;
  payment_status: GroupMemberPaymentStatus;
  amount_owed: number | null;
  is_organiser: boolean;
  user_id?: string | null;
  self_reported_method?: string | null;
}

export interface GroupMemberExpenseShare {
  event_id: string;
  title: string;
  category: GroupCategory | null;
  amount_owed: number | null;
  currency: string;
  split_complete: boolean;
}

export interface GroupMemberDetailResponse {
  member_id: string;
  display_name: string;
  is_organiser: boolean;
  payment_status: GroupMemberPaymentStatus;
  amount_owed: number | null;
  currency: string;
  join_method: JoinMethod;
  /** Present for organiser or the member themselves when a token exists. Never a phone. */
  breakdown_url: string | null;
  expenses: GroupMemberExpenseShare[];
}

export interface GroupDetailResponse {
  id: string;
  title: string;
  status: GroupStatus;
  currency: string;
  messages_sent_at: string | null;
  created_at: string;
  updated_at: string;
  members: GroupRosterMember[];
  events: InGroupEventSummary[];
  incomplete_events: Array<{ id: string; title: string }>;
  join_url: string | null;
}

export type GroupSendResultStatus =
  | 'sent'
  | 'skipped_opt_out'
  | 'skipped_no_phone'
  | 'skipped_zero_share'
  | 'failed';

export interface GroupSendResponse {
  sent_count: number;
  skipped_count: number;
  failed_count: number;
  results: Array<{
    member_id: string;
    status: GroupSendResultStatus;
    twilio_sid?: string;
  }>;
  group_status: 'sent';
}

export type GroupMessageSkipReason = 'zero_share' | 'no_phone' | 'opt_out';

export interface GroupMessagePreviewItem {
  member_id: string;
  display_name: string;
  amount_owed: number;
  message_text: string;
  channel: 'sms' | 'whatsapp';
  breakdown_url: string;
}

export interface GroupMessageSkippedItem {
  member_id: string;
  display_name: string;
  reason: GroupMessageSkipReason;
}

export interface GroupMessagePreviewResponse {
  currency: string;
  previews: GroupMessagePreviewItem[];
  skipped: GroupMessageSkippedItem[];
}
