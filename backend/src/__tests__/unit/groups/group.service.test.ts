import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import { AppError } from '../../../infrastructure/errors';
import { mockSupabase } from '../../mocks/supabase.mock';
import {
  buildGroupJoinUrl,
  createGroup,
  deleteGroup,
  generateGroupJoinTokenValue,
  getGroupMemberDetail,
} from '../../../modules/groups/group.service';
import { removeGroupMember } from '../../../modules/groups/group-member.service';

const USER_ID = 'payer-user-1';
const OTHER_USER_ID = 'other-user-2';
const GROUP_ID = 'group-11111111-1111-1111-1111-111111111111';
const MEMBER_ID = 'member-11111111-1111-1111-1111-111111111111';
const EVENT_ID = 'event-11111111-1111-1111-1111-111111111111';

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

describe('group.service', () => {
  beforeEach(() => {
    mockSupabase.__resetMock();
    jest.restoreAllMocks();
    process.env.APP_DOMAIN = 'http://localhost:3000';
  });

  describe('join token', () => {
    it('creates organiser member and an 18-byte base64url join token', async () => {
      mockSupabase.__pushMockResultForTable('groups', {
        data: { id: GROUP_ID, title: 'Tahoe', status: 'open', currency: 'USD' },
        error: null,
      });
      mockSupabase.__pushMockResultForTable('users', {
        data: { id: USER_ID, display_name: 'Alex' },
        error: null,
      });
      mockSupabase.__pushMockResultForTable('group_members', { data: null, error: null });
      mockSupabase.__pushMockResultForTable('group_join_tokens', { data: null, error: null });

      const result = await createGroup(USER_ID, { title: 'Tahoe' });

      expect(result.join_url).toContain('/join/g/');
      expect(result.status).toBe('open');

      const memberInsert = mockSupabase.from.mock.results
        .map((r) => (r.type === 'return' ? (r.value as { insert: jest.Mock }) : null))
        .find((chain) =>
          chain?.insert.mock.calls.some(
            (call) =>
              (call[0] as { group_id?: string; user_id?: string }).group_id === GROUP_ID &&
              (call[0] as { user_id?: string }).user_id === USER_ID,
          ),
        );
      expect(memberInsert).toBeTruthy();
      const organiser = (memberInsert!.insert.mock.calls[0][0] as {
        join_method: string;
        user_id: string;
      });
      expect(organiser.join_method).toBe('qr_app');
      expect(organiser.user_id).toBe(USER_ID);

      const tokenInsert = mockSupabase.from.mock.results
        .map((r) => (r.type === 'return' ? (r.value as { insert: jest.Mock }) : null))
        .find((chain) =>
          chain?.insert.mock.calls.some(
            (call) => (call[0] as { token?: string; expires_at?: unknown }).token !== undefined,
          ),
        );
      expect(tokenInsert).toBeTruthy();
      const tokenRow = tokenInsert!.insert.mock.calls.find(
        (call) => (call[0] as { token?: string }).token,
      )![0] as { token: string; expires_at: null };
      expect(Buffer.from(tokenRow.token, 'base64url').length).toBe(18);
      expect(tokenRow.expires_at).toBeNull();
    });

    it('join token is 18-byte base64url, not sequential', () => {
      const tokens = Array.from({ length: 8 }, () => generateGroupJoinTokenValue());
      expect(new Set(tokens).size).toBe(tokens.length);
      for (const token of tokens) {
        expect(Buffer.from(token, 'base64url').length).toBe(18);
      }
      expect(tokens[0]).not.toBe('1');
      expect(buildGroupJoinUrl('abc')).toBe('http://localhost:3000/join/g/abc');
    });
  });

  describe('deleteGroup', () => {
    it('rejects delete after messages_sent_at', async () => {
      mockSupabase.__pushMockResultForTable('groups', {
        data: { ...OPEN_GROUP, messages_sent_at: '2026-01-02T00:00:00.000Z' },
        error: null,
      });

      await expect(deleteGroup(USER_ID, GROUP_ID)).rejects.toMatchObject({
        code: 'GROUP_MESSAGES_ALREADY_SENT',
        statusCode: 409,
      });
    });
  });
});

describe('removeGroupMember', () => {
  beforeEach(() => {
    mockSupabase.__resetMock();
    jest.restoreAllMocks();
  });

  it('rejects removing the organiser', async () => {
    mockSupabase.__pushMockResultForTable('groups', { data: OPEN_GROUP, error: null });
    mockSupabase.__pushMockResultForTable('group_members', {
      data: { id: MEMBER_ID, user_id: USER_ID, guest_pii_token: null },
      error: null,
    });

    await expect(removeGroupMember(USER_ID, GROUP_ID, MEMBER_ID)).rejects.toMatchObject({
      code: 'CANNOT_REMOVE_ORGANISER',
      statusCode: 400,
    });
  });

  it('returns event titles when the member is still on in-group events', async () => {
    mockSupabase.__pushMockResultForTable('groups', { data: OPEN_GROUP, error: null });
    mockSupabase.__pushMockResultForTable('group_members', {
      data: { id: MEMBER_ID, user_id: OTHER_USER_ID, guest_pii_token: null },
      error: null,
    });
    mockSupabase.__pushMockResultForTable('events', {
      data: [{ id: EVENT_ID, title: 'Hotel night 1' }],
      error: null,
    });
    mockSupabase.__pushMockResultForTable('participants', {
      data: [{ event_id: EVENT_ID }],
      error: null,
    });

    try {
      await removeGroupMember(USER_ID, GROUP_ID, MEMBER_ID);
      throw new Error('expected MEMBER_ON_EVENTS');
    } catch (err) {
      expect(err).toBeInstanceOf(AppError);
      expect(err).toMatchObject({
        code: 'MEMBER_ON_EVENTS',
        statusCode: 409,
        details: { events: [{ id: EVENT_ID, title: 'Hotel night 1' }] },
      });
    }
  });

  it('deletes the member when they are on no in-group events', async () => {
    mockSupabase.__pushMockResultForTable('groups', { data: OPEN_GROUP, error: null });
    mockSupabase.__pushMockResultForTable('group_members', {
      data: { id: MEMBER_ID, user_id: OTHER_USER_ID, guest_pii_token: null },
      error: null,
    });
    mockSupabase.__pushMockResultForTable('events', { data: [], error: null });
    mockSupabase.__pushMockResultForTable('group_members', { data: null, error: null });

    await expect(removeGroupMember(USER_ID, GROUP_ID, MEMBER_ID)).resolves.toBeUndefined();
  });
});

describe('getGroupMemberDetail', () => {
  beforeEach(() => {
    mockSupabase.__resetMock();
    process.env.APP_DOMAIN = 'letssplyt.app';
  });

  it('lists the member expenses and organiser split link', async () => {
    mockSupabase.__pushMockResultForTable('groups', { data: OPEN_GROUP, error: null });
    mockSupabase.__pushMockResultForTable('group_members', {
      data: {
        id: MEMBER_ID,
        user_id: OTHER_USER_ID,
        guest_pii_token: null,
        display_name: 'Sam',
        join_method: 'qr_app',
        payment_status: 'pending',
        amount_owed: 80,
        breakdown_token: 'tokengroup12',
      },
      error: null,
    });
    mockSupabase.__pushMockResultForTable('events', {
      data: [
        {
          id: EVENT_ID,
          title: 'Hotel',
          category: 'accommodation',
          total_amount: 100,
          currency: 'USD',
          created_at: '2026-01-01T00:00:00.000Z',
        },
      ],
      error: null,
    });
    mockSupabase.__pushMockResultForTable('group_members', {
      data: [
        {
          id: 'org',
          user_id: USER_ID,
          guest_pii_token: null,
          display_name: 'Alex',
        },
        {
          id: MEMBER_ID,
          user_id: OTHER_USER_ID,
          guest_pii_token: null,
          display_name: 'Sam',
        },
      ],
      error: null,
    });
    mockSupabase.__pushMockResultForTable('participants', {
      data: [
        {
          event_id: EVENT_ID,
          user_id: USER_ID,
          guest_pii_token: null,
          display_name: 'Alex',
          amount_owed: 20,
        },
        {
          event_id: EVENT_ID,
          user_id: OTHER_USER_ID,
          guest_pii_token: null,
          display_name: 'Sam',
          amount_owed: 80,
        },
      ],
      error: null,
    });
    mockSupabase.__pushMockResultForTable('users', {
      data: [{ id: OTHER_USER_ID, display_name: 'Sam' }],
      error: null,
    });

    const result = await getGroupMemberDetail(USER_ID, GROUP_ID, MEMBER_ID);

    expect(result.display_name).toBe('Sam');
    expect(result.breakdown_url).toContain('/s/g/tokengroup12');
    expect(result.expenses).toEqual([
      expect.objectContaining({
        event_id: EVENT_ID,
        title: 'Hotel',
        amount_owed: 80,
      }),
    ]);
  });
});
