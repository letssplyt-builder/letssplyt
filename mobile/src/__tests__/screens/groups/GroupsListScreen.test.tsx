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
      ],
      next_cursor: null,
      has_more: false,
    });
  });

  it('lists created trips from GET /groups', async () => {
    render(<GroupsListScreen navigation={navigation} route={{ key: 'g', name: 'Groups', params: undefined }} />);

    await waitFor(() => {
      expect(screen.getByText('Tahoe')).toBeTruthy();
    });
    expect(groupService.fetchGroups).toHaveBeenCalled();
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
