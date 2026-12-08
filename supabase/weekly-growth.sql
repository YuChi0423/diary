-- Weekly Growth: additive migration, NOT automatically applied.
-- Run only in an explicitly approved project after reviewing target/backup.
-- Existing diaries and reminder workflow are untouched.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';

CREATE TABLE public.weekly_growth (
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  week_start date NOT NULL CHECK (extract(isodow FROM week_start) = 1),
  data jsonb NOT NULL CHECK (jsonb_typeof(data) = 'object'),
  revision bigint NOT NULL DEFAULT 1 CHECK (revision > 0),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, week_start)
);

CREATE FUNCTION public.weekly_growth_revision()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER
SET search_path = pg_catalog
AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF NEW.user_id IS DISTINCT FROM OLD.user_id OR NEW.week_start IS DISTINCT FROM OLD.week_start THEN
      RAISE EXCEPTION 'Weekly Growth identity is immutable';
    END IF;
    NEW.revision := OLD.revision + 1;
  ELSE
    NEW.revision := 1;
  END IF;
  NEW.updated_at := clock_timestamp();
  RETURN NEW;
END;
$$;

CREATE TRIGGER weekly_growth_revision
BEFORE INSERT OR UPDATE ON public.weekly_growth
FOR EACH ROW EXECUTE FUNCTION public.weekly_growth_revision();

ALTER TABLE public.weekly_growth ENABLE ROW LEVEL SECURITY;
CREATE POLICY weekly_growth_select ON public.weekly_growth FOR SELECT TO authenticated USING (auth.uid() = user_id);
CREATE POLICY weekly_growth_insert ON public.weekly_growth FOR INSERT TO authenticated WITH CHECK (auth.uid() = user_id);
CREATE POLICY weekly_growth_update ON public.weekly_growth FOR UPDATE TO authenticated USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);
CREATE POLICY weekly_growth_delete ON public.weekly_growth FOR DELETE TO authenticated USING (auth.uid() = user_id);

REVOKE ALL PRIVILEGES ON TABLE public.weekly_growth FROM PUBLIC, anon, authenticated RESTRICT;
GRANT SELECT, DELETE ON TABLE public.weekly_growth TO authenticated;
GRANT INSERT (user_id, week_start, data) ON TABLE public.weekly_growth TO authenticated;
GRANT UPDATE (data) ON TABLE public.weekly_growth TO authenticated;
REVOKE ALL PRIVILEGES ON FUNCTION public.weekly_growth_revision() FROM PUBLIC, anon, authenticated;

DO $$
BEGIN
  IF NOT (SELECT relrowsecurity FROM pg_class WHERE oid = 'public.weekly_growth'::regclass) THEN
    RAISE EXCEPTION 'RLS assertion failed';
  END IF;
  IF has_table_privilege('anon', 'public.weekly_growth', 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,TRIGGER,REFERENCES')
    OR has_table_privilege('authenticated', 'public.weekly_growth', 'TRUNCATE,TRIGGER,REFERENCES') THEN
    RAISE EXCEPTION 'Privilege assertion failed';
  END IF;
END;
$$;
COMMIT;

-- Rollback strategy: disable the new Weekly Growth navigation/client only.
-- Keep this additive table and all user records intact. Do not DROP a table
-- containing weekly reflections. Any data removal requires separate approval.
