import { beforeEach, describe, expect, it } from '@jest/globals';
import { useJoinStore } from '../../../store/joinStore';

describe('joinStore', () => {
  beforeEach(() => {
    useJoinStore.getState().clearPendingJoinToken();
  });

  it('preserves group kind when PhoneEntry re-sets the same token without a kind', () => {
    useJoinStore.getState().setPendingJoinToken('trip-token', 'group');
    useJoinStore.getState().setPendingJoinToken('trip-token');

    expect(useJoinStore.getState().pendingJoinToken).toBe('trip-token');
    expect(useJoinStore.getState().pendingJoinKind).toBe('group');
  });
});
