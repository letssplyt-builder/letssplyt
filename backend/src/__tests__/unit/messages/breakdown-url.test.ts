import { afterEach, describe, expect, it } from '@jest/globals';
import {
  BREAKDOWN_TOKEN_BYTE_LENGTH,
  buildGroupBreakdownUrl,
  buildShortBreakdownUrl,
  generateBreakdownTokenValue,
} from '../../../modules/messages/breakdown-url';
import { resetConfigForTests } from '../../../infrastructure/config';

describe('breakdown-url', () => {
  const originalAppDomain = process.env.APP_DOMAIN;

  afterEach(() => {
    process.env.APP_DOMAIN = originalAppDomain;
    resetConfigForTests();
  });

  it('generates 12-character base64url tokens', () => {
    const token = generateBreakdownTokenValue();
    expect(token.length).toBe(12);
    expect(BREAKDOWN_TOKEN_BYTE_LENGTH).toBe(9);
  });

  it('buildShortBreakdownUrl uses APP_DOMAIN with /s/ path', () => {
    process.env.APP_DOMAIN = 'letssplyt.app';

    expect(buildShortBreakdownUrl('abc123token12')).toBe(
      'https://letssplyt.app/s/abc123token12',
    );
  });

  it('buildGroupBreakdownUrl uses APP_DOMAIN with /s/g/ path', () => {
    process.env.APP_DOMAIN = 'letssplyt.app';

    expect(buildGroupBreakdownUrl('abc123token12')).toBe(
      'https://letssplyt.app/s/g/abc123token12',
    );
  });
});
