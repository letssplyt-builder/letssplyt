import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import { mockSupabase } from '../../mocks/supabase.mock';
import {
  disputeGroupMemberPayment,
  markGroupMemberPaid,
} from '../../../modules/groups/group-settlement.service';

const USER_ID = 'payer-user-1';
const MEMBER_USER = 'member-user-2';
const GROUP_ID = 'group-11111111-1111-1111-1111-111111111111';
const SAM_MEMBER = 'member-sam';

const SENT_GROUP = {
  id: GROUP_ID,
  payer_id: USER_ID,
  title: 'Tahoe',
  currency: 'USD',
  status: 'sent',
  messages_sent_at: '2026-12-27T00:00:00.000Z',
  fully_settled_at: null,
  deleted_at: null,
  created_at: '2026-01-01T00:00:00.000Z',
  updated_at: '2026-01-01T00:00:00.000Z',
};

describe('group settlement', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockSupabase.__resetMock();
  });

  it('marks a pending member paid without writing event participants', async () => {
    mockSupabase.__pushMockResultForTable('groups', { data: SENT_GROUP, error: null });
    mockSupabase.__pushMockResultForTable('group_members', {
      data: {
        id: SAM_MEMBER,
        user_id: MEMBER_USER,
        display_name: 'Sam',
        amount_owed: 80,
        payment_status: 'pending',
      },
      error: null,
    });
    mockSupabase.__pushMockResultForTable('group_members', {
      data: { id: SAM_MEMBER },
      error: null,
    });
    mockSupabase.__pushMockResultForTable('group_members', {
      data: { id: SAM_MEMBER },
      error: null,
    });
    mockSupabase.__pushMockResultForTable('group_members', {
      data: [
        { id: 'org', user_id: USER_ID, payment_status: 'pending', amount_owed: 0 },
        { id: SAM_MEMBER, user_id: MEMBER_USER, payment_status: 'confirmed', amount_owed: 80 },
      ],
      error: null,
    });
    mockSupabase.__pushMockResultForTable('groups', { data: null, error: null });

    const result = await markGroupMemberPaid(USER_ID, GROUP_ID, SAM_MEMBER, {
      payment_method: 'cash',
    });

    expect(result.payment_status).toBe('confirmed');
    expect(result.group_fully_settled).toBe(true);
    const participantWrites = mockSupabase.from.mock.calls.filter((call) => call[0] === 'participants');
    expect(participantWrites).toHaveLength(0);
  });

  it('rejects cash settle before Send', async () => {
    mockSupabase.__pushMockResultForTable('groups', {
      data: { ...SENT_GROUP, status: 'open', messages_sent_at: null },
      error: null,
    });

    await expect(
      markGroupMemberPaid(USER_ID, GROUP_ID, SAM_MEMBER, { payment_method: 'cash' }),
    ).rejects.toMatchObject({ code: 'GROUP_NOT_SENT' });
  });

  it('disputes a confirmed member back to pending-disputed without touching participants', async () => {
    mockSupabase.__pushMockResultForTable('groups', { data: SENT_GROUP, error: null });
    mockSupabase.__pushMockResultForTable('group_members', {
      data: {
        id: SAM_MEMBER,
        user_id: MEMBER_USER,
        display_name: 'Sam',
        amount_owed: 80,
        payment_status: 'confirmed',
      },
      error: null,
    });
    mockSupabase.__pushMockResultForTable('group_members', {
      data: { id: SAM_MEMBER },
      error: null,
    });
    mockSupabase.__pushMockResultForTable('groups', { data: null, error: null });

    const result = await disputeGroupMemberPayment(USER_ID, GROUP_ID, SAM_MEMBER, {
      note: 'Wrong amount',
    });

    expect(result.payment_status).toBe('disputed');
    expect(mockSupabase.from.mock.calls.filter((call) => call[0] === 'participants')).toHaveLength(
      0,
    );
  });
});
