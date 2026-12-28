import type {
  CreateGroupEventResponse,
  CreateGroupResponse,
  GroupCategory,
  GroupDetailResponse,
  GroupListResponse,
  GroupMemberDetailResponse,
  GroupMessagePreviewResponse,
  GroupSendResponse,
} from '@letssplyt/shared/group.types';
import type { ManualParticipantResponse } from '@letssplyt/shared/participant.types';
import { apiDelete, apiGet, apiPostAuth } from './api';

export async function fetchGroups(cursor?: string): Promise<GroupListResponse> {
  const params = new URLSearchParams({ limit: '20' });
  if (cursor) params.set('cursor', cursor);
  return apiGet<GroupListResponse>(`/groups?${params.toString()}`);
}

export async function fetchGroupById(groupId: string): Promise<GroupDetailResponse> {
  return apiGet<GroupDetailResponse>(`/groups/${groupId}`);
}

export async function fetchGroupMemberDetail(
  groupId: string,
  memberId: string,
): Promise<GroupMemberDetailResponse> {
  return apiGet<GroupMemberDetailResponse>(`/groups/${groupId}/members/${memberId}`);
}

export async function markGroupMemberPaid(
  groupId: string,
  memberId: string,
  paymentMethod: 'cash' | 'zelle' | 'bank_transfer' | 'other' = 'cash',
): Promise<{ payment_status: string; group_fully_settled?: boolean }> {
  return apiPostAuth(`/groups/${groupId}/settlement/cash/${memberId}`, {
    payment_method: paymentMethod,
  });
}

export async function disputeGroupMemberPayment(
  groupId: string,
  memberId: string,
  note?: string,
): Promise<{ payment_status: string }> {
  return apiPostAuth(`/groups/${groupId}/settlement/${memberId}/dispute`, {
    note,
  });
}

export async function createGroup(title: string): Promise<CreateGroupResponse> {
  return apiPostAuth<CreateGroupResponse>('/groups', { title });
}

export async function createGroupEvent(
  groupId: string,
  input: { title: string; category?: GroupCategory | null; member_ids: string[] },
): Promise<CreateGroupEventResponse> {
  return apiPostAuth<CreateGroupEventResponse>(`/groups/${groupId}/events`, input);
}

export async function addManualGroupMember(
  groupId: string,
  input: {
    display_name: string;
    join_method: 'manual_phone' | 'manual_name_only';
    phone_e164?: string;
  },
): Promise<ManualParticipantResponse> {
  return apiPostAuth<ManualParticipantResponse>(`/groups/${groupId}/members/manual`, input);
}

export async function deleteGroupMember(groupId: string, memberId: string): Promise<void> {
  await apiDelete(`/groups/${groupId}/members/${memberId}`);
}

export async function fetchGroupMessagePreviews(
  groupId: string,
): Promise<GroupMessagePreviewResponse> {
  return apiGet<GroupMessagePreviewResponse>(`/groups/${groupId}/messages/preview`);
}

export async function sendGroupMessages(groupId: string): Promise<GroupSendResponse> {
  return apiPostAuth<GroupSendResponse>(`/groups/${groupId}/send`, {});
}

export async function syncGroupEventMembers(
  groupId: string,
  eventId: string,
  memberIds: string[],
): Promise<{
  added: Array<{ id: string; display_name: string }>;
  removed: Array<{ id: string; display_name: string }>;
  split_invalidated: boolean;
}> {
  return apiPostAuth(`/groups/${groupId}/events/${eventId}/members`, {
    member_ids: memberIds,
  });
}
