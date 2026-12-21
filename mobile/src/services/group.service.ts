import type {
  CreateGroupResponse,
  GroupDetailResponse,
  GroupListResponse,
} from '@letssplyt/shared/group.types';
import { apiGet, apiPostAuth } from './api';

export async function fetchGroups(cursor?: string): Promise<GroupListResponse> {
  const params = new URLSearchParams({ limit: '20' });
  if (cursor) params.set('cursor', cursor);
  return apiGet<GroupListResponse>(`/groups?${params.toString()}`);
}

export async function fetchGroupById(groupId: string): Promise<GroupDetailResponse> {
  return apiGet<GroupDetailResponse>(`/groups/${groupId}`);
}

export async function createGroup(title: string): Promise<CreateGroupResponse> {
  return apiPostAuth<CreateGroupResponse>('/groups', { title });
}
