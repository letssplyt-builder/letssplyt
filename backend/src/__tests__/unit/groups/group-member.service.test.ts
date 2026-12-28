import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import { hashPhone } from '../../../infrastructure/security';
import { mockSupabase } from '../../mocks/supabase.mock';
import { addManualGroupMember } from '../../../modules/groups/group-member.service';

const USER_ID = 'payer-user-1';
const GROUP_ID = 'group-11111111-1111-1111-1111-111111111111';
const MEMBER_ID = 'member-11111111-1111-1111-1111-111111111111';
const GUEST_PII_ID = 'guest-pii-11111111-1111-1111-1111-111111111111';
const PHONE = '+15005550007';
const REGISTERED_USER_ID = '00000000-0000-0000-0000-000000000002';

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

describe('group-member.service', () => {
  beforeEach(() => {
    mockSupabase.__resetMock();
    jest.restoreAllMocks();
  });

  it('hashes and encrypts phone on manual add', async () => {
    mockSupabase.__pushMockResultForTable('groups', { data: OPEN_GROUP, error: null });
    mockSupabase.__pushMockResultForTable('sms_opt_outs', { data: null, error: null });
    mockSupabase.__pushMockResultForTable('users', { data: null, error: null });
    mockSupabase.__pushMockResultForTable('group_members', { data: [], error: null });
    mockSupabase.__pushMockResultForTable('guest_pii', { data: [], error: null });
    mockSupabase.__pushMockResultForTable('guest_pii', {
      data: { id: GUEST_PII_ID },
      error: null,
    });
    mockSupabase.__pushMockResultForTable('group_members', {
      data: {
        id: MEMBER_ID,
        display_name: 'Sam',
        join_method: 'manual_phone',
        payment_status: 'pending',
      },
      error: null,
    });

    const result = await addManualGroupMember(USER_ID, GROUP_ID, {
      display_name: 'Sam',
      phone_e164: PHONE,
      join_method: 'manual_phone',
    });

    expect(result.display_name).toBe('Sam');
    expect(result.join_method).toBe('manual_phone');

    const guestInsert = mockSupabase.from.mock.results
      .map((r) => (r.type === 'return' ? r.value : null))
      .flatMap((chain) => {
        if (!chain) return [];
        return (chain as { insert: jest.Mock }).insert.mock.calls;
      })
      .find((call) => (call[0] as { phone_hash?: string }).phone_hash !== undefined);

    expect(guestInsert).toBeTruthy();
    const guestPayload = guestInsert![0] as {
      phone_hash: string;
      phone_encrypted: string;
      name_encrypted: string;
    };
    expect(guestPayload.phone_hash).toBe(hashPhone(PHONE));
    expect(guestPayload.phone_hash).not.toBe(PHONE);
    expect(guestPayload.phone_encrypted).not.toContain(PHONE);
    expect(JSON.stringify(result)).not.toContain(PHONE);
  });

  it('rejects duplicate user_id', async () => {
    mockSupabase.__pushMockResultForTable('groups', { data: OPEN_GROUP, error: null });
    mockSupabase.__pushMockResultForTable('sms_opt_outs', { data: null, error: null });
    mockSupabase.__pushMockResultForTable('users', {
      data: { id: REGISTERED_USER_ID },
      error: null,
    });
    mockSupabase.__pushMockResultForTable('group_members', {
      data: { id: MEMBER_ID },
      error: null,
    });

    await expect(
      addManualGroupMember(USER_ID, GROUP_ID, {
        display_name: 'Jordan',
        phone_e164: PHONE,
        join_method: 'manual_phone',
      }),
    ).rejects.toMatchObject({ code: 'DUPLICATE_PHONE', statusCode: 409 });
  });

  it('name-only has no phone fields', async () => {
    mockSupabase.__pushMockResultForTable('groups', { data: OPEN_GROUP, error: null });
    mockSupabase.__pushMockResultForTable('group_members', {
      data: {
        id: MEMBER_ID,
        display_name: 'Cash only',
        join_method: 'manual_name_only',
        payment_status: 'pending',
      },
      error: null,
    });

    const result = await addManualGroupMember(USER_ID, GROUP_ID, {
      display_name: 'Cash only',
      join_method: 'manual_name_only',
    });

    expect(result.join_method).toBe('manual_name_only');
    expect(result).not.toHaveProperty('phone_e164');
    expect(result).not.toHaveProperty('phone_hash');

    const memberInsert = mockSupabase.from.mock.results
      .map((r) => (r.type === 'return' ? (r.value as { insert: jest.Mock }) : null))
      .find((chain) =>
        chain?.insert.mock.calls.some(
          (call) => (call[0] as { join_method?: string }).join_method === 'manual_name_only',
        ),
      );
    expect(memberInsert).toBeTruthy();
    const payload = memberInsert!.insert.mock.calls[0][0] as Record<string, unknown>;
    expect(payload.user_id).toBeNull();
    expect(payload.guest_pii_token).toBeNull();
    expect(payload).not.toHaveProperty('phone_hash');
    expect(payload).not.toHaveProperty('phone_encrypted');
  });
});
