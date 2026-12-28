import { describe, expect, it, afterEach } from '@jest/globals';
import cors from 'cors';
import express from 'express';
import request from 'supertest';
import {
  assertRedisConfiguredForAppEnv,
  getConfig,
  loadConfig,
  normalizeWebOrigin,
  resetConfigForTests,
  resolveAppDomainConfig,
  resolveAppUrl,
} from '../../../infrastructure/config';

describe('config', () => {
  afterEach(() => {
    resetConfigForTests();
  });

  it('normalizeWebOrigin adds https for domain-only values', () => {
    expect(normalizeWebOrigin('letssplyt.app')).toBe('https://letssplyt.app');
    expect(normalizeWebOrigin('https://staging.letssplyt.com')).toBe(
      'https://staging.letssplyt.com',
    );
    expect(normalizeWebOrigin('http://localhost:3000/')).toBe('http://localhost:3000');
  });

  it('resolveAppDomainConfig allows localhost fallback in development', () => {
    const result = resolveAppDomainConfig(undefined, 'development');
    expect(result.appBaseUrl).toBe('http://localhost:3000');
    expect(result.corsOrigins).toEqual(['http://localhost:3000']);
  });

  it('resolveAppDomainConfig requires APP_DOMAIN in production', () => {
    expect(() => resolveAppDomainConfig(undefined, 'production')).toThrow(/APP_DOMAIN is required/);
  });

  it('resolveAppUrl requires APP_URL in staging when unset', () => {
    expect(() => resolveAppUrl(undefined, 'staging', 'https://letssplyt.app')).toThrow(
      /APP_URL is required/,
    );
  });

  it('loadConfig parses comma-separated CORS origins', () => {
    const config = loadConfig({
      APP_ENV: 'development',
      APP_DOMAIN: 'letssplyt.app,https://admin.letssplyt.app',
      APP_URL: 'https://letssplyt.app',
    });

    expect(config.corsOrigins).toEqual([
      'https://letssplyt.app',
      'https://admin.letssplyt.app',
    ]);
    expect(config.appBaseUrl).toBe('https://letssplyt.app');
    expect(config.appUrl).toBe('https://letssplyt.app');
  });

  it('resolveAppDomainConfig rejects localhost fallback in staging', () => {
    expect(() => resolveAppDomainConfig(undefined, 'staging')).toThrow(/APP_DOMAIN is required/);
  });

  it('assertRedisConfiguredForAppEnv requires Redis in production', () => {
    expect(() => assertRedisConfiguredForAppEnv('production', {})).toThrow(
      /UPSTASH_REDIS_REST_URL/,
    );
  });

  it('loadConfig requires Redis in production', () => {
    expect(() =>
      loadConfig({
        APP_ENV: 'production',
        APP_DOMAIN: 'letssplyt.com',
        APP_URL: 'https://letssplyt.com',
      }),
    ).toThrow(/UPSTASH_REDIS_REST_URL/);
  });

  it('loadConfig accepts production when Redis env is set', () => {
    const config = loadConfig({
      APP_ENV: 'production',
      APP_DOMAIN: 'letssplyt.com',
      APP_URL: 'https://letssplyt.com',
      UPSTASH_REDIS_REST_URL: 'https://example.upstash.io',
      UPSTASH_REDIS_REST_TOKEN: 'test-token',
    });
    expect(config.appEnv).toBe('production');
  });

  it('CORS accepts browser Origin matching normalized domain-only APP_DOMAIN', async () => {
    resetConfigForTests();
    loadConfig({
      APP_ENV: 'development',
      APP_DOMAIN: 'letssplyt.app',
      APP_URL: 'https://letssplyt.app',
    });

    const app = express();
    app.use(
      cors({
        origin: getConfig().corsOrigins,
        credentials: true,
      }),
    );
    app.get('/ping', (_req, res) => {
      res.json({ ok: true });
    });

    const allowed = await request(app)
      .get('/ping')
      .set('Origin', 'https://letssplyt.app');
    expect(allowed.headers['access-control-allow-origin']).toBe('https://letssplyt.app');

    const blocked = await request(app)
      .get('/ping')
      .set('Origin', 'https://evil.example');
    expect(blocked.headers['access-control-allow-origin']).toBeUndefined();
  });
});
