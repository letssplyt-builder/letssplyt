import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import type { CreateGroupResponse, GroupDetailResponse, GroupListResponse } from '@letssplyt/shared/group.types';
import * as groupService from '../../../services/group.service';
import { useGroupStore } from '../../../store/groupStore';

jest.mock('../../../services/group.service');

const mockCreate: CreateGroupResponse = {
  id: 'group-1',
  title: 'Tahoe',
  status: 'open',
  currency: 'USD',
  join_url: 'https://letssplyt.com/join/g/token-1',
};

const mockList: GroupListResponse = {
  groups: [
    {
      id: 'group-1',
      title: 'Tahoe',
      status: 'open',
      currency: 'USD',
      created_at: '2026-12-21T00:00:00.000Z',
      role: 'creator',
    },
  ],
  next_cursor: null,
  has_more: false,
};

const mockDetail: GroupDetailResponse = {
  id: 'group-1',
  title: 'Tahoe',
  status: 'open',
  currency: 'USD',
  messages_sent_at: null,
  created_at: '2026-12-21T00:00:00.000Z',
  updated_at: '2026-12-21T00:00:00.000Z',
  members: [
    {
      id: 'm-1',
      display_name: 'Alex',
      join_method: 'qr_app',
      payment_status: 'pending',
      amount_owed: null,
      is_organiser: true,
    },
  ],
  events: [],
  incomplete_events: [],
  join_url: 'https://letssplyt.com/join/g/token-1',
};

describe('groupStore', () => {
  beforeEach(() => {
    useGroupStore.setState({
      groups: [],
      nextCursor: null,
      hasMore: false,
      currentGroup: null,
      viewerRole: null,
      isLoadingGroups: false,
      isLoadingDetail: false,
      isCreating: false,
      loadError: null,
      createError: null,
      createModalOpen: false,
      activeExpenseGroupId: null,
    });
    jest.clearAllMocks();
  });

  it('loadGroups populates the list', async () => {
    jest.mocked(groupService.fetchGroups).mockResolvedValue(mockList);

    await useGroupStore.getState().loadGroups(true);

    expect(useGroupStore.getState().groups).toHaveLength(1);
    expect(useGroupStore.getState().groups[0]?.title).toBe('Tahoe');
    expect(useGroupStore.getState().loadError).toBeNull();
  });

  it('createGroup adds to the list as creator', async () => {
    jest.mocked(groupService.createGroup).mockResolvedValue(mockCreate);

    const created = await useGroupStore.getState().createGroup('Tahoe');

    expect(created.join_url).toContain('/join/g/');
    expect(useGroupStore.getState().groups[0]?.role).toBe('creator');
    expect(useGroupStore.getState().viewerRole).toBe('creator');
    expect(useGroupStore.getState().createModalOpen).toBe(false);
  });

  it('loadGroups records an error', async () => {
    jest.mocked(groupService.fetchGroups).mockRejectedValue(new Error('network down'));

    await expect(useGroupStore.getState().loadGroups(true)).rejects.toThrow('network down');
    expect(useGroupStore.getState().loadError).toBe('network down');
    expect(useGroupStore.getState().isLoadingGroups).toBe(false);
  });

  it('createGroup records an error and leaves the modal flag to the caller', async () => {
    useGroupStore.setState({ createModalOpen: true });
    jest.mocked(groupService.createGroup).mockRejectedValue(new Error('nope'));

    await expect(useGroupStore.getState().createGroup('Tahoe')).rejects.toThrow('nope');
    expect(useGroupStore.getState().createError).toBe('nope');
    expect(useGroupStore.getState().isCreating).toBe(false);
  });

  it('loadGroupDetail stores current group', async () => {
    jest.mocked(groupService.fetchGroupById).mockResolvedValue(mockDetail);

    await useGroupStore.getState().loadGroupDetail('group-1', 'creator');

    expect(useGroupStore.getState().currentGroup?.title).toBe('Tahoe');
    expect(useGroupStore.getState().viewerRole).toBe('creator');
  });
});
