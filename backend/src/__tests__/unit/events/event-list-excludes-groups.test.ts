import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import { mockSupabase } from '../../mocks/supabase.mock';
import { listEvents } from '../../../modules/events/event.service';

const USER_ID = 'payer-user-1';

function eventChains(): Array<{ is: { mock: { calls: unknown[][] } } }> {
  return mockSupabase.from.mock.calls
    .map((call, index) =>
      call[0] === 'events'
        ? (mockSupabase.from.mock.results[index]?.value as {
            is: { mock: { calls: unknown[][] } };
          })
        : null,
    )
    .filter((chain): chain is { is: { mock: { calls: unknown[][] } } } => chain != null);
}

describe('listEvents excludes in-group events', () => {
  beforeEach(() => {
    mockSupabase.__resetMock();
    jest.restoreAllMocks();
  });

  it('filters group_id IS NULL for creator role', async () => {
    mockSupabase.__pushMockResultForTable('events', { data: [], error: null });

    await listEvents(USER_ID, { role: 'creator', limit: 10 });

    const chains = eventChains();
    expect(chains.length).toBeGreaterThan(0);
    for (const chain of chains) {
      expect(chain.is.mock.calls).toEqual(
        expect.arrayContaining([['group_id', null]]),
      );
    }
  });

  it('filters group_id IS NULL for all-role list including participant events', async () => {
    mockSupabase.__pushMockResultForTable('participants', { data: [], error: null });
    mockSupabase.__pushMockResultForTable('events', { data: [], error: null });

    await listEvents(USER_ID, { role: 'all', limit: 10 });

    const chains = eventChains();
    expect(chains.length).toBeGreaterThan(0);
    for (const chain of chains) {
      expect(chain.is.mock.calls).toEqual(
        expect.arrayContaining([['group_id', null]]),
      );
    }
  });
});
