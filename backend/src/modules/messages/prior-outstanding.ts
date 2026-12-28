import { fromMinorUnits, toMinorUnits } from '@letssplyt/shared/utils/splitCalculator';
import { supabaseAdmin } from '../../infrastructure/supabase';
import { isOutstandingPaymentStatus } from '../settlement/outstanding';

export interface PriorOutstandingItem {
  eventId: string;
  eventTitle: string;
  amount: number;
}

export interface PriorOutstandingParticipant {
  participantId: string;
  userId: string | null;
  guestPiiToken: string | null;
}

interface PriorEventMeta {
  title: string;
  createdAt: string;
}

interface PriorParticipantRow {
  eventId: string;
  userId: string | null;
  guestPiiToken: string | null;
  amount: number;
}

export function sumCurrencyAmounts(amounts: number[], currency: string): number {
  const minor = amounts.reduce((sum, amount) => sum + toMinorUnits(amount, currency), 0);
  return fromMinorUnits(minor, currency);
}

export function payAmountWithPrior(
  currentAmount: number,
  prior: PriorOutstandingItem[],
  currency: string,
): number {
  return sumCurrencyAmounts([currentAmount, ...prior.map((item) => item.amount)], currency);
}

export function paymentEventNameForLinks(eventName: string, priorCount: number): string {
  return priorCount > 0 ? `${eventName} + earlier` : eventName;
}

/** Amount from this event that still belongs in a combined pay-link total. */
export function outstandingShareForPayLink(
  amount: number | null,
  paymentStatus: string | null,
): number {
  if (amount === null || amount <= 0) {
    return 0;
  }
  if (!isOutstandingPaymentStatus(paymentStatus ?? 'pending')) {
    return 0;
  }
  return amount;
}

export function identityKeysForParticipant(
  userId: string | null,
  phoneHash: string | null | undefined,
): string[] {
  const keys: string[] = [];
  if (userId) {
    keys.push(`user:${userId}`);
  }
  if (phoneHash) {
    keys.push(`phone:${phoneHash}`);
  }
  return keys;
}

export function matchPriorOutstanding(params: {
  currentKeys: string[];
  priorRows: Array<{
    eventId: string;
    eventTitle: string;
    amount: number;
    createdAt: string;
    identityKeys: string[];
  }>;
}): PriorOutstandingItem[] {
  const current = new Set(params.currentKeys);
  if (current.size === 0) {
    return [];
  }

  const matched = new Map<string, PriorOutstandingItem & { createdAt: string }>();
  for (const row of params.priorRows) {
    if (!row.identityKeys.some((key) => current.has(key))) {
      continue;
    }
    if (matched.has(row.eventId)) {
      continue;
    }
    matched.set(row.eventId, {
      eventId: row.eventId,
      eventTitle: row.eventTitle,
      amount: row.amount,
      createdAt: row.createdAt,
    });
  }

  return [...matched.values()]
    .sort((a, b) => {
      if (a.createdAt !== b.createdAt) {
        return a.createdAt.localeCompare(b.createdAt);
      }
      return a.eventTitle.localeCompare(b.eventTitle);
    })
    .map(({ eventId, eventTitle, amount }) => ({ eventId, eventTitle, amount }));
}

async function loadPhoneHashMaps(
  userIds: string[],
  guestPiiTokens: string[],
): Promise<{ byUserId: Map<string, string>; byGuestToken: Map<string, string> }> {
  const byUserId = new Map<string, string>();
  const byGuestToken = new Map<string, string>();

  if (userIds.length > 0) {
    const { data, error } = await supabaseAdmin
      .from('users')
      .select('id, phone_hash')
      .in('id', userIds);

    if (!error) {
      for (const row of data ?? []) {
        const hash = row.phone_hash as string | null;
        if (hash) {
          byUserId.set(row.id as string, hash);
        }
      }
    }
  }

  if (guestPiiTokens.length > 0) {
    const { data, error } = await supabaseAdmin
      .from('guest_pii')
      .select('id, phone_hash')
      .in('id', guestPiiTokens);

    if (!error) {
      for (const row of data ?? []) {
        const hash = row.phone_hash as string | null;
        if (hash) {
          byGuestToken.set(row.id as string, hash);
        }
      }
    }
  }

  return { byUserId, byGuestToken };
}

async function loadPriorEventMeta(
  payerId: string,
  currency: string,
  excludeEventId?: string | null,
): Promise<Map<string, PriorEventMeta>> {
  let query = supabaseAdmin
    .from('events')
    .select('id, title, created_at')
    .eq('payer_id', payerId)
    .eq('currency', currency)
    .is('deleted_at', null)
    .is('group_id', null)
    .not('messages_sent_at', 'is', null);

  if (excludeEventId) {
    query = query.neq('id', excludeEventId);
  }

  const { data, error } = await query;

  if (error || !data?.length) {
    return new Map();
  }

  const meta = new Map<string, PriorEventMeta>();
  for (const row of data) {
    const eventId = row.id as string;
    const title = row.title as string | null;
    if (!eventId || eventId === excludeEventId || !title) {
      continue;
    }
    meta.set(eventId, {
      title,
      createdAt: (row.created_at as string | null) ?? '',
    });
  }
  return meta;
}

async function loadPriorGroupMeta(
  payerId: string,
  currency: string,
  excludeGroupId?: string | null,
): Promise<Map<string, PriorEventMeta>> {
  let query = supabaseAdmin
    .from('groups')
    .select('id, title, created_at')
    .eq('payer_id', payerId)
    .eq('currency', currency)
    .is('deleted_at', null)
    .not('messages_sent_at', 'is', null);

  if (excludeGroupId) {
    query = query.neq('id', excludeGroupId);
  }

  const { data, error } = await query;

  if (error || !data?.length) {
    return new Map();
  }

  const meta = new Map<string, PriorEventMeta>();
  for (const row of data) {
    const groupId = row.id as string;
    const title = row.title as string | null;
    if (!groupId || groupId === excludeGroupId || !title) {
      continue;
    }
    meta.set(groupId, {
      title,
      createdAt: (row.created_at as string | null) ?? '',
    });
  }
  return meta;
}

export function filterPriorParticipantRows(
  rows: Array<Record<string, unknown>>,
  payerId: string,
  eventMeta: Map<string, PriorEventMeta>,
): PriorParticipantRow[] {
  const result: PriorParticipantRow[] = [];
  for (const row of rows) {
    const eventId = row.event_id as string;
    if (!eventMeta.has(eventId)) continue;
    if ((row.user_id as string | null) === payerId) continue;
    if ((row.join_method as string) === 'manual_name_only') continue;
    const amount = row.amount_owed as number | null;
    const status = row.payment_status as string;
    if (!isOutstandingPaymentStatus(status) || amount === null || amount <= 0) continue;
    result.push({
      eventId,
      userId: (row.user_id as string | null) ?? null,
      guestPiiToken: (row.guest_pii_token as string | null) ?? null,
      amount,
    });
  }
  return result;
}

export function filterPriorGroupMemberRows(
  rows: Array<Record<string, unknown>>,
  payerId: string,
  groupMeta: Map<string, PriorEventMeta>,
): PriorParticipantRow[] {
  const result: PriorParticipantRow[] = [];
  for (const row of rows) {
    const groupId = row.group_id as string;
    if (!groupMeta.has(groupId)) continue;
    if ((row.user_id as string | null) === payerId) continue;
    if ((row.join_method as string) === 'manual_name_only') continue;
    const amount = row.amount_owed as number | null;
    const status = row.payment_status as string;
    if (!isOutstandingPaymentStatus(status) || amount === null || amount <= 0) continue;
    result.push({
      eventId: groupId,
      userId: (row.user_id as string | null) ?? null,
      guestPiiToken: (row.guest_pii_token as string | null) ?? null,
      amount,
    });
  }
  return result;
}

/**
 * Earlier unpaid shares this person still owes the organiser, on events and
 * groups that already had payment messages sent. Same currency only. Not netted.
 */
export async function loadPriorOutstandingByParticipantId(params: {
  payerId: string;
  currency: string;
  excludeEventId?: string | null;
  excludeGroupId?: string | null;
  participants: PriorOutstandingParticipant[];
}): Promise<Map<string, PriorOutstandingItem[]>> {
  const result = new Map<string, PriorOutstandingItem[]>();
  if (params.participants.length === 0) {
    return result;
  }

  const [eventMeta, groupMeta] = await Promise.all([
    loadPriorEventMeta(params.payerId, params.currency, params.excludeEventId),
    loadPriorGroupMeta(params.payerId, params.currency, params.excludeGroupId),
  ]);
  const eventIds = [...eventMeta.keys()];
  const groupIds = [...groupMeta.keys()];
  if (eventIds.length === 0 && groupIds.length === 0) {
    return result;
  }

  const [participantResult, groupMemberResult] = await Promise.all([
    eventIds.length > 0
      ? supabaseAdmin
          .from('participants')
          .select(
            'event_id, amount_owed, payment_status, user_id, guest_pii_token, join_method',
          )
          .in('event_id', eventIds)
      : Promise.resolve({ data: [] as Array<Record<string, unknown>>, error: null }),
    groupIds.length > 0
      ? supabaseAdmin
          .from('group_members')
          .select(
            'group_id, amount_owed, payment_status, user_id, guest_pii_token, join_method',
          )
          .in('group_id', groupIds)
      : Promise.resolve({ data: [] as Array<Record<string, unknown>>, error: null }),
  ]);

  const priorRows: PriorParticipantRow[] = [
    ...filterPriorParticipantRows(
      (participantResult.data ?? []) as Array<Record<string, unknown>>,
      params.payerId,
      eventMeta,
    ),
    ...filterPriorGroupMemberRows(
      (groupMemberResult.data ?? []) as Array<Record<string, unknown>>,
      params.payerId,
      groupMeta,
    ),
  ];
  if (priorRows.length === 0) {
    return result;
  }

  const userIds = [
    ...new Set(
      [
        ...params.participants.map((row) => row.userId),
        ...priorRows.map((row) => row.userId),
      ].filter((id): id is string => Boolean(id)),
    ),
  ];
  const guestTokens = [
    ...new Set(
      [
        ...params.participants.map((row) => row.guestPiiToken),
        ...priorRows.map((row) => row.guestPiiToken),
      ].filter((token): token is string => Boolean(token)),
    ),
  ];

  const phoneHashes = await loadPhoneHashMaps(userIds, guestTokens);
  const objectMeta = new Map([...eventMeta, ...groupMeta]);

  const indexedPrior = priorRows.flatMap((row) => {
    const meta = objectMeta.get(row.eventId);
    if (!meta) {
      return [];
    }
    const phoneHash =
      (row.userId ? phoneHashes.byUserId.get(row.userId) : undefined) ??
      (row.guestPiiToken ? phoneHashes.byGuestToken.get(row.guestPiiToken) : undefined) ??
      null;
    return [
      {
        eventId: row.eventId,
        eventTitle: meta.title,
        amount: row.amount,
        createdAt: meta.createdAt,
        identityKeys: identityKeysForParticipant(row.userId, phoneHash),
      },
    ];
  });

  for (const participant of params.participants) {
    const phoneHash =
      (participant.userId ? phoneHashes.byUserId.get(participant.userId) : undefined) ??
      (participant.guestPiiToken
        ? phoneHashes.byGuestToken.get(participant.guestPiiToken)
        : undefined) ??
      null;
    const items = matchPriorOutstanding({
      currentKeys: identityKeysForParticipant(participant.userId, phoneHash),
      priorRows: indexedPrior,
    });
    if (items.length > 0) {
      result.set(participant.participantId, items);
    }
  }

  return result;
}
