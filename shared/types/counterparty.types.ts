/** Counterparty list types for Home dashboard (E09-S02 / E09-S03) */

export interface MemberCounterpartyRow {
  user_id: string;
  display_name: string;
  avatar_colour: string;
  net_amount: number;
}

export interface MembersCounterpartiesResponse {
  owe_you: MemberCounterpartyRow[];
  you_owe: MemberCounterpartyRow[];
}

export interface GuestCounterpartyRow {
  guest_key: string;
  kind: 'phone' | 'name_only';
  display_name: string;
  amount: number;
  event_id?: string;
  group_id?: string;
  participant_id?: string;
}

export interface GuestsCounterpartiesResponse {
  guests: GuestCounterpartyRow[];
}

export interface CounterpartyEventRow {
  /** `group` is a trip row; omitted/`event` is a standalone event. */
  kind?: 'event' | 'group';
  event_id: string | null;
  group_id?: string | null;
  event_title: string;
  event_date: string | null;
  amount: number;
  direction: 'owed_to_me' | 'i_owe';
  payment_status: string;
  participant_id: string | null;
  /** False for name-only guests / participants without a reachable phone, or during 48h cooldown. */
  can_nudge?: boolean;
  last_nudged_at?: string | null;
}

export function isStandaloneCounterpartyRow(
  row: CounterpartyEventRow,
): row is CounterpartyEventRow & { event_id: string; participant_id: string } {
  return row.kind !== 'group' && Boolean(row.event_id) && Boolean(row.participant_id);
}

export function isGroupCounterpartyRow(
  row: CounterpartyEventRow,
): row is CounterpartyEventRow & { group_id: string; participant_id: string } {
  return row.kind === 'group' && Boolean(row.group_id) && Boolean(row.participant_id);
}

export interface MemberDetailResponse {
  counterparty: {
    user_id: string;
    display_name: string;
    avatar_colour: string;
  };
  net_amount: number;
  currency: 'USD';
  outstanding: CounterpartyEventRow[];
  history: CounterpartyEventRow[];
}

export interface GuestDetailResponse {
  display_name: string;
  amount: number;
  currency: 'USD';
  outstanding: Array<{
    kind?: 'event' | 'group';
    event_id: string | null;
    group_id?: string | null;
    event_title: string;
    amount: number;
    payment_status: string;
    participant_id: string;
    can_nudge?: boolean;
    last_nudged_at?: string | null;
  }>;
  history: Array<{
    kind?: 'event' | 'group';
    event_id: string | null;
    group_id?: string | null;
    event_title: string;
    amount: number;
    payment_status: string;
    participant_id: string;
  }>;
}
