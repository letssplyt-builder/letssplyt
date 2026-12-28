import { AppError, Errors, NotFoundError } from '../../infrastructure/errors';
import { encrypt, encryptPhone, hashPhone } from '../../infrastructure/security';
import { supabaseAdmin } from '../../infrastructure/supabase';
import type { JoinMethod, ManualParticipantResponse } from '@letssplyt/shared/participant.types';
import { assertGroupOwner, fetchGroupRow } from './group.service';

type ManualJoinMethod = Extract<JoinMethod, 'manual_phone' | 'manual_name_only'>;

interface ManualGroupMemberInput {
  display_name: string;
  phone_e164?: string;
  join_method: ManualJoinMethod;
}

function encryptGuestName(displayName: string): string {
  const key = process.env.PHONE_ENCRYPTION_KEY;
  if (!key) {
    throw new AppError('ENCRYPTION_CONFIG_MISSING', 'Phone encryption is not configured', 500);
  }
  return encrypt(displayName, key);
}

async function checkSmsOptOut(phoneHash: string): Promise<void> {
  const { error } = await supabaseAdmin
    .from('sms_opt_outs')
    .select('id')
    .eq('phone_hash', phoneHash)
    .maybeSingle();

  if (error) {
    throw new AppError('OPT_OUT_CHECK_FAILED', 'Could not verify SMS opt-out status', 500);
  }
}

async function findRegisteredUserByPhoneHash(phoneHash: string): Promise<{ id: string } | null> {
  const { data, error } = await supabaseAdmin
    .from('users')
    .select('id')
    .eq('phone_hash', phoneHash)
    .is('deleted_at', null)
    .maybeSingle();

  if (error) {
    throw new AppError('USER_LOOKUP_FAILED', 'Could not verify account status', 500);
  }

  return data as { id: string } | null;
}

async function hasDuplicateInGroup(
  groupId: string,
  phoneHash: string,
  registeredUserId?: string | null,
): Promise<boolean> {
  if (registeredUserId) {
    const { data: existingMember, error: memberError } = await supabaseAdmin
      .from('group_members')
      .select('id')
      .eq('group_id', groupId)
      .eq('user_id', registeredUserId)
      .maybeSingle();

    if (memberError) {
      throw new AppError('GROUP_MEMBERS_LOOKUP_FAILED', 'Could not check existing members', 500);
    }

    if (existingMember) {
      return true;
    }
  }

  const { data: members, error: membersError } = await supabaseAdmin
    .from('group_members')
    .select('guest_pii_token')
    .eq('group_id', groupId)
    .not('guest_pii_token', 'is', null);

  if (membersError) {
    throw new AppError('GROUP_MEMBERS_LOOKUP_FAILED', 'Could not check existing members', 500);
  }

  const guestTokens = (members ?? [])
    .map((row) => row.guest_pii_token as string | null)
    .filter((token): token is string => Boolean(token));

  if (guestTokens.length === 0) {
    return false;
  }

  const { data: matches, error: guestError } = await supabaseAdmin
    .from('guest_pii')
    .select('id')
    .in('id', guestTokens)
    .eq('phone_hash', phoneHash)
    .limit(1);

  if (guestError) {
    throw new AppError('GUEST_PII_LOOKUP_FAILED', 'Could not verify guest phone uniqueness', 500);
  }

  return (matches ?? []).length > 0;
}

function mapManualMember(row: {
  id: string;
  display_name: string;
  join_method: string;
  payment_status: string;
}): ManualParticipantResponse {
  return {
    id: row.id,
    display_name: row.display_name,
    join_method: row.join_method as ManualParticipantResponse['join_method'],
    payment_status: row.payment_status as ManualParticipantResponse['payment_status'],
  };
}

export async function addManualGroupMember(
  userId: string,
  groupId: string,
  input: ManualGroupMemberInput,
): Promise<ManualParticipantResponse> {
  const group = await fetchGroupRow(groupId);
  await assertGroupOwner(group, userId);

  if (input.join_method === 'manual_name_only') {
    const { data, error } = await supabaseAdmin
      .from('group_members')
      .insert({
        group_id: groupId,
        user_id: null,
        guest_pii_token: null,
        display_name: input.display_name,
        join_method: 'manual_name_only',
        payment_status: 'pending',
      })
      .select('id, display_name, join_method, payment_status')
      .single();

    if (error || !data) {
      throw new AppError('GROUP_MEMBER_CREATE_FAILED', 'Could not add member', 500);
    }

    return mapManualMember(data);
  }

  if (!input.phone_e164) {
    throw Errors.validation('phone_e164 is required for manual_phone members');
  }

  const phoneHash = hashPhone(input.phone_e164);
  const phoneEncrypted = encryptPhone(input.phone_e164);

  await checkSmsOptOut(phoneHash);

  const registeredUser = await findRegisteredUserByPhoneHash(phoneHash);

  if (registeredUser?.id === group.payer_id) {
    throw Errors.conflict('This phone number is already in the group', 'DUPLICATE_PHONE');
  }

  if (await hasDuplicateInGroup(groupId, phoneHash, registeredUser?.id)) {
    throw Errors.conflict('This phone number is already in the group', 'DUPLICATE_PHONE');
  }

  if (registeredUser) {
    const { data: member, error: memberError } = await supabaseAdmin
      .from('group_members')
      .insert({
        group_id: groupId,
        user_id: registeredUser.id,
        guest_pii_token: null,
        display_name: input.display_name,
        join_method: 'manual_phone',
        payment_status: 'pending',
      })
      .select('id, display_name, join_method, payment_status')
      .single();

    if (memberError || !member) {
      if (memberError?.code === '23505') {
        throw Errors.conflict('This person is already in the group', 'DUPLICATE_PHONE');
      }
      throw new AppError('GROUP_MEMBER_CREATE_FAILED', 'Could not add member', 500);
    }

    return mapManualMember(member);
  }

  const { data: guestPii, error: guestError } = await supabaseAdmin
    .from('guest_pii')
    .insert({
      phone_hash: phoneHash,
      phone_encrypted: phoneEncrypted,
      name_encrypted: encryptGuestName(input.display_name),
    })
    .select('id')
    .single();

  if (guestError || !guestPii) {
    throw new AppError('GUEST_PII_CREATE_FAILED', 'Could not store guest contact details', 500);
  }

  const { data: member, error: memberError } = await supabaseAdmin
    .from('group_members')
    .insert({
      group_id: groupId,
      user_id: null,
      guest_pii_token: guestPii.id,
      display_name: input.display_name,
      join_method: 'manual_phone',
      payment_status: 'pending',
    })
    .select('id, display_name, join_method, payment_status')
    .single();

  if (memberError || !member) {
    await supabaseAdmin.from('guest_pii').delete().eq('id', guestPii.id as string);
    throw new AppError('GROUP_MEMBER_CREATE_FAILED', 'Could not add member', 500);
  }

  return mapManualMember(member);
}

async function findMemberEventTitles(
  groupId: string,
  member: { user_id: string | null; guest_pii_token: string | null },
): Promise<Array<{ id: string; title: string }>> {
  const { data: eventRows, error: eventsError } = await supabaseAdmin
    .from('events')
    .select('id, title')
    .eq('group_id', groupId);

  if (eventsError) {
    throw new AppError('GROUP_EVENTS_LOOKUP_FAILED', 'Could not check in-group events', 500);
  }

  const events = (eventRows ?? []) as Array<{ id: string; title: string }>;
  if (events.length === 0) {
    return [];
  }

  const eventIds = events.map((row) => row.id);
  let query = supabaseAdmin.from('participants').select('event_id').in('event_id', eventIds);

  if (member.user_id) {
    query = query.eq('user_id', member.user_id);
  } else if (member.guest_pii_token) {
    query = query.eq('guest_pii_token', member.guest_pii_token);
  } else {
    return [];
  }

  const { data: participantRows, error: participantError } = await query;
  if (participantError) {
    throw new AppError('GROUP_EVENTS_LOOKUP_FAILED', 'Could not check in-group events', 500);
  }

  const matchedIds = new Set((participantRows ?? []).map((row) => row.event_id as string));
  return events.filter((event) => matchedIds.has(event.id));
}

export async function removeGroupMember(
  userId: string,
  groupId: string,
  memberId: string,
): Promise<void> {
  const group = await fetchGroupRow(groupId);
  await assertGroupOwner(group, userId);

  const { data: member, error: fetchError } = await supabaseAdmin
    .from('group_members')
    .select('id, user_id, guest_pii_token')
    .eq('id', memberId)
    .eq('group_id', groupId)
    .maybeSingle();

  if (fetchError) {
    throw new AppError('GROUP_MEMBER_FETCH_FAILED', 'Could not load member', 500);
  }

  if (!member) {
    throw new NotFoundError('Group member not found');
  }

  if (member.user_id === group.payer_id) {
    throw new AppError(
      'CANNOT_REMOVE_ORGANISER',
      'The organiser cannot be removed from their own group',
      400,
    );
  }

  const onEvents = await findMemberEventTitles(groupId, {
    user_id: (member.user_id as string | null) ?? null,
    guest_pii_token: (member.guest_pii_token as string | null) ?? null,
  });

  if (onEvents.length > 0) {
    throw new AppError(
      'MEMBER_ON_EVENTS',
      'Remove this person from in-group events first',
      409,
      { events: onEvents },
    );
  }

  const guestPiiToken = (member.guest_pii_token as string | null) ?? null;

  const { error: deleteError } = await supabaseAdmin
    .from('group_members')
    .delete()
    .eq('id', memberId)
    .eq('group_id', groupId);

  if (deleteError) {
    throw new AppError('GROUP_MEMBER_DELETE_FAILED', 'Could not remove member', 500);
  }

  if (guestPiiToken) {
    await supabaseAdmin.from('guest_pii').delete().eq('id', guestPiiToken);
  }
}
