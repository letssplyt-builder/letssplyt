import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import { render, screen, waitFor } from '@testing-library/react-native';
import {
  mockChannel,
  mockChannelOn,
  mockChannelSubscribe,
  mockRemoveChannel,
} from '../../mocks/supabase';
import { GroupDetailScreen } from '../../../screens/groups/GroupDetailScreen';
import * as groupService from '../../../services/group.service';
import { useGroupStore } from '../../../store/groupStore';
import type { GroupDetailResponse } from '@letssplyt/shared/group.types';

jest.mock('../../../services/group.service');

jest.mock('@react-navigation/native', () => {
  const React = require('react');
  return {
    useFocusEffect: (callback: () => void) => {
      React.useEffect(() => {
        callback();
      }, [callback]);
    },
    useIsFocused: () => true,
  };
});

const navigation = { goBack: jest.fn(), navigate: jest.fn() } as never;

const ownerDetail: GroupDetailResponse = {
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
    {
      id: 'm-2',
      display_name: 'Sam',
      join_method: 'qr_web',
      payment_status: 'pending',
      amount_owed: 42,
      is_organiser: false,
    },
  ],
  events: [
    {
      id: 'event-hotel',
      title: 'Hotel',
      category: 'accommodation',
      total_amount: 200,
      split_complete: false,
      currency: 'USD',
      created_at: '2026-12-21T00:00:00.000Z',
    },
  ],
  incomplete_events: [{ id: 'event-hotel', title: 'Hotel' }],
  join_url: 'https://letssplyt.com/join/g/trip-token',
};

function renderDetail(role: 'creator' | 'member', detail: GroupDetailResponse) {
  jest.mocked(groupService.fetchGroupById).mockResolvedValue(detail);
  useGroupStore.setState({
    currentGroup: null,
    viewerRole: role,
    isLoadingDetail: false,
  });

  return render(
    <GroupDetailScreen
      navigation={navigation}
      route={{
        key: 'GroupDetail-1',
        name: 'GroupDetail',
        params: { groupId: detail.id, role },
      }}
    />,
  );
}

describe('GroupDetailScreen', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockChannel.mockClear();
    mockChannelOn.mockClear();
    mockChannelSubscribe.mockClear();
    mockRemoveChannel.mockClear();
  });

  it('owner sees QR, copy, add expense, and incomplete badge', async () => {
    renderDetail('creator', ownerDetail);

    await waitFor(() => {
      expect(screen.getByText('Tahoe')).toBeTruthy();
    });
    expect(screen.getByLabelText('QR code https://letssplyt.com/join/g/trip-token')).toBeTruthy();
    expect(screen.getByLabelText('Copy join link')).toBeTruthy();
    expect(screen.getByLabelText('Add expense')).toBeTruthy();
    expect(screen.getByLabelText('Incomplete')).toBeTruthy();
    expect(screen.getByText('Hotel')).toBeTruthy();
    expect(screen.getByText('Sam')).toBeTruthy();
  });

  it('member does not see QR, copy, or add expense', async () => {
    renderDetail('member', { ...ownerDetail, join_url: null });

    await waitFor(() => {
      expect(screen.getByText('Tahoe')).toBeTruthy();
    });
    expect(screen.queryByLabelText(/QR code/)).toBeNull();
    expect(screen.queryByLabelText('Copy join link')).toBeNull();
    expect(screen.queryByLabelText('Add expense')).toBeNull();
    expect(screen.getByText('Hotel')).toBeTruthy();
    expect(screen.getByText('Sam')).toBeTruthy();
  });

  it('hides QR when join is inactive even for the owner', async () => {
    renderDetail('creator', { ...ownerDetail, join_url: null });

    await waitFor(() => {
      expect(screen.getByText('Tahoe')).toBeTruthy();
    });
    expect(screen.queryByLabelText(/QR code/)).toBeNull();
    expect(screen.getByLabelText('Add expense')).toBeTruthy();
  });

  it('subscribes to group_members realtime', async () => {
    renderDetail('creator', ownerDetail);

    await waitFor(() => {
      expect(mockChannel).toHaveBeenCalledWith('group-members:group-1');
    });
    expect(mockChannelOn).toHaveBeenCalledWith(
      'postgres_changes',
      expect.objectContaining({
        table: 'group_members',
        filter: 'group_id=eq.group-1',
      }),
      expect.any(Function),
    );
    expect(mockChannelSubscribe).toHaveBeenCalled();
  });
});
