import { beforeEach, describe, expect, it } from '@jest/globals';
import { mockSupabase } from '../../mocks/supabase.mock';
import {
  filterPriorParticipantRows,
  identityKeysForParticipant,
  loadPriorOutstandingByParticipantId,
  matchPriorOutstanding,
  outstandingShareForPayLink,
  payAmountWithPrior,
  paymentEventNameForLinks,
  sumCurrencyAmounts,
} from '../../../modules/messages/prior-outstanding';

const PAYER_ID = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
const MEMBER_ID = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb';
const CURRENT_EVENT = 'event-current';
const PRIOR_EVENT = 'event-brunch';

describe('sumCurrencyAmounts', () => {
  it('adds USD amounts in minor units', () => {
    expect(sumCurrencyAmounts([12.1, 8.2], 'USD')).toBe(20.3);
  });

  it('avoids floating-point drift on tenths', () => {
    expect(sumCurrencyAmounts([0.1, 0.2], 'USD')).toBe(0.3);
  });

  it('sums JPY without decimal places', () => {
    expect(sumCurrencyAmounts([120, 80], 'JPY')).toBe(200);
  });

  it('sums BHD with three decimal places', () => {
    expect(sumCurrencyAmounts([1.001, 2.002], 'BHD')).toBe(3.003);
  });

  it('treats an empty list as zero', () => {
    expect(sumCurrencyAmounts([], 'USD')).toBe(0);
  });
});

describe('payAmountWithPrior', () => {
  it('returns the current share when there are no earlier dues', () => {
    expect(payAmountWithPrior(24.5, [], 'USD')).toBe(24.5);
  });

  it('adds earlier event balances to the current share', () => {
    expect(
      payAmountWithPrior(
        20,
        [
          { eventId: 'a', eventTitle: 'Brunch', amount: 12.1 },
          { eventId: 'b', eventTitle: 'Drinks', amount: 8.2 },
        ],
        'USD',
      ),
    ).toBe(40.3);
  });

  it('uses only earlier dues when this event share is already 0', () => {
    expect(
      payAmountWithPrior(0, [{ eventId: 'a', eventTitle: 'Brunch', amount: 12 }], 'USD'),
    ).toBe(12);
  });
});

describe('outstandingShareForPayLink', () => {
  it('includes pending and disputed positive shares', () => {
    expect(outstandingShareForPayLink(21, 'pending')).toBe(21);
    expect(outstandingShareForPayLink(8.5, 'disputed')).toBe(8.5);
  });

  it('treats a missing status as pending', () => {
    expect(outstandingShareForPayLink(21, null)).toBe(21);
  });

  it('excludes settled, confirmed, self-reported, opted-out, and payer-marked rows', () => {
    expect(outstandingShareForPayLink(21, 'confirmed')).toBe(0);
    expect(outstandingShareForPayLink(21, 'settled')).toBe(0);
    expect(outstandingShareForPayLink(21, 'self_reported')).toBe(0);
    expect(outstandingShareForPayLink(21, 'opted_out')).toBe(0);
    expect(outstandingShareForPayLink(21, 'payer_marked')).toBe(0);
  });

  it('excludes zero, negative, and null amounts even when pending', () => {
    expect(outstandingShareForPayLink(0, 'pending')).toBe(0);
    expect(outstandingShareForPayLink(-1, 'pending')).toBe(0);
    expect(outstandingShareForPayLink(null, 'pending')).toBe(0);
  });
});

describe('paymentEventNameForLinks', () => {
  it('keeps the event name when there are no earlier dues', () => {
    expect(paymentEventNameForLinks('Dinner', 0)).toBe('Dinner');
  });

  it('marks combined payments in the pay-app note', () => {
    expect(paymentEventNameForLinks('Dinner', 2)).toBe('Dinner + earlier');
  });
});

describe('filterPriorParticipantRows', () => {
  const eventMeta = new Map([
    [PRIOR_EVENT, { title: 'Brunch', createdAt: '2026-01-01T00:00:00.000Z' }],
  ]);

  const pendingMember = {
    event_id: PRIOR_EVENT,
    user_id: MEMBER_ID,
    guest_pii_token: null,
    amount_owed: 12,
    payment_status: 'pending',
    join_method: 'qr_app',
  };

  it('keeps pending and disputed positive shares', () => {
    expect(
      filterPriorParticipantRows(
        [pendingMember, { ...pendingMember, payment_status: 'disputed', amount_owed: 4 }],
        PAYER_ID,
        eventMeta,
      ),
    ).toHaveLength(2);
  });

  it('drops organiser, name-only, zero, null, and non-outstanding statuses', () => {
    const rows = [
      { ...pendingMember, user_id: PAYER_ID },
      { ...pendingMember, join_method: 'manual_name_only', user_id: null },
      { ...pendingMember, amount_owed: 0 },
      { ...pendingMember, amount_owed: null },
      { ...pendingMember, payment_status: 'confirmed' },
      { ...pendingMember, payment_status: 'settled' },
      { ...pendingMember, payment_status: 'self_reported' },
      { ...pendingMember, payment_status: 'opted_out' },
      { ...pendingMember, event_id: 'other-event' },
    ];
    expect(filterPriorParticipantRows(rows, PAYER_ID, eventMeta)).toEqual([]);
  });
});

describe('matchPriorOutstanding', () => {
  const brunch = {
    eventId: 'evt-brunch',
    eventTitle: 'Brunch',
    amount: 12,
    createdAt: '2026-01-01T00:00:00.000Z',
    identityKeys: ['user:member-1', 'phone:hash-sam'],
  };
  const drinks = {
    eventId: 'evt-drinks',
    eventTitle: 'Drinks',
    amount: 8,
    createdAt: '2026-02-01T00:00:00.000Z',
    identityKeys: ['phone:hash-sam'],
  };
  const apple = {
    eventId: 'evt-apple',
    eventTitle: 'Apple',
    amount: 3,
    createdAt: '2026-01-01T00:00:00.000Z',
    identityKeys: ['user:member-1'],
  };
  const zebra = {
    eventId: 'evt-zebra',
    eventTitle: 'Zebra',
    amount: 1,
    createdAt: '2026-01-01T00:00:00.000Z',
    identityKeys: ['user:member-1'],
  };

  it('matches a registered member by user id', () => {
    expect(
      matchPriorOutstanding({
        currentKeys: identityKeysForParticipant('member-1', null),
        priorRows: [brunch, drinks],
      }),
    ).toEqual([{ eventId: 'evt-brunch', eventTitle: 'Brunch', amount: 12 }]);
  });

  it('matches a guest by phone hash across different guest_pii tokens', () => {
    expect(
      matchPriorOutstanding({
        currentKeys: identityKeysForParticipant(null, 'hash-sam'),
        priorRows: [brunch, drinks],
      }),
    ).toEqual([
      { eventId: 'evt-brunch', eventTitle: 'Brunch', amount: 12 },
      { eventId: 'evt-drinks', eventTitle: 'Drinks', amount: 8 },
    ]);
  });

  it('matches an upgraded member to an earlier guest row with the same phone hash', () => {
    expect(
      matchPriorOutstanding({
        currentKeys: identityKeysForParticipant('member-1', 'hash-sam'),
        priorRows: [drinks],
      }),
    ).toEqual([{ eventId: 'evt-drinks', eventTitle: 'Drinks', amount: 8 }]);
  });

  it('does not match a different phone hash', () => {
    expect(
      matchPriorOutstanding({
        currentKeys: identityKeysForParticipant(null, 'hash-other'),
        priorRows: [brunch, drinks],
      }),
    ).toEqual([]);
  });

  it('returns nothing without identity keys', () => {
    expect(
      matchPriorOutstanding({
        currentKeys: identityKeysForParticipant(null, null),
        priorRows: [brunch],
      }),
    ).toEqual([]);
  });

  it('dedupes the same event matched by user id and phone hash', () => {
    expect(
      matchPriorOutstanding({
        currentKeys: ['user:member-1', 'phone:hash-sam'],
        priorRows: [brunch, { ...brunch, identityKeys: ['phone:hash-sam'] }],
      }),
    ).toEqual([{ eventId: 'evt-brunch', eventTitle: 'Brunch', amount: 12 }]);
  });

  it('sorts by event date then title', () => {
    expect(
      matchPriorOutstanding({
        currentKeys: ['user:member-1'],
        priorRows: [
          zebra,
          { ...drinks, identityKeys: ['user:member-1'] },
          apple,
        ],
      }).map((row) => row.eventTitle),
    ).toEqual(['Apple', 'Zebra', 'Drinks']);
  });
});

describe('loadPriorOutstandingByParticipantId', () => {
  beforeEach(() => {
    mockSupabase.__resetMock();
  });

  it('returns an empty map when there are no participants to check', async () => {
    const result = await loadPriorOutstandingByParticipantId({
      payerId: PAYER_ID,
      currency: 'USD',
      excludeEventId: CURRENT_EVENT,
      participants: [],
    });
    expect(result.size).toBe(0);
  });

  it('returns an empty map when the organiser has no previously sent events', async () => {
    mockSupabase.__pushMockResultForTable('events', { data: [], error: null });

    const result = await loadPriorOutstandingByParticipantId({
      payerId: PAYER_ID,
      currency: 'USD',
      excludeEventId: CURRENT_EVENT,
      participants: [{ participantId: 'part-1', userId: MEMBER_ID, guestPiiToken: null }],
    });
    expect(result.size).toBe(0);
  });

  it('ignores a current-event row accidentally returned without a title', async () => {
    mockSupabase.__pushMockResultForTable('events', {
      data: [{ id: CURRENT_EVENT }, { id: PRIOR_EVENT }],
      error: null,
    });

    const result = await loadPriorOutstandingByParticipantId({
      payerId: PAYER_ID,
      currency: 'USD',
      excludeEventId: CURRENT_EVENT,
      participants: [{ participantId: 'part-1', userId: MEMBER_ID, guestPiiToken: null }],
    });
    expect(result.size).toBe(0);
  });

  it('maps a member to earlier pending dues on a sent event and isolates another member', async () => {
    mockSupabase.__pushMockResultForTable('events', {
      data: [
        {
          id: PRIOR_EVENT,
          title: 'Brunch',
          created_at: '2026-01-01T00:00:00.000Z',
        },
      ],
      error: null,
    });
    mockSupabase.__pushMockResultForTable('participants', {
      data: [
        {
          event_id: PRIOR_EVENT,
          user_id: MEMBER_ID,
          guest_pii_token: null,
          amount_owed: 12.5,
          payment_status: 'pending',
          join_method: 'qr_app',
        },
        {
          event_id: PRIOR_EVENT,
          user_id: 'other-member',
          guest_pii_token: null,
          amount_owed: 99,
          payment_status: 'pending',
          join_method: 'qr_app',
        },
      ],
      error: null,
    });
    mockSupabase.__pushMockResultForTable('users', {
      data: [
        { id: MEMBER_ID, phone_hash: 'hash-jordan' },
        { id: 'other-member', phone_hash: 'hash-other' },
      ],
      error: null,
    });

    const result = await loadPriorOutstandingByParticipantId({
      payerId: PAYER_ID,
      currency: 'USD',
      excludeEventId: CURRENT_EVENT,
      participants: [
        { participantId: 'part-jordan', userId: MEMBER_ID, guestPiiToken: null },
        { participantId: 'part-sam', userId: 'cccccccc-cccc-cccc-cccc-cccccccccccc', guestPiiToken: null },
      ],
    });

    expect(result.get('part-jordan')).toEqual([
      { eventId: PRIOR_EVENT, eventTitle: 'Brunch', amount: 12.5 },
    ]);
    expect(result.has('part-sam')).toBe(false);
  });

  it('matches a guest by phone hash across guest_pii tokens', async () => {
    mockSupabase.__pushMockResultForTable('events', {
      data: [
        {
          id: PRIOR_EVENT,
          title: 'Brunch',
          created_at: '2026-01-01T00:00:00.000Z',
        },
      ],
      error: null,
    });
    mockSupabase.__pushMockResultForTable('participants', {
      data: [
        {
          event_id: PRIOR_EVENT,
          user_id: null,
          guest_pii_token: 'pii-old',
          amount_owed: 8,
          payment_status: 'disputed',
          join_method: 'manual_phone',
        },
      ],
      error: null,
    });
    mockSupabase.__pushMockResultForTable('guest_pii', {
      data: [
        { id: 'pii-old', phone_hash: 'hash-guest' },
        { id: 'pii-new', phone_hash: 'hash-guest' },
      ],
      error: null,
    });

    const result = await loadPriorOutstandingByParticipantId({
      payerId: PAYER_ID,
      currency: 'USD',
      excludeEventId: CURRENT_EVENT,
      participants: [
        { participantId: 'part-guest', userId: null, guestPiiToken: 'pii-new' },
      ],
    });

    expect(result.get('part-guest')).toEqual([
      { eventId: PRIOR_EVENT, eventTitle: 'Brunch', amount: 8 },
    ]);
  });

  it('includes unpaid groups with the same payer', async () => {
    const GROUP_ID = 'group-tahoe';
    mockSupabase.__pushMockResultForTable('events', { data: [], error: null });
    mockSupabase.__pushMockResultForTable('groups', {
      data: [{ id: GROUP_ID, title: 'Tahoe', created_at: '2026-02-01T00:00:00.000Z' }],
      error: null,
    });
    mockSupabase.__pushMockResultForTable('group_members', {
      data: [
        {
          group_id: GROUP_ID,
          user_id: MEMBER_ID,
          guest_pii_token: null,
          amount_owed: 42,
          payment_status: 'pending',
          join_method: 'qr_app',
        },
      ],
      error: null,
    });
    mockSupabase.__pushMockResultForTable('users', {
      data: [{ id: MEMBER_ID, phone_hash: 'hash-jordan' }],
      error: null,
    });

    const result = await loadPriorOutstandingByParticipantId({
      payerId: PAYER_ID,
      currency: 'USD',
      excludeEventId: CURRENT_EVENT,
      participants: [{ participantId: 'part-1', userId: MEMBER_ID, guestPiiToken: null }],
    });

    expect(result.get('part-1')).toEqual([
      { eventId: GROUP_ID, eventTitle: 'Tahoe', amount: 42 },
    ]);
  });

  it('excludes the current group id from prior outstanding', async () => {
    const CURRENT_GROUP = 'group-current';
    const OTHER_GROUP = 'group-other';
    mockSupabase.__pushMockResultForTable('events', { data: [], error: null });
    mockSupabase.__pushMockResultForTable('groups', {
      data: [
        { id: CURRENT_GROUP, title: 'Current', created_at: '2026-02-01T00:00:00.000Z' },
        { id: OTHER_GROUP, title: 'Earlier trip', created_at: '2026-01-01T00:00:00.000Z' },
      ],
      error: null,
    });
    mockSupabase.__pushMockResultForTable('group_members', {
      data: [
        {
          group_id: CURRENT_GROUP,
          user_id: MEMBER_ID,
          guest_pii_token: null,
          amount_owed: 99,
          payment_status: 'pending',
          join_method: 'qr_app',
        },
        {
          group_id: OTHER_GROUP,
          user_id: MEMBER_ID,
          guest_pii_token: null,
          amount_owed: 12,
          payment_status: 'pending',
          join_method: 'qr_app',
        },
      ],
      error: null,
    });
    mockSupabase.__pushMockResultForTable('users', {
      data: [{ id: MEMBER_ID, phone_hash: 'hash-jordan' }],
      error: null,
    });

    const result = await loadPriorOutstandingByParticipantId({
      payerId: PAYER_ID,
      currency: 'USD',
      excludeGroupId: CURRENT_GROUP,
      participants: [{ participantId: 'part-1', userId: MEMBER_ID, guestPiiToken: null }],
    });

    expect(result.get('part-1')).toEqual([
      { eventId: OTHER_GROUP, eventTitle: 'Earlier trip', amount: 12 },
    ]);
  });

  it('includes pending and disputed group shares only', async () => {
    const PENDING_GROUP = 'group-pending';
    const CONFIRMED_GROUP = 'group-confirmed';
    mockSupabase.__pushMockResultForTable('events', { data: [], error: null });
    mockSupabase.__pushMockResultForTable('groups', {
      data: [
        { id: PENDING_GROUP, title: 'Pending trip', created_at: '2026-01-02T00:00:00.000Z' },
        { id: CONFIRMED_GROUP, title: 'Paid trip', created_at: '2026-01-01T00:00:00.000Z' },
      ],
      error: null,
    });
    mockSupabase.__pushMockResultForTable('group_members', {
      data: [
        {
          group_id: PENDING_GROUP,
          user_id: MEMBER_ID,
          guest_pii_token: null,
          amount_owed: 10,
          payment_status: 'disputed',
          join_method: 'qr_app',
        },
        {
          group_id: CONFIRMED_GROUP,
          user_id: MEMBER_ID,
          guest_pii_token: null,
          amount_owed: 50,
          payment_status: 'confirmed',
          join_method: 'qr_app',
        },
      ],
      error: null,
    });
    mockSupabase.__pushMockResultForTable('users', {
      data: [{ id: MEMBER_ID, phone_hash: 'hash-jordan' }],
      error: null,
    });

    const result = await loadPriorOutstandingByParticipantId({
      payerId: PAYER_ID,
      currency: 'USD',
      participants: [{ participantId: 'part-1', userId: MEMBER_ID, guestPiiToken: null }],
    });

    expect(result.get('part-1')).toEqual([
      { eventId: PENDING_GROUP, eventTitle: 'Pending trip', amount: 10 },
    ]);
  });
});
