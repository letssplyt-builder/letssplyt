import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import request from 'supertest';
import app from '../../../app';
import { mockSupabase } from '../../mocks/supabase.mock';

const USER_A = 'group-owner-a';
const USER_B = 'group-member-b';
const STRANGER = 'group-stranger-c';
const GROUP_ID = '22222222-2222-2222-2222-222222222222';
const EVENT_ID = '33333333-3333-3333-3333-333333333333';
const ORG_MEMBER_ID = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
const SAM_MEMBER_ID = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb';
const AUTH_A = { Authorization: 'Bearer mock-token-a' };
const AUTH_B = { Authorization: 'Bearer mock-token-b' };
const AUTH_STRANGER = { Authorization: 'Bearer mock-token-c' };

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

const GROUP_EVENT_ROW = {
  id: EVENT_ID,
  payer_id: USER_A,
  title: 'Hotel',
  event_date: null,
  total_amount: null,
  currency: 'USD',
  status: 'open',
  split_mode: null,
  ai_stage: 'none',
  locale: 'en-US',
  locked_at: null,
  messages_sent_at: null,
  fully_settled_at: null,
  created_at: '2026-01-01T00:00:00.000Z',
  updated_at: '2026-01-01T00:00:00.000Z',
  deleted_at: null,
  tax_amount: null,
  tip_amount: null,
  fees_amount: null,
  discount_amount: null,
  receipt_scan_attempted: false,
  group_id: GROUP_ID,
  category: 'accommodation',
};

function mockAuth(userId: string): void {
  mockSupabase.auth.getUser.mockResolvedValueOnce({
    data: { user: { id: userId, email: `${userId}@letssplyt.internal` } },
    error: null,
  });
}

function pushGroupRow(row: unknown): void {
  const result = { data: row, error: null };
  mockSupabase.__pushMockResultForTable('groups', result);
  mockSupabase.__pushMockResultForTable('groups', result);
}

describe('In-group events API', () => {
  beforeEach(() => {
    mockSupabase.__resetMock();
    jest.restoreAllMocks();
    process.env.APP_DOMAIN = 'http://localhost:3000';
  });

  it('POST /groups/:id/events returns 201 with group_id and no join_url', async () => {
    mockAuth(USER_A);
    pushGroupRow(GROUP_ROW);
    mockSupabase.__pushMockResultForTable('group_members', {
      data: [
        {
          id: ORG_MEMBER_ID,
          user_id: USER_A,
          guest_pii_token: null,
          display_name: 'Alex',
          join_method: 'qr_app',
        },
        {
          id: SAM_MEMBER_ID,
          user_id: USER_B,
          guest_pii_token: null,
          display_name: 'Sam',
          join_method: 'qr_web',
        },
      ],
      error: null,
    });
    mockSupabase.__pushMockResultForTable('events', {
      data: {
        id: EVENT_ID,
        title: 'Hotel',
        status: 'open',
        group_id: GROUP_ID,
        category: 'accommodation',
        currency: 'USD',
      },
      error: null,
    });
    mockSupabase.__pushMockResultForTable('participants', { data: null, error: null });

    const response = await request(app)
      .post(`/api/v1/groups/${GROUP_ID}/events`)
      .set(AUTH_A)
      .send({
        title: 'Hotel',
        category: 'accommodation',
        member_ids: [SAM_MEMBER_ID],
      });

    expect(response.status).toBe(201);
    expect(response.body.group_id).toBe(GROUP_ID);
    expect(response.body.category).toBe('accommodation');
    expect(response.body).not.toHaveProperty('join_url');
  });

  it('POST /groups/:id/events returns 400 for an invalid category slug', async () => {
    mockAuth(USER_A);
    pushGroupRow(GROUP_ROW);

    const response = await request(app)
      .post(`/api/v1/groups/${GROUP_ID}/events`)
      .set(AUTH_A)
      .send({ title: 'Hotel', category: 'spaceship', member_ids: [] });

    expect(response.status).toBe(400);
    expect(response.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('GET /events queries group_id IS NULL', async () => {
    mockAuth(USER_A);
    mockSupabase.__pushMockResultForTable('participants', { data: [], error: null });
    mockSupabase.__pushMockResultForTable('events', { data: [], error: null });

    const response = await request(app).get('/api/v1/events').set(AUTH_A);

    expect(response.status).toBe(200);

    const eventChains = mockSupabase.from.mock.calls
      .map((call, index) =>
        call[0] === 'events'
          ? (mockSupabase.from.mock.results[index]?.value as {
              is: { mock: { calls: unknown[][] } };
            })
          : null,
      )
      .filter(
        (chain): chain is { is: { mock: { calls: unknown[][] } } } => chain != null,
      );

    expect(eventChains.length).toBeGreaterThan(0);
    for (const chain of eventChains) {
      expect(chain.is.mock.calls).toEqual(
        expect.arrayContaining([['group_id', null]]),
      );
    }
  });

  it('POST /events/:id/lock on a group event returns 400 EVENT_BELONGS_TO_GROUP', async () => {
    mockAuth(USER_A);
    mockSupabase.__setMockResultForTable('events', {
      data: GROUP_EVENT_ROW,
      error: null,
    });

    const response = await request(app)
      .post(`/api/v1/events/${EVENT_ID}/lock`)
      .set(AUTH_A);

    expect(response.status).toBe(400);
    expect(response.body.error.code).toBe('EVENT_BELONGS_TO_GROUP');
  });

  it('POST /events/:id/messages/send on a group event returns 400 EVENT_BELONGS_TO_GROUP', async () => {
    mockAuth(USER_A);
    mockSupabase.__setMockResultForTable('events', {
      data: { ...GROUP_EVENT_ROW, ai_stage: 'calculated' },
      error: null,
    });

    const response = await request(app)
      .post(`/api/v1/events/${EVENT_ID}/messages/send`)
      .set(AUTH_A);

    expect(response.status).toBe(400);
    expect(response.body.error.code).toBe('EVENT_BELONGS_TO_GROUP');
  });

  it('GET /events/:id/messages/preview on a group event returns 400 EVENT_BELONGS_TO_GROUP', async () => {
    mockAuth(USER_A);
    mockSupabase.__setMockResultForTable('events', {
      data: { ...GROUP_EVENT_ROW, ai_stage: 'calculated' },
      error: null,
    });

    const response = await request(app)
      .get(`/api/v1/events/${EVENT_ID}/messages/preview`)
      .set(AUTH_A);

    expect(response.status).toBe(400);
    expect(response.body.error.code).toBe('EVENT_BELONGS_TO_GROUP');
  });

  it('POST /events/:id/split/confirm succeeds for an open in-group event', async () => {
    const participantId = 'cccccccc-cccc-cccc-cccc-cccccccccccc';
    const eventWithTotal = { ...GROUP_EVENT_ROW, total_amount: 40 };
    mockAuth(USER_A);
    mockSupabase.__pushMockResultForTable('events', { data: eventWithTotal, error: null });
    mockSupabase.__pushMockResultForTable('events', { data: eventWithTotal, error: null });
    mockSupabase.__pushMockResultForTable('participants', {
      data: [{ id: participantId, display_name: 'Alex' }],
      error: null,
    });
    mockSupabase.__pushMockResultForTable('participants', {
      data: [
        {
          id: participantId,
          amount_owed: null,
          payment_status: 'pending',
          revision_count: 0,
          original_amount_owed: null,
        },
      ],
      error: null,
    });
    mockSupabase.__pushMockResultForTable('participants', { data: null, error: null });
    mockSupabase.__pushMockResultForTable('events', { data: null, error: null });
    mockSupabase.__pushMockResultForTable('groups', { data: GROUP_ROW, error: null });
    mockSupabase.__pushMockResultForTable('events', { data: [{ id: EVENT_ID }], error: null });
    mockSupabase.__pushMockResultForTable('group_members', {
      data: [
        {
          id: ORG_MEMBER_ID,
          user_id: USER_A,
          guest_pii_token: null,
          display_name: 'Alex',
          join_method: 'qr_app',
        },
      ],
      error: null,
    });
    mockSupabase.__pushMockResultForTable('participants', {
      data: [
        {
          event_id: EVENT_ID,
          user_id: USER_A,
          guest_pii_token: null,
          amount_owed: 40,
        },
      ],
      error: null,
    });
    mockSupabase.__pushMockResultForTable('group_members', { data: null, error: null });

    const response = await request(app)
      .post(`/api/v1/events/${EVENT_ID}/split/confirm`)
      .set(AUTH_A)
      .send({ splits: [{ participant_id: participantId, amount_owed: 40 }] });

    expect(response.status).toBe(200);
    expect(response.body.confirmed).toBe(true);
  });

  it('POST /receipts/upload-url succeeds for an open in-group event', async () => {
    mockAuth(USER_A);
    mockSupabase.__setMockResultForTable('events', {
      data: GROUP_EVENT_ROW,
      error: null,
    });

    const response = await request(app)
      .post('/api/v1/receipts/upload-url')
      .set(AUTH_A)
      .send({ event_id: EVENT_ID, content_type: 'image/jpeg' });

    expect(response.status).toBe(200);
    expect(response.body.upload_url).toBeTruthy();
    expect(response.body.storage_path).toMatch(
      new RegExp(`^${EVENT_ID}/[0-9a-f-]+\\.jpg$`),
    );
  });

  it('POST /groups/:id/events returns 403 for a non-owner member', async () => {
    mockAuth(USER_B);
    mockSupabase.__setMockResultForTable('groups', { data: GROUP_ROW, error: null });

    const response = await request(app)
      .post(`/api/v1/groups/${GROUP_ID}/events`)
      .set(AUTH_B)
      .send({ title: 'Hotel', member_ids: [] });

    expect(response.status).toBe(403);
  });

  it('POST /groups/:id/events returns 403 for a stranger', async () => {
    mockAuth(STRANGER);
    mockSupabase.__setMockResultForTable('groups', { data: GROUP_ROW, error: null });

    const response = await request(app)
      .post(`/api/v1/groups/${GROUP_ID}/events`)
      .set(AUTH_STRANGER)
      .send({ title: 'Hotel', member_ids: [] });

    expect(response.status).toBe(403);
  });

  it('POST /groups/:id/events/:eventId/members adds a trip member onto the expense', async () => {
    mockAuth(USER_A);
    pushGroupRow(GROUP_ROW);
    mockSupabase.__pushMockResultForTable('events', {
      data: { id: EVENT_ID, group_id: GROUP_ID, deleted_at: null },
      error: null,
    });
    mockSupabase.__pushMockResultForTable('group_members', {
      data: [
        {
          id: ORG_MEMBER_ID,
          user_id: USER_A,
          guest_pii_token: null,
          display_name: 'Alex',
          join_method: 'qr_app',
        },
        {
          id: SAM_MEMBER_ID,
          user_id: USER_B,
          guest_pii_token: null,
          display_name: 'Sam',
          join_method: 'qr_web',
        },
      ],
      error: null,
    });
    mockSupabase.__pushMockResultForTable('participants', {
      data: [
        {
          id: 'p-org',
          user_id: USER_A,
          guest_pii_token: null,
          display_name: 'Alex',
          amount_owed: null,
        },
      ],
      error: null,
    });
    mockSupabase.__pushMockResultForTable('participants', { data: null, error: null });

    const response = await request(app)
      .post(`/api/v1/groups/${GROUP_ID}/events/${EVENT_ID}/members`)
      .set(AUTH_A)
      .send({ member_ids: [ORG_MEMBER_ID, SAM_MEMBER_ID] });

    expect(response.status).toBe(200);
    expect(response.body.added).toEqual([{ id: SAM_MEMBER_ID, display_name: 'Sam' }]);
    expect(response.body.removed).toEqual([]);
    expect(response.body.split_invalidated).toBe(false);
  });

  it('GET /groups/:id returns member_ids for people already on each expense', async () => {
    mockAuth(USER_A);
    mockSupabase.__setMockResultForTable('groups', { data: GROUP_ROW, error: null });
    mockSupabase.__pushMockResultForTable('group_members', {
      data: [
        {
          id: ORG_MEMBER_ID,
          user_id: USER_A,
          guest_pii_token: null,
          display_name: 'Alex',
          join_method: 'qr_app',
          payment_status: 'pending',
          amount_owed: null,
        },
        {
          id: SAM_MEMBER_ID,
          user_id: USER_B,
          guest_pii_token: null,
          display_name: 'Sam',
          join_method: 'qr_web',
          payment_status: 'pending',
          amount_owed: null,
        },
        {
          id: 'cccccccc-cccc-cccc-cccc-cccccccccccc',
          user_id: null,
          guest_pii_token: 'pii-riley',
          display_name: 'Riley',
          join_method: 'manual_name_only',
          payment_status: 'pending',
          amount_owed: null,
        },
      ],
      error: null,
    });
    mockSupabase.__pushMockResultForTable('users', {
      data: [
        { id: USER_A, display_name: 'Alex' },
        { id: USER_B, display_name: 'Sam' },
      ],
      error: null,
    });
    mockSupabase.__pushMockResultForTable('events', {
      data: [
        {
          id: EVENT_ID,
          title: 'Hotel',
          category: 'accommodation',
          total_amount: 200,
          currency: 'USD',
          created_at: '2026-01-01T00:00:00.000Z',
        },
      ],
      error: null,
    });
    mockSupabase.__pushMockResultForTable('participants', {
      data: [
        {
          event_id: EVENT_ID,
          amount_owed: 100,
          user_id: USER_A,
          guest_pii_token: null,
          display_name: 'Alex',
        },
        {
          event_id: EVENT_ID,
          amount_owed: 100,
          user_id: USER_B,
          guest_pii_token: null,
          display_name: 'Sam',
        },
      ],
      error: null,
    });
    mockSupabase.__pushMockResultForTable('group_join_tokens', {
      data: { token: 'group-join-token', is_active: true },
      error: null,
    });

    const response = await request(app).get(`/api/v1/groups/${GROUP_ID}`).set(AUTH_A);

    expect(response.status).toBe(200);
    expect(response.body.events[0].member_ids).toEqual([ORG_MEMBER_ID, SAM_MEMBER_ID]);
  });
});
