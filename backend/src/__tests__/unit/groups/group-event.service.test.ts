import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import { fromMinorUnits, toMinorUnits } from '@letssplyt/shared/utils/splitCalculator';
import { mockSupabase } from '../../mocks/supabase.mock';
import {
  createGroupEvent,
  recomputeGroupMemberAmounts,
  syncGroupEventMembers,
} from '../../../modules/groups/group-event.service';

const USER_ID = 'payer-user-1';
const OTHER_USER_ID = 'other-user-2';
const GROUP_ID = 'group-11111111-1111-1111-1111-111111111111';
const EVENT_ID = 'event-11111111-1111-1111-1111-111111111111';
const EVENT_TWO = 'event-22222222-2222-2222-2222-222222222222';
const ORG_MEMBER_ID = 'member-org-1111-1111-1111-111111111111';
const SAM_MEMBER_ID = 'member-sam-2222-2222-2222-222222222222';
const JORDAN_MEMBER_ID = 'member-jor-3333-3333-3333-333333333333';
const STRANGER_MEMBER_ID = 'member-str-9999-9999-9999-999999999999';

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

const ORG_MEMBER = {
  id: ORG_MEMBER_ID,
  user_id: USER_ID,
  guest_pii_token: null,
  display_name: 'Alex',
  join_method: 'qr_app',
};

const SAM_MEMBER = {
  id: SAM_MEMBER_ID,
  user_id: OTHER_USER_ID,
  guest_pii_token: null,
  display_name: 'Sam',
  join_method: 'qr_web',
};

const JORDAN_MEMBER = {
  id: JORDAN_MEMBER_ID,
  user_id: null,
  guest_pii_token: 'guest-pii-jordan',
  display_name: 'Jordan',
  join_method: 'qr_web',
};

function pushOpenGroup(): void {
  mockSupabase.__pushMockResultForTable('groups', { data: OPEN_GROUP, error: null });
}

describe('createGroupEvent', () => {
  beforeEach(() => {
    mockSupabase.__resetMock();
    jest.restoreAllMocks();
  });

  it('forces the organiser onto the event even when omitted from member_ids', async () => {
    pushOpenGroup();
    mockSupabase.__pushMockResultForTable('group_members', {
      data: [ORG_MEMBER, SAM_MEMBER],
      error: null,
    });
    mockSupabase.__pushMockResultForTable('events', {
      data: {
        id: EVENT_ID,
        title: 'Hotel',
        status: 'open',
        group_id: GROUP_ID,
        category: null,
        currency: 'USD',
      },
      error: null,
    });
    mockSupabase.__pushMockResultForTable('participants', { data: null, error: null });

    const result = await createGroupEvent(USER_ID, GROUP_ID, {
      title: 'Hotel',
      member_ids: [SAM_MEMBER_ID],
    });

    expect(result.group_id).toBe(GROUP_ID);
    expect(result.status).toBe('open');
    expect(result.category).toBeNull();

    const participantInsert = mockSupabase.from.mock.results
      .map((r) => (r.type === 'return' ? (r.value as { insert: jest.Mock }) : null))
      .find((chain) =>
        chain?.insert.mock.calls.some((call) => Array.isArray(call[0])),
      );
    expect(participantInsert).toBeTruthy();
    const rows = participantInsert!.insert.mock.calls.find((call) =>
      Array.isArray(call[0]),
    )![0] as Array<{ user_id: string | null; display_name: string }>;
    expect(rows).toHaveLength(2);
    expect(rows.map((row) => row.user_id).sort()).toEqual([OTHER_USER_ID, USER_ID].sort());
  });

  it('rejects a member_id that is not in the group', async () => {
    pushOpenGroup();
    mockSupabase.__pushMockResultForTable('group_members', {
      data: [ORG_MEMBER, SAM_MEMBER],
      error: null,
    });

    await expect(
      createGroupEvent(USER_ID, GROUP_ID, {
        title: 'Hotel',
        member_ids: [STRANGER_MEMBER_ID],
      }),
    ).rejects.toMatchObject({
      code: 'MEMBER_NOT_IN_GROUP',
      statusCode: 400,
    });
  });

  it('accepts omitted category and rejects an invalid slug', async () => {
    pushOpenGroup();
    mockSupabase.__pushMockResultForTable('group_members', {
      data: [ORG_MEMBER],
      error: null,
    });
    mockSupabase.__pushMockResultForTable('events', {
      data: {
        id: EVENT_ID,
        title: 'Coffee',
        status: 'open',
        group_id: GROUP_ID,
        category: null,
        currency: 'USD',
      },
      error: null,
    });
    mockSupabase.__pushMockResultForTable('participants', { data: null, error: null });

    const created = await createGroupEvent(USER_ID, GROUP_ID, {
      title: 'Coffee',
      member_ids: [],
    });
    expect(created.category).toBeNull();

    mockSupabase.__resetMock();
    pushOpenGroup();
    mockSupabase.__pushMockResultForTable('group_members', {
      data: [ORG_MEMBER],
      error: null,
    });

    await expect(
      createGroupEvent(USER_ID, GROUP_ID, {
        title: 'Coffee',
        category: 'not-a-real-category',
        member_ids: [],
      }),
    ).rejects.toMatchObject({
      code: 'VALIDATION_ERROR',
      statusCode: 400,
    });
  });
});

describe('recomputeGroupMemberAmounts', () => {
  beforeEach(() => {
    mockSupabase.__resetMock();
    jest.restoreAllMocks();
  });

  it('sums stored shares in minor units with no second rounding pass', async () => {
    mockSupabase.__pushMockResultForTable('groups', { data: OPEN_GROUP, error: null });
    mockSupabase.__pushMockResultForTable('events', {
      data: [{ id: EVENT_ID }, { id: EVENT_TWO }],
      error: null,
    });
    mockSupabase.__pushMockResultForTable('group_members', {
      data: [ORG_MEMBER, SAM_MEMBER, JORDAN_MEMBER],
      error: null,
    });
    mockSupabase.__pushMockResultForTable('participants', {
      data: [
        { event_id: EVENT_ID, user_id: USER_ID, guest_pii_token: null, amount_owed: 10.01 },
        { event_id: EVENT_ID, user_id: OTHER_USER_ID, guest_pii_token: null, amount_owed: 10.02 },
        { event_id: EVENT_TWO, user_id: USER_ID, guest_pii_token: null, amount_owed: 5.5 },
        {
          event_id: EVENT_TWO,
          user_id: null,
          guest_pii_token: 'guest-pii-jordan',
          amount_owed: 5.5,
        },
      ],
      error: null,
    });
    mockSupabase.__pushMockResultForTable('group_members', { data: null, error: null });
    mockSupabase.__pushMockResultForTable('group_members', { data: null, error: null });
    mockSupabase.__pushMockResultForTable('group_members', { data: null, error: null });

    await recomputeGroupMemberAmounts(GROUP_ID);

    const updates = mockSupabase.from.mock.results
      .map((r) => (r.type === 'return' ? (r.value as { update: jest.Mock }) : null))
      .filter((chain) => chain && chain.update.mock.calls.length > 0);

    const amounts = updates.map(
      (chain) => (chain!.update.mock.calls[0][0] as { amount_owed: number }).amount_owed,
    );

    const alex = fromMinorUnits(
      toMinorUnits(10.01, 'USD') + toMinorUnits(5.5, 'USD'),
      'USD',
    );
    const sam = fromMinorUnits(toMinorUnits(10.02, 'USD'), 'USD');
    const jordan = fromMinorUnits(toMinorUnits(5.5, 'USD'), 'USD');

    expect(amounts).toEqual([alex, sam, jordan]);

    const groupMinor =
      toMinorUnits(alex, 'USD') + toMinorUnits(sam, 'USD') + toMinorUnits(jordan, 'USD');
    const eventTotalsMinor =
      toMinorUnits(10.01, 'USD') +
      toMinorUnits(10.02, 'USD') +
      toMinorUnits(5.5, 'USD') +
      toMinorUnits(5.5, 'USD');
    expect(groupMinor).toBe(eventTotalsMinor);
  });

  it('sets members not on a calculated event to 0 so group sum equals event totals', async () => {
    mockSupabase.__pushMockResultForTable('groups', { data: OPEN_GROUP, error: null });
    mockSupabase.__pushMockResultForTable('events', {
      data: [{ id: EVENT_ID }],
      error: null,
    });
    mockSupabase.__pushMockResultForTable('group_members', {
      data: [ORG_MEMBER, SAM_MEMBER],
      error: null,
    });
    mockSupabase.__pushMockResultForTable('participants', {
      data: [
        { event_id: EVENT_ID, user_id: USER_ID, guest_pii_token: null, amount_owed: 40 },
      ],
      error: null,
    });
    mockSupabase.__pushMockResultForTable('group_members', { data: null, error: null });
    mockSupabase.__pushMockResultForTable('group_members', { data: null, error: null });

    await recomputeGroupMemberAmounts(GROUP_ID);

    const amounts = mockSupabase.from.mock.results
      .map((r) => (r.type === 'return' ? (r.value as { update: jest.Mock }) : null))
      .filter((chain) => chain && chain.update.mock.calls.length > 0)
      .map((chain) => (chain!.update.mock.calls[0][0] as { amount_owed: number }).amount_owed);

    expect(amounts).toEqual([40, 0]);
    expect(toMinorUnits(amounts[0]!, 'USD') + toMinorUnits(amounts[1]!, 'USD')).toBe(
      toMinorUnits(40, 'USD'),
    );
  });

  it('clears member amounts when no in-group events remain', async () => {
    mockSupabase.__pushMockResultForTable('groups', { data: OPEN_GROUP, error: null });
    mockSupabase.__pushMockResultForTable('events', { data: [], error: null });
    mockSupabase.__pushMockResultForTable('group_members', {
      data: [ORG_MEMBER, SAM_MEMBER],
      error: null,
    });
    mockSupabase.__pushMockResultForTable('group_members', { data: null, error: null });
    mockSupabase.__pushMockResultForTable('group_members', { data: null, error: null });

    await recomputeGroupMemberAmounts(GROUP_ID);

    const amounts = mockSupabase.from.mock.results
      .map((r) => (r.type === 'return' ? (r.value as { update: jest.Mock }) : null))
      .filter((chain) => chain && chain.update.mock.calls.length > 0)
      .map((chain) => (chain!.update.mock.calls[0][0] as { amount_owed: number | null }).amount_owed);

    expect(amounts).toEqual([null, null]);
  });
});

describe('syncGroupEventMembers', () => {
  beforeEach(() => {
    mockSupabase.__resetMock();
    jest.restoreAllMocks();
  });

  it('inserts group members who are not yet on the expense', async () => {
    pushOpenGroup();
    mockSupabase.__pushMockResultForTable('events', {
      data: { id: EVENT_ID, group_id: GROUP_ID, deleted_at: null, total_amount: null },
      error: null,
    });
    mockSupabase.__pushMockResultForTable('group_members', {
      data: [ORG_MEMBER, SAM_MEMBER],
      error: null,
    });
    mockSupabase.__pushMockResultForTable('participants', {
      data: [
        {
          id: 'p-org',
          user_id: USER_ID,
          guest_pii_token: null,
          display_name: 'Alex',
          amount_owed: null,
        },
      ],
      error: null,
    });
    mockSupabase.__pushMockResultForTable('participants', { data: null, error: null });

    const result = await syncGroupEventMembers(USER_ID, GROUP_ID, EVENT_ID, [
      ORG_MEMBER_ID,
      SAM_MEMBER_ID,
    ]);

    expect(result.added).toEqual([{ id: SAM_MEMBER_ID, display_name: 'Sam' }]);
    expect(result.removed).toEqual([]);
    expect(result.split_invalidated).toBe(false);
    const participantInsert = mockSupabase.from.mock.results
      .map((r) => (r.type === 'return' ? (r.value as { insert: jest.Mock }) : null))
      .find((chain) =>
        chain?.insert.mock.calls.some((call) => Array.isArray(call[0])),
      );
    const rows = participantInsert!.insert.mock.calls.find((call) =>
      Array.isArray(call[0]),
    )![0] as Array<{ user_id: string | null; amount_owed?: number | null }>;
    expect(rows).toEqual([
      expect.objectContaining({
        event_id: EVENT_ID,
        user_id: OTHER_USER_ID,
        display_name: 'Sam',
        payment_status: 'pending',
      }),
    ]);
    expect(rows[0]).not.toHaveProperty('amount_owed');
  });

  it('is a no-op when the desired roster already matches', async () => {
    pushOpenGroup();
    mockSupabase.__pushMockResultForTable('events', {
      data: { id: EVENT_ID, group_id: GROUP_ID, deleted_at: null, total_amount: 80 },
      error: null,
    });
    mockSupabase.__pushMockResultForTable('group_members', {
      data: [ORG_MEMBER, SAM_MEMBER],
      error: null,
    });
    mockSupabase.__pushMockResultForTable('participants', {
      data: [
        {
          id: 'p-org',
          user_id: USER_ID,
          guest_pii_token: null,
          display_name: 'Alex',
          amount_owed: 40,
        },
        {
          id: 'p-sam',
          user_id: OTHER_USER_ID,
          guest_pii_token: null,
          display_name: 'Sam',
          amount_owed: 40,
        },
      ],
      error: null,
    });

    const result = await syncGroupEventMembers(USER_ID, GROUP_ID, EVENT_ID, [SAM_MEMBER_ID]);

    expect(result).toEqual({ added: [], removed: [], split_invalidated: false });
    const participantInsert = mockSupabase.from.mock.results
      .map((r) => (r.type === 'return' ? (r.value as { insert: jest.Mock }) : null))
      .find((chain) => chain?.insert.mock.calls.length);
    expect(participantInsert).toBeUndefined();
  });

  it('removes unchecked people without deleting guest_pii', async () => {
    pushOpenGroup();
    mockSupabase.__pushMockResultForTable('events', {
      data: { id: EVENT_ID, group_id: GROUP_ID, deleted_at: null, total_amount: null },
      error: null,
    });
    mockSupabase.__pushMockResultForTable('group_members', {
      data: [ORG_MEMBER, SAM_MEMBER, JORDAN_MEMBER],
      error: null,
    });
    mockSupabase.__pushMockResultForTable('participants', {
      data: [
        {
          id: 'p-org',
          user_id: USER_ID,
          guest_pii_token: null,
          display_name: 'Alex',
          amount_owed: null,
        },
        {
          id: 'p-sam',
          user_id: OTHER_USER_ID,
          guest_pii_token: null,
          display_name: 'Sam',
          amount_owed: null,
        },
      ],
      error: null,
    });
    mockSupabase.__pushMockResultForTable('participants', { data: null, error: null });

    const result = await syncGroupEventMembers(USER_ID, GROUP_ID, EVENT_ID, [ORG_MEMBER_ID]);

    expect(result.added).toEqual([]);
    expect(result.removed).toEqual([{ id: SAM_MEMBER_ID, display_name: 'Sam' }]);
    expect(result.split_invalidated).toBe(false);
    expect(mockSupabase.from.mock.calls.map((call) => call[0])).not.toContain('guest_pii');

    const deleteChain = mockSupabase.from.mock.results
      .map((r, index) => ({
        table: mockSupabase.from.mock.calls[index]?.[0],
        chain: r.type === 'return' ? (r.value as { delete: jest.Mock; in: jest.Mock }) : null,
      }))
      .find((row) => row.table === 'participants' && row.chain && row.chain.delete.mock.calls.length > 0);
    expect(deleteChain?.chain?.in).toHaveBeenCalledWith('id', ['p-sam']);
  });

  it('nulls remaining shares after a remove when the expense already had a split', async () => {
    pushOpenGroup();
    mockSupabase.__pushMockResultForTable('events', {
      data: { id: EVENT_ID, group_id: GROUP_ID, deleted_at: null, total_amount: 80 },
      error: null,
    });
    mockSupabase.__pushMockResultForTable('group_members', {
      data: [ORG_MEMBER, SAM_MEMBER],
      error: null,
    });
    mockSupabase.__pushMockResultForTable('participants', {
      data: [
        {
          id: 'p-org',
          user_id: USER_ID,
          guest_pii_token: null,
          display_name: 'Alex',
          amount_owed: 40,
        },
        {
          id: 'p-sam',
          user_id: OTHER_USER_ID,
          guest_pii_token: null,
          display_name: 'Sam',
          amount_owed: 40,
        },
      ],
      error: null,
    });
    mockSupabase.__pushMockResultForTable('participants', { data: null, error: null });
    mockSupabase.__pushMockResultForTable('participants', { data: null, error: null });
    pushOpenGroup();
    mockSupabase.__pushMockResultForTable('events', {
      data: [{ id: EVENT_ID }],
      error: null,
    });
    mockSupabase.__pushMockResultForTable('group_members', {
      data: [ORG_MEMBER, SAM_MEMBER],
      error: null,
    });
    mockSupabase.__pushMockResultForTable('participants', {
      data: [
        {
          event_id: EVENT_ID,
          user_id: USER_ID,
          guest_pii_token: null,
          amount_owed: null,
        },
      ],
      error: null,
    });
    mockSupabase.__pushMockResultForTable('group_members', { data: null, error: null });
    mockSupabase.__pushMockResultForTable('group_members', { data: null, error: null });

    const result = await syncGroupEventMembers(USER_ID, GROUP_ID, EVENT_ID, [ORG_MEMBER_ID]);

    expect(result.split_invalidated).toBe(true);
    expect(result.removed).toEqual([{ id: SAM_MEMBER_ID, display_name: 'Sam' }]);
    const amountClear = mockSupabase.from.mock.results
      .map((r) => (r.type === 'return' ? (r.value as { update: jest.Mock }) : null))
      .find((chain) =>
        chain?.update.mock.calls.some(
          (call) => (call[0] as { amount_owed?: unknown }).amount_owed === null,
        ),
      );
    expect(amountClear).toBeTruthy();
  });
});
