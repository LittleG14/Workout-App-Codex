// Run only in the deployed Express environment with its actual connection setting.
// No raw connection details, account data, or exception messages are printed.
const postgres = require('postgres');
async function check() {
  const raw = process.env.SUPABASE_CONNECTION_STRING;
  if (!raw) throw Error();
  const ref = 'tagdlinppnscstfihzpm';
  const split = raw.lastIndexOf('@');
  const prefix = raw.match(/^postgres(?:ql)?:\/\/[^:]+:/)?.[0];
  if (!prefix || split < prefix.length) throw Error();
  const url = new URL(prefix+encodeURIComponent(raw.slice(prefix.length,split))+raw.slice(split));
  const direct = url.hostname === 'db.'+ref+'.supabase.co';
  const pooler = url.hostname.endsWith('.pooler.supabase.com') && decodeURIComponent(url.username).endsWith('.'+ref);
  if ((!direct && !pooler) || url.pathname !== '/postgres') throw Error();
  const db = postgres(url.href,{prepare:false,max:1,connect_timeout:10});
  try {
    const rows = await db.begin('read only', tx => tx`
      select current_user as backend_role, c.relname as relation,
        (r.rolsuper or r.rolbypassrls or
          (not c.relforcerowsecurity and pg_has_role(r.oid,c.relowner,'USAGE'))) as passes_rls,
        not exists (select from unnest(array['SELECT','INSERT','UPDATE','DELETE']) p
                    where not has_table_privilege(r.oid,c.oid,p)) as has_crud
      from pg_roles r cross join pg_class c
      where r.rolname=current_user and c.relnamespace='public'::regnamespace
        and c.relkind='r' and c.relname in ('workouts','custom_exercises','feedback')`);
    console.table([...rows]);
    if (rows.length !== 3 || rows.some(r=>!r.passes_rls || !r.has_crud)) throw Error();
    console.log('Forge App endpoint and current backend privileges match the proposed guard.');
  } finally { await db.end({timeout:3}); }
}
check().catch(()=>{console.error('STOP: endpoint, connection, or backend permissions not confirmed.');process.exitCode=1;});
