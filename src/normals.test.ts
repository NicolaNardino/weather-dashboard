import { test } from 'node:test';
import assert from 'node:assert/strict';
import { computeNormals, MD_AXIS, type NormalRow } from './normals';
import { fieldRow, type PublicRow } from './db';

/**
 * A fetched day with only the measures a case cares about; the rest read null.
 *
 * Built by `fieldRow`, which is the one place a row of public readings is
 * assembled (see the note on it in db.ts). Spelled out here as a literal it was
 * a fifth hand-written copy of that body — the one `fieldRow` had not reached —
 * so a measure added to PUBLIC_FIELDS would have left this file behind.
 */
const day = (date: string, v: Partial<PublicRow> = {}): PublicRow =>
  fieldRow('date', date, f => v[f] ?? null);

/**
 * The normal computed for one calendar day — what every case below reads its
 * answer off. The lookup was written out at each of them, in three shapes: once
 * bound to a name, once inline inside the assertion, and once behind a
 * per-test closure that went straight on to one measure. Each carried its own
 * non-null assertion for a day that `MD_AXIS` guarantees is there.
 */
const normalFor = (normals: NormalRow[], md: string): NormalRow =>
  normals.find(r => r.md === md)!;

test('MD_AXIS is every calendar day, 29 Feb included', () => {
  assert.equal(MD_AXIS.length, 366);
  assert.equal(MD_AXIS[0], '01-01');
  assert.ok(MD_AXIS.includes('02-29'));
  assert.equal(MD_AXIS[365], '12-31');
});

test('without smoothing, each calendar day is the mean across years', () => {
  const n = computeNormals([
    day('1991-07-01', { temp_high: 24, precip: 0 }),
    day('1992-07-01', { temp_high: 28, precip: 6 }),
    day('1993-07-01', { temp_high: 26, precip: null }), // a gap is skipped, not zero
  ], 0);
  const jul1 = normalFor(n, '07-01');
  assert.equal(jul1.temp_high, 26);
  assert.equal(jul1.precip, 3);
  assert.equal(jul1.wind_high, null);
  assert.equal(normalFor(n, '07-02').temp_high, null);
});

test('smoothing averages the neighbouring days and wraps the year end', () => {
  const rows = [day('1991-12-31', { temp_high: 0 }), day('1992-01-01', { temp_high: 6 }), day('1992-01-02', { temp_high: 3 })];
  const n = computeNormals(rows, 1);
  const at = (md: string) => normalFor(n, md).temp_high;
  assert.equal(at('01-01'), 3);   // (0 + 6 + 3) / 3, reaching back into 31 Dec
  assert.equal(at('12-31'), 3);   // (0 + 6) / 2, reaching forward into 1 Jan; 30 Dec has no data
  assert.equal(at('06-15'), null);
});
