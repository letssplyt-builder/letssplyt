import { beforeEach, describe, expect, it, jest } from '@jest/globals';

jest.mock('../../../modules/messages/send.service', () => ({
  sendEventMessages: jest.fn(),
}));

jest.mock('../../../infrastructure/notification/opt-out', () => ({
  isPhoneOptedOut: jest.fn(),
}));

jest.mock('../../../infrastructure/notification/outbound-messaging.service', () => ({
  sendOutboundMessage: jest.fn(),
}));

jest.mock('../../../modules/messages/participant-phone', () => ({
  resolveParticipantPhoneContext: jest.fn(),
}));

jest.mock('../../../modules/profile/profile.service', () => ({
  getHandles: jest.fn(),
}));

jest.mock('../../../modules/messages/messages-push', () => ({
  notifyGroupMemberShareReady: jest.fn(),
}));

import { mockSupabase } from '../../mocks/supabase.mock';
import { AppError } from '../../../infrastructure/errors';
import { isPhoneOptedOut } from '../../../infrastructure/notification/opt-out';
import { sendOutboundMessage } from '../../../infrastructure/notification/outbound-messaging.service';
import { resolveParticipantPhoneContext } from '../../../modules/messages/participant-phone';
import { getHandles } from '../../../modules/profile/profile.service';
import { sendEventMessages } from '../../../modules/messages/send.service';
import {
  buildGroupMessagePreviews,
  sendGroupMessages,
} from '../../../modules/groups/group-send.service';
import {
  eventSplitIsComplete,
  listIncompleteGroupEvents,
} from '../../../modules/groups/group-split-complete';

const USER_ID = 'payer-user-1';
const MEMBER_USER = 'member-user-2';
const GROUP_ID = 'group-11111111-1111-1111-1111-111111111111';
const EVENT_ID = 'event-11111111-1111-1111-1111-111111111111';
const ORG_MEMBER = 'member-org';
const SAM_MEMBER = 'member-sam';
const ZERO_MEMBER = 'member-zero';
const NAME_ONLY = 'member-name';

const OPEN_GROUP = {
  id: GROUP_ID,
  payer_id: USER_ID,
  title: 'Tahoe',
  currency: 'USD',
  status: 'open',
  messages_sent_at: null,
  fully_settled_at: null,
  deleted_at: null,
  created_at: '2026-01-01T00:00:00.000Z',
  updated_at: '2026-01-01T00:00:00.000Z',
};

describe('group split completeness', () => {
  it('lists events with missing shares or a broken invariant', () => {
    const incomplete = listIncompleteGroupEvents([
      {
        id: 'a',
        title: 'Hotel',
        total_amount: null,
        currency: 'USD',
        amounts: [null],
      },
      {
        id: 'b',
        title: 'Dinner',
        total_amount: 100,
        currency: 'USD',
        amounts: [40, 40],
      },
      {
        id: 'c',
        title: 'Taxi',
        total_amount: 30,
        currency: 'USD',
        amounts: [15, 15],
      },
    ]);

    expect(incomplete).toEqual([
      { id: 'a', title: 'Hotel' },
      { id: 'b', title: 'Dinner' },
    ]);
  });

  it('accepts the calculator ±1 minor-unit invariant', () => {
    expect(eventSplitIsComplete(10, [5, 5], 'USD')).toBe(true);
    expect(eventSplitIsComplete(10, [5.01, 5], 'USD')).toBe(true);
    expect(eventSplitIsComplete(10, [5.02, 5], 'USD')).toBe(false);
  });
});

describe('sendGroupMessages', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockSupabase.__resetMock();
    process.env.APP_DOMAIN = 'letssplyt.app';
    jest.mocked(getHandles).mockResolvedValue([
      { id: 'handle-1', provider: 'venmo', handle_value: '@host', display_order: 0 },
    ]);
    jest.mocked(isPhoneOptedOut).mockResolvedValue(false);
    jest.mocked(sendOutboundMessage).mockResolvedValue({
      messageId: 'SMgroup123',
      channel: 'sms',
    });
    jest.mocked(resolveParticipantPhoneContext).mockImplementation(async (participant) => {
      if (participant.join_method === 'manual_name_only') {
        return { phoneE164: null, resolvedCountry: undefined, channel: 'sms' };
      }
      return { phoneE164: '+15005550001', resolvedCountry: 'US', channel: 'sms' };
    });
  });

  it('returns INCOMPLETE_GROUP_EVENTS listing unfinished expenses', async () => {
    mockSupabase.__pushMockResultForTable('groups', { data: OPEN_GROUP, error: null });
    mockSupabase.__pushMockResultForTable('events', {
      data: [
        { id: EVENT_ID, title: 'Hotel', total_amount: null, currency: 'USD' },
      ],
      error: null,
    });
    mockSupabase.__pushMockResultForTable('participants', {
      data: [{ event_id: EVENT_ID, amount_owed: null }],
      error: null,
    });

    try {
      await sendGroupMessages(USER_ID, GROUP_ID);
      throw new Error('expected throw');
    } catch (err) {
      expect(err).toBeInstanceOf(AppError);
      expect((err as AppError).code).toBe('INCOMPLETE_GROUP_EVENTS');
      expect((err as AppError).details).toEqual({
        events: [{ id: EVENT_ID, title: 'Hotel' }],
      });
    }
    expect(sendEventMessages).not.toHaveBeenCalled();
    expect(sendOutboundMessage).not.toHaveBeenCalled();
  });

  it('returns 400 when the group has zero events', async () => {
    mockSupabase.__pushMockResultForTable('groups', { data: OPEN_GROUP, error: null });
    mockSupabase.__pushMockResultForTable('events', { data: [], error: null });

    await expect(sendGroupMessages(USER_ID, GROUP_ID)).rejects.toMatchObject({
      code: 'NO_GROUP_EVENTS',
      statusCode: 400,
    });
    expect(sendEventMessages).not.toHaveBeenCalled();
  });

  it('skips $0 and no-phone members, sends SMS to owed phone members, and deactivates join', async () => {
    mockSupabase.__pushMockResultForTable('groups', { data: OPEN_GROUP, error: null });
    mockSupabase.__pushMockResultForTable('events', {
      data: [{ id: EVENT_ID, title: 'Hotel', total_amount: 100, currency: 'USD' }],
      error: null,
    });
    mockSupabase.__pushMockResultForTable('participants', {
      data: [
        { event_id: EVENT_ID, amount_owed: 50 },
        { event_id: EVENT_ID, amount_owed: 50 },
      ],
      error: null,
    });
    mockSupabase.__pushMockResultForTable('group_members', {
      data: [
        {
          id: ORG_MEMBER,
          user_id: USER_ID,
          guest_pii_token: null,
          display_name: 'Alex',
          join_method: 'qr_app',
          country_code: 'US',
          amount_owed: 0,
          breakdown_token: null,
        },
        {
          id: ZERO_MEMBER,
          user_id: null,
          guest_pii_token: 'pii-zero',
          display_name: 'Zero',
          join_method: 'manual_phone',
          country_code: 'US',
          amount_owed: 0,
          breakdown_token: null,
        },
        {
          id: NAME_ONLY,
          user_id: null,
          guest_pii_token: null,
          display_name: 'Jordan',
          join_method: 'manual_name_only',
          country_code: null,
          amount_owed: 20,
          breakdown_token: null,
        },
        {
          id: SAM_MEMBER,
          user_id: MEMBER_USER,
          guest_pii_token: null,
          display_name: 'Sam',
          join_method: 'qr_app',
          country_code: 'US',
          amount_owed: 80,
          breakdown_token: null,
        },
      ],
      error: null,
    });
    mockSupabase.__pushMockResultForTable('users', {
      data: { display_name: 'Alex Host' },
      error: null,
    });
    mockSupabase.__pushMockResultForTable('group_members', {
      data: { breakdown_token: null },
      error: null,
    });
    mockSupabase.__pushMockResultForTable('group_members', {
      data: { breakdown_token: 'grouptok12ab' },
      error: null,
    });
    mockSupabase.__pushMockResultForTable('group_members', { data: null, error: null });
    mockSupabase.__pushMockResultForTable('notification_log', { data: null, error: null });
    mockSupabase.__pushMockResultForTable('groups', {
      data: [{ id: GROUP_ID }],
      error: null,
    });
    mockSupabase.__pushMockResultForTable('group_join_tokens', { data: null, error: null });

    const result = await sendGroupMessages(USER_ID, GROUP_ID);

    expect(sendEventMessages).not.toHaveBeenCalled();
    expect(sendOutboundMessage).toHaveBeenCalledTimes(1);
    expect(jest.mocked(sendOutboundMessage).mock.calls[0]?.[2]).toContain(
      'Pay: https://letssplyt.app/s/g/',
    );
    expect(result.group_status).toBe('sent');
    expect(result.results).toEqual(
      expect.arrayContaining([
        { member_id: ZERO_MEMBER, status: 'skipped_zero_share' },
        { member_id: NAME_ONLY, status: 'skipped_no_phone' },
        expect.objectContaining({ member_id: SAM_MEMBER, status: 'sent' }),
      ]),
    );

    const joinDeactivate = mockSupabase.from.mock.results
      .map((entry) => (entry.type === 'return' ? entry.value : null))
      .find(
        (chain) =>
          chain &&
          typeof chain.update === 'function' &&
          chain.update.mock.calls.some(
            (call: unknown[]) =>
              (call[0] as { is_active?: boolean } | undefined)?.is_active === false,
          ),
      );
    expect(joinDeactivate).toBeTruthy();
  });
});

describe('buildGroupMessagePreviews', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockSupabase.__resetMock();
    process.env.APP_DOMAIN = 'letssplyt.app';
    jest.mocked(getHandles).mockResolvedValue([
      { id: 'handle-1', provider: 'venmo', handle_value: '@host', display_order: 0 },
    ]);
    jest.mocked(isPhoneOptedOut).mockResolvedValue(false);
    jest.mocked(resolveParticipantPhoneContext).mockImplementation(async (participant) => {
      if (participant.join_method === 'manual_name_only') {
        return { phoneE164: null, resolvedCountry: undefined, channel: 'sms' };
      }
      return { phoneE164: '+15005550001', resolvedCountry: 'US', channel: 'sms' };
    });
  });

  it('lists SMS recipients and skips $0 / no-phone without sending', async () => {
    mockSupabase.__pushMockResultForTable('groups', { data: OPEN_GROUP, error: null });
    mockSupabase.__pushMockResultForTable('events', {
      data: [{ id: EVENT_ID, title: 'Hotel', total_amount: 100, currency: 'USD' }],
      error: null,
    });
    mockSupabase.__pushMockResultForTable('participants', {
      data: [
        { event_id: EVENT_ID, amount_owed: 50 },
        { event_id: EVENT_ID, amount_owed: 50 },
      ],
      error: null,
    });
    mockSupabase.__pushMockResultForTable('group_members', {
      data: [
        {
          id: ORG_MEMBER,
          user_id: USER_ID,
          guest_pii_token: null,
          display_name: 'Alex',
          join_method: 'qr_app',
          country_code: 'US',
          amount_owed: 0,
          breakdown_token: null,
        },
        {
          id: ZERO_MEMBER,
          user_id: null,
          guest_pii_token: 'pii-zero',
          display_name: 'Zero',
          join_method: 'manual_phone',
          country_code: 'US',
          amount_owed: 0,
          breakdown_token: null,
        },
        {
          id: NAME_ONLY,
          user_id: null,
          guest_pii_token: null,
          display_name: 'Jordan',
          join_method: 'manual_name_only',
          country_code: null,
          amount_owed: 20,
          breakdown_token: null,
        },
        {
          id: SAM_MEMBER,
          user_id: MEMBER_USER,
          guest_pii_token: null,
          display_name: 'Sam',
          join_method: 'qr_app',
          country_code: 'US',
          amount_owed: 80,
          breakdown_token: 'grouptok12ab',
        },
      ],
      error: null,
    });
    mockSupabase.__pushMockResultForTable('users', {
      data: { display_name: 'Alex Host' },
      error: null,
    });
    mockSupabase.__pushMockResultForTable('group_members', {
      data: { breakdown_token: 'grouptok12ab' },
      error: null,
    });

    const result = await buildGroupMessagePreviews(USER_ID, GROUP_ID);

    expect(sendOutboundMessage).not.toHaveBeenCalled();
    expect(sendEventMessages).not.toHaveBeenCalled();
    expect(result.currency).toBe('USD');
    expect(result.previews).toHaveLength(1);
    expect(result.previews[0]).toMatchObject({
      member_id: SAM_MEMBER,
      display_name: 'Sam',
      amount_owed: 80,
      channel: 'sms',
      breakdown_url: 'https://letssplyt.app/s/g/grouptok12ab',
    });
    expect(result.previews[0]?.message_text).toContain('Pay: https://letssplyt.app/s/g/grouptok12ab');
    expect(result.skipped).toEqual(
      expect.arrayContaining([
        { member_id: ZERO_MEMBER, display_name: 'Zero', reason: 'zero_share' },
        { member_id: NAME_ONLY, display_name: 'Jordan', reason: 'no_phone' },
      ]),
    );
    expect(result.skipped.some((row) => row.member_id === ORG_MEMBER)).toBe(false);
  });

  it('returns INCOMPLETE_GROUP_EVENTS without assembling messages', async () => {
    mockSupabase.__pushMockResultForTable('groups', { data: OPEN_GROUP, error: null });
    mockSupabase.__pushMockResultForTable('events', {
      data: [{ id: EVENT_ID, title: 'Hotel', total_amount: null, currency: 'USD' }],
      error: null,
    });
    mockSupabase.__pushMockResultForTable('participants', {
      data: [{ event_id: EVENT_ID, amount_owed: null }],
      error: null,
    });

    await expect(buildGroupMessagePreviews(USER_ID, GROUP_ID)).rejects.toMatchObject({
      code: 'INCOMPLETE_GROUP_EVENTS',
    });
    expect(sendOutboundMessage).not.toHaveBeenCalled();
  });
});
