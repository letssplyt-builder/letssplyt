-- DESCRIPTION: Groups / trips (E14-S01). Independent of standalone events.
--              tables: groups, group_join_tokens, group_members;
--              events.group_id + events.category; RLS + service-role write lock;
--              Realtime on groups + group_members.
-- ROLLBACK:    ALTER PUBLICATION supabase_realtime DROP TABLE group_members;
--              ALTER PUBLICATION supabase_realtime DROP TABLE groups;
--              ALTER TABLE public.events DROP COLUMN IF EXISTS group_id;
--              ALTER TABLE public.events DROP COLUMN IF EXISTS category;
--              DROP TABLE IF EXISTS public.group_members;
--              DROP TABLE IF EXISTS public.group_join_tokens;
--              DROP TABLE IF EXISTS public.groups;
--              DROP FUNCTION IF EXISTS public.enforce_in_group_event_matches_group();
--              DROP FUNCTION IF EXISTS public.enforce_in_group_participant_is_member();
-- TESTED IN STAGING: (not yet)

-- ─── 1. groups ──────────────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS public.groups (
  id                  UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  payer_id            UUID        NOT NULL REFERENCES public.users(id),
  title               TEXT        NOT NULL,
  currency            TEXT        NOT NULL DEFAULT 'USD',
  status              TEXT        NOT NULL DEFAULT 'open' CHECK (status IN (
                    'open',
                    'sent',
                    'settled',
                    'archived'
                  )),
  messages_sent_at    TIMESTAMPTZ,
  fully_settled_at    TIMESTAMPTZ,
  deleted_at          TIMESTAMPTZ,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_groups_payer_id ON public.groups (payer_id);
CREATE INDEX IF NOT EXISTS idx_groups_status ON public.groups (status);

CREATE OR REPLACE FUNCTION public.set_updated_at()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_groups_updated_at ON public.groups;
CREATE TRIGGER trg_groups_updated_at
  BEFORE UPDATE ON public.groups
  FOR EACH ROW
  EXECUTE FUNCTION public.set_updated_at();

-- ─── 2. group_join_tokens (no 24h TTL — expires_at NULL until Send deactivates)

CREATE TABLE IF NOT EXISTS public.group_join_tokens (
  id          UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  group_id    UUID        NOT NULL REFERENCES public.groups(id) ON DELETE CASCADE,
  token       TEXT        NOT NULL UNIQUE,
  expires_at  TIMESTAMPTZ,
  is_active   BOOLEAN     NOT NULL DEFAULT TRUE,
  revoked_at  TIMESTAMPTZ,
  scan_count  INT         NOT NULL DEFAULT 0,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_group_join_tokens_group ON public.group_join_tokens (group_id);
CREATE INDEX IF NOT EXISTS idx_group_join_tokens_token ON public.group_join_tokens (token)
  WHERE is_active = TRUE;

-- ─── 3. group_members (roster + group-level settlement) ─────────────────────

CREATE TABLE IF NOT EXISTS public.group_members (
  id                      UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  group_id                UUID        NOT NULL REFERENCES public.groups(id) ON DELETE CASCADE,
  user_id                 UUID        REFERENCES public.users(id),
  guest_pii_token         UUID        REFERENCES public.guest_pii(id) ON DELETE SET NULL,
  display_name            TEXT        NOT NULL,
  join_method             TEXT        NOT NULL CHECK (join_method IN (
                    'qr_app',
                    'qr_web',
                    'manual_phone',
                    'manual_name_only'
                  )),
  country_code            TEXT,
  amount_owed             NUMERIC(12,3),
  payment_status          TEXT        NOT NULL DEFAULT 'pending' CHECK (payment_status IN (
                    'pending',
                    'self_reported',
                    'payer_marked',
                    'confirmed',
                    'disputed',
                    'opted_out',
                    'settled'
                  )),
  breakdown_token         TEXT,
  dispute_reason          TEXT,
  disputed_at             TIMESTAMPTZ,
  disputed_by_user_id     UUID        REFERENCES public.users(id),
  message_sent_at         TIMESTAMPTZ,
  message_delivered_at    TIMESTAMPTZ,
  message_failed          BOOLEAN     NOT NULL DEFAULT FALSE,
  message_channel         TEXT        CHECK (message_channel IN ('sms', 'whatsapp')),
  payment_link_tapped_at  TIMESTAMPTZ,
  self_reported_at        TIMESTAMPTZ,
  self_reported_method    TEXT,
  confirmed_at            TIMESTAMPTZ,
  payer_marked_at         TIMESTAMPTZ,
  created_at              TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at              TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_group_members_user_unique
  ON public.group_members (group_id, user_id)
  WHERE user_id IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS idx_group_members_guest_unique
  ON public.group_members (group_id, guest_pii_token)
  WHERE guest_pii_token IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS idx_group_members_breakdown_token
  ON public.group_members (breakdown_token)
  WHERE breakdown_token IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_group_members_group ON public.group_members (group_id);
CREATE INDEX IF NOT EXISTS idx_group_members_status ON public.group_members (payment_status);

DROP TRIGGER IF EXISTS trg_group_members_updated_at ON public.group_members;
CREATE TRIGGER trg_group_members_updated_at
  BEFORE UPDATE ON public.group_members
  FOR EACH ROW
  EXECUTE FUNCTION public.set_updated_at();

-- ─── 4. events.group_id + events.category ───────────────────────────────────

ALTER TABLE public.events
  ADD COLUMN IF NOT EXISTS group_id UUID REFERENCES public.groups(id) ON DELETE CASCADE;

ALTER TABLE public.events
  ADD COLUMN IF NOT EXISTS category TEXT;

ALTER TABLE public.events
  DROP CONSTRAINT IF EXISTS events_category_check;

ALTER TABLE public.events
  ADD CONSTRAINT events_category_check CHECK (
    category IS NULL OR category IN (
      'food',
      'drinks',
      'coffee',
      'groceries',
      'snacks',
      'accommodation',
      'hotel',
      'airbnb',
      'flight',
      'train',
      'bus',
      'ferry',
      'car_rental',
      'taxi',
      'rideshare',
      'fuel',
      'parking',
      'tolls',
      'activities',
      'tickets',
      'nightlife',
      'shopping',
      'gifts',
      'insurance',
      'fees',
      'tips',
      'other'
    )
  );

CREATE INDEX IF NOT EXISTS idx_events_group_id ON public.events (group_id)
  WHERE group_id IS NOT NULL;

-- In-group events must share payer_id and currency with the parent group.
CREATE OR REPLACE FUNCTION public.enforce_in_group_event_matches_group()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  parent_payer UUID;
  parent_currency TEXT;
BEGIN
  IF NEW.group_id IS NULL THEN
    RETURN NEW;
  END IF;

  SELECT payer_id, currency
    INTO parent_payer, parent_currency
    FROM public.groups
   WHERE id = NEW.group_id;

  IF parent_payer IS NULL THEN
    RAISE EXCEPTION 'in-group event group_id does not exist'
      USING ERRCODE = '23503';
  END IF;

  IF NEW.payer_id IS DISTINCT FROM parent_payer THEN
    RAISE EXCEPTION 'in-group event payer_id must equal groups.payer_id'
      USING ERRCODE = '23514';
  END IF;

  IF NEW.currency IS DISTINCT FROM parent_currency THEN
    RAISE EXCEPTION 'in-group event currency must equal groups.currency'
      USING ERRCODE = '23514';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_events_in_group_matches_group ON public.events;
CREATE TRIGGER trg_events_in_group_matches_group
  BEFORE INSERT OR UPDATE OF group_id, payer_id, currency ON public.events
  FOR EACH ROW
  EXECUTE FUNCTION public.enforce_in_group_event_matches_group();

-- In-group event participants with user_id / guest_pii_token must be group members.
CREATE OR REPLACE FUNCTION public.enforce_in_group_participant_is_member()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  event_group UUID;
BEGIN
  SELECT group_id INTO event_group FROM public.events WHERE id = NEW.event_id;
  IF event_group IS NULL THEN
    RETURN NEW;
  END IF;

  IF NEW.user_id IS NOT NULL THEN
    IF NOT EXISTS (
      SELECT 1 FROM public.group_members
       WHERE group_id = event_group AND user_id = NEW.user_id
    ) THEN
      RAISE EXCEPTION 'in-group event participant user_id must be a group_member'
        USING ERRCODE = '23514';
    END IF;
  END IF;

  IF NEW.guest_pii_token IS NOT NULL THEN
    IF NOT EXISTS (
      SELECT 1 FROM public.group_members
       WHERE group_id = event_group AND guest_pii_token = NEW.guest_pii_token
    ) THEN
      RAISE EXCEPTION 'in-group event participant guest must be a group_member'
        USING ERRCODE = '23514';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_participants_in_group_member ON public.participants;
CREATE TRIGGER trg_participants_in_group_member
  BEFORE INSERT OR UPDATE OF event_id, user_id, guest_pii_token ON public.participants
  FOR EACH ROW
  EXECUTE FUNCTION public.enforce_in_group_participant_is_member();

-- ─── 5. RLS ─────────────────────────────────────────────────────────────────

-- SECURITY DEFINER so group_members policies do not recurse on themselves.
CREATE OR REPLACE FUNCTION public.user_group_ids()
RETURNS SETOF uuid
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT group_id FROM public.group_members WHERE user_id = auth.uid()
$$;

REVOKE ALL ON FUNCTION public.user_group_ids() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.user_group_ids() TO authenticated;

ALTER TABLE public.groups ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.group_join_tokens ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.group_members ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "groups_select_payer" ON public.groups;
CREATE POLICY "groups_select_payer" ON public.groups
  FOR SELECT
  USING (payer_id = auth.uid());

DROP POLICY IF EXISTS "groups_select_member" ON public.groups;
CREATE POLICY "groups_select_member" ON public.groups
  FOR SELECT
  USING (id IN (SELECT public.user_group_ids()));

DROP POLICY IF EXISTS "group_members_select_payer" ON public.group_members;
CREATE POLICY "group_members_select_payer" ON public.group_members
  FOR SELECT
  USING (
    group_id IN (SELECT id FROM public.groups WHERE payer_id = auth.uid())
  );

DROP POLICY IF EXISTS "group_members_select_member" ON public.group_members;
CREATE POLICY "group_members_select_member" ON public.group_members
  FOR SELECT
  USING (group_id IN (SELECT public.user_group_ids()));

DROP POLICY IF EXISTS "group_join_tokens_select_payer" ON public.group_join_tokens;
CREATE POLICY "group_join_tokens_select_payer" ON public.group_join_tokens
  FOR SELECT
  USING (
    group_id IN (SELECT id FROM public.groups WHERE payer_id = auth.uid())
  );

DROP POLICY IF EXISTS "events_select_group_member" ON public.events;
CREATE POLICY "events_select_group_member" ON public.events
  FOR SELECT
  USING (group_id IN (SELECT public.user_group_ids()));

DROP POLICY IF EXISTS "participants_select_group_member" ON public.participants;
CREATE POLICY "participants_select_group_member" ON public.participants
  FOR SELECT
  USING (
    event_id IN (
      SELECT e.id FROM public.events e
      WHERE e.group_id IN (SELECT public.user_group_ids())
    )
  );

GRANT SELECT ON TABLE public.groups TO authenticated;
GRANT SELECT ON TABLE public.group_members TO authenticated;
GRANT SELECT ON TABLE public.group_join_tokens TO authenticated;

REVOKE INSERT, UPDATE, DELETE ON TABLE public.groups FROM anon, authenticated;
REVOKE INSERT, UPDATE, DELETE ON TABLE public.group_members FROM anon, authenticated;
REVOKE INSERT, UPDATE, DELETE ON TABLE public.group_join_tokens FROM anon, authenticated;

GRANT ALL ON TABLE public.groups TO service_role;
GRANT ALL ON TABLE public.group_members TO service_role;
GRANT ALL ON TABLE public.group_join_tokens TO service_role;

-- Service-role write lock (same as 20260925120000_lock_client_writes_to_service_role)
DO $$
DECLARE
  tbl text;
BEGIN
  FOREACH tbl IN ARRAY ARRAY['groups', 'group_members', 'group_join_tokens']
  LOOP
    EXECUTE format(
      'DROP TRIGGER IF EXISTS trg_%I_service_role_writes ON public.%I',
      tbl,
      tbl
    );
    EXECUTE format(
      'CREATE TRIGGER trg_%I_service_role_writes
         BEFORE INSERT OR UPDATE OR DELETE ON public.%I
         FOR EACH ROW
         EXECUTE FUNCTION public.reject_client_row_mutation()',
      tbl,
      tbl
    );
  END LOOP;
END $$;

-- ─── 6. Realtime ────────────────────────────────────────────────────────────

DO $$
BEGIN
  ALTER PUBLICATION supabase_realtime ADD TABLE public.groups;
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

DO $$
BEGIN
  ALTER PUBLICATION supabase_realtime ADD TABLE public.group_members;
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;
