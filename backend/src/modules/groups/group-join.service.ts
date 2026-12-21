import { AppError, Errors } from '../../infrastructure/errors';
import { encryptPhone, hashPhone } from '../../infrastructure/security';
import { supabaseAdmin } from '../../infrastructure/supabase';
import { normalizeOtpCodeInput } from '../../infrastructure/otp/otp.service';
import { resolveUserAfterOtp } from '../auth/auth.service';
import {
  JoinServiceError,
  buildPhoneE164,
  resolveCountryCode,
  resolveMessageChannel,
} from '../join/join-web.service';
import { sendOtp, verifyOtpCodeForJoin } from '../join/join-otp';
import type { JoinPageKind } from '../join/join-web.service';

export interface GroupJoinContext {
  token: string;
  groupId: string;
  groupTitle: string;
  payerId: string;
  payerName: string;
  groupStatus: string;
}

interface GroupTokenRow {
  id: string;
  group_id: string;
  token: string;
  expires_at: string | null;
  is_active: boolean;
}

interface GroupJoinRow {
  id: string;
  title: string;
  status: string;
  payer_id: string;
  deleted_at: string | null;
}

export function classifyGroupJoinPage(
  tokenRow: GroupTokenRow | null,
  groupRow: GroupJoinRow | null,
): JoinPageKind {
  if (!tokenRow || !groupRow || groupRow.deleted_at) return 'not_found';
  // Groups have no 24h TTL — only is_active (Send deactivates; Unlock reactivates).
  if (!tokenRow.is_active) return 'locked';
  return 'form';
}

async function fetchGroupTokenRow(token: string): Promise<GroupTokenRow | null> {
  const { data, error } = await supabaseAdmin
    .from('group_join_tokens')
    .select('id, group_id, token, expires_at, is_active')
    .eq('token', token)
    .maybeSingle();

  if (error) {
    throw new AppError('TOKEN_LOOKUP_FAILED', 'Could not validate join link', 500);
  }

  return data as GroupTokenRow | null;
}

async function fetchGroupJoinRow(groupId: string): Promise<GroupJoinRow | null> {
  const { data, error } = await supabaseAdmin
    .from('groups')
    .select('id, title, status, payer_id, deleted_at')
    .eq('id', groupId)
    .is('deleted_at', null)
    .maybeSingle();

  if (error) {
    throw new AppError('GROUP_LOOKUP_FAILED', 'Could not load group', 500);
  }

  return data as GroupJoinRow | null;
}

async function fetchPayerName(payerId: string): Promise<string> {
  const { data, error } = await supabaseAdmin
    .from('users')
    .select('display_name')
    .eq('id', payerId)
    .maybeSingle();

  if (error || !data?.display_name) {
    return 'Someone';
  }

  return data.display_name as string;
}

export async function loadGroupJoinContext(token: string): Promise<{
  pageKind: JoinPageKind;
  context: GroupJoinContext | null;
}> {
  const tokenRow = await fetchGroupTokenRow(token);
  if (!tokenRow) {
    return { pageKind: 'not_found', context: null };
  }

  const groupRow = await fetchGroupJoinRow(tokenRow.group_id);
  const pageKind = classifyGroupJoinPage(tokenRow, groupRow);

  if (!groupRow) {
    return { pageKind: 'not_found', context: null };
  }

  const payerName = await fetchPayerName(groupRow.payer_id);

  return {
    pageKind,
    context: {
      token,
      groupId: groupRow.id,
      groupTitle: groupRow.title,
      payerId: groupRow.payer_id,
      payerName,
      groupStatus: groupRow.status,
    },
  };
}

async function assertGroupJoinOpen(context: GroupJoinContext): Promise<void> {
  const { pageKind } = await loadGroupJoinContext(context.token);
  if (pageKind === 'not_found') {
    throw new JoinServiceError('EVENT_LOCKED', 'Join link is not valid', 410);
  }
  if (pageKind !== 'form') {
    throw new JoinServiceError(
      'EVENT_LOCKED',
      'This trip is no longer accepting new members',
      409,
    );
  }
}

async function checkSmsOptOut(phoneHash: string): Promise<boolean> {
  const { data, error } = await supabaseAdmin
    .from('sms_opt_outs')
    .select('id')
    .eq('phone_hash', phoneHash)
    .maybeSingle();

  if (error) {
    throw new AppError('OPT_OUT_CHECK_FAILED', 'Could not verify SMS opt-out status', 500);
  }

  return Boolean(data);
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

  const row = data as { id: string } | null;
  return row?.id ? row : null;
}

async function findGroupMemberByUser(groupId: string, userId: string): Promise<string | null> {
  const { data, error } = await supabaseAdmin
    .from('group_members')
    .select('id')
    .eq('group_id', groupId)
    .eq('user_id', userId)
    .maybeSingle();

  if (error) {
    throw new AppError('GROUP_MEMBERS_LOOKUP_FAILED', 'Could not load group members', 500);
  }

  return (data?.id as string | undefined) ?? null;
}

export async function submitGroupJoinPhone(input: {
  token: string;
  displayName: string;
  countryDial: string;
  phoneNational: string;
}): Promise<{ phoneE164: string; displayName: string }> {
  const displayName = input.displayName.trim();
  if (!displayName) {
    throw new JoinServiceError('NAME_REQUIRED', 'Name is required', 400);
  }

  const { context } = await loadGroupJoinContext(input.token);
  if (!context) {
    throw new JoinServiceError('EVENT_LOCKED', 'Join link is not valid', 410);
  }
  await assertGroupJoinOpen(context);

  const phoneE164 = buildPhoneE164(input.countryDial, input.phoneNational);
  const phoneHash = hashPhone(phoneE164);
  const registeredUser = await findRegisteredUserByPhoneHash(phoneHash);

  if (registeredUser) {
    const existing = await findGroupMemberByUser(context.groupId, registeredUser.id);
    if (existing) {
      throw Errors.conflict('You are already in this trip', 'ALREADY_JOINED');
    }
  }

  if (await checkSmsOptOut(phoneHash)) {
    throw new JoinServiceError(
      'OPTED_OUT',
      'This phone number has opted out of SMS messages from LetsSplyt.',
      400,
    );
  }

  const otpResult = await sendOtp(phoneE164);
  if (!otpResult.sent) {
    throw new JoinServiceError('OTP_UNAVAILABLE', 'Unable to send verification code', 503);
  }

  return { phoneE164, displayName };
}

export async function verifyGroupJoinOtp(input: {
  token: string;
  displayName: string;
  phoneE164: string;
  code: string;
}): Promise<{ memberId: string; groupTitle: string; payerName: string }> {
  const displayName = input.displayName.trim();
  if (!displayName) {
    throw new JoinServiceError('NAME_REQUIRED', 'Name is required', 400);
  }

  const { context } = await loadGroupJoinContext(input.token);
  if (!context) {
    throw new JoinServiceError('EVENT_LOCKED', 'Join link is not valid', 410);
  }
  await assertGroupJoinOpen(context);

  const phoneE164 = input.phoneE164.trim();
  const phoneHash = hashPhone(phoneE164);
  const code = normalizeOtpCodeInput(input.code.trim());
  if (!/^[0-9]{6}$/.test(code)) {
    throw new JoinServiceError('INVALID_OTP', 'Incorrect code. Try again.', 400);
  }

  const approved = await verifyOtpCodeForJoin(phoneE164, code);
  if (!approved) {
    throw new JoinServiceError('INVALID_OTP', 'Incorrect code. Try again.', 400);
  }

  const phoneEncrypted = encryptPhone(phoneE164);
  const resolvedUser = await resolveUserAfterOtp(
    phoneE164,
    phoneHash,
    phoneEncrypted,
    displayName,
    'register',
  );

  const existing = await findGroupMemberByUser(context.groupId, resolvedUser.userId);
  if (existing) {
    throw Errors.conflict('You are already in this trip', 'ALREADY_JOINED');
  }

  const countryCode = resolveCountryCode(phoneE164);
  const messageChannel = resolveMessageChannel(phoneE164);

  const { data: member, error: memberError } = await supabaseAdmin
    .from('group_members')
    .insert({
      group_id: context.groupId,
      user_id: resolvedUser.userId,
      guest_pii_token: null,
      display_name: displayName,
      join_method: 'qr_web',
      payment_status: 'pending',
      amount_owed: null,
      country_code: countryCode,
      message_channel: messageChannel,
    })
    .select('id')
    .single();

  if (memberError || !member) {
    if (memberError?.code === '23505') {
      throw Errors.conflict('You are already in this trip', 'ALREADY_JOINED');
    }
    throw new AppError('GROUP_MEMBER_CREATE_FAILED', 'Could not add you to the trip', 500);
  }

  return {
    memberId: member.id as string,
    groupTitle: context.groupTitle,
    payerName: context.payerName,
  };
}

export interface GroupAppJoinPreview {
  groupName: string;
  creatorName: string;
  joinable: boolean;
  pageKind: JoinPageKind;
}

export interface GroupAppJoinResult {
  groupId: string;
  groupName: string;
  amount_owed: null;
  memberId: string;
}

export async function getGroupJoinPreview(token: string): Promise<GroupAppJoinPreview> {
  const { pageKind, context } = await loadGroupJoinContext(token);

  if (!context || pageKind === 'not_found') {
    throw new AppError('TOKEN_NOT_FOUND', 'Join link is not valid', 404);
  }

  return {
    groupName: context.groupTitle,
    creatorName: context.payerName,
    joinable: pageKind === 'form',
    pageKind,
  };
}

export async function appJoinGroup(token: string, userId: string): Promise<GroupAppJoinResult> {
  const { pageKind, context } = await loadGroupJoinContext(token);

  if (!context || pageKind === 'not_found') {
    throw new AppError('TOKEN_NOT_FOUND', 'Join link is not valid', 404);
  }

  if (pageKind !== 'form') {
    throw new AppError(
      'GROUP_IS_LOCKED',
      'This trip is no longer accepting new members',
      400,
    );
  }

  const existing = await findGroupMemberByUser(context.groupId, userId);
  if (existing) {
    throw Errors.conflict('You are already in this trip', 'ALREADY_JOINED');
  }

  const { data: user, error: userError } = await supabaseAdmin
    .from('users')
    .select('display_name')
    .eq('id', userId)
    .maybeSingle();

  if (userError) {
    throw new AppError('PAYER_FETCH_FAILED', 'Could not load profile', 500);
  }

  const displayName = (user?.display_name as string | undefined) ?? 'LetsSplyt User';

  const { data: member, error: memberError } = await supabaseAdmin
    .from('group_members')
    .insert({
      group_id: context.groupId,
      user_id: userId,
      guest_pii_token: null,
      display_name: displayName,
      join_method: 'qr_app',
      payment_status: 'pending',
      amount_owed: null,
      country_code: 'US',
      message_channel: 'sms',
    })
    .select('id')
    .single();

  if (memberError || !member) {
    if (memberError?.code === '23505') {
      throw Errors.conflict('You are already in this trip', 'ALREADY_JOINED');
    }
    throw new AppError('GROUP_MEMBER_CREATE_FAILED', 'Could not add you to the trip', 500);
  }

  return {
    groupId: context.groupId,
    groupName: context.groupTitle,
    amount_owed: null,
    memberId: member.id as string,
  };
}
