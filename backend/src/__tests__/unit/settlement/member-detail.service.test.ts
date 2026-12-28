import { beforeEach, describe, expect, it } from '@jest/globals';
import { mockSupabase } from '../../mocks/supabase.mock';
import { getMemberDetail } from '../../../modules/settlement/member-detail.service';

const VIEWER_ID = 'viewer-1';
const MEMBER_ID = 'member-2';
const STANDALONE_EVENT = 'event-dinner';
const GROUP_ID = 'group-tahoe';

describe('getMemberDetail', () => {
  beforeEach(() => {
    mockSupabase.__resetMock();
  });

  it('lists standalone events and group rows, not in-group expenses', async () => {
    mockSupabase.__pushMockResultForTable('users', {
      data: { id: MEMBER_ID, display_name: 'Sam', avatar_colour: '#4F46E5' },
      error: null,
    });
    mockSupabase.__pushMockResultForTable('events', {
      data: [{ id: STANDALONE_EVENT, title: 'Friday Dinner', created_at: '2026-12-01T00:00:00.000Z' }],
      error: null,
    });
    mockSupabase.__pushMockResultForTable('events', { data: [], error: null });
    mockSupabase.__pushMockResultForTable('participants', {
      data: [
        {
          id: 'part-1',
          event_id: STANDALONE_EVENT,
          amount_owed: 25,
          payment_status: 'pending',
          join_method: 'qr_app',
          last_nudged_at: null,
        },
      ],
      error: null,
    });
    mockSupabase.__pushMockResultForTable('groups', {
      data: [{ id: GROUP_ID, title: 'Tahoe', created_at: '2026-12-20T00:00:00.000Z' }],
      error: null,
    });
    mockSupabase.__pushMockResultForTable('group_members', {
      data: [
        {
          id: 'gm-1',
          group_id: GROUP_ID,
          amount_owed: 80,
          payment_status: 'pending',
        },
      ],
      error: null,
    });
    mockSupabase.__pushMockResultForTable('groups', { data: [], error: null });

    const result = await getMemberDetail(VIEWER_ID, MEMBER_ID);

    expect(result.outstanding).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          kind: 'event',
          event_id: STANDALONE_EVENT,
          event_title: 'Friday Dinner',
          amount: 25,
        }),
        expect.objectContaining({
          kind: 'group',
          group_id: GROUP_ID,
          event_id: null,
          event_title: 'Tahoe',
          amount: 80,
          direction: 'owed_to_me',
        }),
      ]),
    );
    expect(result.outstanding).toHaveLength(2);
    expect(result.net_amount).toBe(105);
  });
});
