import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import { Alert } from 'react-native';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import {
  mockChannel,
  mockChannelOn,
  mockChannelSubscribe,
  mockRemoveChannel,
} from '../../mocks/supabase';
import { GroupDetailScreen } from '../../../screens/groups/GroupDetailScreen';
import { ApiRequestError } from '../../../services/api';
import * as eventService from '../../../services/event.service';
import * as groupService from '../../../services/group.service';
import { useEventStore } from '../../../store/eventStore';
import { useGroupStore } from '../../../store/groupStore';
import type { GroupDetailResponse } from '@letssplyt/shared/group.types';
import type { EventDetailResponse } from '@letssplyt/shared/event.types';

jest.mock('../../../services/group.service');
jest.mock('../../../services/event.service');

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

const navigation = {
  goBack: jest.fn(),
  navigate: jest.fn(),
  push: jest.fn(),
  getState: () => ({
    routeNames: ['Groups', 'GroupDetail'],
    index: 1,
    routes: [],
  }),
};

const hotelEventDetail: EventDetailResponse = {
  event: {
    id: 'event-hotel',
    payer_id: 'user-1',
    title: 'Hotel',
    event_date: null,
    total_amount: null,
    currency: 'USD',
    group_id: 'group-1',
    category: 'accommodation',
    status: 'open',
    split_mode: null,
    ai_stage: 'none',
    locale: 'en-US',
    locked_at: null,
    messages_sent_at: null,
    fully_settled_at: null,
    created_at: '2026-12-21T00:00:00.000Z',
    updated_at: '2026-12-21T00:00:00.000Z',
    payer: { id: 'user-1', display_name: 'Alex', avatar_colour: '#6366F1' },
  },
  participants: [],
  join_token: null,
  summary: null,
};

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
      user_id: 'user-1',
      self_reported_method: null,
    },
    {
      id: 'm-2',
      display_name: 'Sam',
      join_method: 'qr_web',
      payment_status: 'pending',
      amount_owed: 42,
      is_organiser: false,
      user_id: 'user-2',
      self_reported_method: null,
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
      member_ids: ['m-1'],
    },
  ],
  incomplete_events: [{ id: 'event-hotel', title: 'Hotel' }],
  join_url: 'https://letssplyt.com/join/g/trip-token',
};

function openExpensesTab() {
  fireEvent.press(screen.getByLabelText('Expenses tab'));
}

function renderDetail(role: 'creator' | 'member', detail: GroupDetailResponse) {
  jest.mocked(groupService.fetchGroupById).mockResolvedValue(detail);
  useGroupStore.setState({
    currentGroup: null,
    viewerRole: role,
    isLoadingDetail: false,
  });

  return render(
    <GroupDetailScreen
      navigation={navigation as never}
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
    jest.mocked(eventService.fetchEventById).mockResolvedValue(hotelEventDetail);
    useEventStore.setState({ currentEvent: null });
  });

  it('back from trip details opens the Groups list', async () => {
    renderDetail('creator', ownerDetail);

    await waitFor(() => {
      expect(screen.getByText('Tahoe')).toBeTruthy();
    });
    fireEvent.press(screen.getByLabelText('Go back'));
    expect(navigation.navigate).toHaveBeenCalledWith('Groups');
    expect(navigation.goBack).not.toHaveBeenCalled();
  });

  it('owner sees QR, copy, add expense, and incomplete badge', async () => {
    renderDetail('creator', ownerDetail);

    await waitFor(() => {
      expect(screen.getByText('Tahoe')).toBeTruthy();
    });
    expect(screen.getByLabelText('Members tab')).toBeTruthy();
    expect(screen.getByText('People · 2')).toBeTruthy();
    expect(screen.queryByLabelText('Members · 2 tab')).toBeNull();
    expect(screen.getByLabelText('Show join QR code')).toBeTruthy();
    expect(screen.queryByLabelText('QR code https://letssplyt.com/join/g/trip-token')).toBeNull();
    fireEvent.press(screen.getByLabelText('Show join QR code'));
    expect(screen.getByLabelText('QR code https://letssplyt.com/join/g/trip-token')).toBeTruthy();
    expect(screen.getByLabelText('Copy join link')).toBeTruthy();
    expect(screen.getByText('+ Add manually')).toBeTruthy();
    expect(screen.getByText('Sam')).toBeTruthy();
    expect(screen.getByLabelText('Remove Sam')).toBeTruthy();
    expect(screen.queryByText('Hotel')).toBeNull();
    expect(screen.queryByLabelText('Add expense')).toBeNull();

    openExpensesTab();

    expect(screen.queryByText('Sam')).toBeNull();
    expect(screen.getByText('Expenses · 1')).toBeTruthy();
    expect(screen.getByLabelText('Add expense')).toBeTruthy();
    fireEvent.press(screen.getByLabelText('Add expense'));
    expect(navigation.navigate).toHaveBeenCalledWith('GroupAddExpense', { groupId: 'group-1' });
    expect(screen.getByLabelText('Incomplete')).toBeTruthy();
    expect(screen.getByText('Accommodation')).toBeTruthy();
    expect(screen.getByText('Hotel')).toBeTruthy();
    expect(screen.getByLabelText('Delete Hotel')).toBeTruthy();
    expect(screen.queryByLabelText('Edit people on Hotel')).toBeNull();
  });

  it('member does not see QR, copy, add expense, or add manually', async () => {
    renderDetail('member', { ...ownerDetail, join_url: null });

    await waitFor(() => {
      expect(screen.getByText('Tahoe')).toBeTruthy();
    });
    expect(screen.queryByLabelText('Show join QR code')).toBeNull();
    expect(screen.queryByLabelText(/QR code/)).toBeNull();
    expect(screen.queryByLabelText('Copy join link')).toBeNull();
    expect(screen.queryByText('+ Add manually')).toBeNull();
    expect(screen.queryByLabelText('Remove Sam')).toBeNull();
    expect(screen.getByText('Sam')).toBeTruthy();
    expect(screen.queryByText('Hotel')).toBeNull();

    openExpensesTab();

    expect(screen.queryByLabelText('Add expense')).toBeNull();
    expect(screen.queryByLabelText('Delete Hotel')).toBeNull();
    expect(screen.queryByLabelText('Edit people on Hotel')).toBeNull();
    expect(screen.getByText('Hotel')).toBeTruthy();
    expect(screen.queryByText('Sam')).toBeNull();
  });

  it('hides QR when join is inactive even for the owner', async () => {
    renderDetail('creator', { ...ownerDetail, join_url: null });

    await waitFor(() => {
      expect(screen.getByText('Tahoe')).toBeTruthy();
    });
    expect(screen.queryByLabelText('Show join QR code')).toBeNull();
    expect(screen.queryByLabelText(/QR code/)).toBeNull();
    openExpensesTab();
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

  it('opens AddMembersSheet from + Add manually and batch-adds members', async () => {
    jest.mocked(groupService.addManualGroupMember).mockResolvedValue({
      id: 'm-new',
      display_name: 'Chris',
      join_method: 'manual_name_only',
      payment_status: 'pending',
      amount_owed: null,
    } as never);

    renderDetail('creator', ownerDetail);

    await waitFor(() => {
      expect(screen.getByText('+ Add manually')).toBeTruthy();
    });

    fireEvent.press(screen.getByText('+ Add manually'));
    fireEvent.press(screen.getByText('By name'));
    fireEvent.changeText(screen.getByLabelText('Person 1 name'), 'Chris');
    fireEvent.press(screen.getByText('Done · add 1 member'));

    await waitFor(() => {
      expect(groupService.addManualGroupMember).toHaveBeenCalledWith('group-1', {
        display_name: 'Chris',
        join_method: 'manual_name_only',
      });
    });
  });

  it('shows partial batch-add toast when some members fail', async () => {
    jest
      .mocked(groupService.addManualGroupMember)
      .mockResolvedValueOnce({
        id: 'm-new',
        display_name: 'Chris',
        join_method: 'manual_name_only',
        payment_status: 'pending',
        amount_owed: null,
      } as never)
      .mockRejectedValueOnce(new ApiRequestError('DUPLICATE_PHONE', 'Already on this trip', 409));

    renderDetail('creator', ownerDetail);

    await waitFor(() => {
      expect(screen.getByText('+ Add manually')).toBeTruthy();
    });

    fireEvent.press(screen.getByText('+ Add manually'));
    fireEvent.press(screen.getByText('By name'));
    fireEvent.changeText(screen.getByLabelText('Person 1 name'), 'Chris');
    fireEvent.press(screen.getByText('+ Add another person'));
    fireEvent.changeText(screen.getByLabelText('Person 2 name'), 'Jordan');
    fireEvent.press(screen.getByText('Done · add 2 members'));

    await waitFor(() => {
      expect(screen.getByText('✓ Added 1 members · 1 could not be added')).toBeTruthy();
    });
  });

  it('hides add and remove after Send', async () => {
    renderDetail('creator', {
      ...ownerDetail,
      status: 'sent',
      join_url: null,
      messages_sent_at: '2026-12-21T12:00:00.000Z',
    });

    await waitFor(() => {
      expect(screen.getByText('Tahoe')).toBeTruthy();
    });
    expect(screen.queryByText('+ Add manually')).toBeNull();
    expect(screen.queryByLabelText('Remove Sam')).toBeNull();
    expect(screen.queryByLabelText('Send payment requests')).toBeNull();
    openExpensesTab();
    expect(screen.queryByLabelText('Delete Hotel')).toBeNull();
    expect(screen.queryByLabelText('Add expense')).toBeNull();
  });

  it('hides Send until at least one expense is complete', async () => {
    renderDetail('creator', ownerDetail);

    await waitFor(() => {
      expect(screen.getByText('Tahoe')).toBeTruthy();
    });
    expect(screen.queryByLabelText('Send payment requests')).toBeNull();
    openExpensesTab();
    expect(screen.queryByLabelText('Send payment requests')).toBeNull();
  });

  it('explains incomplete expenses when Send is tapped', async () => {
    renderDetail('creator', {
      ...ownerDetail,
      events: [
        ownerDetail.events[0]!,
        {
          id: 'event-dinner',
          title: 'Dinner',
          category: 'food',
          total_amount: 80,
          split_complete: true,
          currency: 'USD',
          created_at: '2026-12-21T00:00:00.000Z',
          member_ids: ['m-1', 'm-2'],
        },
      ],
    });

    await waitFor(() => {
      expect(screen.getByLabelText('Send payment requests')).toBeTruthy();
    });
    expect(
      screen.getByText('Finish these expenses before sending: Hotel'),
    ).toBeTruthy();
    fireEvent.press(screen.getByLabelText('Send payment requests'));
    expect(screen.getByText('Cannot send yet')).toBeTruthy();
    expect(groupService.sendGroupMessages).not.toHaveBeenCalled();
  });

  it('opens message preview when every expense is complete', async () => {
    renderDetail('creator', {
      ...ownerDetail,
      events: ownerDetail.events.map((event) => ({ ...event, split_complete: true })),
      incomplete_events: [],
    });

    await waitFor(() => {
      expect(screen.getByLabelText('Send payment requests')).toBeTruthy();
    });
    fireEvent.press(screen.getByLabelText('Send payment requests'));
    expect(screen.queryByText('Send payment requests?')).toBeNull();
    expect(groupService.sendGroupMessages).not.toHaveBeenCalled();
    expect(navigation.navigate).toHaveBeenCalledWith('GroupMessagePreview', {
      groupId: 'group-1',
    });
  });

  it('opens member expense details from the Members tab', async () => {
    renderDetail('creator', ownerDetail);

    await waitFor(() => {
      expect(screen.getByLabelText('Sam details')).toBeTruthy();
    });
    fireEvent.press(screen.getByLabelText('Sam details'));
    expect(navigation.navigate).toHaveBeenCalledWith('GroupMemberDetail', {
      groupId: 'group-1',
      memberId: 'm-2',
    });
  });

  it('member does not see Send', async () => {
    renderDetail('member', { ...ownerDetail, join_url: null });

    await waitFor(() => {
      expect(screen.getByText('Tahoe')).toBeTruthy();
    });
    expect(screen.queryByLabelText('Send payment requests')).toBeNull();
  });

  it('confirms remove and deletes a non-organiser member', async () => {
    const alertSpy = jest.spyOn(Alert, 'alert').mockImplementation((_title, _message, buttons) => {
      const remove = buttons?.find((button) => button.text === 'Remove');
      remove?.onPress?.();
    });
    jest.mocked(groupService.deleteGroupMember).mockResolvedValue(undefined);

    renderDetail('creator', ownerDetail);

    await waitFor(() => {
      expect(screen.getByLabelText('Remove Sam')).toBeTruthy();
    });

    fireEvent.press(screen.getByLabelText('Remove Sam'));

    await waitFor(() => {
      expect(groupService.deleteGroupMember).toHaveBeenCalledWith('group-1', 'm-2');
    });

    alertSpy.mockRestore();
  });

  it('opens the expense details screen when the owner taps an expense', async () => {
    renderDetail('creator', ownerDetail);

    await waitFor(() => {
      expect(screen.getByText('Tahoe')).toBeTruthy();
    });
    openExpensesTab();

    await waitFor(() => {
      expect(screen.getByLabelText('Hotel, incomplete')).toBeTruthy();
    });

    fireEvent.press(screen.getByLabelText('Hotel, incomplete'));

    expect(navigation.push).toHaveBeenCalledWith('GroupExpenseDetail', {
      eventId: 'event-hotel',
      groupId: 'group-1',
    });
    expect(useGroupStore.getState().activeExpenseGroupId).toBe('group-1');
  });

  it('confirms delete and removes an in-group expense', async () => {
    const alertSpy = jest.spyOn(Alert, 'alert').mockImplementation((_title, _message, buttons) => {
      const remove = buttons?.find((button) => button.text === 'Delete');
      remove?.onPress?.();
    });
    jest.mocked(eventService.deleteEvent).mockResolvedValue(undefined);

    renderDetail('creator', ownerDetail);

    await waitFor(() => {
      expect(screen.getByText('Tahoe')).toBeTruthy();
    });
    openExpensesTab();

    await waitFor(() => {
      expect(screen.getByLabelText('Delete Hotel')).toBeTruthy();
    });

    fireEvent.press(screen.getByLabelText('Delete Hotel'));

    await waitFor(() => {
      expect(eventService.deleteEvent).toHaveBeenCalledWith('event-hotel');
    });

    alertSpy.mockRestore();
  });

  it('does not let a member open the organiser expense editor', async () => {
    renderDetail('member', { ...ownerDetail, join_url: null });

    await waitFor(() => {
      expect(screen.getByText('Tahoe')).toBeTruthy();
    });
    openExpensesTab();
    await waitFor(() => {
      expect(screen.getByText('Hotel')).toBeTruthy();
    });
    expect(screen.queryByLabelText('Hotel, incomplete')).toBeNull();
    expect(navigation.navigate).not.toHaveBeenCalled();
  });

  it('filters expenses by a category used on the trip', async () => {
    renderDetail('creator', {
      ...ownerDetail,
      events: [
        ...ownerDetail.events,
        {
          id: 'event-dinner',
          title: 'Dinner',
          category: 'food',
          total_amount: 80,
          split_complete: true,
          currency: 'USD',
          created_at: '2026-12-21T01:00:00.000Z',
          member_ids: ['m-1'],
        },
      ],
    });

    await waitFor(() => {
      expect(screen.getByText('Tahoe')).toBeTruthy();
    });
    openExpensesTab();

    expect(screen.getByText('Hotel')).toBeTruthy();
    expect(screen.getByText('Dinner')).toBeTruthy();
    expect(screen.getByText('Expenses · 2')).toBeTruthy();

    fireEvent.press(screen.getByLabelText('Filter expenses by category'));
    fireEvent.press(screen.getByLabelText('Food'));

    expect(screen.getByText('Dinner')).toBeTruthy();
    expect(screen.queryByText('Hotel')).toBeNull();
  });
});
