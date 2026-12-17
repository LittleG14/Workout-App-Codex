// In-memory PostgreSQL only. No environment variables or network connections.
const { PGlite } = require('../../.verification/phase3/node_modules/@electric-sql/pglite');
const assert = require('node:assert/strict');
const read = name => require('node:fs').readFileSync(require('node:path').join(__dirname,name),'utf8');
const draft = read('containment.sql');
const preflight = read('preflight.sql');
const sql = draft.replace('REPLACE_AFTER_PREFLIGHT','postgres');
const tables = ['workouts','custom_exercises','feedback'];
async function main() {
  const db = new PGlite();
  const exec = s => db.exec(s);
  const denied = async (s,pattern) => {
    await assert.rejects(exec(s),pattern);
    await exec('ROLLBACK; RESET ROLE;');
  };
  try {
    await exec('CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role BYPASSRLS; CREATE ROLE limited LOGIN; CREATE ROLE inherited; GRANT inherited TO anon;');
    for (const t of tables) await exec(`CREATE TABLE ${t}(id text primary key,user_id text NOT NULL);
      INSERT INTO ${t} VALUES ('1','A'),('2','B');
      GRANT ALL ON ${t} TO anon,authenticated,service_role,limited;`);
    await exec('ALTER TABLE workouts ENABLE ROW LEVEL SECURITY;');
    const before = await exec(preflight);
    const rollback = before.at(-1).rows[0].emergency_review_only;
    await denied(draft,/Verify the direct/);
    await denied(draft.replace('REPLACE_AFTER_PREFLIGHT','limited'),/lose row access/);
    await exec('CREATE POLICY unexpected ON workouts USING (false)');
    await denied(sql,/Unexpected schema/);
    await exec('DROP POLICY unexpected ON workouts; GRANT SELECT ON feedback TO inherited;');
    await denied(sql,/Residual direct/);
    await exec('REVOKE SELECT ON feedback FROM inherited;');
    assert.deepEqual((await exec(preflight))[1].rows,before[1].rows);
    await exec(sql);
    await exec(sql);
    const after = (await exec(preflight))[1].rows;
    assert.equal(after.length,9);
    for (const row of after) {
      assert.equal(row.rls,true);
      assert.equal(row.has_any_access,row.rolname==='service_role');
    }
    for (const t of tables) {
      for (const role of ['anon','authenticated']) {
        for (const stmt of [`SELECT * FROM ${t}`,`INSERT INTO ${t} VALUES ('3','A')`,`UPDATE ${t} SET user_id='B'`,`DELETE FROM ${t}`,`TRUNCATE ${t}`]) {
          await denied(`BEGIN; SET LOCAL ROLE ${role}; ${stmt}`,/permission denied/);
        }
      }
      assert.equal((await db.query('SELECT * FROM '+t)).rows.length,2);
      await exec(`INSERT INTO ${t} VALUES ('3','A'); UPDATE ${t} SET user_id='B' WHERE id='3'; DELETE FROM ${t} WHERE id='3';`);
    }
    await exec(rollback);
    // PostgreSQL may reorder role entries when privileges are re-granted.
    const canonical = rows => rows.map(r=>({...r,table_acl:[...r.table_acl].sort()}));
    assert.deepEqual(canonical((await exec(preflight))[1].rows),canonical(before[1].rows));
    console.log('PASS: guards, transaction rollback, repeat application, 30 denied operations, owner CRUD, recovery.');
  } finally { await db.close(); }
}
main().catch(e=>{console.error(e.message);process.exitCode=1;});
