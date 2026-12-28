import {
  GROUP_EVENT_CATEGORIES,
  type CreateGroupEventResponse,
  type GroupCategory,
} from '@letssplyt/shared/group.types';
import { fromMinorUnits, toMinorUnits } from '@letssplyt/shared/utils/splitCalculator';
import { AppError, Errors } from '../../infrastructure/errors';
import { supabaseAdmin } from '../../infrastructure/supabase';
import { assertGroupOwner, fetchGroupRow } from './group.service';
import { memberIsOnEvent, memberMatchesParticipant } from './group-member-match';

const CATEGORY_SET = new Set<string>(GROUP_EVENT_CATEGORIES);

export interface CreateGroupEventInput {
  title: string;
  category?: string | null;
  member_ids: string[];
}

interface GroupMemberRow {
  id: string;
  user_id: string | null;
  guest_pii_token: string | null;
  display_name: string;
  join_method: string;
}

function normalizeCategory(category: string | null | undefined): GroupCategory | null {
  if (category == null || category === '') {
    return null;
  }
  if (!CATEGORY_SET.has(category)) {
    throw Errors.validation('Invalid category');
  }
  return category as GroupCategory;
}

function uniqueIds(ids: string[]): string[] {
  return [...new Set(ids)];
}

async function loadGroupMembers(groupId: string): Promise<GroupMemberRow[]> {
  const { data, error } = await supabaseAdmin
    .from('group_members')
    .select('id, user_id, guest_pii_token, display_name, join_method')
    .eq('group_id', groupId);

  if (error) {
    throw new AppError('GROUP_MEMBERS_LOOKUP_FAILED', 'Could not load group members', 500);
  }

  return (data ?? []) as GroupMemberRow[];
}

async function insertEventParticipants(
  eventId: string,
  members: GroupMemberRow[],
): Promise<void> {
  const rows = members.map((member) => ({
    event_id: eventId,
    user_id: member.user_id,
    guest_pii_token: member.guest_pii_token,
    display_name: member.display_name,
    join_method: member.join_method,
    payment_status: 'pending',
  }));

  const { error } = await supabaseAdmin.from('participants').insert(rows);
  if (error) {
    throw new AppError('PARTICIPANT_CREATE_FAILED', 'Could not add members to expense', 500);
  }
}

/**
 * Sum stored per-event shares into group_members.amount_owed.
 * No second rounding pass — only toMinorUnits / fromMinorUnits on already-rounded values.
 */
export async function recomputeGroupMemberAmounts(groupId: string): Promise<void> {
  const group = await fetchGroupRow(groupId);
  const currency = group.currency || 'USD';

  const { data: eventRows, error: eventError } = await supabaseAdmin
    .from('events')
    .select('id')
    .eq('group_id', groupId)
    .is('deleted_at', null);

  if (eventError) {
    throw new AppError('GROUP_AMOUNT_RECOMPUTE_FAILED', 'Could not load group events', 500);
  }

  const members = await loadGroupMembers(groupId);
  const eventIds = (eventRows ?? []).map((row) => row.id as string);

  if (eventIds.length === 0) {
    await writeAllMemberAmounts(groupId, members, null);
    return;
  }

  const { data: participantRows, error: participantError } = await supabaseAdmin
    .from('participants')
    .select('event_id, user_id, guest_pii_token, amount_owed')
    .in('event_id', eventIds);

  if (participantError) {
    throw new AppError('GROUP_AMOUNT_RECOMPUTE_FAILED', 'Could not load event shares', 500);
  }

  const participants = (participantRows ?? []) as Array<{
    event_id: string;
    user_id: string | null;
    guest_pii_token: string | null;
    amount_owed: number | null;
  }>;

  const hasCalculatedShare = participants.some((row) => row.amount_owed != null);
  if (!hasCalculatedShare) {
    await writeAllMemberAmounts(groupId, members, null);
    return;
  }

  for (const member of members) {
    let minor = 0;
    for (const participant of participants) {
      if (participant.amount_owed == null) {
        continue;
      }
      if (memberMatchesParticipant(member, participant)) {
        minor += toMinorUnits(Number(participant.amount_owed), currency);
      }
    }

    await writeMemberAmount(groupId, member.id, fromMinorUnits(minor, currency));
  }
}

async function writeMemberAmount(
  groupId: string,
  memberId: string,
  amount: number | null,
): Promise<void> {
  const { error } = await supabaseAdmin
    .from('group_members')
    .update({ amount_owed: amount })
    .eq('id', memberId)
    .eq('group_id', groupId);

  if (error) {
    throw new AppError('GROUP_AMOUNT_RECOMPUTE_FAILED', 'Could not update member amounts', 500);
  }
}

async function writeAllMemberAmounts(
  groupId: string,
  members: GroupMemberRow[],
  amount: number | null,
): Promise<void> {
  for (const member of members) {
    await writeMemberAmount(groupId, member.id, amount);
  }
}

export async function createGroupEvent(
  userId: string,
  groupId: string,
  input: CreateGroupEventInput,
): Promise<CreateGroupEventResponse> {
  const group = await fetchGroupRow(groupId);
  await assertGroupOwner(group, userId);

  if (group.status !== 'open') {
    throw new AppError(
      'GROUP_NOT_OPEN',
      'Expenses can only be added while the trip is open',
      409,
    );
  }

  const title = input.title.trim();
  if (!title) {
    throw Errors.validation('title is required');
  }

  const category = normalizeCategory(input.category);
  const members = await loadGroupMembers(groupId);
  const membersById = new Map(members.map((member) => [member.id, member]));

  const organiser = members.find((member) => member.user_id === group.payer_id);
  if (!organiser) {
    throw new AppError('GROUP_ORGANISER_MISSING', 'Organiser is not a member of this trip', 500);
  }

  const requestedIds = uniqueIds(input.member_ids);
  for (const memberId of requestedIds) {
    if (!membersById.has(memberId)) {
      throw new AppError(
        'MEMBER_NOT_IN_GROUP',
        'Every selected person must already be in this trip',
        400,
      );
    }
  }

  const selectedIds = uniqueIds([...requestedIds, organiser.id]);
  const selectedMembers = selectedIds.map((id) => membersById.get(id)!);

  const { data: eventRow, error: eventError } = await supabaseAdmin
    .from('events')
    .insert({
      payer_id: group.payer_id,
      title,
      event_date: null,
      status: 'open',
      ai_stage: 'none',
      group_id: groupId,
      category,
      currency: group.currency,
    })
    .select('id, title, status, group_id, category, currency')
    .single();

  if (eventError || !eventRow) {
    throw new AppError('EVENT_CREATE_FAILED', 'Could not create expense', 500);
  }

  const eventId = eventRow.id as string;

  try {
    await insertEventParticipants(eventId, selectedMembers);
  } catch (err) {
    await supabaseAdmin.from('events').delete().eq('id', eventId);
    throw err;
  }

  return {
    id: eventId,
    title: eventRow.title as string,
    status: 'open',
    group_id: groupId,
    category: (eventRow.category as GroupCategory | null) ?? null,
    currency: (eventRow.currency as string) ?? group.currency,
  };
}

export interface SyncGroupEventMembersResult {
  added: Array<{ id: string; display_name: string }>;
  removed: Array<{ id: string; display_name: string }>;
  split_invalidated: boolean;
}

/**
 * Replace who is on an in-group expense. `member_ids` is the desired roster.
 * Organiser is always kept. Removing a person deletes the participant row only —
 * never `guest_pii`. Does not run splitCalculator. If anyone is removed and this
 * expense already had a total or shares, remaining `amount_owed` values are
 * nulled so the split cannot look complete with a broken sum.
 */
export async function syncGroupEventMembers(
  userId: string,
  groupId: string,
  eventId: string,
  memberIds: string[],
): Promise<SyncGroupEventMembersResult> {
  const group = await fetchGroupRow(groupId);
  await assertGroupOwner(group, userId);

  if (group.status !== 'open') {
    throw new AppError(
      'GROUP_NOT_OPEN',
      'People can only be changed on expenses while the trip is open',
      409,
    );
  }

  const { data: eventRow, error: eventError } = await supabaseAdmin
    .from('events')
    .select('id, group_id, deleted_at, total_amount')
    .eq('id', eventId)
    .maybeSingle();

  if (eventError) {
    throw new AppError('EVENT_FETCH_FAILED', 'Could not load expense', 500);
  }
  if (!eventRow || eventRow.deleted_at || eventRow.group_id !== groupId) {
    throw new AppError('NOT_FOUND', 'Expense not found in this trip', 404);
  }

  const members = await loadGroupMembers(groupId);
  const membersById = new Map(members.map((member) => [member.id, member]));
  const organiser = members.find((member) => member.user_id === group.payer_id);
  if (!organiser) {
    throw new AppError('ORGANISER_NOT_FOUND', 'Trip organiser is missing from the roster', 500);
  }

  const requestedIds = uniqueIds(memberIds);
  for (const memberId of requestedIds) {
    if (!membersById.has(memberId)) {
      throw new AppError(
        'MEMBER_NOT_IN_GROUP',
        'Every selected person must already be in this trip',
        400,
      );
    }
  }

  const desiredIds = uniqueIds([...requestedIds, organiser.id]);
  const desiredMembers = desiredIds.map((id) => membersById.get(id)!);

  const { data: participantRows, error: participantError } = await supabaseAdmin
    .from('participants')
    .select('id, user_id, guest_pii_token, display_name, amount_owed')
    .eq('event_id', eventId);

  if (participantError) {
    throw new AppError('PARTICIPANTS_LOOKUP_FAILED', 'Could not load expense members', 500);
  }

  const existing = (participantRows ?? []) as Array<{
    id: string;
    user_id: string | null;
    guest_pii_token: string | null;
    display_name: string | null;
    amount_owed: number | null;
  }>;

  const toAdd = desiredMembers.filter(
    (member) => !memberIsOnEvent(member, existing, members),
  );

  const toRemove = existing.filter((participant) => {
    if (participant.user_id && participant.user_id === group.payer_id) {
      return false;
    }
    const matchedMember = members.find((member) =>
      memberIsOnEvent(member, [participant], members),
    );
    if (!matchedMember) {
      return true;
    }
    return !desiredIds.includes(matchedMember.id);
  });

  if (toRemove.length > 0) {
    const { error: deleteError } = await supabaseAdmin
      .from('participants')
      .delete()
      .in(
        'id',
        toRemove.map((row) => row.id),
      );
    if (deleteError) {
      throw new AppError('PARTICIPANT_DELETE_FAILED', 'Could not update expense members', 500);
    }
  }

  if (toAdd.length > 0) {
    await insertEventParticipants(eventId, toAdd);
  }

  const hadSplit =
    eventRow.total_amount != null || existing.some((row) => row.amount_owed != null);
  let splitInvalidated = false;
  if (toRemove.length > 0 && hadSplit) {
    const { error: clearError } = await supabaseAdmin
      .from('participants')
      .update({ amount_owed: null })
      .eq('event_id', eventId);
    if (clearError) {
      throw new AppError('SPLIT_CLEAR_FAILED', 'Could not reset shares after removing people', 500);
    }
    await recomputeGroupMemberAmounts(groupId);
    splitInvalidated = true;
  }

  const removedMembers = toRemove.map((participant) => {
    const matched = members.find((member) => memberIsOnEvent(member, [participant], members));
    return {
      id: matched?.id ?? participant.id,
      display_name: matched?.display_name ?? participant.display_name ?? 'Removed',
    };
  });

  return {
    added: toAdd.map((member) => ({
      id: member.id,
      display_name: member.display_name,
    })),
    removed: removedMembers,
    split_invalidated: splitInvalidated,
  };
}
