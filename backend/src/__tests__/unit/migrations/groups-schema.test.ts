import { describe, expect, it } from '@jest/globals';
import fs from 'node:fs';
import path from 'node:path';
import {
  GROUP_EVENT_CATEGORIES,
  GROUP_EVENT_CATEGORY_CHOICES,
} from '@letssplyt/shared/group.types';

const REPO_ROOT = path.resolve(__dirname, '../../../../..');
const MIGRATION = path.join(REPO_ROOT, 'supabase', 'migrations', '20261221150000_groups.sql');
const MIGRATIONS_DIR = path.join(REPO_ROOT, 'supabase', 'migrations');
const SPEC = path.join(REPO_ROOT, 'docs', '14-Groups.md');

function extractCategorySlugsFromSql(sql: string): string[] {
  const check = sql.match(/ADD CONSTRAINT events_category_check CHECK \(([\s\S]*?)\);/);
  if (!check) {
    return [];
  }
  return [...check[1].matchAll(/'([a-z_]+)'/g)].map((m) => m[1]);
}

function latestCategoryCheckSlugs(): string[] {
  const files = fs
    .readdirSync(MIGRATIONS_DIR)
    .filter((file) => file.endsWith('.sql'))
    .sort();
  let slugs: string[] = [];
  for (const file of files) {
    const extracted = extractCategorySlugsFromSql(
      fs.readFileSync(path.join(MIGRATIONS_DIR, file), 'utf8'),
    );
    if (extracted.length > 0) {
      slugs = extracted;
    }
  }
  if (slugs.length === 0) {
    throw new Error('events_category_check not found in migrations');
  }
  return slugs;
}

function extractPickerSlugsFromSpec(markdown: string): string[] {
  const section = markdown.split('## 9. Optional event categories')[1]?.split('## 10.')[0];
  if (!section) {
    throw new Error('docs/14-Groups.md §9 not found');
  }
  const picker = section.split('**Picker')[1]?.split('Adding a slug')[0];
  if (!picker) {
    throw new Error('picker list not found in docs/14-Groups.md §9');
  }
  const inline = picker.match(/`([a-z]+)`/g);
  if (!inline) {
    throw new Error('no picker slugs in docs/14-Groups.md §9');
  }
  return [...new Set(inline.map((s) => s.slice(1, -1)))];
}

describe('E14-S01 groups schema migration', () => {
  const sql = fs.readFileSync(MIGRATION, 'utf8');
  const spec = fs.readFileSync(SPEC, 'utf8');

  it('binds updated_at triggers to public.set_updated_at', () => {
    expect(sql).toContain('EXECUTE FUNCTION public.set_updated_at()');
  });

  it('creates groups, group_join_tokens, and group_members', () => {
    expect(sql).toContain('CREATE TABLE IF NOT EXISTS public.groups');
    expect(sql).toContain('CREATE TABLE IF NOT EXISTS public.group_join_tokens');
    expect(sql).toContain('CREATE TABLE IF NOT EXISTS public.group_members');
  });

  it('adds events.group_id and events.category', () => {
    expect(sql).toContain('ADD COLUMN IF NOT EXISTS group_id UUID REFERENCES public.groups(id) ON DELETE CASCADE');
    expect(sql).toContain('ADD COLUMN IF NOT EXISTS category TEXT');
  });

  it('unique-indexes one user and one guest per group', () => {
    expect(sql).toContain('idx_group_members_user_unique');
    expect(sql).toContain('ON public.group_members (group_id, user_id)');
    expect(sql).toContain('idx_group_members_guest_unique');
    expect(sql).toContain('ON public.group_members (group_id, guest_pii_token)');
  });

  it('join tokens allow NULL expires_at (no 24h TTL)', () => {
    expect(sql).toMatch(/expires_at\s+TIMESTAMPTZ,/);
    expect(sql).not.toMatch(/expires_at\s+TIMESTAMPTZ\s+NOT NULL/);
  });

  it('category CHECK list matches GROUP_EVENT_CATEGORIES (additive across migrations)', () => {
    expect(latestCategoryCheckSlugs()).toEqual([...GROUP_EVENT_CATEGORIES]);
  });

  it('picker majors in docs/14-Groups.md §9 match GROUP_EVENT_CATEGORY_CHOICES', () => {
    expect(extractPickerSlugsFromSpec(spec)).toEqual([...GROUP_EVENT_CATEGORY_CHOICES]);
    expect(GROUP_EVENT_CATEGORY_CHOICES.every((slug) => GROUP_EVENT_CATEGORIES.includes(slug))).toBe(
      true,
    );
  });

  it('enforces in-group event payer_id and currency against the parent group', () => {
    expect(sql).toContain('enforce_in_group_event_matches_group');
    expect(sql).toContain('in-group event payer_id must equal groups.payer_id');
    expect(sql).toContain('in-group event currency must equal groups.currency');
  });

  it('locks client writes on group tables via reject_client_row_mutation', () => {
    expect(sql).toContain("'groups', 'group_members', 'group_join_tokens'");
    expect(sql).toContain('EXECUTE FUNCTION public.reject_client_row_mutation()');
    expect(sql).toContain('REVOKE INSERT, UPDATE, DELETE ON TABLE public.group_members FROM anon, authenticated');
    expect(sql).toContain('GRANT ALL ON TABLE public.group_members TO service_role');
  });

  it('publishes groups and group_members to supabase_realtime', () => {
    expect(sql).toContain('ALTER PUBLICATION supabase_realtime ADD TABLE public.groups');
    expect(sql).toContain('ALTER PUBLICATION supabase_realtime ADD TABLE public.group_members');
  });
});
