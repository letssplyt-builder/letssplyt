import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { GroupAddExpenseScreen } from '../../../screens/groups/GroupAddExpenseScreen';
import * as groupService from '../../../services/group.service';
import { useEventStore } from '../../../store/eventStore';
import { useGroupStore } from '../../../store/groupStore';
import type { GroupDetailResponse } from '@letssplyt/shared/group.types';

jest.mock('../../../services/group.service');

const navigation = { goBack: jest.fn(), navigate: jest.fn(), replace: jest.fn() };

const detail: GroupDetailResponse = {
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
      amount_owed: null,
      is_organiser: false,
    },
  ],
  events: [],
  incomplete_events: [],
  join_url: 'https://letssplyt.com/join/g/token',
};

describe('GroupAddExpenseScreen', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    useGroupStore.setState({
      currentGroup: detail,
      viewerRole: 'creator',
      activeExpenseGroupId: null,
    });
    jest.mocked(groupService.createGroupEvent).mockResolvedValue({
      id: 'event-hotel',
      title: 'Hotel',
      status: 'open',
      group_id: 'group-1',
      category: 'accommodation',
      currency: 'USD',
    });
    useEventStore.setState({
      loadEventDetail: jest.fn(async () => undefined),
    });
  });

  it('keeps the organiser selected and creates a subset expense', async () => {
    render(
      <GroupAddExpenseScreen
        navigation={navigation as never}
        route={{
          key: 'GroupAddExpense-1',
          name: 'GroupAddExpense',
          params: { groupId: 'group-1' },
        }}
      />,
    );

    fireEvent.changeText(screen.getByLabelText('Expense title'), 'Hotel');
    fireEvent.press(screen.getByLabelText('Expense category'));
    fireEvent.press(screen.getByLabelText('Accommodation'));
    fireEvent.press(screen.getByLabelText('Sam'));
    fireEvent.press(screen.getByLabelText('Scan receipt for itemised split'));

    await waitFor(() => {
      expect(groupService.createGroupEvent).toHaveBeenCalledWith('group-1', {
        title: 'Hotel',
        category: 'accommodation',
        member_ids: expect.arrayContaining(['m-1', 'm-2']),
      });
    });
    expect(useGroupStore.getState().activeExpenseGroupId).toBe('group-1');
    expect(navigation.replace).toHaveBeenCalledWith('GroupExpenseDetail', {
      eventId: 'event-hotel',
      groupId: 'group-1',
      start: 'scan',
    });
  });

  it('navigates to SplitEntry in manual mode from Enter total', async () => {
    render(
      <GroupAddExpenseScreen
        navigation={navigation as never}
        route={{
          key: 'GroupAddExpense-1',
          name: 'GroupAddExpense',
          params: { groupId: 'group-1' },
        }}
      />,
    );

    fireEvent.changeText(screen.getByLabelText('Expense title'), 'Taxi');
    fireEvent.press(screen.getByLabelText('Enter total for custom split'));

    await waitFor(() => {
      expect(groupService.createGroupEvent).toHaveBeenCalledWith('group-1', {
        title: 'Taxi',
        category: null,
        member_ids: expect.arrayContaining(['m-1']),
      });
    });
    expect(navigation.replace).toHaveBeenCalledWith('GroupExpenseDetail', {
      eventId: 'event-hotel',
      groupId: 'group-1',
      start: 'enter',
    });
  });

  it('does not offer Send to all', () => {
    render(
      <GroupAddExpenseScreen
        navigation={navigation as never}
        route={{
          key: 'GroupAddExpense-1',
          name: 'GroupAddExpense',
          params: { groupId: 'group-1' },
        }}
      />,
    );

    expect(screen.queryByText(/Send to all/i)).toBeNull();
    expect(screen.queryByLabelText(/Preview messages/i)).toBeNull();
  });
});
