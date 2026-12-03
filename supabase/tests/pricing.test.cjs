const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync, readdirSync } = require('node:fs');
const { PGlite } = require('@electric-sql/pglite');
const { dailyRateCents, pricingSql } = require('../../scripts/pricing.cjs');

test('tariff reduction and generated pricing SQL preserve contracted reservations', async t => {
  const db = new PGlite();
  t.after(() => db.close());
  await db.exec(`create role anon; create role authenticated; create role service_role;
    create schema auth; create table auth.users(id uuid primary key);
    create function auth.jwt() returns jsonb language sql stable as $$select '{}'::jsonb$$;
    create function auth.uid() returns uuid language sql stable as $$select null::uuid$$;
    grant usage on schema public,auth to anon,authenticated,service_role;`);
  const migration = '202612030001_daily_rate.sql';
  for (const file of readdirSync('supabase/migrations').filter(f => f.endsWith('.sql') && f < migration).sort()) {
    await db.exec(readFileSync('supabase/migrations/' + file, 'utf8'));
  }
  await db.exec('update booking_private.finance_control set daily_rate=400');
  const create = async (startDate, endDate) => (await db.query('select public.booking_create_reservation($1) result', [{
    name: 'Pricing Test', phone: '11999999999', email: 'pricing@example.com',
    startDate, endDate,
  }])).rows[0].result;
  const original = await create('2038-11-01', '2038-11-03');
  assert.equal(original.totalAmount, 800);
  await db.exec(readFileSync('supabase/migrations/' + migration, 'utf8'));
  const reduced = await create('2038-11-04', '2038-11-06');
  assert.equal(reduced.dailyRate, 350);
  assert.equal(reduced.totalAmount, 700);
  await db.exec('update booking_private.finance_control set daily_rate=425.25');
  const adjusted = await create('2038-11-07', '2038-11-09');
  assert.equal(adjusted.totalAmount, 850.50);
  // The deployment SQL comes from the same configuration as the Pix generator.
  await db.exec(pricingSql());
  const configured = await create('2038-11-10', '2038-11-12');
  assert.equal(configured.dailyRate, dailyRateCents() / 100);
  const rows = (await db.query('select "dailyRate"::text rate,"totalAmount"::text total from public."preReservations" where id=$1', [original.id])).rows;
  assert.deepEqual(rows, [{ rate: '400.00', total: '800.00' }]);
  const preserved = (await db.query('select "totalAmount"::text total from public."preReservations" where id=$1', [adjusted.id])).rows;
  assert.deepEqual(preserved, [{ total: '850.50' }]);
  for (const role of ['anon', 'authenticated']) {
    await db.exec(`reset role; set role ${role}`);
    const rate = (await db.query('select public.booking_daily_rate()::text rate')).rows[0].rate;
    assert.equal(Number(rate), dailyRateCents() / 100);
    await assert.rejects(db.exec('update booking_private.finance_control set daily_rate=1'), e => e.code === '42501');
  }
});
