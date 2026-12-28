import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import { Alert } from 'react-native';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { GroupExpenseDetailScreen } from '../../../screens/groups/GroupExpenseDetailScreen';
import * as eventService from '../../../services/event.service';
import * as groupService from '../../../services/group.service';
import { useAuthStore } from '../../../store/authStore';
import { useEventStore } from '../../../store/eventStore';
import { useGroupStore } from '../../../store/groupStore';
import type { EventDetailResponse } from '@letssplyt/shared/event.types';
import type { GroupDetailResponse } from '@letssplyt/shared/group.types';

jest.mock('../../../services/event.service');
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

const navigation = { goBack: jest.fn(), navigate: jest.fn(), setParams: jest.fn() };

const groupDetail: GroupDetailResponse = {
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
  events: [
    {
      id: 'event-hotel',
      title: 'Hotel',
      category: 'accommodation',
      total_amount: null,
      split_complete: false,
      currency: 'USD',
      created_at: '2026-12-21T00:00:00.000Z',
      member_ids: ['m-1'],
    },
  ],
  incomplete_events: [{ id: 'event-hotel', title: 'Hotel' }],
  join_url: 'https://letssplyt.com/join/g/trip-token',
};

const eventDetail: EventDetailResponse = {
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
  participants: [
    {
      id: 'p-1',
      display_name: 'Alex',
      join_method: 'qr_app',
      payment_status: 'pending',
      amount_owed: null,
      is_organiser: true,
    },
  ],
  join_token: null,
  summary: null,
};

function renderExpense() {
  return render(
    <GroupExpenseDetailScreen
      navigation={navigation as never}
      route={{
        key: 'GroupExpenseDetail-1',
        name: 'GroupExpenseDetail',
        params: { eventId: 'event-hotel', groupId: 'group-1' },
      }}
    />,
  );
}

describe('GroupExpenseDetailScreen', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    useAuthStore.setState({
      user: { id: 'user-1', display_name: 'Alex', avatar_colour: '#6366F1' },
    });
    useEventStore.setState({ currentEvent: null });
    useGroupStore.setState({
      currentGroup: groupDetail,
      viewerRole: 'creator',
      isLoadingDetail: false,
    });
    jest.mocked(eventService.fetchEventById).mockResolvedValue(eventDetail);
    jest.mocked(groupService.fetchGroupById).mockResolvedValue(groupDetail);
  });

  it('shows people and scan/enter on the expense, not a lock or send CTA', async () => {
    renderExpense();

    await waitFor(() => {
      expect(screen.getByText('Hotel')).toBeTruthy();
    });
    expect(screen.getByText('Tahoe')).toBeTruthy();
    expect(screen.getByText('Alex')).toBeTruthy();
    expect(screen.getByText('Accommodation')).toBeTruthy();
    expect(screen.getByLabelText('Scan receipt for itemised split')).toBeTruthy();
    expect(screen.getByLabelText('Enter total for custom split')).toBeTruthy();
    expect(screen.getByLabelText('Edit people on this expense')).toBeTruthy();
    expect(screen.queryByLabelText('Preview and send messages')).toBeNull();
    expect(screen.queryByLabelText(/Lock event/)).toBeNull();
    expect(screen.queryByLabelText(/QR code/)).toBeNull();
  });

  it('opens scan and enter total from the details footer', async () => {
    renderExpense();

    await waitFor(() => {
      expect(screen.getByLabelText('Scan receipt for itemised split')).toBeTruthy();
    });

    fireEvent.press(screen.getByLabelText('Scan receipt for itemised split'));
    expect(navigation.navigate).toHaveBeenCalledWith('ReceiptScan', { eventId: 'event-hotel' });

    fireEvent.press(screen.getByLabelText('Enter total for custom split'));
    expect(navigation.navigate).toHaveBeenCalledWith('SplitEntry', {
      eventId: 'event-hotel',
      mode: 'manual',
    });
  });

  it('opens enter total once after create, then stays on details when you go back', async () => {
    render(
      <GroupExpenseDetailScreen
        navigation={navigation as never}
        route={{
          key: 'GroupExpenseDetail-1',
          name: 'GroupExpenseDetail',
          params: { eventId: 'event-hotel', groupId: 'group-1', start: 'enter' },
        }}
      />,
    );

    await waitFor(() => {
      expect(navigation.navigate).toHaveBeenCalledWith('SplitEntry', {
        eventId: 'event-hotel',
        mode: 'manual',
      });
    });
    expect(navigation.setParams).toHaveBeenCalledWith({ start: undefined });
  });

  it('pre-checks people already on the expense in the roster editor', async () => {
    renderExpense();

    await waitFor(() => {
      expect(screen.getByLabelText('Edit people on this expense')).toBeTruthy();
    });

    fireEvent.press(screen.getByLabelText('Edit people on this expense'));

    expect(
      screen.getByLabelText('Alex, organiser, always included').props.accessibilityState,
    ).toEqual(expect.objectContaining({ checked: true, disabled: true }));
    expect(screen.getByLabelText('Sam').props.accessibilityState).toEqual(
      expect.objectContaining({ checked: false }),
    );
  });

  it('shows a themed split prompt after adding a person, not a native alert', async () => {
    const alertSpy = jest.spyOn(Alert, 'alert');
    const withTotal: EventDetailResponse = {
      ...eventDetail,
      event: { ...eventDetail.event, total_amount: 200 },
    };
    jest.mocked(eventService.fetchEventById).mockResolvedValue(withTotal);
    jest.mocked(groupService.fetchGroupById).mockResolvedValue({
      ...groupDetail,
      events: [{ ...groupDetail.events[0], total_amount: 200 }],
    });
    jest.mocked(groupService.syncGroupEventMembers).mockResolvedValue({
      added: [{ id: 'm-2', display_name: 'Sam' }],
      removed: [],
      split_invalidated: false,
    });
    useEventStore.setState({ currentEvent: withTotal });

    renderExpense();

    await waitFor(() => {
      expect(screen.getByLabelText('Edit people on this expense')).toBeTruthy();
    });

    fireEvent.press(screen.getByLabelText('Edit people on this expense'));
    fireEvent.press(screen.getByLabelText('Sam'));
    fireEvent.press(screen.getByLabelText('Save people on this expense'));

    await waitFor(() => {
      expect(screen.getByText('Update the split?')).toBeTruthy();
    });
    expect(screen.getByText(/no share yet/)).toBeTruthy();
    expect(alertSpy).not.toHaveBeenCalled();
    alertSpy.mockRestore();
  });
});
