import { describe, expect, it } from '@jest/globals';
import { isExpoRuntimeUrl, parseJoinPath } from '../../../navigation/joinDeepLink';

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

describe('isExpoRuntimeUrl', () => {
  it('ignores Expo development-client launch URLs', () => {
    expect(
      isExpoRuntimeUrl(
        'exp+letssplyt://expo-development-client/?url=http%3A%2F%2F10.0.0.133%3A8081',
      ),
    ).toBe(true);
    expect(isExpoRuntimeUrl('exp://10.0.0.133:8081')).toBe(true);
  });

  it('does not ignore real join links', () => {
    expect(isExpoRuntimeUrl('https://letssplyt.com/join/g/trip-token')).toBe(false);
    expect(isExpoRuntimeUrl('letssplyt://join/abc')).toBe(false);
  });
});
