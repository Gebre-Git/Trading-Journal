-- Run this single SELECT in Supabase SQL Editor. Copy the markdown cell only.
-- Keep the application inventories in sync with setup.sql. Never export function
-- bodies, configuration, comments, application rows or storage object records.
WITH app AS (
  SELECT c.oid, c.relname AS tbl, c.relrowsecurity, c.relforcerowsecurity
  FROM pg_class c
  WHERE c.relnamespace = 'public'::regnamespace AND c.relkind IN ('r','p')
    AND c.relname IN ('accounts','profiles','settings','setup_checklist_items',
      'setups','tags','trade_exits','trade_screenshots','trade_timeline_events',
      'trades','trading_days')
), clients AS (
  SELECT oid, rolname FROM pg_roles WHERE rolname IN ('anon','authenticated')
), routines AS (
  SELECT p.oid, p.proname, p.prosecdef, l.lanname
  FROM pg_proc p JOIN pg_language l ON l.oid = p.prolang
  WHERE p.pronamespace = 'public'::regnamespace AND p.pronargs = 0
    AND p.proname IN ('calculate_balance','update_account_current_balance','provision_journal')
), cols AS MATERIALIZED (
  SELECT a.tbl, a.oid, c.attnum, c.attname,
    format('%I %s%s%s', c.attname, format_type(c.atttypid,c.atttypmod),
      CASE WHEN c.attnotnull THEN ' NOT NULL' ELSE '' END,
      CASE WHEN c.attgenerated <> '' THEN ' GENERATED ALWAYS AS (' ||
        pg_get_expr(d.adbin,d.adrelid) || ')' ||
        CASE c.attgenerated WHEN 's' THEN ' STORED' ELSE ' VIRTUAL' END
        WHEN d.oid IS NOT NULL THEN ' DEFAULT ' || pg_get_expr(d.adbin,d.adrelid)
        ELSE '' END) AS line
  FROM app a JOIN pg_attribute c ON c.attrelid = a.oid
  LEFT JOIN pg_attrdef d ON d.adrelid = a.oid AND d.adnum = c.attnum
  WHERE c.attnum > 0 AND NOT c.attisdropped
), privileges AS (
  -- Effective client permissions, including inherited and PUBLIC grants.
  SELECT a.tbl, r.rolname, k.ord,
    CASE WHEN has_table_privilege(r.oid,a.oid,k.perm) THEN k.perm
      WHEN k.perm IN ('SELECT','INSERT','UPDATE','REFERENCES') THEN
        k.perm || '(' || (SELECT string_agg(quote_ident(c.attname), ', ' ORDER BY c.attnum)
          FROM cols c WHERE c.oid = a.oid
            AND has_column_privilege(r.oid,a.oid,c.attnum,k.perm)) || ')'
    END AS perm
  FROM app a CROSS JOIN clients r CROSS JOIN
    unnest(ARRAY['SELECT','INSERT','UPDATE','DELETE','TRUNCATE','REFERENCES','TRIGGER'])
      WITH ORDINALITY k(perm,ord)
), policies AS (
  SELECT CASE WHEN schemaname = 'storage' THEN '~storage' ELSE tablename::text END AS tbl,
    format('POLICY %I %s %s TO %s%s%s', policyname, permissive, cmd,
      (SELECT string_agg(quote_ident(r), ', ' ORDER BY r COLLATE "C") FROM unnest(roles) r),
      coalesce(' USING ' || qual,''), coalesce(' CHECK ' || with_check,'')) AS line
  FROM pg_policies
  WHERE (schemaname = 'public' AND tablename IN (SELECT tbl FROM app))
     OR (schemaname = 'storage' AND tablename = 'objects'
         AND (policyname = 'own_trade_screenshots'
              OR position('trade-screenshots' IN concat(qual,with_check)) > 0))
), lines(tbl, seq, line) AS (
  SELECT tbl::text, 0, 'RLS ' || CASE WHEN relforcerowsecurity THEN 'forced'
    WHEN relrowsecurity THEN 'enabled' ELSE 'disabled' END FROM app
  UNION ALL
  SELECT tbl, 1, rolname || ': ' || coalesce(string_agg(perm, ', ' ORDER BY ord),'none')
    FROM privileges GROUP BY tbl, rolname
  UNION ALL SELECT tbl, 2, line FROM policies
  UNION ALL SELECT tbl, 10 + attnum, line FROM cols
  UNION ALL
  SELECT a.tbl, 2000, format('%I: %s', c.conname, pg_get_constraintdef(c.oid))
    FROM app a JOIN pg_constraint c ON c.conrelid = a.oid
    WHERE c.contype <> 'n' -- NOT NULL already appears on the column
  UNION ALL
  SELECT a.tbl, 2001, pg_get_indexdef(i.indexrelid)
    FROM app a JOIN pg_index i ON i.indrelid = a.oid
  UNION ALL
  SELECT coalesce(a.tbl::text,'~functions'), 2002, pg_get_triggerdef(t.oid) ||
    CASE t.tgenabled WHEN 'D' THEN ' [disabled]' WHEN 'A' THEN ' [always]'
      WHEN 'R' THEN ' [replica]' ELSE '' END
    FROM pg_trigger t LEFT JOIN app a ON a.oid = t.tgrelid
    WHERE NOT t.tgisinternal AND (a.oid IS NOT NULL OR
      (t.tgrelid = 'auth.users'::regclass AND t.tgfoid IN (SELECT oid FROM routines)))
  UNION ALL
  SELECT '~functions', 1, format('public.%I() RETURNS %s %s SECURITY %s; execute: %s',
    f.proname, pg_get_function_result(f.oid), f.lanname,
    CASE WHEN f.prosecdef THEN 'DEFINER' ELSE 'INVOKER' END,
    coalesce((SELECT string_agg(rolname, ', ' ORDER BY rolname COLLATE "C")
      FROM clients WHERE has_function_privilege(oid,f.oid,'EXECUTE')), 'none'))
    FROM routines f
  UNION ALL
  SELECT '~storage', 0, format('trade-screenshots: %s; bytes: %s; MIME: %s',
    CASE WHEN public THEN 'public' ELSE 'private' END, coalesce(file_size_limit::text,'unlimited'),
    coalesce((SELECT string_agg(m, ', ' ORDER BY m COLLATE "C")
      FROM unnest(allowed_mime_types) m),'any'))
    FROM storage.buckets WHERE id = 'trade-screenshots'
  UNION ALL
  SELECT '~storage', 1, 'storage.objects RLS ' ||
    CASE WHEN relrowsecurity THEN 'enabled' ELSE 'disabled' END
    FROM pg_class WHERE oid = 'storage.objects'::regclass
), sanitized AS MATERIALIZED (
  -- Tokenize whole SQL literals so adjacent expressions remain intact.
  SELECT tbl, seq, (SELECT string_agg(
    CASE WHEN left(part[1],1) <> '''' OR part[1] IN (
      $$''$$, $$'#64748b'$$, $$'$'$$, $$'15m'$$, $$'Active'$$, $$'Both'$$,
      $$'Draft'$$, $$'Light'$$, $$'London'$$, $$'Long'$$, $$'Neutral'$$,
      $$'Other'$$, $$'Personal'$$, $$'UTC'$$, $$'YYYY-MM-DD'$$, $$'Yes'$$,
      $$'{}'$$, $$'trade-screenshots'$$, $$'/_%'$$, $$'(^|/)[.]{1,2}(/|$)'$$
    ) THEN part[1] ELSE '''[redacted]''' END, '' ORDER BY pos)
    FROM regexp_matches(line, $re$'(?:[^']|'')*'|[^']+$re$, 'g')
      WITH ORDINALITY AS tokens(part,pos)) AS line
  FROM lines
), sections AS (
  SELECT tbl, '## ' || CASE tbl WHEN '~functions' THEN 'Functions and Auth triggers'
    WHEN '~storage' THEN 'Storage' ELSE 'public.' || tbl END ||
    E'\n\n```sql\n' || string_agg(regexp_replace(line, E'[\n\r\t] *',' ','g'),
      E'\n' ORDER BY seq, line COLLATE "C") || E'\n```' AS body
  FROM sanitized GROUP BY tbl
)
SELECT E'# Application schema\n\nGenerated by `supabase/export-schema.sql`. Do not edit.\n\n'
  || E'Columns are nullable unless marked NOT NULL. Permissions cover anon and authenticated. Unlisted SQL strings are redacted.\n\n'
  || string_agg(body, E'\n\n' ORDER BY tbl COLLATE "C") || E'\n' AS markdown
FROM sections;
