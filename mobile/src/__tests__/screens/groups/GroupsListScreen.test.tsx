import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { GroupsListScreen } from '../../../screens/groups/GroupsListScreen';
import * as groupService from '../../../services/group.service';
import { useGroupStore } from '../../../store/groupStore';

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

const navigation = { navigate: jest.fn() } as never;

describe('GroupsListScreen', () => {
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
    });
    jest.clearAllMocks();
    jest.mocked(groupService.fetchGroups).mockResolvedValue({
      groups: [
        {
          id: 'group-1',
          title: 'Tahoe',
          status: 'open',
          currency: 'USD',
          created_at: '2026-12-21T00:00:00.000Z',
          role: 'creator',
        },
        {
          id: 'group-2',
          title: 'Austin',
          status: 'sent',
          currency: 'USD',
          created_at: '2026-12-20T00:00:00.000Z',
          role: 'member',
        },
        {
          id: 'group-3',
          title: 'Old Ski',
          status: 'settled',
          currency: 'USD',
          created_at: '2026-11-01T00:00:00.000Z',
          role: 'creator',
        },
      ],
      next_cursor: null,
      has_more: false,
    });
  });

  it('renders You created | You joined | Settled tabs', async () => {
    render(<GroupsListScreen navigation={navigation} route={{ key: 'g', name: 'Groups', params: undefined }} />);

    await waitFor(() => {
      expect(screen.getByText('You created')).toBeTruthy();
      expect(screen.getByText('You joined')).toBeTruthy();
      expect(screen.getByText('Settled')).toBeTruthy();
    });
  });

  it('lists created active trips on You created', async () => {
    render(<GroupsListScreen navigation={navigation} route={{ key: 'g', name: 'Groups', params: undefined }} />);

    await waitFor(() => {
      expect(screen.getByText('Tahoe')).toBeTruthy();
    });
    expect(screen.queryByText('Austin')).toBeNull();
    expect(screen.queryByText('Old Ski')).toBeNull();
    expect(groupService.fetchGroups).toHaveBeenCalled();
  });

  it('lists joined active trips on You joined', async () => {
    render(<GroupsListScreen navigation={navigation} route={{ key: 'g', name: 'Groups', params: undefined }} />);

    await waitFor(() => {
      expect(screen.getByText('Tahoe')).toBeTruthy();
    });
    fireEvent.press(screen.getByText('You joined'));
    expect(screen.getByText('Austin')).toBeTruthy();
    expect(screen.queryByText('Tahoe')).toBeNull();
    expect(screen.queryByText('Old Ski')).toBeNull();
  });

  it('lists settled trips on Settled', async () => {
    render(<GroupsListScreen navigation={navigation} route={{ key: 'g', name: 'Groups', params: undefined }} />);

    await waitFor(() => {
      expect(screen.getByText('Tahoe')).toBeTruthy();
    });
    fireEvent.press(screen.getByText('Settled'));
    expect(screen.getByText('Old Ski')).toBeTruthy();
    expect(screen.getByText('Trips you created · 1')).toBeTruthy();
    expect(screen.queryByText('Tahoe')).toBeNull();
    expect(screen.queryByText('Austin')).toBeNull();
  });

  it('creates a trip and opens GroupDetail', async () => {
    jest.mocked(groupService.createGroup).mockResolvedValue({
      id: 'group-2',
      title: 'Austin',
      status: 'open',
      currency: 'USD',
      join_url: 'https://letssplyt.com/join/g/abc',
    });

    render(<GroupsListScreen navigation={navigation} route={{ key: 'g', name: 'Groups', params: undefined }} />);

    await waitFor(() => {
      expect(screen.getByLabelText('Create a new trip')).toBeTruthy();
    });

    fireEvent.press(screen.getByLabelText('Create a new trip'));
    fireEvent.changeText(screen.getByPlaceholderText('Tahoe'), 'Austin');
    fireEvent.press(screen.getByText('Create trip →'));

    await waitFor(() => {
      expect(groupService.createGroup).toHaveBeenCalledWith('Austin');
      expect(navigation.navigate).toHaveBeenCalledWith('GroupDetail', {
        groupId: 'group-2',
        role: 'creator',
      });
    });
  });
});
