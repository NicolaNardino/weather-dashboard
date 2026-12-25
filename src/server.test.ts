import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { insertRows, row } from './test/helpers';
import { app, BAAR, normalsCacheKey } from './server';
import { fieldRow, upsertNormals, upsertPublic } from './db';
import { eachDay } from './dates';
import { MD_AXIS, NORMALS_PERIODS } from './normals';
import type {
  AcrossYearsReply, CompareReply, PeriodReply, PrecipYtdReply,
} from './shapes';

let server: Server;
let base = '';

/**
 * GET a route, check the status it has to answer with, and read its reply as
 * the shape that route declares. The body used to come back as `any`, so every
 * assertion walking it had to re-annotate `any` on its own callback — eight
 * times across this file — and nothing checked that the fields being read are
 * fields the route actually answers with, which is the drift `shapes.d.ts`
 * exists to stop. The three cases that expect a failure name no shape and read
 * no field off the body.
 *
 * The status rides along with the request rather than coming back beside the
 * body, so a case states the outcome it expects once, where it asks for it.
 * Spelled out it was a destructured `status` and an `assert.equal` on the line
 * after it — written at three of the eleven requests here and left off at the
 * other eight, which then walked a body under no assertion that the reply was a
 * success at all. Every case also paid for the envelope, reaching through
 * `.body` for the one thing it had asked for.
 */
const get = async <T = unknown>(path: string, status = 200): Promise<T> => {
  const r = await fetch(`${base}${path}`);
  assert.equal(r.status, status, `GET ${path} → ${r.status}`);
  return await r.json() as T;
};

/** Each year's `[year, days]` — what every across-years case below reads. */
const dayCounts = (r: AcrossYearsReply) => r.years.map(y => [y.year, y.days]);

before(async () => {
  // March 2020, with the 3rd missing and rain on the 4th and 5th.
  insertRows([
    row('2020-03-01'), row('2020-03-02', { temp_low: -2 }),
    row('2020-03-04', { precip: 3 }), row('2020-03-05', { precip: 1 }),
    row('2021-03-01', { precip: 2 }),
  ]);
  // A complete table for each reference period, so no route here ever reaches
  // the network for one: the standard 30 years read 7 on 1 March and 1 on every
  // other day, the recent 20 one degree warmer.
  NORMALS_PERIODS.forEach((p, i) => {
    upsertNormals(normalsCacheKey(p), MD_AXIS.map(md => fieldRow('md', md, () => (md === '03-01' ? 7 : 1) + i)));
  });
  server = app.listen(0);
  await new Promise(resolve => server.once('listening', resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

after(() => server.close());

test('a period returns rows, stats and coverage clipped to the recorded span', async () => {
  const body = await get<PeriodReply>('/api/month?year=2020&month=3');
  assert.equal(body.rows.length, 4);
  // A window with rows always carries stats; the shape says they are nullable
  // because an empty one does not.
  assert.ok(body.stats);
  assert.equal(body.stats.rain.days, 2);
  assert.deepEqual(body.stats.spells.wet, { days: 2, from: '2020-03-04', to: '2020-03-05' });
  assert.equal(body.stats.climate.frost, 1);
  // Records start on 1 March 2020, so the month counts from there to its end.
  // The run of uncovered days is listed with `eachDay` rather than counted off
  // and zero-padded here: a hand-rolled 26 re-derived both how long March is
  // after the 5th and how a stored date is spelled.
  assert.deepEqual(body.coverage, { expected: 31, recorded: 4, missing: [
    '2020-03-03', ...eachDay('2020-03-06', '2020-03-31'),
  ] });
});

test('a window entirely outside the record expects no days', async () => {
  const body = await get<PeriodReply>('/api/range?from=2019-01-01&to=2019-01-31');
  assert.deepEqual(body.coverage, { expected: 0, recorded: 0, missing: [] });
});

test('the day route 404s on a missing day; bad params are 400s', async () => {
  await get('/api/day?date=2020-03-03', 404);
  await get('/api/week?year=abc&week=1', 400);
  await get('/api/across-years?unit=decade', 400);
});

test('across-years says how many of the period\'s days each year covers', async () => {
  // March 2020 holds 4 days, March 2021 just one — both partial months. Neither
  // is clipped to the recorded span: the comparison is against a whole March.
  const month = await get<AcrossYearsReply>('/api/across-years?unit=month&month=3');
  assert.deepEqual(dayCounts(month),
    [[2020, { recorded: 4, total: 31 }], [2021, { recorded: 1, total: 31 }]]);

  // A single day is complete wherever it is recorded, and a year without it is
  // left out rather than reported as 0 of 1.
  const day = await get<AcrossYearsReply>('/api/across-years?unit=day&month=3&day=1');
  assert.deepEqual(dayCounts(day),
    [[2020, { recorded: 1, total: 1 }], [2021, { recorded: 1, total: 1 }]]);
  const onlyOne = await get<AcrossYearsReply>('/api/across-years?unit=day&month=3&day=4');
  assert.deepEqual(onlyOne.years.map(y => y.year), [2020]);

  // ISO week 10 is 2–8 March 2020 (three of its days recorded) but 8–14 March
  // 2021, which holds none — so only 2020 is compared, out of seven days.
  const week = await get<AcrossYearsReply>('/api/across-years?unit=week&week=10');
  assert.deepEqual(dayCounts(week), [[2020, { recorded: 3, total: 7 }]]);
});

test('across-years carries the long-term normal over the period, dated in the latest year', async () => {
  const month = await get<AcrossYearsReply>('/api/across-years?unit=month&month=3');
  assert.deepEqual(month.normals.map(s => [s.label, s.rows.length]), [['1991–2020', 31], ['2006–2025', 31]]);
  assert.deepEqual(month.normals.map(s => s.rows.slice(0, 2).map(n => [n.date, n.temp_high])), [
    [['2021-03-01', 7], ['2021-03-02', 1]],
    [['2021-03-01', 8], ['2021-03-02', 2]],
  ]);
  // A week compared in 2020 alone is dated in 2020's ISO week 10, Monday first.
  const week = await get<AcrossYearsReply>('/api/across-years?unit=week&week=10');
  assert.deepEqual(week.normals[0].rows.map(n => n.date), eachDay('2020-03-02', '2020-03-08'));
  // No year with data, no normal either.
  const none = await get<AcrossYearsReply>('/api/across-years?unit=day&month=7&day=1');
  assert.deepEqual(none.normals, []);
});

test('precip-ytd accumulates within each year', async () => {
  const body = await get<PrecipYtdReply>('/api/precip-ytd');
  assert.deepEqual(body.years.map(y => [y.year, y.days.at(-1)!.total]), [[2020, 4], [2021, 2]]);
  assert.deepEqual(body.years[0].days.map(d => d.total), [0, 0, 3, 4]);
});

test('compare serves cached public data and the long-term normals, offline', async () => {
  // Past days fully cached, and a complete normals table: no network needed.
  upsertPublic(BAAR.label, ['2020-03-01', '2020-03-02'].map(date =>
    ({ date, temp_high: 14, temp_low: 3, wind_high: 20, precip: 0 })));

  const body = await get<CompareReply>('/api/compare?from=2020-03-01&to=2020-03-02');
  assert.equal(body.cached, true);
  assert.equal(body.public.length, 2);
  assert.deepEqual(body.normals.map(s => [s.label, s.rows.map(n => [n.date, n.temp_high])]), [
    ['1991–2020', [['2020-03-01', 7], ['2020-03-02', 1]]],
    ['2006–2025', [['2020-03-01', 8], ['2020-03-02', 2]]],
  ]);
});
