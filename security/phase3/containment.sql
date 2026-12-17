-- REVIEW ONLY. Run as one transaction after verifying the server connection.
BEGIN;
SET LOCAL lock_timeout = '3s';
SET LOCAL statement_timeout = '15s';
SET LOCAL swole.verified_backend_role = 'REPLACE_AFTER_PREFLIGHT';

LOCK TABLE public.custom_exercises, public.feedback, public.workouts IN ACCESS EXCLUSIVE MODE;
DO $guard$
DECLARE
  backend name := current_setting('swole.verified_backend_role');
  t regclass;
BEGIN
  IF backend IN ('anon','authenticated','service_role','REPLACE_AFTER_PREFLIGHT')
     OR NOT EXISTS (SELECT FROM pg_roles WHERE rolname = backend AND rolcanlogin) THEN
    RAISE EXCEPTION 'Verify the direct database login used by the deployed server first';
  END IF;
  FOREACH t IN ARRAY ARRAY['public.workouts'::regclass,'public.custom_exercises'::regclass,'public.feedback'::regclass] LOOP
    IF EXISTS (SELECT FROM pg_policy WHERE polrelid = t)
       OR NOT EXISTS (SELECT FROM pg_class WHERE oid=t AND relkind='r' AND NOT relforcerowsecurity)
       OR NOT EXISTS (SELECT FROM pg_attribute WHERE attrelid=t AND attname='user_id'
                      AND atttypid='text'::regtype AND attnotnull AND NOT attisdropped) THEN
      RAISE EXCEPTION 'Unexpected schema or policies on %. Review again', t;
    END IF;
    -- Without policies, only an owner or a role with RLS bypass can serve Express.
    -- Never grant bypass just to make this guard pass.
    IF NOT EXISTS (SELECT FROM pg_roles r JOIN pg_class c ON c.oid=t
                   WHERE r.rolname=backend AND (r.rolsuper OR r.rolbypassrls
                     OR pg_has_role(r.oid,c.relowner,'USAGE'))) THEN
      RAISE EXCEPTION 'Backend would lose row access on %', t;
    END IF;
  END LOOP;
END $guard$;

ALTER TABLE public.custom_exercises ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.feedback ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.workouts ENABLE ROW LEVEL SECURITY;
REVOKE ALL PRIVILEGES ON TABLE public.custom_exercises, public.feedback, public.workouts
  FROM PUBLIC, anon, authenticated;

DO $verify$
DECLARE
  t regclass;
  client name;
  backend name := current_setting('swole.verified_backend_role');
BEGIN
  FOREACH t IN ARRAY ARRAY['public.workouts'::regclass,'public.custom_exercises'::regclass,'public.feedback'::regclass] LOOP
    IF NOT (SELECT relrowsecurity FROM pg_class WHERE oid=t)
       OR EXISTS (SELECT FROM unnest(ARRAY['SELECT','INSERT','UPDATE','DELETE']) p
                  WHERE NOT has_table_privilege(backend,t,p)) THEN
      RAISE EXCEPTION 'Server access or RLS verification failed on %', t;
    END IF;
    FOREACH client IN ARRAY ARRAY['anon','authenticated'] LOOP
      IF has_table_privilege(client,t,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
         OR has_any_column_privilege(client,t,'SELECT,INSERT,UPDATE,REFERENCES') THEN
        RAISE EXCEPTION 'Residual direct or inherited permissions for % on %',client,t;
      END IF;
    END LOOP;
  END LOOP;
END $verify$;
COMMIT;
