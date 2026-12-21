import { randomBytes } from 'crypto';
import type {
  CreateGroupResponse,
  GroupDetailResponse,
  GroupListItem,
  GroupListResponse,
  GroupRosterMember,
  GroupStatus,
  InGroupEventSummary,
} from '@letssplyt/shared/group.types';
import type { JoinMethod } from '@letssplyt/shared/participant.types';
import { AppError, Errors, NotFoundError } from '../../infrastructure/errors';
import { getConfig } from '../../infrastructure/config';
import { supabaseAdmin } from '../../infrastructure/supabase';
import { deleteReceiptImagesForEvent } from '../events/event-storage.cleanup';

const DEFAULT_LIST_LIMIT = 20;
const MAX_LIST_LIMIT = 50;

export interface GroupRow {
  id: string;
  payer_id: string;
  title: string;
  currency: string;
  status: GroupStatus;
  messages_sent_at: string | null;
  fully_settled_at: string | null;
  deleted_at: string | null;
  created_at: string;
  updated_at: string;
}

interface GroupCursor {
  created_at: string;
  id: string;
}

export function generateGroupJoinTokenValue(): string {
  return randomBytes(18).toString('base64url');
}

export function buildGroupJoinUrl(token: string): string {
  return `${getConfig().appBaseUrl}/join/g/${token}`;
}

export function encodeGroupCursor(createdAt: string, id: string): string {
  return Buffer.from(JSON.stringify({ created_at: createdAt, id } satisfies GroupCursor)).toString(
    'base64url',
  );
}

export function decodeGroupCursor(cursor: string): GroupCursor {
  try {
    const parsed = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8')) as GroupCursor;
    if (!parsed.created_at || !parsed.id) {
      throw new Error('invalid');
    }
    return parsed;
  } catch {
    throw Errors.validation('Invalid pagination cursor');
  }
}

export async function fetchGroupRow(groupId: string): Promise<GroupRow> {
  const { data, error } = await supabaseAdmin
    .from('groups')
    .select(
      'id, payer_id, title, currency, status, messages_sent_at, fully_settled_at, deleted_at, created_at, updated_at',
    )
    .eq('id', groupId)
    .is('deleted_at', null)
    .maybeSingle();

  if (error || !data) {
    throw new NotFoundError('Group not found');
  }

  return data as GroupRow;
}

export async function assertGroupOwner(group: GroupRow, userId: string): Promise<void> {
  if (group.payer_id !== userId) {
    throw Errors.forbidden('You do not have permission to modify this group');
  }
}

export async function assertGroupAccess(group: GroupRow, userId: string): Promise<void> {
  if (group.payer_id === userId) {
    return;
  }

  const { data, error } = await supabaseAdmin
    .from('group_members')
    .select('id')
    .eq('group_id', group.id)
    .eq('user_id', userId)
    .maybeSingle();

  if (error) {
    throw new AppError('ACCESS_CHECK_FAILED', 'Could not verify group access', 500);
  }

  if (!data) {
    throw Errors.forbidden('You do not have access to this group');
  }
}

async function fetchUserDisplayName(userId: string): Promise<string> {
  const { data, error } = await supabaseAdmin
    .from('users')
    .select('id, display_name')
    .eq('id', userId)
    .maybeSingle();

  if (error || !data) {
    throw new AppError('PAYER_FETCH_FAILED', 'Could not load creator profile', 500);
  }

  return data.display_name as string;
}

async function insertOrganiserMember(groupId: string, userId: string): Promise<void> {
  const displayName = await fetchUserDisplayName(userId);
  const { error } = await supabaseAdmin.from('group_members').insert({
    group_id: groupId,
    user_id: userId,
    guest_pii_token: null,
    display_name: displayName,
    join_method: 'qr_app',
    payment_status: 'pending',
  });

  if (error) {
    throw new AppError('GROUP_MEMBER_CREATE_FAILED', 'Could not add organiser to group', 500);
  }
}

async function createGroupJoinToken(groupId: string): Promise<string> {
  const token = generateGroupJoinTokenValue();
  const { error } = await supabaseAdmin.from('group_join_tokens').insert({
    group_id: groupId,
    token,
    expires_at: null,
    is_active: true,
  });

  if (error) {
    throw new AppError('TOKEN_CREATE_FAILED', 'Could not create join token', 500);
  }

  return token;
}

export async function createGroup(
  userId: string,
  input: { title: string },
): Promise<CreateGroupResponse> {
  const { data: groupRow, error: groupError } = await supabaseAdmin
    .from('groups')
    .insert({
      payer_id: userId,
      title: input.title,
      currency: 'USD',
      status: 'open',
    })
    .select('id, title, status, currency')
    .single();

  if (groupError || !groupRow) {
    throw new AppError('GROUP_CREATE_FAILED', 'Could not create group', 500);
  }

  const groupId = groupRow.id as string;

  try {
    await insertOrganiserMember(groupId, userId);
    const token = await createGroupJoinToken(groupId);
    return {
      id: groupId,
      title: groupRow.title as string,
      status: groupRow.status as GroupStatus,
      currency: groupRow.currency as string,
      join_url: buildGroupJoinUrl(token),
    };
  } catch (err) {
    await supabaseAdmin.from('groups').delete().eq('id', groupId);
    throw err;
  }
}

async function fetchJoinedGroupIds(userId: string): Promise<string[]> {
  const { data, error } = await supabaseAdmin
    .from('group_members')
    .select('group_id')
    .eq('user_id', userId);

  if (error) {
    throw new AppError('GROUPS_LIST_FAILED', 'Could not list groups', 500);
  }

  return [...new Set((data ?? []).map((row) => row.group_id as string))];
}

type GroupListQueryRow = {
  id: string;
  title: string;
  status: GroupStatus;
  currency: string;
  created_at: string;
  payer_id: string;
};

function compareGroupListRows(a: GroupListQueryRow, b: GroupListQueryRow): number {
  if (a.created_at !== b.created_at) {
    return a.created_at > b.created_at ? -1 : 1;
  }
  return a.id > b.id ? -1 : a.id < b.id ? 1 : 0;
}

function mergeGroupListRows(
  creatorRows: GroupListQueryRow[],
  memberRows: GroupListQueryRow[],
  fetchLimit: number,
): GroupListQueryRow[] {
  const byId = new Map<string, GroupListQueryRow>();
  for (const row of [...creatorRows, ...memberRows]) {
    byId.set(row.id, row);
  }
  return [...byId.values()].sort(compareGroupListRows).slice(0, fetchLimit);
}

export async function listGroups(
  userId: string,
  options: { cursor?: string; limit?: number },
): Promise<GroupListResponse> {
  const limit = Math.min(Math.max(options.limit ?? DEFAULT_LIST_LIMIT, 1), MAX_LIST_LIMIT);
  const fetchLimit = limit + 1;
  const joinedIds = await fetchJoinedGroupIds(userId);

  const buildQuery = () => {
    let query = supabaseAdmin
      .from('groups')
      .select('id, title, status, currency, created_at, payer_id')
      .is('deleted_at', null)
      .order('created_at', { ascending: false })
      .order('id', { ascending: false })
      .limit(fetchLimit);

    if (options.cursor) {
      const decoded = decodeGroupCursor(options.cursor);
      query = query.lt('created_at', decoded.created_at);
    }

    return query;
  };

  const [creatorResult, memberResult] = await Promise.all([
    buildQuery().eq('payer_id', userId),
    joinedIds.length > 0
      ? buildQuery().in('id', joinedIds)
      : Promise.resolve({ data: [] as GroupListQueryRow[], error: null }),
  ]);

  if (creatorResult.error || memberResult.error) {
    throw new AppError('GROUPS_LIST_FAILED', 'Could not list groups', 500);
  }

  const merged = mergeGroupListRows(
    (creatorResult.data ?? []) as GroupListQueryRow[],
    (memberResult.data ?? []) as GroupListQueryRow[],
    fetchLimit,
  );

  const hasMore = merged.length > limit;
  const page = hasMore ? merged.slice(0, limit) : merged;
  const last = page[page.length - 1];

  return {
    groups: page.map(
      (row): GroupListItem => ({
        id: row.id,
        title: row.title,
        status: row.status,
        currency: row.currency,
        created_at: row.created_at,
        role: row.payer_id === userId ? 'creator' : 'member',
      }),
    ),
    next_cursor: hasMore && last ? encodeGroupCursor(last.created_at, last.id) : null,
    has_more: hasMore,
  };
}

async function fetchActiveGroupJoinToken(groupId: string): Promise<string | null> {
  const { data, error } = await supabaseAdmin
    .from('group_join_tokens')
    .select('token, is_active')
    .eq('group_id', groupId)
    .eq('is_active', true)
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle();

  if (error || !data) {
    return null;
  }

  return data.token as string;
}

async function resolveMemberDisplayNames(
  members: Array<{ user_id: string | null; display_name: string }>,
): Promise<Map<string, string>> {
  const userIds = [
    ...new Set(members.map((m) => m.user_id).filter((id): id is string => Boolean(id))),
  ];
  if (userIds.length === 0) {
    return new Map();
  }

  const { data, error } = await supabaseAdmin
    .from('users')
    .select('id, display_name')
    .in('id', userIds);

  if (error) {
    throw new AppError('GROUP_FETCH_FAILED', 'Could not load group members', 500);
  }

  return new Map((data ?? []).map((row) => [row.id as string, row.display_name as string]));
}

function isEventSplitComplete(
  totalAmount: number | null,
  amounts: Array<number | null>,
): boolean {
  if (totalAmount == null) {
    return false;
  }
  if (amounts.length === 0) {
    return false;
  }
  return amounts.every((amount) => amount != null);
}

async function fetchInGroupEventSummaries(groupId: string): Promise<InGroupEventSummary[]> {
  const { data: eventRows, error: eventError } = await supabaseAdmin
    .from('events')
    .select('id, title, category, total_amount, currency, created_at')
    .eq('group_id', groupId)
    .is('deleted_at', null)
    .order('created_at', { ascending: true });

  if (eventError) {
    throw new AppError('GROUP_FETCH_FAILED', 'Could not load group events', 500);
  }

  const events = (eventRows ?? []) as Array<{
    id: string;
    title: string;
    category: InGroupEventSummary['category'];
    total_amount: number | null;
    currency: string;
    created_at: string;
  }>;

  if (events.length === 0) {
    return [];
  }

  const eventIds = events.map((row) => row.id);
  const { data: participantRows, error: participantError } = await supabaseAdmin
    .from('participants')
    .select('event_id, amount_owed')
    .in('event_id', eventIds);

  if (participantError) {
    throw new AppError('GROUP_FETCH_FAILED', 'Could not load group events', 500);
  }

  const amountsByEvent = new Map<string, Array<number | null>>();
  for (const id of eventIds) {
    amountsByEvent.set(id, []);
  }
  for (const row of participantRows ?? []) {
    const eventId = row.event_id as string;
    const list = amountsByEvent.get(eventId) ?? [];
    list.push((row.amount_owed as number | null) ?? null);
    amountsByEvent.set(eventId, list);
  }

  return events.map((row) => ({
    id: row.id,
    title: row.title,
    category: row.category ?? null,
    total_amount: row.total_amount,
    split_complete: isEventSplitComplete(row.total_amount, amountsByEvent.get(row.id) ?? []),
    currency: row.currency,
    created_at: row.created_at,
  }));
}

export async function getGroupById(userId: string, groupId: string): Promise<GroupDetailResponse> {
  const group = await fetchGroupRow(groupId);
  await assertGroupAccess(group, userId);

  const { data: memberRows, error: memberError } = await supabaseAdmin
    .from('group_members')
    .select('id, user_id, display_name, join_method, payment_status, amount_owed, created_at')
    .eq('group_id', groupId)
    .order('created_at', { ascending: true });

  if (memberError) {
    throw new AppError('GROUP_FETCH_FAILED', 'Could not load group members', 500);
  }

  const membersRaw = (memberRows ?? []) as Array<{
    id: string;
    user_id: string | null;
    display_name: string;
    join_method: JoinMethod;
    payment_status: GroupRosterMember['payment_status'];
    amount_owed: number | null;
  }>;

  const liveNames = await resolveMemberDisplayNames(membersRaw);
  const members: GroupRosterMember[] = membersRaw.map((row) => ({
    id: row.id,
    display_name:
      (row.user_id ? liveNames.get(row.user_id) : undefined) ?? row.display_name,
    join_method: row.join_method,
    payment_status: row.payment_status,
    amount_owed: row.amount_owed,
    is_organiser: row.user_id === group.payer_id,
  }));

  const events = await fetchInGroupEventSummaries(groupId);
  const isOwner = group.payer_id === userId;
  const activeToken = isOwner ? await fetchActiveGroupJoinToken(groupId) : null;

  return {
    id: group.id,
    title: group.title,
    status: group.status,
    currency: group.currency,
    messages_sent_at: group.messages_sent_at,
    created_at: group.created_at,
    updated_at: group.updated_at,
    members,
    events,
    incomplete_events: events
      .filter((event) => !event.split_complete)
      .map((event) => ({ id: event.id, title: event.title })),
    join_url: activeToken ? buildGroupJoinUrl(activeToken) : null,
  };
}

export async function deleteGroup(userId: string, groupId: string): Promise<void> {
  const group = await fetchGroupRow(groupId);
  await assertGroupOwner(group, userId);

  if (group.messages_sent_at) {
    throw Errors.conflict(
      'Cannot delete a group after payment messages have been sent',
      'GROUP_MESSAGES_ALREADY_SENT',
    );
  }

  const { data: eventRows, error: eventsError } = await supabaseAdmin
    .from('events')
    .select('id')
    .eq('group_id', groupId);

  if (eventsError) {
    throw new AppError('DB_READ_FAILED', eventsError.message, 500);
  }

  const eventIds = (eventRows ?? []).map((row) => row.id as string);

  for (const eventId of eventIds) {
    await deleteReceiptImagesForEvent(eventId);
  }

  if (eventIds.length > 0) {
    const { error: settlementLogError } = await supabaseAdmin
      .from('settlement_log')
      .delete()
      .in('event_id', eventIds);
    if (settlementLogError) {
      throw new AppError('DB_WRITE_FAILED', settlementLogError.message, 500);
    }

    const { error: notificationLogError } = await supabaseAdmin
      .from('notification_log')
      .delete()
      .in('event_id', eventIds);
    if (notificationLogError) {
      throw new AppError('DB_WRITE_FAILED', notificationLogError.message, 500);
    }

    const { error: optOutError } = await supabaseAdmin
      .from('sms_opt_outs')
      .update({ event_id: null })
      .in('event_id', eventIds);
    if (optOutError) {
      throw new AppError('DB_WRITE_FAILED', optOutError.message, 500);
    }
  }

  const { data: memberRows, error: membersError } = await supabaseAdmin
    .from('group_members')
    .select('guest_pii_token')
    .eq('group_id', groupId);

  if (membersError) {
    throw new AppError('DB_READ_FAILED', membersError.message, 500);
  }

  const guestPiiIds = (memberRows ?? [])
    .map((row) => row.guest_pii_token as string | null)
    .filter((token): token is string => Boolean(token));

  const { data: deleted, error: deleteError } = await supabaseAdmin
    .from('groups')
    .delete()
    .eq('id', groupId)
    .eq('payer_id', userId)
    .select('id')
    .maybeSingle();

  if (deleteError) {
    throw new AppError('DB_WRITE_FAILED', deleteError.message, 500);
  }

  if (!deleted) {
    throw Errors.notFound('Group not found');
  }

  if (guestPiiIds.length > 0) {
    const { error: guestPiiError } = await supabaseAdmin
      .from('guest_pii')
      .delete()
      .in('id', guestPiiIds);
    if (guestPiiError) {
      throw new AppError('DB_WRITE_FAILED', guestPiiError.message, 500);
    }
  }
}
