import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import type { GroupMemberDetailResponse } from '@letssplyt/shared/group.types';
import { GroupMemberDetailScreen } from '../../../screens/groups/GroupMemberDetailScreen';
import * as groupService from '../../../services/group.service';
import { useGroupStore } from '../../../store/groupStore';

const mockGoBack = jest.fn();
const mockNavigate = jest.fn();

jest.mock('../../../services/group.service');

jest.mock('@react-navigation/native', () => {
  const React = require('react');
  return {
    useFocusEffect: (callback: () => void) => {
      React.useEffect(() => {
        callback();
      }, [callback]);
    },
  };
});

const DETAIL: GroupMemberDetailResponse = {
  member_id: 'm-2',
  display_name: 'Sam',
  is_organiser: false,
  payment_status: 'pending',
  amount_owed: 80,
  currency: 'USD',
  join_method: 'qr_app',
  breakdown_url: 'https://letssplyt.app/s/g/tokengroup12',
  expenses: [
    {
      event_id: 'event-hotel',
      title: 'Hotel',
      category: 'accommodation',
      amount_owed: 50,
      currency: 'USD',
      split_complete: true,
    },
    {
      event_id: 'event-dinner',
      title: 'Dinner',
      category: 'food',
      amount_owed: 30,
      currency: 'USD',
      split_complete: true,
    },
  ],
};

describe('GroupMemberDetailScreen', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    useGroupStore.setState({ viewerRole: 'creator' });
    jest.mocked(groupService.fetchGroupMemberDetail).mockResolvedValue(DETAIL);
  });

  it('shows expenses and the split link', async () => {
    render(
      <GroupMemberDetailScreen
        navigation={{ goBack: mockGoBack, navigate: mockNavigate } as never}
        route={{
          key: 'GroupMemberDetail-1',
          name: 'GroupMemberDetail',
          params: { groupId: 'group-1', memberId: 'm-2' },
        }}
      />,
    );

    await waitFor(() => {
      expect(screen.getByText('Hotel')).toBeTruthy();
    });
    expect(screen.getByText('Dinner')).toBeTruthy();
    expect(screen.getByText('https://letssplyt.app/s/g/tokengroup12')).toBeTruthy();
    expect(screen.getByLabelText('Open split breakdown for Sam')).toBeTruthy();
  });

  it('opens an expense from the member detail list', async () => {
    render(
      <GroupMemberDetailScreen
        navigation={{ goBack: mockGoBack, navigate: mockNavigate } as never}
        route={{
          key: 'GroupMemberDetail-1',
          name: 'GroupMemberDetail',
          params: { groupId: 'group-1', memberId: 'm-2' },
        }}
      />,
    );

    await waitFor(() => {
      expect(screen.getByLabelText('Hotel, $50.00')).toBeTruthy();
    });
    fireEvent.press(screen.getByLabelText('Hotel, $50.00'));
    expect(mockNavigate).toHaveBeenCalledWith('GroupExpenseDetail', {
      eventId: 'event-hotel',
      groupId: 'group-1',
    });
  });
});
