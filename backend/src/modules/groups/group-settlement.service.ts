import { AppError } from '../../infrastructure/errors';
import { supabaseAdmin } from '../../infrastructure/supabase';
import { hasPositiveBillShare } from '../messages/message-eligibility';
import {
  assertTransitionAllowed,
  isSettlementCompleteStatus,
  type PaymentStatus,
} from '../settlement/settlement.state-machine';
import { assertGroupOwner, fetchGroupRow } from './group.service';

const MARK_PAID_METHODS = new Set(['cash', 'zelle', 'bank_transfer', 'other']);
const SELF_REPORT_METHODS = new Set([
  'venmo',
  'paypal',
  'cashapp',
  'zelle',
  'wise',
  'cash',
  'bank_transfer',
  'other',
]);

interface GroupMemberSettlementRow {
  id: string;
  user_id: string | null;
  display_name: string;
  amount_owed: number | null;
  payment_status: string;
}

async function loadGroupMemberRow(
  groupId: string,
  memberId: string,
): Promise<GroupMemberSettlementRow> {
  const { data, error } = await supabaseAdmin
    .from('group_members')
    .select('id, user_id, display_name, amount_owed, payment_status')
    .eq('id', memberId)
    .eq('group_id', groupId)
    .maybeSingle();

  if (error) {
    throw new AppError('GROUP_FETCH_FAILED', 'Could not load group member', 500);
  }
  if (!data) {
    throw new AppError('GROUP_MEMBER_NOT_FOUND', 'Member not found in this group', 404);
  }

  return {
    id: data.id as string,
    user_id: (data.user_id as string | null) ?? null,
    display_name: data.display_name as string,
    amount_owed: (data.amount_owed as number | null) ?? null,
    payment_status: data.payment_status as string,
  };
}

async function assertGroupMessagesSent(messagesSentAt: string | null): Promise<void> {
  if (!messagesSentAt) {
    throw new AppError(
      'GROUP_NOT_SENT',
      'Send payment requests before settling this trip',
      409,
    );
  }
}

async function checkAndMarkGroupSettled(groupId: string, payerId: string): Promise<boolean> {
  const { data: rows, error } = await supabaseAdmin
    .from('group_members')
    .select('id, user_id, payment_status, amount_owed')
    .eq('group_id', groupId);

  if (error) {
    throw new AppError('GROUP_FETCH_FAILED', 'Could not load group members', 500);
  }

  const members = rows ?? [];
  const owing = members.filter((row) => {
    if ((row.user_id as string | null) === payerId) return false;
    return hasPositiveBillShare(row.amount_owed as number | null);
  });

  const allSettled =
    owing.length === 0 ||
    owing.every((row) => isSettlementCompleteStatus(row.payment_status as string));

  if (!allSettled) {
    return false;
  }

  const now = new Date().toISOString();
  const { error: groupError } = await supabaseAdmin
    .from('groups')
    .update({ status: 'settled', fully_settled_at: now })
    .eq('id', groupId)
    .in('status', ['sent', 'open']);

  if (groupError) {
    throw new AppError('DB_WRITE_FAILED', groupError.message, 500);
  }

  return true;
}

async function revertGroupFullySettledIfNeeded(groupId: string): Promise<void> {
  const { error } = await supabaseAdmin
    .from('groups')
    .update({
      status: 'sent',
      fully_settled_at: null,
    })
    .eq('id', groupId)
    .eq('status', 'settled');

  if (error) {
    throw new AppError('DB_WRITE_FAILED', error.message, 500);
  }
}

export async function markGroupMemberPaid(
  userId: string,
  groupId: string,
  memberId: string,
  input: { payment_method: string; note?: string },
): Promise<{ member_id: string; payment_status: 'confirmed'; group_fully_settled: boolean }> {
  if (!MARK_PAID_METHODS.has(input.payment_method)) {
    throw new AppError('VALIDATION_ERROR', 'Invalid payment_method', 400);
  }

  const group = await fetchGroupRow(groupId);
  await assertGroupOwner(group, userId);
  await assertGroupMessagesSent(group.messages_sent_at);

  const member = await loadGroupMemberRow(groupId, memberId);
  if (member.user_id === group.payer_id) {
    throw new AppError('INVALID_PAYMENT_STATUS', 'Cannot settle the organiser', 409);
  }

  if (member.payment_status !== 'pending') {
    throw new AppError(
      'INVALID_PAYMENT_STATUS',
      'Payment can only be marked paid when status is pending',
      409,
    );
  }

  assertTransitionAllowed('pending', 'payer_marked');

  const now = new Date().toISOString();
  const { data: marked, error: markError } = await supabaseAdmin
    .from('group_members')
    .update({
      payment_status: 'payer_marked',
      payer_marked_at: now,
      self_reported_method: input.payment_method,
    })
    .eq('id', memberId)
    .eq('group_id', groupId)
    .eq('payment_status', 'pending')
    .select('id')
    .maybeSingle();

  if (markError) {
    throw new AppError('DB_WRITE_FAILED', markError.message, 500);
  }
  if (!marked) {
    throw new AppError(
      'INVALID_PAYMENT_STATUS',
      'Payment can only be marked paid when status is pending',
      409,
    );
  }

  const { data: confirmed, error: confirmError } = await supabaseAdmin
    .from('group_members')
    .update({
      payment_status: 'confirmed',
      confirmed_at: now,
    })
    .eq('id', memberId)
    .eq('group_id', groupId)
    .eq('payment_status', 'payer_marked')
    .select('id')
    .maybeSingle();

  if (confirmError) {
    throw new AppError('DB_WRITE_FAILED', confirmError.message, 500);
  }
  if (!confirmed) {
    throw new AppError('DB_WRITE_FAILED', 'Could not confirm payer-marked payment', 500);
  }

  const groupFullySettled = await checkAndMarkGroupSettled(groupId, group.payer_id);

  return {
    member_id: memberId,
    payment_status: 'confirmed',
    group_fully_settled: groupFullySettled,
  };
}

export async function disputeGroupMemberPayment(
  userId: string,
  groupId: string,
  memberId: string,
  input: { note?: string },
): Promise<{ member_id: string; payment_status: 'disputed' }> {
  const group = await fetchGroupRow(groupId);
  await assertGroupOwner(group, userId);
  await assertGroupMessagesSent(group.messages_sent_at);

  const member = await loadGroupMemberRow(groupId, memberId);
  const fromStatus = member.payment_status as PaymentStatus;
  if (fromStatus !== 'confirmed' && fromStatus !== 'self_reported') {
    throw new AppError(
      'INVALID_PAYMENT_STATUS',
      'Payment can only be disputed when status is confirmed',
      409,
    );
  }

  assertTransitionAllowed(fromStatus, 'disputed');

  const now = new Date().toISOString();
  const { data: updated, error } = await supabaseAdmin
    .from('group_members')
    .update({
      payment_status: 'disputed',
      dispute_reason: input.note?.trim() || null,
      disputed_at: now,
      disputed_by_user_id: userId,
      confirmed_at: null,
    })
    .eq('id', memberId)
    .eq('group_id', groupId)
    .in('payment_status', ['confirmed', 'self_reported'])
    .select('id')
    .maybeSingle();

  if (error) {
    throw new AppError('DB_WRITE_FAILED', error.message, 500);
  }
  if (!updated) {
    throw new AppError(
      'INVALID_PAYMENT_STATUS',
      'Payment can only be disputed when status is confirmed',
      409,
    );
  }

  await revertGroupFullySettledIfNeeded(groupId);

  return {
    member_id: memberId,
    payment_status: 'disputed',
  };
}

interface GroupSettlementWriteResult {
  member_id: string;
  payment_status: 'confirmed';
  group_fully_settled: boolean;
}

async function confirmGroupMemberStatus(params: {
  groupId: string;
  memberId: string;
  fromStatuses: string[];
  fields: Record<string, unknown>;
}): Promise<void> {
  const { data: updated, error } = await supabaseAdmin
    .from('group_members')
    .update(params.fields)
    .eq('id', params.memberId)
    .eq('group_id', params.groupId)
    .in('payment_status', params.fromStatuses)
    .select('id')
    .maybeSingle();

  if (error) {
    throw new AppError('DB_WRITE_FAILED', error.message, 500);
  }
  if (!updated) {
    throw new AppError(
      'INVALID_PAYMENT_STATUS',
      'Payment could not be confirmed — status may have changed',
      409,
    );
  }
}

export async function selfReportGroupMemberPayment(
  userId: string,
  groupId: string,
  memberId: string,
  input: { payment_method: string; note?: string },
): Promise<GroupSettlementWriteResult> {
  if (!SELF_REPORT_METHODS.has(input.payment_method)) {
    throw new AppError('VALIDATION_ERROR', 'Invalid payment_method', 400);
  }

  const group = await fetchGroupRow(groupId);
  await assertGroupMessagesSent(group.messages_sent_at);

  const member = await loadGroupMemberRow(groupId, memberId);
  if (!member.user_id || member.user_id !== userId) {
    throw new AppError('FORBIDDEN', 'Only the member can self-report payment', 403);
  }

  const fromStatus = member.payment_status as PaymentStatus;
  if (fromStatus !== 'pending' && fromStatus !== 'disputed') {
    throw new AppError(
      'INVALID_PAYMENT_STATUS',
      'Payment can only be reported when status is pending or disputed',
      409,
    );
  }

  assertTransitionAllowed(fromStatus, 'confirmed');

  const now = new Date().toISOString();
  await confirmGroupMemberStatus({
    groupId,
    memberId,
    fromStatuses: ['pending', 'disputed'],
    fields: {
      payment_status: 'confirmed',
      self_reported_at: now,
      self_reported_method: input.payment_method,
      confirmed_at: now,
    },
  });

  const groupFullySettled = await checkAndMarkGroupSettled(groupId, group.payer_id);

  return {
    member_id: memberId,
    payment_status: 'confirmed',
    group_fully_settled: groupFullySettled,
  };
}

export async function confirmGroupMemberPayment(
  userId: string,
  groupId: string,
  memberId: string,
): Promise<GroupSettlementWriteResult> {
  const group = await fetchGroupRow(groupId);
  await assertGroupOwner(group, userId);
  await assertGroupMessagesSent(group.messages_sent_at);

  const member = await loadGroupMemberRow(groupId, memberId);
  if (member.user_id === userId) {
    throw new AppError('FORBIDDEN', 'Members cannot confirm their own payment', 403);
  }

  const fromStatus = member.payment_status as PaymentStatus;
  if (fromStatus !== 'self_reported') {
    throw new AppError(
      'INVALID_PAYMENT_STATUS',
      'Payment can only be confirmed when status is self_reported',
      409,
    );
  }

  const now = new Date().toISOString();
  await confirmGroupMemberStatus({
    groupId,
    memberId,
    fromStatuses: ['self_reported'],
    fields: {
      payment_status: 'confirmed',
      confirmed_at: now,
    },
  });

  const groupFullySettled = await checkAndMarkGroupSettled(groupId, group.payer_id);

  return {
    member_id: memberId,
    payment_status: 'confirmed',
    group_fully_settled: groupFullySettled,
  };
}

export async function payerConfirmGroupOffset(
  payerId: string,
  groupId: string,
  memberId: string,
): Promise<GroupSettlementWriteResult> {
  const group = await fetchGroupRow(groupId);
  await assertGroupOwner(group, payerId);
  await assertGroupMessagesSent(group.messages_sent_at);

  const member = await loadGroupMemberRow(groupId, memberId);
  const fromStatus = member.payment_status as PaymentStatus;
  if (fromStatus !== 'pending' && fromStatus !== 'disputed') {
    throw new AppError(
      'INVALID_PAYMENT_STATUS',
      'Offset confirmation requires pending or disputed status',
      409,
    );
  }

  assertTransitionAllowed(fromStatus, 'confirmed');

  const now = new Date().toISOString();
  await confirmGroupMemberStatus({
    groupId,
    memberId,
    fromStatuses: ['pending', 'disputed'],
    fields: {
      payment_status: 'confirmed',
      confirmed_at: now,
    },
  });

  const groupFullySettled = await checkAndMarkGroupSettled(groupId, group.payer_id);

  return {
    member_id: memberId,
    payment_status: 'confirmed',
    group_fully_settled: groupFullySettled,
  };
}
