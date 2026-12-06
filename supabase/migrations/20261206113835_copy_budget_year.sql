-- Copy a year's budget lines (account_budget) into the next year, preview first.
-- account_budget has no recurring flag, so one-time lines couldn't be told apart.
-- is_recurring marks them: false lines are listed in the preview and never copied.

ALTER TABLE public.account_budget
  ADD COLUMN IF NOT EXISTS is_recurring boolean NOT NULL DEFAULT true;

COMMENT ON COLUMN public.account_budget.is_recurring IS
  'false = one-time line for its year; copy_budget_year lists it and does not copy it.';

-- p_confirm = false: preview only, writes nothing.
-- p_confirm = true: writes. Refused while target-year lines conflict, unless p_replace.
-- p_skip_ids: extra source lines to treat as one-time for this copy.
CREATE OR REPLACE FUNCTION public.copy_budget_year(
  p_from_year integer,
  p_to_year   integer,
  p_confirm   boolean DEFAULT false,
  p_replace   boolean DEFAULT false,
  p_skip_ids  uuid[]  DEFAULT '{}'::uuid[]
) RETURNS jsonb
LANGUAGE plpgsql SECURITY INVOKER SET search_path TO 'public', 'pg_temp'
AS $$
DECLARE
  v_conflicts int;
  v_inserted  int := 0;
  v_replaced  int := 0;
  v_preview   jsonb;
  v_after     jsonb;
BEGIN
  IF NOT (current_user IN ('service_role', 'postgres') OR COALESCE(public.is_admin(), false)) THEN
    RAISE EXCEPTION 'copy_budget_year is admin-only';
  END IF;
  IF p_from_year IS NULL OR p_to_year IS NULL OR p_to_year <= p_from_year THEN
    RAISE EXCEPTION 'to_year must be after from_year';
  END IF;

  CREATE TEMP TABLE IF NOT EXISTS _cby_src (
    id uuid, qb_account_id text, account text, category text, m numeric[], notes text,
    is_recurring boolean, skip_reason text, target_id uuid, target_annual numeric
  ) ON COMMIT DROP;
  TRUNCATE _cby_src;

  INSERT INTO _cby_src
  SELECT b.id, b.qb_account_id,
         COALESCE(q.fully_qualified_name, q.name, b.qb_account_id),
         split_part(COALESCE(q.fully_qualified_name, q.name, 'Uncategorized'), ':', 1),
         ARRAY[COALESCE(b.jan,0),COALESCE(b.feb,0),COALESCE(b.mar,0),COALESCE(b.apr,0),
               COALESCE(b.may,0),COALESCE(b.jun,0),COALESCE(b.jul,0),COALESCE(b.aug,0),
               COALESCE(b.sep,0),COALESCE(b.oct,0),COALESCE(b.nov,0),COALESCE(b.dec,0)],
         b.notes, b.is_recurring,
         CASE WHEN NOT b.is_recurring THEN 'marked one-time'
              WHEN b.id = ANY (COALESCE(p_skip_ids, '{}')) THEN 'skipped for this copy' END,
         t.id,
         CASE WHEN t.id IS NOT NULL THEN
           COALESCE(t.jan,0)+COALESCE(t.feb,0)+COALESCE(t.mar,0)+COALESCE(t.apr,0)+COALESCE(t.may,0)+COALESCE(t.jun,0)
          +COALESCE(t.jul,0)+COALESCE(t.aug,0)+COALESCE(t.sep,0)+COALESCE(t.oct,0)+COALESCE(t.nov,0)+COALESCE(t.dec,0) END
  FROM account_budget b
  LEFT JOIN qb_account q ON q.qb_account_id = b.qb_account_id
  LEFT JOIN account_budget t ON t.qb_account_id = b.qb_account_id AND t.year = p_to_year
  WHERE b.year = p_from_year;

  SELECT count(*) INTO v_conflicts FROM _cby_src WHERE skip_reason IS NULL AND target_id IS NOT NULL;

  WITH copy AS (SELECT * FROM _cby_src WHERE skip_reason IS NULL)
  SELECT jsonb_build_object(
    'from_year', p_from_year,
    'to_year', p_to_year,
    'source_lines', (SELECT count(*) FROM _cby_src),
    'lines_to_copy', (SELECT count(*) FROM copy),
    'monthly_total', (SELECT to_jsonb(ARRAY(SELECT COALESCE(sum(m[i]),0) FROM copy, generate_series(1,12) i
                                            GROUP BY i ORDER BY i))),
    'annual_total', (SELECT COALESCE(sum(x), 0) FROM copy, unnest(m) x),
    'by_category', (SELECT COALESCE(jsonb_agg(jsonb_build_object(
                       'category', k.category, 'lines', k.lines,
                       'monthly', (SELECT to_jsonb(ARRAY(SELECT COALESCE(sum(c.m[i]),0) FROM copy c, generate_series(1,12) i
                                                          WHERE c.category = k.category GROUP BY i ORDER BY i))),
                       'annual', (SELECT sum(x) FROM copy c, unnest(c.m) x WHERE c.category = k.category))
                     ORDER BY k.category), '[]')
                    FROM (SELECT category, count(*) AS lines FROM copy GROUP BY category) k),
    'lines', (SELECT COALESCE(jsonb_agg(jsonb_build_object(
                 'id', id, 'account', account, 'category', category, 'monthly', to_jsonb(m),
                 'annual', (SELECT sum(x) FROM unnest(m) x), 'notes', notes, 'skip_reason', skip_reason,
                 'conflict', target_id IS NOT NULL) ORDER BY account), '[]') FROM _cby_src),
    'skipped', (SELECT COALESCE(jsonb_agg(jsonb_build_object(
                   'id', id, 'account', account, 'annual', (SELECT sum(x) FROM unnest(m) x), 'reason', skip_reason)
                 ORDER BY account), '[]') FROM _cby_src WHERE skip_reason IS NOT NULL),
    'conflicts', (SELECT COALESCE(jsonb_agg(jsonb_build_object(
                     'account', account, 'existing_annual', target_annual,
                     'new_annual', (SELECT sum(x) FROM unnest(m) x)) ORDER BY account), '[]')
                  FROM _cby_src WHERE skip_reason IS NULL AND target_id IS NOT NULL),
    'existing_target_lines', (SELECT count(*) FROM account_budget WHERE year = p_to_year)
  ) INTO v_preview;

  IF NOT p_confirm THEN
    RETURN v_preview || jsonb_build_object('written', false);
  END IF;

  IF v_conflicts > 0 AND NOT p_replace THEN
    RETURN v_preview || jsonb_build_object('written', false,
      'error', format('%s line(s) already exist in %s. Re-run with replace to overwrite them.', v_conflicts, p_to_year));
  END IF;

  UPDATE account_budget t SET
    jan = s.m[1], feb = s.m[2], mar = s.m[3], apr = s.m[4], may = s.m[5], jun = s.m[6],
    jul = s.m[7], aug = s.m[8], sep = s.m[9], oct = s.m[10], nov = s.m[11], dec = s.m[12],
    notes = s.notes, is_recurring = true, updated_at = now()
  FROM _cby_src s
  WHERE s.skip_reason IS NULL AND t.id = s.target_id;
  GET DIAGNOSTICS v_replaced = ROW_COUNT;

  INSERT INTO account_budget (qb_account_id, year, jan, feb, mar, apr, may, jun, jul, aug, sep, oct, nov, dec,
                              notes, is_recurring, created_by)
  SELECT qb_account_id, p_to_year, m[1], m[2], m[3], m[4], m[5], m[6], m[7], m[8], m[9], m[10], m[11], m[12],
         notes, true, auth.uid()
  FROM _cby_src WHERE skip_reason IS NULL AND target_id IS NULL;
  GET DIAGNOSTICS v_inserted = ROW_COUNT;

  -- Totals for the target year as it now stands (includes lines that were already there).
  SELECT jsonb_build_object(
    'lines', count(*),
    'monthly', to_jsonb(ARRAY[sum(COALESCE(jan,0)), sum(COALESCE(feb,0)), sum(COALESCE(mar,0)), sum(COALESCE(apr,0)),
                              sum(COALESCE(may,0)), sum(COALESCE(jun,0)), sum(COALESCE(jul,0)), sum(COALESCE(aug,0)),
                              sum(COALESCE(sep,0)), sum(COALESCE(oct,0)), sum(COALESCE(nov,0)), sum(COALESCE(dec,0))]))
  INTO v_after FROM account_budget WHERE year = p_to_year;

  RETURN v_preview || jsonb_build_object('written', true, 'inserted', v_inserted, 'replaced', v_replaced,
                                         'target_year_totals', v_after);
END;
$$;

-- Grants: don't inherit the defaults, state what the app uses.
REVOKE ALL ON FUNCTION public.copy_budget_year(integer, integer, boolean, boolean, uuid[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.copy_budget_year(integer, integer, boolean, boolean, uuid[]) TO authenticated;
GRANT EXECUTE ON FUNCTION public.copy_budget_year(integer, integer, boolean, boolean, uuid[]) TO service_role;
