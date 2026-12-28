import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import request from 'supertest';
import app from '../../../app';
import { mockSupabase } from '../../mocks/supabase.mock';

jest.mock('../../../modules/messages/send.service', () => ({
  sendEventMessages: jest.fn(),
}));

jest.mock('../../../infrastructure/notification/opt-out', () => ({
  isPhoneOptedOut: jest.fn(() => Promise.resolve(false)),
}));

jest.mock('../../../infrastructure/notification/outbound-messaging.service', () => ({
  sendOutboundMessage: jest.fn(() =>
    Promise.resolve({ messageId: 'SMgroup', channel: 'sms' }),
  ),
}));

jest.mock('../../../modules/messages/participant-phone', () => ({
  resolveParticipantPhoneContext: jest.fn(() =>
    Promise.resolve({
      phoneE164: '+15005550001',
      resolvedCountry: 'US',
      channel: 'sms',
    }),
  ),
}));

jest.mock('../../../modules/profile/profile.service', () => ({
  getHandles: jest.fn(() =>
    Promise.resolve([
      { id: 'h1', provider: 'venmo', handle_value: '@host', display_order: 0 },
    ]),
  ),
}));

import { sendEventMessages } from '../../../modules/messages/send.service';
import { sendOutboundMessage } from '../../../infrastructure/notification/outbound-messaging.service';

const USER_A = 'group-owner-a';
const USER_B = 'group-member-b';
const GROUP_ID = '22222222-2222-2222-2222-222222222222';
const EVENT_ID = '33333333-3333-3333-3333-333333333333';
const ORG_MEMBER = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
const SAM_MEMBER = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb';
const AUTH_A = { Authorization: 'Bearer mock-token-a' };
const AUTH_B = { Authorization: 'Bearer mock-token-b' };

const GROUP_ROW = {
  id: GROUP_ID,
  payer_id: USER_A,
  title: 'Tahoe',
  currency: 'USD',
  status: 'open',
  messages_sent_at: null,
  fully_settled_at: null,
  deleted_at: null,
  created_at: '2026-01-01T00:00:00.000Z',
  updated_at: '2026-01-01T00:00:00.000Z',
};

function mockAuth(userId: string): void {
  mockSupabase.auth.getUser.mockResolvedValueOnce({
    data: { user: { id: userId, email: `${userId}@letssplyt.internal` } },
    error: null,
  });
}

describe('POST /groups/:id/send', () => {
  beforeEach(() => {
    mockSupabase.__resetMock();
    jest.clearAllMocks();
    process.env.APP_DOMAIN = 'letssplyt.app';
  });

  it('returns 403 for a non-owner member', async () => {
    mockAuth(USER_B);
    mockSupabase.__setMockResultForTable('groups', { data: GROUP_ROW, error: null });

    const response = await request(app)
      .post(`/api/v1/groups/${GROUP_ID}/send`)
      .set(AUTH_B);

    expect(response.status).toBe(403);
    expect(sendEventMessages).not.toHaveBeenCalled();
  });

  it('sends SMS and marks the group sent on the happy path', async () => {
    mockAuth(USER_A);
    mockSupabase.__pushMockResultForTable('groups', { data: GROUP_ROW, error: null });
    mockSupabase.__pushMockResultForTable('groups', { data: GROUP_ROW, error: null });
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
          user_id: USER_A,
          guest_pii_token: null,
          display_name: 'Alex',
          join_method: 'qr_app',
          country_code: 'US',
          amount_owed: 0,
          breakdown_token: null,
        },
        {
          id: SAM_MEMBER,
          user_id: USER_B,
          guest_pii_token: null,
          display_name: 'Sam',
          join_method: 'qr_app',
          country_code: 'US',
          amount_owed: 50,
          breakdown_token: 'tokengroup12',
        },
      ],
      error: null,
    });
    mockSupabase.__pushMockResultForTable('users', {
      data: { display_name: 'Alex' },
      error: null,
    });
    mockSupabase.__pushMockResultForTable('group_members', {
      data: { breakdown_token: 'tokengroup12' },
      error: null,
    });
    mockSupabase.__pushMockResultForTable('group_members', { data: null, error: null });
    mockSupabase.__pushMockResultForTable('notification_log', { data: null, error: null });
    mockSupabase.__pushMockResultForTable('groups', {
      data: [{ id: GROUP_ID }],
      error: null,
    });
    mockSupabase.__pushMockResultForTable('group_join_tokens', { data: null, error: null });

    const response = await request(app)
      .post(`/api/v1/groups/${GROUP_ID}/send`)
      .set(AUTH_A);

    expect(response.status).toBe(200);
    expect(response.body.group_status).toBe('sent');
    expect(response.body.sent_count).toBe(1);
    expect(sendOutboundMessage).toHaveBeenCalled();
    expect(sendEventMessages).not.toHaveBeenCalled();
  });
});

describe('GET /groups/:id/messages/preview', () => {
  beforeEach(() => {
    mockSupabase.__resetMock();
    jest.clearAllMocks();
    process.env.APP_DOMAIN = 'letssplyt.app';
  });

  it('returns 403 for a non-owner member', async () => {
    mockAuth(USER_B);
    mockSupabase.__setMockResultForTable('groups', { data: GROUP_ROW, error: null });

    const response = await request(app)
      .get(`/api/v1/groups/${GROUP_ID}/messages/preview`)
      .set(AUTH_B);

    expect(response.status).toBe(403);
    expect(sendOutboundMessage).not.toHaveBeenCalled();
  });

  it('returns assembled SMS without sending', async () => {
    mockAuth(USER_A);
    mockSupabase.__pushMockResultForTable('groups', { data: GROUP_ROW, error: null });
    mockSupabase.__pushMockResultForTable('groups', { data: GROUP_ROW, error: null });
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
          user_id: USER_A,
          guest_pii_token: null,
          display_name: 'Alex',
          join_method: 'qr_app',
          country_code: 'US',
          amount_owed: 0,
          breakdown_token: null,
        },
        {
          id: SAM_MEMBER,
          user_id: USER_B,
          guest_pii_token: null,
          display_name: 'Sam',
          join_method: 'qr_app',
          country_code: 'US',
          amount_owed: 50,
          breakdown_token: 'tokengroup12',
        },
      ],
      error: null,
    });
    mockSupabase.__pushMockResultForTable('users', {
      data: { display_name: 'Alex' },
      error: null,
    });
    mockSupabase.__pushMockResultForTable('group_members', {
      data: { breakdown_token: 'tokengroup12' },
      error: null,
    });

    const response = await request(app)
      .get(`/api/v1/groups/${GROUP_ID}/messages/preview`)
      .set(AUTH_A);

    expect(response.status).toBe(200);
    expect(response.body.previews).toHaveLength(1);
    expect(response.body.previews[0].display_name).toBe('Sam');
    expect(response.body.previews[0].message_text).toContain(
      'Pay: https://letssplyt.app/s/g/tokengroup12',
    );
    expect(sendOutboundMessage).not.toHaveBeenCalled();
    expect(sendEventMessages).not.toHaveBeenCalled();
  });
});
