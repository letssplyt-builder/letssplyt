import { describe, expect, it } from '@jest/globals';
import { parseJoinPath } from '../../../navigation/joinDeepLink';

describe('parseJoinPath', () => {
  it('routes /join/g/:token as a group join, not an event join', () => {
    expect(parseJoinPath('/join/g/trip-token-abc')).toEqual({
      kind: 'group',
      token: 'trip-token-abc',
    });
    expect(parseJoinPath('join/g/trip-token-abc')).toEqual({
      kind: 'group',
      token: 'trip-token-abc',
    });
  });

  it('does not treat the g segment as an event token', () => {
    expect(parseJoinPath('/join/g')).toBeNull();
    expect(parseJoinPath('/join/g/')).toBeNull();
  });

  it('routes /join/:token as an event join', () => {
    expect(parseJoinPath('/join/event-token-xyz')).toEqual({
      kind: 'event',
      token: 'event-token-xyz',
    });
  });
});
