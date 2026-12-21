import { describe, expect, it } from '@jest/globals';
import fs from 'node:fs';
import path from 'node:path';

/**
 * Schema constraints for Groups (E14-S01).
 * Asserted against the migration SQL so CI does not require a live Postgres.
 * Live DB push is verified with supabase/scripts/verify-deployment-schema.sql.
 */
const REPO_ROOT = path.resolve(__dirname, '../../../../..');
const MIGRATION = path.join(REPO_ROOT, 'supabase', 'migrations', '20261221150000_groups.sql');

describe('groups schema constraints (E14-S01)', () => {
  const sql = fs.readFileSync(MIGRATION, 'utf8');

  it('rejects duplicate (group_id, user_id) via partial unique index', () => {
    expect(sql).toMatch(
      /CREATE UNIQUE INDEX IF NOT EXISTS idx_group_members_user_unique\s+ON public\.group_members \(group_id, user_id\)\s+WHERE user_id IS NOT NULL/s,
    );
  });

  it('rejects in-group events whose payer_id does not match the group', () => {
    expect(sql).toContain('CREATE OR REPLACE FUNCTION public.enforce_in_group_event_matches_group()');
    expect(sql).toContain('IF NEW.payer_id IS DISTINCT FROM parent_payer THEN');
    expect(sql).toContain("USING ERRCODE = '23514'");
    expect(sql).toContain('trg_events_in_group_matches_group');
  });

  it('blocks authenticated/anon writes to group_members.amount_owed (service-role only)', () => {
    expect(sql).toContain('REVOKE INSERT, UPDATE, DELETE ON TABLE public.group_members FROM anon, authenticated');
    expect(sql).toContain("'groups', 'group_members', 'group_join_tokens'");
    expect(sql).toContain('EXECUTE FUNCTION public.reject_client_row_mutation()');
  });

  it('allows NULL events.category and CHECK-rejects unknown slugs', () => {
    expect(sql).toContain('category IS NULL OR category IN (');
    expect(sql).not.toContain("'not_a_real_type'");
  });
});
