import { AppError } from '../../infrastructure/errors';
import { supabaseAdmin } from '../../infrastructure/supabase';
import type { GuestDetailResponse } from '@letssplyt/shared/counterparty.types';
import { canReceiveNudge } from '@letssplyt/shared/utils/nudgeCooldown';
import { isOutstandingPaymentStatus } from './outstanding';

type GuestLedgerRow = GuestDetailResponse['outstanding'][number];

function pushGuestLedgerRow(
  row: GuestLedgerRow,
  outstanding: GuestLedgerRow[],
  history: GuestDetailResponse['history'],
): number {
  if (isOutstandingPaymentStatus(row.payment_status) && row.amount > 0) {
    outstanding.push(row);
    return row.amount;
  }
  history.push(row);
  return 0;
}

export async function getGuestDetail(
  viewerId: string,
  phoneHash: string,
): Promise<GuestDetailResponse> {
  const { data: createdEvents, error: eventsError } = await supabaseAdmin
    .from('events')
    .select('id, title, created_at')
    .eq('payer_id', viewerId)
    .is('group_id', null)
    .is('deleted_at', null);

  if (eventsError) {
    throw new AppError('GUEST_DETAIL_FAILED', 'Could not load guest detail', 500);
  }

  const eventIds = (createdEvents ?? []).map((row) => row.id as string);
  const eventMeta = new Map(
    (createdEvents ?? []).map((row) => [
      row.id as string,
      { title: row.title as string, created_at: row.created_at as string },
    ]),
  );

  const { data: guestParticipants, error: participantsError } =
    eventIds.length === 0
      ? { data: [], error: null }
      : await supabaseAdmin
          .from('participants')
          .select(
            'id, event_id, display_name, amount_owed, payment_status, guest_pii_token, last_nudged_at, join_method',
          )
          .in('event_id', eventIds)
          .is('user_id', null)
          .not('guest_pii_token', 'is', null);

  if (participantsError) {
    throw new AppError('GUEST_DETAIL_FAILED', 'Could not load guest detail', 500);
  }

  const { data: ownedGroups, error: groupsError } = await supabaseAdmin
    .from('groups')
    .select('id, title, created_at')
    .eq('payer_id', viewerId)
    .is('deleted_at', null);

  if (groupsError) {
    throw new AppError('GUEST_DETAIL_FAILED', 'Could not load guest detail', 500);
  }

  const groupMeta = new Map(
    (ownedGroups ?? []).map((row) => [
      row.id as string,
      { title: row.title as string, created_at: row.created_at as string },
    ]),
  );
  const groupIds = [...groupMeta.keys()];

  const { data: groupMembers, error: groupMembersError } =
    groupIds.length === 0
      ? { data: [], error: null }
      : await supabaseAdmin
          .from('group_members')
          .select(
            'id, group_id, display_name, amount_owed, payment_status, guest_pii_token, join_method',
          )
          .in('group_id', groupIds)
          .is('user_id', null)
          .not('guest_pii_token', 'is', null);

  if (groupMembersError) {
    throw new AppError('GUEST_DETAIL_FAILED', 'Could not load guest detail', 500);
  }

  const tokens = [
    ...new Set(
      [...(guestParticipants ?? []), ...(groupMembers ?? [])]
        .map((row) => row.guest_pii_token as string)
        .filter(Boolean),
    ),
  ];

  const phoneHashByToken = new Map<string, string>();
  if (tokens.length > 0) {
    const { data: piiRows, error: piiError } = await supabaseAdmin
      .from('guest_pii')
      .select('id, phone_hash')
      .in('id', tokens);

    if (piiError) {
      throw new AppError('GUEST_DETAIL_FAILED', 'Could not load guest detail', 500);
    }

    for (const row of piiRows ?? []) {
      phoneHashByToken.set(row.id as string, row.phone_hash as string);
    }
  }

  const outstanding: GuestDetailResponse['outstanding'] = [];
  const history: GuestDetailResponse['history'] = [];
  let displayName = 'Guest';
  let totalOutstanding = 0;

  for (const row of guestParticipants ?? []) {
    const token = row.guest_pii_token as string;
    const rowPhoneHash = phoneHashByToken.get(token);
    if (rowPhoneHash !== phoneHash) continue;

    displayName = row.display_name as string;
    const meta = eventMeta.get(row.event_id as string);
    if (!meta) continue;

    const lastNudgedAt = (row.last_nudged_at as string | null) ?? null;
    const joinMethod = row.join_method as string;
    totalOutstanding += pushGuestLedgerRow(
      {
        kind: 'event',
        event_id: row.event_id as string,
        event_title: meta.title,
        amount: (row.amount_owed as number | null) ?? 0,
        payment_status: row.payment_status as string,
        participant_id: row.id as string,
        last_nudged_at: lastNudgedAt,
        can_nudge: canReceiveNudge({ joinMethod, lastNudgedAt }),
      },
      outstanding,
      history,
    );
  }

  for (const row of groupMembers ?? []) {
    const token = row.guest_pii_token as string;
    const rowPhoneHash = phoneHashByToken.get(token);
    if (rowPhoneHash !== phoneHash) continue;

    displayName = row.display_name as string;
    const meta = groupMeta.get(row.group_id as string);
    if (!meta) continue;

    totalOutstanding += pushGuestLedgerRow(
      {
        kind: 'group',
        event_id: null,
        group_id: row.group_id as string,
        event_title: meta.title,
        amount: (row.amount_owed as number | null) ?? 0,
        payment_status: row.payment_status as string,
        participant_id: row.id as string,
        can_nudge: false,
      },
      outstanding,
      history,
    );
  }

  outstanding.sort((a, b) => b.amount - a.amount);
  history.sort((a, b) => b.event_title.localeCompare(a.event_title));

  return {
    display_name: displayName,
    amount: totalOutstanding,
    currency: 'USD',
    outstanding,
    history,
  };
}
