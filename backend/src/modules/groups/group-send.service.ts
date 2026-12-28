import type {
  GroupMessagePreviewItem,
  GroupMessagePreviewResponse,
  GroupMessageSkippedItem,
  GroupSendResponse,
  GroupSendResultStatus,
} from '@letssplyt/shared/group.types';
import { AppError, Errors } from '../../infrastructure/errors';
import { isPhoneOptedOut } from '../../infrastructure/notification/opt-out';
import { isMessagingDevBypassEnabled } from '../../infrastructure/notification/messaging-dev-bypass';
import { sendOutboundMessage } from '../../infrastructure/notification/outbound-messaging.service';
import { defaultLocaleForCurrency } from '../../infrastructure/security';
import { supabaseAdmin } from '../../infrastructure/supabase';
import { getHandles } from '../profile/profile.service';
import { assembleParticipantMessage } from '../messages/message-assembler';
import { hasPositiveBillShare, isSmsEligibleParticipant } from '../messages/message-eligibility';
import { notifyGroupMemberShareReady } from '../messages/messages-push';
import { resolveParticipantPhoneContext } from '../messages/participant-phone';
import {
  buildGroupBreakdownUrl,
  generateBreakdownTokenValue,
} from '../messages/breakdown-url';
import { assertGroupOwner, fetchGroupRow } from './group.service';
import { listIncompleteGroupEvents } from './group-split-complete';

interface GroupMemberSendRow {
  id: string;
  user_id: string | null;
  guest_pii_token: string | null;
  display_name: string;
  join_method: string;
  country_code: string | null;
  amount_owed: number | null;
  breakdown_token: string | null;
}

async function assertOrganizerHasPaymentHandle(
  organizerId: string,
  members: GroupMemberSendRow[],
  payerId: string,
): Promise<void> {
  const needsHandle = members.some((row) => isSmsEligibleParticipant(row, payerId));
  if (!needsHandle) return;

  const handles = await getHandles(organizerId);
  if (handles.length === 0) {
    throw Errors.conflict(
      'Add a payment method before sending payment requests.',
      'PAYMENT_HANDLE_REQUIRED',
    );
  }
}

async function loadGroupEventCompleteness(groupId: string): Promise<{
  eventCount: number;
  incomplete: Array<{ id: string; title: string }>;
}> {
  const { data: eventRows, error: eventError } = await supabaseAdmin
    .from('events')
    .select('id, title, total_amount, currency')
    .eq('group_id', groupId)
    .is('deleted_at', null)
    .order('created_at', { ascending: true });

  if (eventError) {
    throw new AppError('DB_READ_FAILED', eventError.message, 500);
  }

  const events = (eventRows ?? []) as Array<{
    id: string;
    title: string;
    total_amount: number | null;
    currency: string;
  }>;

  if (events.length === 0) {
    return { eventCount: 0, incomplete: [] };
  }

  const { data: participantRows, error: participantError } = await supabaseAdmin
    .from('participants')
    .select('event_id, amount_owed')
    .in(
      'event_id',
      events.map((row) => row.id),
    );

  if (participantError) {
    throw new AppError('DB_READ_FAILED', participantError.message, 500);
  }

  const amountsByEvent = new Map<string, Array<number | null>>();
  for (const event of events) {
    amountsByEvent.set(event.id, []);
  }
  for (const row of participantRows ?? []) {
    const eventId = row.event_id as string;
    const list = amountsByEvent.get(eventId) ?? [];
    list.push((row.amount_owed as number | null) ?? null);
    amountsByEvent.set(eventId, list);
  }

  return {
    eventCount: events.length,
    incomplete: listIncompleteGroupEvents(
      events.map((event) => ({
        id: event.id,
        title: event.title,
        total_amount: event.total_amount,
        currency: event.currency,
        amounts: amountsByEvent.get(event.id) ?? [],
      })),
    ),
  };
}

async function ensureGroupMemberBreakdownToken(memberId: string): Promise<string> {
  const { data: existing, error: readError } = await supabaseAdmin
    .from('group_members')
    .select('breakdown_token')
    .eq('id', memberId)
    .maybeSingle();

  if (readError) {
    throw new AppError('DB_READ_FAILED', readError.message, 500);
  }

  if (existing?.breakdown_token) {
    return existing.breakdown_token as string;
  }

  const token = generateBreakdownTokenValue();
  const { data: updated, error: updateError } = await supabaseAdmin
    .from('group_members')
    .update({ breakdown_token: token })
    .eq('id', memberId)
    .is('breakdown_token', null)
    .select('breakdown_token')
    .maybeSingle();

  if (updateError) {
    throw new AppError('DB_WRITE_FAILED', updateError.message, 500);
  }

  if (updated?.breakdown_token) {
    return updated.breakdown_token as string;
  }

  const { data: reread, error: rereadError } = await supabaseAdmin
    .from('group_members')
    .select('breakdown_token')
    .eq('id', memberId)
    .maybeSingle();

  if (rereadError || !reread?.breakdown_token) {
    throw new AppError('DB_WRITE_FAILED', 'Could not assign breakdown token', 500);
  }

  return reread.breakdown_token as string;
}

async function completeGroupSend(groupId: string): Promise<void> {
  const sentAt = new Date().toISOString();
  const { data, error } = await supabaseAdmin
    .from('groups')
    .update({
      status: 'sent',
      messages_sent_at: sentAt,
    })
    .eq('id', groupId)
    .eq('status', 'open')
    .select('id');

  if (error) {
    throw new AppError('DB_WRITE_FAILED', error.message, 500);
  }

  if (!data?.length) {
    throw new AppError('GROUP_NOT_OPEN', 'This trip is no longer open', 409);
  }

  const { error: tokenError } = await supabaseAdmin
    .from('group_join_tokens')
    .update({ is_active: false })
    .eq('group_id', groupId)
    .eq('is_active', true);

  if (tokenError) {
    throw new AppError('DB_WRITE_FAILED', tokenError.message, 500);
  }
}

async function fetchPayerDisplayName(payerId: string): Promise<string> {
  const { data, error } = await supabaseAdmin
    .from('users')
    .select('display_name')
    .eq('id', payerId)
    .maybeSingle();

  if (error || !data) {
    throw new AppError('PAYER_FETCH_FAILED', 'Could not load organiser profile', 500);
  }

  return data.display_name as string;
}

async function assertGroupReadyToSend(groupId: string, status: string): Promise<void> {
  if (status !== 'open') {
    throw new AppError('GROUP_NOT_OPEN', 'This trip is no longer open', 409);
  }

  const { eventCount, incomplete } = await loadGroupEventCompleteness(groupId);
  if (eventCount === 0) {
    throw new AppError(
      'NO_GROUP_EVENTS',
      'Add at least one expense before sending payment requests',
      400,
    );
  }

  if (incomplete.length > 0) {
    const titles = incomplete.map((event) => event.title).join(', ');
    throw new AppError(
      'INCOMPLETE_GROUP_EVENTS',
      `Finish these expenses before sending: ${titles}`,
      400,
      { events: incomplete },
    );
  }
}

async function loadGroupMembersForSend(groupId: string): Promise<GroupMemberSendRow[]> {
  const { data: memberRows, error: memberError } = await supabaseAdmin
    .from('group_members')
    .select(
      'id, user_id, guest_pii_token, display_name, join_method, country_code, amount_owed, breakdown_token',
    )
    .eq('group_id', groupId);

  if (memberError) {
    throw new AppError('GROUP_FETCH_FAILED', 'Could not load group members', 500);
  }

  return (memberRows ?? []) as GroupMemberSendRow[];
}

export async function buildGroupMessagePreviews(
  userId: string,
  groupId: string,
): Promise<GroupMessagePreviewResponse> {
  const group = await fetchGroupRow(groupId);
  await assertGroupOwner(group, userId);
  await assertGroupReadyToSend(groupId, group.status);

  const members = await loadGroupMembersForSend(groupId);
  const payerDisplayName = await fetchPayerDisplayName(group.payer_id);
  const payerHandles = await getHandles(userId);
  const locale = defaultLocaleForCurrency(group.currency);

  const previews: GroupMessagePreviewItem[] = [];
  const skipped: GroupMessageSkippedItem[] = [];

  for (const row of members) {
    if ((row.user_id ?? null) === group.payer_id) {
      continue;
    }

    if (!hasPositiveBillShare(row.amount_owed)) {
      skipped.push({
        member_id: row.id,
        display_name: row.display_name,
        reason: 'zero_share',
      });
      continue;
    }

    const phoneContext = await resolveParticipantPhoneContext({
      user_id: row.user_id,
      guest_pii_token: row.guest_pii_token,
      country_code: row.country_code,
      join_method: row.join_method,
    });

    if (!phoneContext.phoneE164) {
      skipped.push({
        member_id: row.id,
        display_name: row.display_name,
        reason: 'no_phone',
      });
      continue;
    }

    if (await isPhoneOptedOut(phoneContext.phoneE164)) {
      skipped.push({
        member_id: row.id,
        display_name: row.display_name,
        reason: 'opt_out',
      });
      continue;
    }

    const token = await ensureGroupMemberBreakdownToken(row.id);
    const breakdownUrl = buildGroupBreakdownUrl(token);
    const assembled = assembleParticipantMessage({
      aiGreeting: '',
      displayName: row.display_name,
      payerDisplayName,
      amountOwed: Number(row.amount_owed),
      currency: group.currency,
      locale,
      eventName: group.title,
      payerHandles: payerHandles.map((handle) => ({
        provider: handle.provider,
        handle_value: handle.handle_value,
      })),
      supportedMethods: [],
      channel: phoneContext.channel,
      isRegistered: Boolean(row.user_id),
      breakdownUrl,
      breakdownToken: token,
    });

    previews.push({
      member_id: row.id,
      display_name: row.display_name,
      amount_owed: Number(row.amount_owed),
      message_text: assembled.messageText,
      channel: phoneContext.channel,
      breakdown_url: breakdownUrl,
    });
  }

  return {
    currency: group.currency,
    previews,
    skipped,
  };
}

export async function sendGroupMessages(
  userId: string,
  groupId: string,
): Promise<GroupSendResponse> {
  const group = await fetchGroupRow(groupId);
  await assertGroupOwner(group, userId);
  await assertGroupReadyToSend(groupId, group.status);

  const members = await loadGroupMembersForSend(groupId);
  await assertOrganizerHasPaymentHandle(userId, members, group.payer_id);

  const payerDisplayName = await fetchPayerDisplayName(group.payer_id);
  const payerHandles = await getHandles(userId);
  const locale = defaultLocaleForCurrency(group.currency);

  const results: GroupSendResponse['results'] = [];
  let sentCount = 0;
  let skippedCount = 0;
  let failedCount = 0;

  for (const row of members) {
    if ((row.user_id ?? null) === group.payer_id) {
      continue;
    }

    if (!hasPositiveBillShare(row.amount_owed)) {
      skippedCount += 1;
      results.push({ member_id: row.id, status: 'skipped_zero_share' });
      continue;
    }

    const phoneContext = await resolveParticipantPhoneContext({
      user_id: row.user_id,
      guest_pii_token: row.guest_pii_token,
      country_code: row.country_code,
      join_method: row.join_method,
    });

    if (!phoneContext.phoneE164) {
      skippedCount += 1;
      results.push({ member_id: row.id, status: 'skipped_no_phone' });
      continue;
    }

    if (await isPhoneOptedOut(phoneContext.phoneE164)) {
      skippedCount += 1;
      results.push({ member_id: row.id, status: 'skipped_opt_out' });
      continue;
    }

    try {
      const token = await ensureGroupMemberBreakdownToken(row.id);
      const breakdownUrl = buildGroupBreakdownUrl(token);
      const assembled = assembleParticipantMessage({
        aiGreeting: '',
        displayName: row.display_name,
        payerDisplayName,
        amountOwed: Number(row.amount_owed),
        currency: group.currency,
        locale,
        eventName: group.title,
        payerHandles: payerHandles.map((handle) => ({
          provider: handle.provider,
          handle_value: handle.handle_value,
        })),
        supportedMethods: [],
        channel: phoneContext.channel,
        isRegistered: Boolean(row.user_id),
        breakdownUrl,
        breakdownToken: token,
      });

      const outboundResult = await sendOutboundMessage(
        phoneContext.phoneE164,
        phoneContext.channel,
        assembled.messageText,
      );

      const sentAt = new Date().toISOString();
      const devBypass = isMessagingDevBypassEnabled();
      const { error: memberUpdateError } = await supabaseAdmin
        .from('group_members')
        .update({
          message_sent_at: sentAt,
          ...(devBypass ? { message_delivered_at: sentAt } : {}),
          message_channel: outboundResult.channel,
          message_failed: false,
        })
        .eq('id', row.id);

      if (memberUpdateError) {
        throw new AppError('DB_WRITE_FAILED', memberUpdateError.message, 500);
      }

      const { error: logError } = await supabaseAdmin.from('notification_log').insert({
        user_id: row.user_id ?? null,
        event_id: null,
        participant_id: null,
        type: 'split_received_sms',
        channel: outboundResult.channel,
        status: 'sent',
        twilio_sid: outboundResult.messageId,
        sent_at: sentAt,
      });

      if (logError) {
        throw new AppError('DB_WRITE_FAILED', logError.message, 500);
      }

      sentCount += 1;
      results.push({
        member_id: row.id,
        status: 'sent',
        twilio_sid: outboundResult.messageId,
      });
    } catch {
      failedCount += 1;
      await supabaseAdmin
        .from('group_members')
        .update({ message_failed: true })
        .eq('id', row.id);
      results.push({ member_id: row.id, status: 'failed' satisfies GroupSendResultStatus });
    }
  }

  await completeGroupSend(groupId);

  for (const row of members) {
    const memberUserId = row.user_id;
    if (!memberUserId || memberUserId === group.payer_id) continue;
    if (!hasPositiveBillShare(row.amount_owed)) continue;
    notifyGroupMemberShareReady(memberUserId, group.title, groupId);
  }

  return {
    sent_count: sentCount,
    skipped_count: skippedCount,
    failed_count: failedCount,
    results,
    group_status: 'sent',
  };
}
