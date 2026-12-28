import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import type { GroupMessagePreviewResponse } from '@letssplyt/shared/group.types';
import { GroupMessagePreviewScreen } from '../../../screens/groups/GroupMessagePreviewScreen';
import * as groupService from '../../../services/group.service';
import { useProfileStore } from '../../../store/profileStore';

const mockGoBack = jest.fn();
const mockNavigate = jest.fn();

jest.mock('../../../services/group.service');

const PREVIEW: GroupMessagePreviewResponse = {
  currency: 'USD',
  previews: [
    {
      member_id: 'm-sam',
      display_name: 'Sam',
      amount_owed: 80,
      message_text: 'Hi Sam — your share of Tahoe is $80.00.\nPay: https://letssplyt.app/s/g/tokengroup12',
      channel: 'sms',
      breakdown_url: 'https://letssplyt.app/s/g/tokengroup12',
    },
  ],
  skipped: [
    { member_id: 'm-zero', display_name: 'Zero', reason: 'zero_share' },
    { member_id: 'm-jordan', display_name: 'Jordan', reason: 'no_phone' },
  ],
};

describe('GroupMessagePreviewScreen', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.spyOn(useProfileStore.getState(), 'loadProfile').mockResolvedValue();
    useProfileStore.setState({
      handles: [{ id: 'h1', provider: 'venmo', handle_value: '@host', display_order: 0 }],
      isLoading: false,
    });
    jest.mocked(groupService.fetchGroupMessagePreviews).mockResolvedValue(PREVIEW);
    jest.mocked(groupService.sendGroupMessages).mockResolvedValue({
      sent_count: 1,
      skipped_count: 2,
      failed_count: 0,
      results: [{ member_id: 'm-sam', status: 'sent' }],
      group_status: 'sent',
    });
  });

  it('shows who will be texted and the assembled message', async () => {
    render(
      <GroupMessagePreviewScreen
        navigation={{ goBack: mockGoBack, navigate: mockNavigate } as never}
        route={{
          key: 'GroupMessagePreview-1',
          name: 'GroupMessagePreview',
          params: { groupId: 'group-1' },
        }}
      />,
    );

    await waitFor(() => {
      expect(screen.getByLabelText('Preview message for Sam')).toBeTruthy();
    });
    expect(screen.getByText(/Hi Sam/)).toBeTruthy();
    expect(screen.getByText('Won\'t be texted')).toBeTruthy();
    expect(screen.getByText('Zero')).toBeTruthy();
    expect(screen.getByText('$0 share')).toBeTruthy();
    expect(screen.getByText('Jordan')).toBeTruthy();
    expect(screen.getByText('No phone')).toBeTruthy();
    expect(groupService.sendGroupMessages).not.toHaveBeenCalled();
  });

  it('sends after confirm and returns to group details', async () => {
    render(
      <GroupMessagePreviewScreen
        navigation={{ goBack: mockGoBack, navigate: mockNavigate } as never}
        route={{
          key: 'GroupMessagePreview-1',
          name: 'GroupMessagePreview',
          params: { groupId: 'group-1' },
        }}
      />,
    );

    await waitFor(() => {
      expect(screen.getByLabelText('Send to all')).toBeTruthy();
    });
    fireEvent.press(screen.getByLabelText('Send to all'));

    await waitFor(() => {
      expect(groupService.sendGroupMessages).toHaveBeenCalledWith('group-1');
    });
    expect(mockGoBack).toHaveBeenCalled();
  });

  it('shows Send anyway when nobody is SMS-eligible', async () => {
    jest.mocked(groupService.fetchGroupMessagePreviews).mockResolvedValue({
      currency: 'USD',
      previews: [],
      skipped: [{ member_id: 'm-zero', display_name: 'Zero', reason: 'zero_share' }],
    });

    render(
      <GroupMessagePreviewScreen
        navigation={{ goBack: mockGoBack, navigate: mockNavigate } as never}
        route={{
          key: 'GroupMessagePreview-1',
          name: 'GroupMessagePreview',
          params: { groupId: 'group-1' },
        }}
      />,
    );

    await waitFor(() => {
      expect(screen.getByLabelText('Send anyway')).toBeTruthy();
    });
    expect(screen.getByText(/No one will get a text/)).toBeTruthy();
  });
});
