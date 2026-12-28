import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import request from 'supertest';
import app from '../../../app';
import { mockSupabase } from '../../mocks/supabase.mock';

const USER_A = 'group-owner-a';
const USER_B = 'group-member-b';
const STRANGER = 'group-stranger-c';
const GROUP_ID = 'group-22222222-2222-2222-2222-222222222222';
const MEMBER_ID = 'member-22222222-2222-2222-2222-222222222222';
const EVENT_ID = 'event-22222222-2222-2222-2222-222222222222';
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

describe('Groups API integration', () => {
  beforeEach(() => {
    mockSupabase.__resetMock();
    jest.restoreAllMocks();
    process.env.APP_DOMAIN = 'http://localhost:3000';
  });

  it('POST /groups returns 201 with join_url containing /join/g/', async () => {
    mockAuth(USER_A);
    mockSupabase.__pushMockResultForTable('groups', {
      data: { id: GROUP_ID, title: 'Tahoe', status: 'open', currency: 'USD' },
      error: null,
    });
    mockSupabase.__pushMockResultForTable('users', {
      data: { id: USER_A, display_name: 'Alex' },
      error: null,
    });
    mockSupabase.__pushMockResultForTable('group_members', { data: null, error: null });
    mockSupabase.__pushMockResultForTable('group_join_tokens', { data: null, error: null });

    const response = await request(app)
      .post('/api/v1/groups')
      .set(AUTH_A)
      .send({ title: 'Tahoe' });

    expect(response.status).toBe(201);
    expect(response.body.join_url).toMatch(/\/join\/g\//);
    expect(response.body.id).toBe(GROUP_ID);
    expect(JSON.stringify(response.body)).not.toMatch(/\+\d{8,}/);
  });

  it('GET /groups/:id returns organiser in roster with display_name only', async () => {
    mockAuth(USER_A);
    mockSupabase.__setMockResultForTable('groups', { data: GROUP_ROW, error: null });
    mockSupabase.__pushMockResultForTable('group_members', {
      data: [
        {
          id: MEMBER_ID,
          user_id: USER_A,
          display_name: 'Alex',
          join_method: 'qr_app',
          payment_status: 'pending',
          amount_owed: null,
        },
      ],
      error: null,
    });
    mockSupabase.__pushMockResultForTable('users', {
      data: [{ id: USER_A, display_name: 'Alex' }],
      error: null,
    });
    mockSupabase.__pushMockResultForTable('events', { data: [], error: null });
    mockSupabase.__pushMockResultForTable('group_join_tokens', {
      data: { token: 'group-join-token', is_active: true },
      error: null,
    });

    const response = await request(app).get(`/api/v1/groups/${GROUP_ID}`).set(AUTH_A);

    expect(response.status).toBe(200);
    expect(response.body.members[0].display_name).toBe('Alex');
    expect(response.body.members[0].is_organiser).toBe(true);
    expect(response.body.members[0]).not.toHaveProperty('phone_hash');
    expect(response.body.members[0]).not.toHaveProperty('phone_e164');
    expect(response.body.join_url).toContain('/join/g/group-join-token');
    expect(JSON.stringify(response.body)).not.toMatch(/\+\d{8,}/);
  });

  it('DELETE /groups/:id returns 204 when messages not sent', async () => {
    mockAuth(USER_A);
    pushGroupRow(GROUP_ROW);
    mockSupabase.__pushMockResultForTable('events', { data: [], error: null });
    mockSupabase.__pushMockResultForTable('group_members', { data: [], error: null });
    mockSupabase.__pushMockResultForTable('groups', { data: { id: GROUP_ID }, error: null });

    const response = await request(app).delete(`/api/v1/groups/${GROUP_ID}`).set(AUTH_A);

    expect(response.status).toBe(204);
  });

  it('DELETE /groups/:id returns 409 after messages sent', async () => {
    mockAuth(USER_A);
    pushGroupRow({
      ...GROUP_ROW,
      status: 'sent',
      messages_sent_at: '2026-01-02T00:00:00.000Z',
    });

    const response = await request(app).delete(`/api/v1/groups/${GROUP_ID}`).set(AUTH_A);

    expect(response.status).toBe(409);
    expect(response.body.error?.code).toBe('GROUP_MESSAGES_ALREADY_SENT');
  });

  it('DELETE member on an in-group event returns 409 MEMBER_ON_EVENTS, then 204 after they are off events', async () => {
    mockAuth(USER_A);
    pushGroupRow(GROUP_ROW);
    mockSupabase.__pushMockResultForTable('group_members', {
      data: { id: MEMBER_ID, user_id: USER_B, guest_pii_token: null },
      error: null,
    });
    mockSupabase.__pushMockResultForTable('events', {
      data: [{ id: EVENT_ID, title: 'Hotel' }],
      error: null,
    });
    mockSupabase.__pushMockResultForTable('participants', {
      data: [{ event_id: EVENT_ID }],
      error: null,
    });

    const blocked = await request(app)
      .delete(`/api/v1/groups/${GROUP_ID}/members/${MEMBER_ID}`)
      .set(AUTH_A);

    expect(blocked.status).toBe(409);
    expect(blocked.body.error.code).toBe('MEMBER_ON_EVENTS');
    expect(blocked.body.error.details.events).toEqual([{ id: EVENT_ID, title: 'Hotel' }]);

    mockAuth(USER_A);
    pushGroupRow(GROUP_ROW);
    mockSupabase.__pushMockResultForTable('group_members', {
      data: { id: MEMBER_ID, user_id: USER_B, guest_pii_token: null },
      error: null,
    });
    mockSupabase.__pushMockResultForTable('events', { data: [], error: null });
    mockSupabase.__pushMockResultForTable('group_members', { data: null, error: null });

    const removed = await request(app)
      .delete(`/api/v1/groups/${GROUP_ID}/members/${MEMBER_ID}`)
      .set(AUTH_A);

    expect(removed.status).toBe(204);
  });

  it('stranger cannot GET or DELETE another user\'s group', async () => {
    mockAuth(STRANGER);
    mockSupabase.__setMockResultForTable('groups', { data: GROUP_ROW, error: null });
    mockSupabase.__setMockResultForTable('group_members', { data: null, error: null });

    const getResponse = await request(app).get(`/api/v1/groups/${GROUP_ID}`).set(AUTH_STRANGER);
    expect(getResponse.status).toBe(403);

    mockAuth(STRANGER);
    mockSupabase.__setMockResultForTable('groups', { data: GROUP_ROW, error: null });

    const deleteResponse = await request(app)
      .delete(`/api/v1/groups/${GROUP_ID}`)
      .set(AUTH_STRANGER);
    expect(deleteResponse.status).toBe(403);
  });

  it('member (non-owner) GET 200, DELETE 403', async () => {
    mockAuth(USER_B);
    mockSupabase.__setMockResultForTable('groups', { data: GROUP_ROW, error: null });
    mockSupabase.__pushMockResultForTable('group_members', {
      data: { id: MEMBER_ID, user_id: USER_B },
      error: null,
    });
    mockSupabase.__pushMockResultForTable('group_members', {
      data: { id: MEMBER_ID, user_id: USER_B },
      error: null,
    });
    mockSupabase.__pushMockResultForTable('group_members', {
      data: [
        {
          id: MEMBER_ID,
          user_id: USER_B,
          display_name: 'Jordan',
          join_method: 'qr_app',
          payment_status: 'pending',
          amount_owed: null,
        },
      ],
      error: null,
    });
    mockSupabase.__pushMockResultForTable('users', {
      data: [{ id: USER_B, display_name: 'Jordan' }],
      error: null,
    });
    mockSupabase.__pushMockResultForTable('events', { data: [], error: null });

    const getResponse = await request(app).get(`/api/v1/groups/${GROUP_ID}`).set(AUTH_B);
    expect(getResponse.status).toBe(200);
    expect(getResponse.body.join_url).toBeNull();
    expect(JSON.stringify(getResponse.body)).not.toMatch(/\+\d{8,}/);

    mockAuth(USER_B);
    mockSupabase.__setMockResultForTable('groups', { data: GROUP_ROW, error: null });

    const deleteResponse = await request(app).delete(`/api/v1/groups/${GROUP_ID}`).set(AUTH_B);
    expect(deleteResponse.status).toBe(403);
  });
});
