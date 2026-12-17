-- Read only. Capture results privately before approval and compare after.
SELECT current_database(), current_user, current_setting('server_version') AS version;
SELECT c.relname, pg_get_userbyid(c.relowner) AS owner, c.relrowsecurity AS rls,
       c.relforcerowsecurity AS forced, c.relacl AS table_acl,
       (SELECT count(*) FROM pg_policy WHERE polrelid=c.oid) AS policies,
       (SELECT count(*) FROM pg_attribute WHERE attrelid=c.oid AND attacl IS NOT NULL) AS column_acls,
       r.rolname, has_table_privilege(r.oid,c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
          OR has_any_column_privilege(r.oid,c.oid,'SELECT,INSERT,UPDATE,REFERENCES') AS has_any_access
FROM pg_class c CROSS JOIN pg_roles r
WHERE c.relnamespace='public'::regnamespace
  AND c.relname IN ('workouts','custom_exercises','feedback')
  AND r.rolname IN ('anon','authenticated','service_role')
ORDER BY 1,8;

-- Check for indirect paths separately. No function bodies or application data.
SELECT p.oid::regprocedure AS privileged_function
FROM pg_proc p WHERE p.pronamespace='public'::regnamespace AND p.prosecdef
AND (has_function_privilege('anon',p.oid,'EXECUTE') OR has_function_privilege('authenticated',p.oid,'EXECUTE'));
SELECT oid::regclass AS client_readable_view FROM pg_class
WHERE relnamespace='public'::regnamespace AND relkind IN ('v','m')
AND (has_table_privilege('anon',oid,'SELECT') OR has_table_privilege('authenticated',oid,'SELECT'));

-- BEFORE only: generates recovery text, never executes it. For emergency review only.
-- Restoring pre-change access may reopen exposure. Check grantors and column ACLs
-- against the schema dump. Use only on the unchanged schema immediately after cutover.
WITH targets AS (
 SELECT oid, relacl, relrowsecurity FROM pg_class
 WHERE relnamespace='public'::regnamespace AND relname IN ('workouts','custom_exercises','feedback')
), commands AS (
 SELECT format('ALTER TABLE %s %s ROW LEVEL SECURITY;',oid::regclass,
               CASE WHEN relrowsecurity THEN 'ENABLE' ELSE 'DISABLE' END) AS cmd FROM targets
 UNION ALL
 SELECT format('GRANT %s ON TABLE %s TO %s%s;',a.privilege_type,t.oid::regclass,
               CASE WHEN a.grantee=0 THEN 'PUBLIC' ELSE quote_ident(pg_get_userbyid(a.grantee)) END,
               CASE WHEN a.is_grantable THEN ' WITH GRANT OPTION' ELSE '' END)
 FROM targets t CROSS JOIN LATERAL aclexplode(t.relacl) a
 WHERE a.grantee IN (0,'anon'::regrole::oid,'authenticated'::regrole::oid)
)
SELECT 'BEGIN; '||string_agg(cmd,' ' ORDER BY cmd)||' COMMIT;' AS emergency_review_only FROM commands;
