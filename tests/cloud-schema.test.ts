import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
import { PGlite } from '@electric-sql/pglite'

test('PostgreSQL separates accounts, checks revisions, and rejects unauthenticated writes', async () => {
  const db = new PGlite()
  const accountA = 'aa000000-0000-4000-8000-000000000001'
  const accountB = 'bb000000-0000-4000-8000-000000000001'
  const revisionA = 'aa000000-0000-4000-8000-000000000002'
  const revisionB = 'bb000000-0000-4000-8000-000000000002'
  const call = 'select public.omega_write_note($1, $2, $3, $4, $5) as written'
  const migration = new URL('../supabase/migrations/202612030001_notes_sync.sql', import.meta.url)
  try {
    await db.exec(`
      create role anon;
      create role authenticated;
      create schema auth;
      create table auth.users (id uuid primary key);
      create function auth.uid() returns uuid language sql stable as $$
        select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
      $$;
      grant usage on schema auth to authenticated;
      grant execute on function auth.uid() to authenticated;
    `)
    await db.query('insert into auth.users values ($1), ($2)', [accountA, accountB])
    await db.exec(await readFile(migration, 'utf8'))
    await db.exec('set role authenticated')
    await db.query("select set_config('request.jwt.claim.sub', $1, false)", [accountA])

    const payload = JSON.stringify({ id: 'demo', title: '本地笔记' })
    const first = await db.query<{ written: boolean }>(call, [accountA, 'demo', revisionA, null, payload])
    assert.equal(first.rows[0]?.written, true)
    assert.equal((await db.query<{ written: boolean }>(call, [accountA, 'demo', revisionA, null, payload])).rows[0]?.written, true)
    assert.equal((await db.query<{ written: boolean }>(call, [accountA, 'demo', revisionB, null, null])).rows[0]?.written, false)
    await assert.rejects(db.exec('update public.omega_notes set note = null'), /permission denied/)

    await db.query("select set_config('request.jwt.claim.sub', $1, false)", [accountB])
    assert.equal((await db.query('select note from public.omega_notes')).rows.length, 0)
    await assert.rejects(db.query(call, [accountA, 'demo', revisionB, revisionA, null]), /Invalid sync account/)

    await db.query("select set_config('request.jwt.claim.sub', $1, false)", [accountA])
    assert.equal((await db.query<{ written: boolean }>(call, [accountA, 'demo', revisionB, revisionA, null])).rows[0]?.written, true)
    assert.deepEqual((await db.query('select note from public.omega_notes')).rows, [{ note: null }])

    await db.exec('reset role; set role anon')
    await assert.rejects(db.query('select note from public.omega_notes'), /permission denied/)
    await assert.rejects(db.query(call, [accountA, 'demo', revisionB, revisionA, null]), /permission denied/)
  } finally {
    await db.close()
  }
})
