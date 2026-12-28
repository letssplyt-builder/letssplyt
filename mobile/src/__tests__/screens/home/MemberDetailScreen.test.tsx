import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { MemberDetailScreen } from '../../../screens/home/MemberDetailScreen';
import { useSettlementStore } from '../../../store/settlementStore';

const mockTabNavigate = jest.fn();

function createHomeNavigationMock() {
  return {
    navigate: jest.fn(),
    goBack: jest.fn(),
    getState: () => ({
      routeNames: ['Home', 'MemberDetail'],
      index: 1,
      routes: [],
      key: 'home-stack',
    }),
    getParent: () => ({
      getState: () => ({
        routeNames: ['HomeTab', 'EventsTab', 'GroupsTab'],
        index: 0,
        routes: [],
        key: 'main-tabs',
      }),
      navigate: mockTabNavigate,
    }),
  };
}

describe('MemberDetailScreen', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    useSettlementStore.setState({
      memberDetail: {
        counterparty: {
          user_id: 'member-1',
          display_name: 'Jordan',
          avatar_colour: '#4F46E5',
        },
        net_amount: 25,
        outstanding: [
          {
            kind: 'event',
            event_id: 'event-1',
            event_title: 'Friday Dinner',
            participant_id: 'part-1',
            amount: 25,
            direction: 'owed_to_me',
            payment_status: 'pending',
            can_nudge: true,
          },
        ],
        history: [],
      },
      isLoadingDetail: false,
      loadMemberDetail: jest.fn(async () => {}),
      clearDetail: jest.fn(),
    } as never);
  });

  it('opens event on the Events stack (single EventDetail instance)', async () => {
    render(
      <MemberDetailScreen
        navigation={createHomeNavigationMock() as never}
        route={{ key: 'MemberDetail-1', name: 'MemberDetail', params: { userId: 'member-1' } }}
      />,
    );

    await waitFor(() => expect(screen.getByText('Friday Dinner')).toBeTruthy());
    fireEvent.press(screen.getByText('Friday Dinner'));

    expect(mockTabNavigate).toHaveBeenCalledWith('EventsTab', {
      screen: 'EventDetail',
      params: { eventId: 'event-1' },
    });
  });

  it('opens a group row on the Groups stack', async () => {
    useSettlementStore.setState({
      memberDetail: {
        counterparty: {
          user_id: 'member-1',
          display_name: 'Jordan',
          avatar_colour: '#4F46E5',
        },
        net_amount: 80,
        outstanding: [
          {
            kind: 'group',
            event_id: null,
            group_id: 'group-1',
            event_title: 'Tahoe',
            event_date: '2026-12-21T00:00:00.000Z',
            participant_id: 'gm-1',
            amount: 80,
            direction: 'owed_to_me',
            payment_status: 'pending',
            can_nudge: false,
          },
        ],
        history: [],
      },
      isLoadingDetail: false,
      loadMemberDetail: jest.fn(async () => {}),
      clearDetail: jest.fn(),
    } as never);

    render(
      <MemberDetailScreen
        navigation={createHomeNavigationMock() as never}
        route={{ key: 'MemberDetail-1', name: 'MemberDetail', params: { userId: 'member-1' } }}
      />,
    );

    await waitFor(() => expect(screen.getByText('Tahoe')).toBeTruthy());
    fireEvent.press(screen.getByLabelText('Tahoe trip'));

    expect(mockTabNavigate).toHaveBeenCalledWith('GroupsTab', {
      screen: 'GroupDetail',
      params: { groupId: 'group-1', role: 'creator' },
      initial: false,
    });
  });

  it('shows Mark all paid when only a group share is outstanding', async () => {
    useSettlementStore.setState({
      memberDetail: {
        counterparty: {
          user_id: 'member-1',
          display_name: 'Jordan',
          avatar_colour: '#4F46E5',
        },
        net_amount: 80,
        outstanding: [
          {
            kind: 'group',
            event_id: null,
            group_id: 'group-1',
            event_title: 'Tahoe',
            event_date: '2026-12-21T00:00:00.000Z',
            participant_id: 'gm-1',
            amount: 80,
            direction: 'owed_to_me',
            payment_status: 'pending',
            can_nudge: false,
          },
        ],
        history: [],
      },
      isLoadingDetail: false,
      loadMemberDetail: jest.fn(async () => {}),
      clearDetail: jest.fn(),
    } as never);

    render(
      <MemberDetailScreen
        navigation={createHomeNavigationMock() as never}
        route={{ key: 'MemberDetail-1', name: 'MemberDetail', params: { userId: 'member-1' } }}
      />,
    );

    await waitFor(() => expect(screen.getByLabelText('Mark all paid')).toBeTruthy());
  });

  it('shows Nudge when the member can still be reminded', async () => {
    render(
      <MemberDetailScreen
        navigation={createHomeNavigationMock() as never}
        route={{ key: 'MemberDetail-1', name: 'MemberDetail', params: { userId: 'member-1' } }}
      />,
    );

    await waitFor(() => expect(screen.getByLabelText('Nudge')).toBeTruthy());
    expect(screen.getByText('Nudge')).toBeTruthy();
    expect(screen.getByLabelText('Mark all paid')).toBeTruthy();
  });

  it('disables Nudge during the 48-hour cooldown', async () => {
    useSettlementStore.setState({
      memberDetail: {
        counterparty: {
          user_id: 'member-1',
          display_name: 'Jordan',
          avatar_colour: '#4F46E5',
        },
        net_amount: 25,
        outstanding: [
          {
            event_id: 'event-1',
            event_title: 'Friday Dinner',
            participant_id: 'part-1',
            amount: 25,
            direction: 'owed_to_me',
            payment_status: 'pending',
            can_nudge: false,
            last_nudged_at: '2026-08-21T12:00:00.000Z',
          },
        ],
        history: [],
      },
      isLoadingDetail: false,
      loadMemberDetail: jest.fn(async () => {}),
      clearDetail: jest.fn(),
    } as never);

    render(
      <MemberDetailScreen
        navigation={createHomeNavigationMock() as never}
        route={{ key: 'MemberDetail-1', name: 'MemberDetail', params: { userId: 'member-1' } }}
      />,
    );

    await waitFor(() => expect(screen.getByLabelText('Nudge cooldown')).toBeTruthy());
    expect(screen.getByText('Nudged')).toBeTruthy();
    expect(screen.queryByLabelText('Nudge')).toBeNull();
    expect(screen.getByLabelText('Mark all paid')).toBeTruthy();
  });
});
