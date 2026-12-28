/** Event types — shared between mobile and backend */

import type { ReceiptReviewSnapshot } from './receipt.types';

export type EventStatus =
  | 'open'
  | 'locked'
  | 'calculating'
  | 'sent'
  | 'settled'
  | 'archived';

export type SplitMode = 'equal' | 'portion' | 'itemised';

export type AiStage =
  | 'none'
  | 'parsing'
  | 'parsed'
  | 'parsed_confirmed'
  | 'calculating'
  | 'calculated'
  | 'messaging'
  | 'complete'
  | 'failed';

export interface EventRecord {
  id: string;
  payer_id: string;
  title: string;
  event_date: string | null;
  total_amount: number | null;
  currency: string;
  /** NULL = standalone Events-tab event. Set = in-group expense (E14). */
  group_id?: string | null;
  category?: string | null;
  status: EventStatus;
  split_mode: SplitMode | null;
  ai_stage: AiStage;
  locale: string;
  locked_at: string | null;
  messages_sent_at: string | null;
  fully_settled_at: string | null;
  created_at: string;
  updated_at: string;
}

export type EventListRole = 'creator' | 'participant';

export interface EventListItem {
  id: string;
  title: string;
  status: EventStatus;
  participant_count: number;
  total_amount: number | null;
  created_at: string;
  role: EventListRole;
  /** Set when role is participant — who created the event. */
  creator_name?: string | null;
  /** Participant's payment_status on this event (participant role only). */
  viewer_payment_status?: string | null;
  /** When set, this row is an in-group expense and must not appear on the Events tab. */
  group_id?: string | null;
}

export interface EventListResponse {
  events: EventListItem[];
  next_cursor: string | null;
  has_more: boolean;
}

export interface CreateEventResponse {
  id: string;
  title: string;
  status: EventStatus;
  join_url: string;
  token_expires_at: string;
}

export interface JoinTokenInfo {
  token: string;
  join_url: string;
  expires_at: string;
  is_active: boolean;
}

export interface EventParticipantSummary {
  id: string;
  /** Linked LetsSplyt account — null for guests without an app account. */
  user_id?: string | null;
  display_name: string;
  join_method: string;
  payment_status: string;
  amount_owed: number | null;
  /** True when this row is the event payer / organiser. */
  is_organiser?: boolean;
  /** True when this row belongs to the authenticated viewer. */
  is_self?: boolean;
  /** Twilio send timestamp (payer settlement view). */
  message_sent_at?: string | null;
  /** Carrier delivery confirmation from Twilio callback. */
  message_delivered_at?: string | null;
  /** Send or delivery failure. */
  message_failed?: boolean;
  /** Method reported when participant self-paid (organiser roster). */
  self_reported_method?: string | null;
}

export interface ParticipantAssignedItem {
  id: string;
  name: string;
  share_amount: number;
  is_shared: boolean;
}

export interface EventSettlementSummary {
  total: number;
  collected: number;
  outstanding: number;
  confirmed_count: number;
  pending_count: number;
}

export interface EventDetailResponse {
  event: EventRecord & {
    payer: { id: string; display_name: string; avatar_colour: string };
  };
  participants: EventParticipantSummary[];
  join_token: JoinTokenInfo | null;
  summary: EventSettlementSummary | null;
  /** Itemised split — current viewer's assigned line items (participant view only). */
  my_items?: ParticipantAssignedItem[];
  /** Parsed receipt lines for Item Review (payer, pre-send) and read-only quick view (all members after send). */
  receipt_review?: ReceiptReviewSnapshot;
}

export interface LockEventResponse {
  event_id: string;
  status: 'locked';
  locked_at: string;
  participant_count: number;
}

export interface ReopenEventResponse {
  join_token: string;
  join_url: string;
  expires_at: string;
}

export interface ResetExpensesResponse {
  reset: true;
  event_id: string;
  ai_stage: 'none';
}

/** @deprecated Use EventRecord */
export type Event = EventRecord;
