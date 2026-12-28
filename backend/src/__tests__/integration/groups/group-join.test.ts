import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import request from 'supertest';
import app from '../../../app';
import { hashPhone } from '../../../infrastructure/security';
import { mockSupabase } from '../../mocks/supabase.mock';
import { mockTwilio } from '../../mocks/twilio.mock';
import { classifyGroupJoinPage } from '../../../modules/groups/group-join.service';

const TOKEN = 'group-join-token-valid';
const INACTIVE_TOKEN = 'group-join-token-inactive';
const PHONE_E164 = '+15005550006';
const PHONE_NATIONAL = '5005550006';
const GROUP_ID = 'group-33333333-3333-3333-3333-333333333333';
const PAYER_ID = 'payer-33333333-3333-3333-3333-333333333333';
const MEMBER_ID = 'member-33333333-3333-3333-3333-333333333333';
const AUTH_MEMBER = { Authorization: 'Bearer mock-token-member' };
const TWO_DAYS_AGO = new Date(Date.now() - 48 * 60 * 60 * 1000).toISOString();

function extractCookie(setCookie: string[] | string | undefined, name: string): string {
  const header = Array.isArray(setCookie) ? setCookie.join('; ') : (setCookie ?? '');
  const match = header.match(new RegExp(`${name}=([^;]+)`));
  return match?.[1] ? decodeURIComponent(match[1]) : '';
}

function collectInserts(table: string): unknown[] {
  const inserts: unknown[] = [];
  mockSupabase.from.mock.calls.forEach((call, index) => {
    if (call[0] !== table) return;
    const chain = mockSupabase.from.mock.results[index]?.value as
      | { insert: { mock: { calls: unknown[][] } } }
      | undefined;
    if (!chain) return;
    for (const args of chain.insert.mock.calls) {
      inserts.push(args[0]);
    }
  });
  return inserts;
}

function mockAuth(userId: string): void {
  mockSupabase.auth.getUser.mockResolvedValueOnce({
    data: { user: { id: userId, email: `${userId}@letssplyt.internal` } },
    error: null,
  });
}

function mockOpenGroupToken(
  token: string,
  overrides: { is_active?: boolean; expires_at?: string | null } = {},
): void {
  mockSupabase.__setMockResultForTable('group_join_tokens', {
    data: {
      id: 'group-token-row-1',
      group_id: GROUP_ID,
      token,
      expires_at: overrides.expires_at === undefined ? null : overrides.expires_at,
      is_active: overrides.is_active ?? true,
    },
    error: null,
  });
  mockSupabase.__setMockResultForTable('groups', {
    data: {
      id: GROUP_ID,
      title: 'Tahoe',
      status: 'open',
      payer_id: PAYER_ID,
      deleted_at: null,
    },
    error: null,
  });
  mockSupabase.__setMockResultForTable('users', {
    data: { display_name: 'Alex' },
    error: null,
  });
}

describe('Group join', () => {
  beforeEach(() => {
    mockSupabase.__resetMock();
    jest.clearAllMocks();
    process.env.APP_ENV = 'test';
    process.env.OTP_DEV_BYPASS = 'true';
  });

  it('classifyGroupJoinPage ignores expires_at when the token is still active', () => {
    expect(
      classifyGroupJoinPage(
        {
          id: 'token-old',
          group_id: GROUP_ID,
          token: TOKEN,
          expires_at: TWO_DAYS_AGO,
          is_active: true,
        },
        {
          id: GROUP_ID,
          title: 'Tahoe',
          status: 'open',
          payer_id: PAYER_ID,
          deleted_at: null,
        },
      ),
    ).toBe('form');
  });

  it('GET /join/g/:token → 200 HTML form posting to the group path', async () => {
    mockOpenGroupToken(TOKEN);

    const response = await request(app).get(`/join/g/${TOKEN}`);

    expect(response.status).toBe(200);
    expect(response.headers['content-type']).toMatch(/html/);
    expect(response.text).toContain('Tahoe');
    expect(response.text).toContain('invited you to a trip');
    expect(response.text).toContain(`action="/join/g/${TOKEN}/otp/request"`);
    expect(response.text).toContain('name="display_name"');
    expect(mockSupabase.from).not.toHaveBeenCalledWith('event_join_tokens');
  });

  it('inactive token cannot join', async () => {
    mockOpenGroupToken(INACTIVE_TOKEN, { is_active: false });

    const html = await request(app).get(`/join/g/${INACTIVE_TOKEN}`);
    expect(html.status).toBe(200);
    expect(html.text).toContain('no longer accepting new members');
    expect(html.text).not.toContain('name="display_name"');

    mockAuth(MEMBER_ID);
    const api = await request(app)
      .post(`/api/v1/groups/join/${INACTIVE_TOKEN}`)
      .set(AUTH_MEMBER);

    expect(api.status).toBe(400);
    expect(api.body.error.code).toBe('GROUP_IS_LOCKED');
  });

  it('token older than 24h still works if is_active', async () => {
    mockOpenGroupToken(TOKEN, { expires_at: TWO_DAYS_AGO, is_active: true });

    const response = await request(app).get(`/join/g/${TOKEN}`);

    expect(response.status).toBe(200);
    expect(response.text).toContain('name="display_name"');
    expect(response.text).not.toContain('expired');
  });

  it('HTML join OTP success creates a group_member, not an events.participants row', async () => {
    mockOpenGroupToken(TOKEN);
    const getResponse = await request(app).get(`/join/g/${TOKEN}`);
    const csrfToken = extractCookie(getResponse.headers['set-cookie'], 'csrf_token');
    const cookieHeader = Array.isArray(getResponse.headers['set-cookie'])
      ? getResponse.headers['set-cookie'].map((c: string) => c.split(';')[0]).join('; ')
      : '';

    mockSupabase.__setMockResultForTable('users', { data: null, error: null });
    mockSupabase.__setMockResultForTable('sms_opt_outs', { data: null, error: null });
    mockSupabase.__setMockResultForTable('otp_verifications', { data: null, error: null });
    mockSupabase.__setMockResultForTable('guest_pii', { data: [], error: null });
    mockSupabase.__setMockResultForTable('participants', { data: [], error: null });
    mockSupabase.__pushMockResultForTable('group_members', { data: null, error: null });
    mockSupabase.__pushMockResultForTable('group_members', {
      data: { id: 'group-member-web-1' },
      error: null,
    });

    const response = await request(app)
      .post(`/join/g/${TOKEN}/verify-otp`)
      .set('Cookie', cookieHeader)
      .type('form')
      .send({
        csrf_token: csrfToken,
        display_name: 'Sam Guest',
        phone_e164: PHONE_E164,
        code: '000000',
      });

    expect(response.status).toBe(200);
    expect(response.text).toContain("You're in!");
    expect(mockSupabase.from).toHaveBeenCalledWith('group_members');

    const groupMemberInsert = collectInserts('group_members').find(
      (payload) => (payload as { join_method?: string }).join_method === 'qr_web',
    ) as { display_name: string; amount_owed: null; group_id: string } | undefined;

    expect(groupMemberInsert).toBeTruthy();
    expect(groupMemberInsert!.display_name).toBe('Sam Guest');
    expect(groupMemberInsert!.amount_owed).toBeNull();
    expect(groupMemberInsert!.group_id).toBe(GROUP_ID);

    const participantInserts = collectInserts('participants').filter(
      (payload) => (payload as { join_method?: string }).join_method === 'qr_web',
    );
    expect(participantInserts).toHaveLength(0);
    expect(collectInserts('events')).toHaveLength(0);
  });

  it('PII is hashed, not stored plaintext, on HTML join', async () => {
    mockOpenGroupToken(TOKEN);
    const getResponse = await request(app).get(`/join/g/${TOKEN}`);
    const csrfToken = extractCookie(getResponse.headers['set-cookie'], 'csrf_token');
    const cookieHeader = Array.isArray(getResponse.headers['set-cookie'])
      ? getResponse.headers['set-cookie'].map((c: string) => c.split(';')[0]).join('; ')
      : '';

    mockSupabase.__setMockResultForTable('users', { data: null, error: null });
    mockSupabase.__setMockResultForTable('sms_opt_outs', { data: null, error: null });
    mockSupabase.__setMockResultForTable('otp_verifications', { data: null, error: null });
    mockSupabase.__setMockResultForTable('guest_pii', { data: [], error: null });
    mockSupabase.__setMockResultForTable('participants', { data: [], error: null });
    mockSupabase.__pushMockResultForTable('group_members', { data: null, error: null });
    mockSupabase.__pushMockResultForTable('group_members', {
      data: { id: 'group-member-web-pii' },
      error: null,
    });

    await request(app)
      .post(`/join/g/${TOKEN}/verify-otp`)
      .set('Cookie', cookieHeader)
      .type('form')
      .send({
        csrf_token: csrfToken,
        display_name: 'Sam Guest',
        phone_e164: PHONE_E164,
        code: '000000',
      });

    const memberPayload = collectInserts('group_members').find(
      (payload) => (payload as { join_method?: string }).join_method === 'qr_web',
    ) as Record<string, unknown> | undefined;

    expect(memberPayload).toBeTruthy();
    expect(JSON.stringify(memberPayload)).not.toContain(PHONE_E164);
    expect(memberPayload).not.toHaveProperty('phone_e164');
    expect(memberPayload).not.toHaveProperty('phone_hash');
    expect(hashPhone(PHONE_E164)).not.toBe(PHONE_E164);
    expect(mockSupabase.rpc).toHaveBeenCalledWith(
      'upsert_user_profile_on_auth',
      expect.objectContaining({
        p_phone_hash: hashPhone(PHONE_E164),
      }),
    );
    expect(JSON.stringify(mockSupabase.rpc.mock.calls)).not.toContain(PHONE_E164);
  });

  it('GET /api/v1/groups/join/:token/preview and POST join succeed for a logged-in user', async () => {
    mockOpenGroupToken(TOKEN);

    const preview = await request(app).get(`/api/v1/groups/join/${TOKEN}/preview`);
    expect(preview.status).toBe(200);
    expect(preview.body.groupName).toBe('Tahoe');
    expect(preview.body.creatorName).toBe('Alex');
    expect(preview.body.joinable).toBe(true);

    mockAuth(MEMBER_ID);
    mockSupabase.__pushMockResultForTable('group_members', { data: null, error: null });
    mockSupabase.__pushMockResultForTable('group_members', {
      data: { id: 'group-member-app-1' },
      error: null,
    });

    const joined = await request(app).post(`/api/v1/groups/join/${TOKEN}`).set(AUTH_MEMBER);

    expect(joined.status).toBe(201);
    expect(joined.body.groupId).toBe(GROUP_ID);
    expect(joined.body.groupName).toBe('Tahoe');
    expect(joined.body.amount_owed).toBeNull();
    expect(joined.body.memberId).toBe('group-member-app-1');

    const memberInsert = collectInserts('group_members').find(
      (payload) => (payload as { join_method?: string }).join_method === 'qr_app',
    ) as { amount_owed: null; user_id: string } | undefined;
    expect(memberInsert?.amount_owed).toBeNull();
    expect(memberInsert?.user_id).toBe(MEMBER_ID);
    expect(collectInserts('events')).toHaveLength(0);
    expect(collectInserts('participants')).toHaveLength(0);
  });

  it('second join by the same user → 409 ALREADY_JOINED', async () => {
    mockAuth(MEMBER_ID);
    mockOpenGroupToken(TOKEN);
    mockSupabase.__setMockResultForTable('group_members', {
      data: { id: 'group-member-existing' },
      error: null,
    });

    const response = await request(app).post(`/api/v1/groups/join/${TOKEN}`).set(AUTH_MEMBER);

    expect(response.status).toBe(409);
    expect(response.body.error.code).toBe('ALREADY_JOINED');
  });

  it('POST phone for a registered member already in the trip → 409 without sending OTP', async () => {
    mockOpenGroupToken(TOKEN);
    const getResponse = await request(app).get(`/join/g/${TOKEN}`);
    const csrfToken = extractCookie(getResponse.headers['set-cookie'], 'csrf_token');
    const cookieHeader = Array.isArray(getResponse.headers['set-cookie'])
      ? getResponse.headers['set-cookie'].map((c: string) => c.split(';')[0]).join('; ')
      : '';

    mockSupabase.__setMockResultForTable('sms_opt_outs', { data: null, error: null });
    mockSupabase.__pushMockResultForTable('users', { data: { display_name: 'Alex' }, error: null });
    mockSupabase.__pushMockResultForTable('users', { data: { display_name: 'Alex' }, error: null });
    mockSupabase.__pushMockResultForTable('users', {
      data: { id: MEMBER_ID },
      error: null,
    });
    mockSupabase.__setMockResultForTable('group_members', {
      data: { id: 'group-member-existing' },
      error: null,
    });

    const response = await request(app)
      .post(`/join/g/${TOKEN}`)
      .set('Cookie', cookieHeader)
      .type('form')
      .send({
        csrf_token: csrfToken,
        display_name: 'Sam Guest',
        country_dial: '+1',
        phone_national: PHONE_NATIONAL,
      });

    expect(response.status).toBe(409);
    expect(response.text).toContain("You're in!");
    expect(mockTwilio.messages.create).not.toHaveBeenCalled();
  });
});
