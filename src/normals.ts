import { eachDay, mdOf } from './dates';
import {
  type FieldRow, fieldRow, mean, PUBLIC_FIELDS, type PublicField, type PublicRow, round,
} from './db';

/**
 * Long-term daily normals: for each calendar day (`MM-DD`), the mean of every
 * public measure over a 30-year reference period. The Compare view sets both my
 * readings and Baar's against them, so a period reads as "warmer / wetter than
 * usual" rather than only as "warmer than the public station".
 *
 * A row of readings keyed by calendar day — the same body a fetched day
 * carries, which `FieldRow` in db.ts states once (see the note there).
 */
export type NormalRow = FieldRow<'md'>;

/**
 * The reference periods a normal is taken over, both from Open-Meteo's ERA5
 * archive: the WMO standard 30 years, and the latest 20 complete years, which
 * sit a little warmer — the climate has moved since the standard period ended.
 * `key` names each one's cache entry; the standard one keeps the bare location,
 * so a table cached before the second period existed is still used.
 */
export interface NormalsPeriod {
  key: 'standard' | 'recent';
  from: string;
  to: string;
  /** "1991–2020" — what the views call it. */
  label: string;
}

export const NORMALS_PERIODS: readonly NormalsPeriod[] = [
  { key: 'standard', from: '1991-01-01', to: '2020-12-31', label: '1991–2020' },
  { key: 'recent', from: '2006-01-01', to: '2025-12-31', label: '2006–2025' },
];

/**
 * Every `MM-DD` of a leap year, in calendar order — so 29 Feb has a slot.
 *
 * Walked with `eachDay`, which is the module that already owns "everything
 * UTC, built once": this was the only calendar arithmetic left outside it, and
 * it re-derived the whole chain itself — that a year's days can be counted off
 * from 1 January, that 366 of them covers a leap year, and that a `Date` has to
 * go through `toISOString` before it reads as a stored day.
 */
export const MD_AXIS: string[] = eachDay('2024-01-01', '2024-12-31').map(mdOf);

/**
 * The mean of the values that are actually there, or null when none is — the one
 * arithmetic rule both passes below share. A missing measure is skipped rather
 * than counted as zero, which matters twice over: a day the archive has no
 * reading for would otherwise drag its own average down, and 29 Feb (which only
 * the leap years supply) would drag its neighbours' down through the smoothing.
 *
 * Both passes used to carry their own running total and count — one as a pair of
 * parallel arrays, the other as two `let`s inside the window loop — so the same
 * "skip the nulls, then divide" rule was written twice in two shapes. Naming it
 * once still left one of those shapes behind — a running total and count carried
 * through the loop as two mutable locals and a `continue` — so dropping the
 * missing values first and dividing what is left says the same thing in the two
 * steps this comment describes it as.
 *
 * Dividing is `mean` from db.ts, beside the `round` this module already reads
 * from there: what is its own here is the skipping, not the arithmetic, and the
 * stat cards average their own columns with the very same rule.
 */
const meanOf = (values: readonly (number | null)[]): number | null => {
  const present = values.filter((v): v is number => v != null);
  return present.length ? mean(present) : null;
};

/**
 * Daily normals from a run of daily rows spanning many years.
 *
 * Each calendar day is first averaged across the years, then smoothed with a
 * centred moving average of ±`halfWindow` days that wraps around the year end
 * (31 Dec sits next to 1 Jan). Thirty samples per day are too few on their own —
 * precipitation especially would give a jagged "normal" where one wet year
 * decides a date — and 29 Feb only has the leap years.
 */
export function computeNormals(rows: PublicRow[], halfWindow = 7): NormalRow[] {
  const slot = new Map(MD_AXIS.map((md, i) => [md, i]));
  const len = MD_AXIS.length;

  // Pass 1: every year's row for a calendar day collected into that day's slot,
  // then averaged per measure — one figure per day per measure, or null for a
  // day the archive has nothing for. Keyed by measure NAME rather than by
  // position in PUBLIC_FIELDS, so pass 2 reads a series by the same name it is
  // asked for.
  //
  // Which slot a row falls in is a question about its date, not about the
  // measure being averaged, yet this bucketing sat inside the per-measure loop
  // — so the whole 30-year run of rows was walked, and every one of them
  // keyed, once per public measure to reach the same answer four times.
  const perDay: PublicRow[][] = MD_AXIS.map(() => []);
  for (const r of rows) {
    const i = slot.get(mdOf(r.date));
    if (i !== undefined) perDay[i].push(r);
  }
  const daily = {} as Record<PublicField, (number | null)[]>;
  for (const f of PUBLIC_FIELDS) daily[f] = perDay.map(day => meanOf(day.map(r => r[f])));

  // Pass 2: each day's figure smoothed over the ±halfWindow days around it,
  // wrapping at the year end.
  const offsets = Array.from({ length: halfWindow * 2 + 1 }, (_, k) => k - halfWindow);
  return MD_AXIS.map((md, i) =>
    fieldRow('md', md, f => {
      const smoothed = meanOf(offsets.map(k => daily[f][(i + k + len) % len]));
      return smoothed == null ? null : round(smoothed);
    }));
}
