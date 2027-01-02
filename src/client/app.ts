/* Weather dashboard front-end.
   Source of truth is this TypeScript file; it compiles to public/app.js
   (see tsconfig.client.json). Chart.js is loaded globally from a CDN. */

declare const Chart: any;

/**
 * The shapes this page reads come from `src/shapes.d.ts` — the same
 * declarations the server builds them against, so a measure renamed or a stat
 * card dropped over there is a compile error here rather than an `undefined`
 * in the browser. This file used to open with its own copies of all five.
 *
 * Type-only, so nothing is emitted: `public/app.js` stays the single
 * bundler-free file it has always been (see the note in `shapes.d.ts`).
 */
import type {
  AcrossYearsReply, CompareReply, Coverage, Field, ImportReply, PeriodReply,
  PrecipYtdReply, PublicRow, Spell, Stats, StatusReply, WeatherRow, YearBlock,
  YoyUnitKey,
} from '../shapes';

/** The measures both my rows and the public ones carry — the Compare axis. */
type SharedKey = Field & keyof PublicRow;

/**
 * The chart chrome: the three greys a chart's legend, its tick labels and its
 * grid lines are drawn in, as opposed to the plotted HUEs further down. Each was
 * a literal where it was used — the tick grey and the grid grey twice over, once
 * per axis, and the grid grey again in the year-to-date chart's own grid
 * callback — so five literals said three things and recolouring the chrome meant
 * finding every axis that happened to mention it.
 */
const CHROME = { legend: '#aaa', tick: '#888', grid: '#333' } as const;

/**
 * An axis as every chart here draws one: chrome-grey tick labels at a fixed
 * size over chrome-grey grid lines. Both axes were written out with that body
 * each, differing only in the tilt the x axis allows its labels — so the tick
 * colour, the tick font and the grid colour were stated twice over, and only
 * one of the two would have followed a change to any of them.
 */
const axis = (ticks: object = {}) => ({
  ticks: { color: CHROME.tick, font: { size: 10 }, ...ticks },
  grid: { color: CHROME.grid },
});

const CHART_DEFAULTS = {
  responsive: true,
  animation: false,
  plugins: { legend: { labels: { color: CHROME.legend, boxWidth: 12, font: { size: 11 } } } },
  scales: { x: axis({ maxRotation: 45 }), y: axis() },
};

// Every chart on the page, keyed by its canvas id (dashboard `chart-*` and
// compare `cmp-*` alike). Rebuilding one destroys the instance it replaces.
const charts: Record<string, any> = {};

/** Tear down the chart on `id`, if any — Chart.js leaks the canvas otherwise. */
function destroyChart(id: string): void {
  charts[id]?.destroy();
  delete charts[id];
}

/**
 * Chart options: `extra` over CHART_DEFAULTS, merged one level into each axis
 * so a chart can pin a single scale (`{ scales: { y: { min: 0 } } }`) without
 * restating the shared tick/grid styling — a plain spread dropped it, which the
 * one chart that pins an axis had to work around by spelling the defaults back
 * out twice.
 */
function chartOptions(extra: any): any {
  const { scales, ...rest } = extra;
  return {
    ...CHART_DEFAULTS,
    ...rest,
    scales: {
      x: { ...CHART_DEFAULTS.scales.x, ...scales?.x },
      y: { ...CHART_DEFAULTS.scales.y, ...scales?.y },
    },
  };
}

function mkChart(id: string, type: string, data: any, extraOpts: any = {}): void {
  const ctx = el(id);
  destroyChart(id);
  charts[id] = new Chart(ctx, { type, data, options: chartOptions(extraOpts) });
}

/**
 * What every chart spec on the page carries, whichever view it belongs to: how
 * it is drawn, and optionally its own card geometry where that differs from its
 * view's.
 */
interface ChartSpecBase {
  /** Chart.js type. Every chart here is a line unless it says otherwise, so
      only the two bar charts carry one — thirteen specs across the three lists
      restated `type: 'line'`, and `drawCharts` now resolves the default once. */
  type?: string;
  /** Chart-specific option overrides merged over CHART_DEFAULTS. */
  opts?: any;
  /** Overrides the view's column classes / canvas height for this chart. */
  col?: string;
  height?: number;
}

/**
 * A view as one thing: its charts — where their cards go, how a spec names and
 * titles its canvas, the cell geometry they share — and the one table sitting
 * under them.
 *
 * The three views (the dashboard, Compare and Across Years) each used to
 * restate that at every point which touched them: a card renderer, a
 * `drawCharts` call and a teardown loop all named the same canvas their own
 * way, and the three card renderers were the same `renderList(container,
 * specs, chartCard(…))` written out three times.
 *
 * The table came in last and stayed outside, so each view's table id went on
 * being spelled out as a literal at the two or three places that touch it —
 * built at startup here, filled by whatever renders its rows there, emptied in
 * a third — and "empty this view" was a pair of calls, tearing the charts down
 * and then clearing the table, written out per view with nothing tying the two
 * halves together.
 */
interface View<T extends ChartSpecBase> {
  /** The view's own element in the markup; `view()` names the two halves below. */
  root: string;
  /** Container the chart cards are rendered into: `<root>-charts`. */
  container: string;
  specs: readonly T[];
  /** This spec's canvas id. */
  id: (spec: T) => string;
  /** Heading on this spec's card. */
  title: (spec: T) => string;
  /** Card geometry for the view; a spec's own `col`/`height` wins. */
  col: string;
  height: number;
  /** The view's one table card: `<root>-table`. */
  table: string;
  /** Row highlighting — only the dashboard's long data table wants it. */
  tableHover?: boolean;
  /** Chart options every chart in the view shares; a spec's own `opts` win. */
  chartOpts?: Record<string, unknown>;
  /**
   * Tag each column with the `data-chart` attribute `applyChartVisibility()`
   * hides it by. Only the dashboard's charts can be toggled off.
   */
  toggleKey?: (spec: T) => string;
}

/**
 * A view, with the ids of its two halves derived from its own root element.
 *
 * Those two containers were hand-written in index.html — a chart row carrying
 * `row g-3 mb-3` and a table div — so each view's pair of ids was spelled out
 * once there and again here, and the grid classes on the row were restated per
 * view. index.html now declares one empty div per view and this names the
 * halves inside it, which is the same move the cards themselves already made.
 */
function view<T extends ChartSpecBase>(
  root: string,
  rest: Omit<View<T>, 'root' | 'container' | 'table'>,
): View<T> {
  return { ...rest, root, container: `${root}-charts`, table: `${root}-table` };
}

/**
 * Chart-card geometry a view hands its cards (a spec's own `col`/`height`
 * still wins). The dashboard and Across Years are deliberately laid out alike —
 * three cards to a row on a wide screen, two on a medium one — and each stated
 * that grid and that canvas height for itself, so the two could drift apart
 * with nothing saying they were meant to match. The Compare view's own pair
 * (two to a row, slightly shorter) is its alone and stays inline.
 */
const THIRDS = { col: 'col-12 col-md-6 col-xl-4', height: 120 };

/**
 * Hover anywhere over a day and the tooltip lists every series' value on it.
 * The comparison views draw their normals as lines with no points, so with
 * Chart.js's default — a tooltip only for the point under the pointer — there
 * was nothing visible to aim at and the pointer all but never landed on one.
 */
const HOVER_BY_DAY = { interaction: { mode: 'index', intersect: false } };

/** Build the view's empty shell: one card per chart, then its table card. */
function renderView<T extends ChartSpecBase>(v: View<T>): void {
  setHtml(
    v.root,
    `<div class="row g-3 mb-3" id="${v.container}"></div><div id="${v.table}"></div>`,
  );
  renderList(v.container, v.specs, spec =>
    chartCard({
      id: v.id(spec),
      title: v.title(spec),
      col: spec.col ?? v.col,
      height: spec.height ?? v.height,
      chartKey: v.toggleKey?.(spec),
    }));
  renderTableCard(v.table, v.tableHover);
}

/**
 * Draw one chart per spec in the view onto a shared x-axis. The views differ
 * only in how a spec becomes datasets — which need the resolved chart type, so
 * it is handed to them rather than each call site defaulting `spec.type` again.
 */
function drawCharts<T extends ChartSpecBase>(
  v: View<T>,
  labels: string[],
  datasets: (spec: T, type: string) => any[],
): void {
  for (const spec of v.specs) {
    const type = spec.type ?? 'line';
    mkChart(v.id(spec), type, { labels, datasets: datasets(spec, type) },
      { ...v.chartOpts, ...spec.opts });
  }
}

/** Empty the view — charts and table alike — when it has no data to show. */
function clearView<T extends ChartSpecBase>(v: View<T>): void {
  for (const spec of v.specs) destroyChart(v.id(spec));
  clearTable(v.table);
}

/**
 * One dataset in a chart that can be drawn either way: a translucent bar, or a
 * line with the shared styling (which `extra` overrides). Every chart on the
 * page picks between the two forms per metric, and each spelled the same
 * ternary out.
 *
 * A line asking to be filled (`extra.fill`) is washed with its OWN colour: the
 * four filled series each restated the line's hex a second time as an
 * `'#rrggbb11'` background, so a recoloured series left its fill behind.
 *
 * The dataset carries the form it was built in. On a chart of that same type
 * that says nothing new — Chart.js already draws a dataset as its chart — but
 * it is what makes a line drawn ONTO a bar chart a line, which is the one thing
 * a mixed chart needs stated per dataset. The year-over-year mean line is that
 * case, and it had to restate `type: 'line'` as an override beside the `'line'`
 * it already asked for here.
 */
function series(
  type: string, label: string, data: (number | null)[], color: string, extra: any = {},
): any {
  return type === 'bar'
    ? { type, label, data, backgroundColor: `${color}99` }
    : {
        type,
        label,
        data,
        borderColor: color,
        backgroundColor: extra.fill ? `${color}11` : 'transparent',
        pointRadius: 2,
        tension: 0.3,
        ...extra,
      };
}

/**
 * A reader over `items` indexed by the slot each of them fills: hand it an axis
 * and what to read off an item, and it answers with one value per slot — null
 * where no item fills that slot.
 *
 * Every overlaid series on this page is that walk. Compare reads each side on
 * my own dates, Across Years reads each year on the period's slots, and the
 * year-to-date curve reads each year on a whole leap year's days; each built
 * its own index and walked the axis itself, in three spellings of the missing
 * slot (`?.[key] ?? null`, a ternary on the looked-up row, and `?? null` on the
 * value). Nothing said they were the same walk, and the year-over-year mean
 * then asked its own slots a second way — straight off the indexes, rather than
 * off the values it was the mean of.
 *
 * The index is taken once and the axis walked per measure, because that is how
 * every caller reads: several measures off the one set of rows.
 */
function onAxis<K, T>(items: readonly T[], slotOf: (item: T) => K) {
  const by = new Map(items.map(item => [slotOf(item), item]));
  return <V>(axis: readonly K[], read: (item: T) => V): (V | null)[] =>
    axis.map(slot => {
      const item = by.get(slot);
      return item === undefined ? null : read(item);
    });
}

/**
 * `[1 … n]` — the ascending slot numbers the numbered pickers and the
 * year-over-year x-axes are built from. Three sites each wrote the same list
 * their own way: two spelled out `Array.from({ length: n }, (_, i) => i + 1)`
 * and the third gave the seven weekdays as a literal, so a one-based count read
 * as index arithmetic in one place and as data in another. (Named `oneTo`
 * rather than `range` — this page already has a Range period meaning a window
 * of dates.)
 */
const oneTo = (n: number): number[] => Array.from({ length: n }, (_, i) => i + 1);

/**
 * The total of a list. Named because the PDF captions need it beside the mean
 * below — a bar chart is summarised by its total and every other chart by its
 * average — and asked for it by spelling the reduce out a second time, in both
 * arms of one ternary, so the same list was summed twice over to divide once.
 */
const total = (xs: number[]): number => xs.reduce((a, b) => a + b, 0);

/**
 * The arithmetic mean of a list. The heatmap's diverging scale pivots on it and
 * both overlaid views average a column of figures with it (through `meanOf`
 * below), and each spelled out the same `reduce((a, b) => a + b, 0) / length`.
 */
const mean = (xs: number[]): number => total(xs) / xs.length;

/**
 * The mean of the values that are actually there, or null when fewer than
 * `min` of them are.
 *
 * Both overlaid views average a column that may have holes in it — the Compare
 * summary averages each side over my dates, where a date the service has no row
 * for contributes a gap, and the Across-Years mean line averages each slot over
 * the years that recorded it — and each spelled out its own filter-then-divide.
 * They disagreed in both halves: one guarded the missing value with `!= null &&
 * !Number.isNaN(…)` and the other with `!= null` alone, and "not enough to
 * average" was `length ? … : null` against `length >= 2`, which is the one
 * thing about the two that genuinely differs and is now what `min` says.
 */
const meanOf = (values: readonly (number | null)[], min = 1): number | null => {
  const present = values.filter((v): v is number => v != null && !Number.isNaN(v));
  return present.length >= min ? mean(present) : null;
};

/** One decimal place — how every figure the two summaries and the heatmap
    legend print is rounded, written out as `Math.round(v * 10) / 10` at each. */
const round1 = (v: number): number => Math.round(v * 10) / 10;

/**
 * `meanOf` to one decimal place, a missing mean staying missing — which is
 * every mean this page reports, the two comparison views printing to one place
 * throughout.
 *
 * Three places asked for it and each wrote the pair out: the Across-Years mean
 * line and that view's mean-temperature row both bound the mean to a name only
 * to test it for null and round it, and the normals' own mean temperature —
 * the midpoint of a day's high and low — spelled the null test out a third way,
 * as "either end missing", which is the very rule `min` already states. A
 * midpoint IS the mean of the two ends, so saying so needs no third spelling.
 */
const mean1 = (values: readonly (number | null)[], min = 1): number | null => {
  const m = meanOf(values, min);
  return m == null ? null : round1(m);
};

/**
 * "3 days" / "1 day" — a count with its noun agreeing. Four places on the page
 * say how many days something lasted (the spell text, both coverage messages
 * and the stat cards that report a count of days) and each carried its own
 * `n === 1` test.
 */
const plural = (n: number, word: string): string => `${n} ${word}${n === 1 ? '' : 's'}`;

/** `getElementById`, asserted — every id below is one this page owns. */
const el = (id: string) => document.getElementById(id)!;

/** Replace an element's markup. Every render function below ends in this. */
const setHtml = (id: string, html: string): void => { el(id).innerHTML = html; };

/**
 * The class names that apply, space-separated — a `false` or `undefined` one
 * drops out, so a conditional class is written as the condition.
 *
 * Six `class` attributes on this page were assembled by interpolation, three of
 * them as `` `base${extra ? ` ${extra}` : ''}` `` — which hides the separator
 * inside the conditional, where a missed leading space silently fuses two class
 * names into one — and three more as a ternary picking between two names with
 * the space outside it, in front. Both shapes say the same thing, and neither
 * says it where it can be seen.
 */
const cx = (...parts: (string | false | null | undefined)[]): string =>
  parts.filter(Boolean).join(' ');

/**
 * One chunk of markup per item, concatenated. Nothing separates the chunks, so
 * this is `join('')` rather than `join()` — the default inserts a comma between
 * every pair, which was written out at each of the five sites that build a run
 * of elements: the container filler below, a stat card's sub-line, the calendar
 * heatmap's column headings and its month rows, and the heatmap legend's ticks.
 */
const markup = <T>(items: readonly T[], row: (item: T) => string): string =>
  items.map(row).join('');

/**
 * Fill a container with one chunk of markup per item — cards, table heads,
 * table rows. Every render function below built the same `.map(…).join('')`
 * around its own row template.
 */
function renderList<T>(id: string, items: readonly T[], row: (item: T) => string): void {
  setHtml(id, markup(items, row));
}

/** Empty a container and hand it back, ready to `append()` built nodes into. */
function emptyEl(id: string): HTMLElement {
  const node = el(id);
  node.innerHTML = '';
  return node;
}

/**
 * The `<select>` pickers inside a node, in document order. Two places ask a
 * control strip for them — `stripsIn` below, which both reads a strip back and
 * hands its pickers on, and the Range period's "All" box, which disables the
 * window it has taken over — and each spelled out the same
 * `Array.from(…querySelectorAll('select'))`, so the one thing that makes a node
 * a strip was asserted twice.
 */
const selectsIn = (node: ParentNode): HTMLSelectElement[] =>
  Array.from(node.querySelectorAll('select'));

/**
 * Table markup. Every table on the page — the dashboard's data table and the
 * two comparison summaries — built its own `<td class="…">` / `<th>` / `<tr>`
 * strings, so the class attribute was spelled out even when empty in one place
 * and omitted in another. One cell builder covers all six sites.
 */
const cell = (tag: 'td' | 'th', content: string | number, cls = ''): string =>
  `<${tag}${cls ? ` class="${cls}"` : ''}>${content}</${tag}>`;
const td = (content: string | number, cls = '') => cell('td', content, cls);
// Headers carry no class anywhere on the page, so `th` doesn't offer one.
const th = (content: string | number) => cell('th', content);
const tr = (cells: string[]) => `<tr>${cells.join('')}</tr>`;

/**
 * A column head with a second line under it — what every compared column on the
 * two summary tables carries: a year with how many of the period's days it
 * holds, a normal with its reference period, Baar's normal with the days it was
 * taken over. All three spelled the same `<div class="small fw-normal …">` out,
 * so the one thing that makes a line a column's sub-head lived in three places.
 *
 * `tone` is all that varies: a year short of the period's days says so in
 * warning amber, and everything else is muted.
 */
const colHead = (main: string, sub: string, tone = 'text-muted'): string =>
  `${main}<div class="${cx('small fw-normal', tone)}">${sub}</div>`;

/**
 * Fill a table card rendered by `renderTableCard`: one `<th>` per header label,
 * then one row per item. The `-head` / `-body` ids pairing the two halves with
 * their card were spelled out at eight call sites, and because each half was
 * filled by its own function the three tables set their headers three different
 * ways — two of them once at startup, far from the rows they label.
 */
function fillTable<T>(
  id: string,
  head: readonly (string | number)[],
  items: readonly T[],
  row: (item: T) => string,
): void {
  renderList(`${id}-head`, head, l => th(l));
  renderList(`${id}-body`, items, row);
}

/** Empty a table card — its header along with its rows. */
const clearTable = (id: string): void => fillTable(id, [], [], () => '');

/**
 * The Bootstrap card well every panel on the page sits in: a
 * `bg-secondary-subtle` card wrapping a card body. The three builders below —
 * the stat cards, the chart cards and the table cards — each spelled the same
 * two class-laden divs out, differing only in a modifier on each, so the shared
 * classes lived nowhere and one of the three could drift.
 */
const cardWell = (o: { body: string; cls?: string; bodyCls?: string }): string =>
  `<div class="${cx('card', 'bg-secondary-subtle', 'border-0', o.cls)}">
     <div class="${cx('card-body', o.bodyCls)}">${o.body}</div>
   </div>`;

/**
 * The heading a card well opens with. The three cards that carry one — a chart
 * card, the calendar and the year-to-date curve — each wrote the element out
 * themselves, differing only in the bottom margin under it, so `card-title
 * text-muted` appeared three times. That pair of classes is one thing: it is
 * what `public/style.css` selects on to give a heading readable contrast on the
 * dark surface, under a rule that names both and nothing else.
 */
const cardTitle = (text: string, cls?: string): string =>
  `<h6 class="${cx('card-title', 'text-muted', cls)}">${text}</h6>`;

/**
 * A table sitting in a card well: `<thead><tr id="…-head">` over
 * `<tbody id="…-body">`, both filled in later. All three tables spelled the
 * same five-element nesting out in index.html, differing only in their ids and
 * one class — and each carried an id on the `<table>` itself that nothing read.
 */
function renderTableCard(id: string, hover = false): void {
  setHtml(
    id,
    cardWell({
      cls: 'mb-3',
      bodyCls: 'p-0',
      body: `<div class="table-responsive">
           <table class="${cx('table table-dark table-sm', hover && 'table-hover', 'mb-0 small')}">
             <thead><tr id="${id}-head"></tr></thead>
             <tbody id="${id}-body"></tbody>
           </table>
         </div>`,
    }),
  );
}

/**
 * GET a JSON endpoint, turning a non-2xx into a throw that carries the server's
 * own `{ error }` text. Every loader below made the same fetch / check `ok` /
 * parse / fall back to `statusText` sequence.
 */
async function fetchJson<T>(url: string, init?: RequestInit): Promise<T> {
  const r = await fetch(url, init);
  if (!r.ok) throw new Error((await r.json()).error || r.statusText);
  return await r.json() as T;
}

/**
 * An `/api/…` URL with its query string. Seven call sites each built their own
 * by interpolating values straight into a `?a=${…}&b=${…}` template, so none of
 * them encoded anything and the parameter names sat in string literals.
 *
 * The query string itself comes from `URLSearchParams`, which is what a browser
 * already has for exactly this: escaping each value and joining the pairs with
 * `&` were two hand-written steps around the one thing this function says,
 * which is that a call is a path and its params.
 */
type Params = Record<string, string | number | undefined>;

const api = (path: string, params: Params): string => {
  const query = new URLSearchParams(
    Object.entries(params).map(([k, v]) => [k, String(v ?? '')]),
  );
  return `/api/${path}?${query}`;
};

/**
 * The parts of a stored `YYYY-MM-DD` day, named.
 *
 * Every date on this page is one of those strings, and eight places cut a piece
 * out of one by character position — `slice(0, 4)` for the year picker's pool,
 * `slice(0, 7)` for the month a calendar row is, `slice(5)` for the chart
 * labels, `slice(8, 10)` for a day's slot in its month, and two more
 * (`slice(0, 2)`, `slice(3)`) for the halves of an `MM-DD` key. Each asserts the
 * layout of a stored date again, and says where to cut rather than what is
 * being cut out.
 *
 * Only four cuts are left below: a day's slot in its month is the day half of
 * its `MM-DD` key, which the two helpers beside it already read.
 */
const yearOf = (iso: string): string => iso.slice(0, 4);
const monthOf = (iso: string): string => iso.slice(0, 7);
/** The `MM-DD` of a day — the within-year key the year-over-year views share. */
const mdOf = (iso: string): string => iso.slice(5);
/** The two parts of an `MM-DD` key, as numbers: "09-27" → 9 and 27. */
const mdMonthNo = (md: string): number => Number(md.slice(0, 2));
const mdDayNo = (md: string): number => Number(md.slice(3));
/**
 * The day of the month, as a number: "2026-04-07" → 7. Composed from the two
 * above rather than cut at `slice(8, 10)`: that was a fourth assertion of where
 * a stored date's pieces sit, in a block whose whole point is that the layout
 * is stated once — and the two helpers it is made of already know it.
 */
const dayOf = (iso: string): number => mdDayNo(mdOf(iso));

/**
 * A stored day as its UTC-midnight instant, and an instant back as a day — the
 * pair every step along the calendar here goes through, and the one `nextDay`
 * below is the whole of. UTC on purpose, as in `src/dates.ts` on the server
 * side: stepping a day in local time repeats a date across a DST boundary.
 *
 * `MS_PER_DAY` is also the week number's divisor, which had the same 86 400 000
 * written out as a bare literal — the only other place on this page that
 * measures a span in days.
 */
const MS_PER_DAY = 86_400_000;
const utcMs = (iso: string): number => Date.parse(`${iso}T00:00:00Z`);
const isoDay = (ms: number): string => new Date(ms).toISOString().slice(0, 10);

/**
 * The `YYYY-MM-DD` day after `iso`, in UTC — what makes two dates consecutive,
 * and the single step `datesIn` below walks a calendar unit's days with.
 *
 * It was one day's worth of a general `dayPlus(iso, days)`, because the two
 * callers stepped by different distances: the coverage runs by a day, and the
 * year-to-date axis by an index, to count 366 of them off 1 January. With that
 * axis walked rather than counted, a day is the only distance this page moves.
 */
const nextDay = (iso: string): string => isoDay(utcMs(iso) + MS_PER_DAY);

/**
 * Every day of the calendar unit a key names — a `YYYY-MM` month, or a `YYYY`
 * year. The key IS the prefix its days share, so the walk opens on the first of
 * them and runs for as long as a day still carries it.
 *
 * Both lists of calendar slots on this page are that walk, and each supplied
 * its own first day and its own test for where the run ends: the heatmap's
 * month row bolted `-01` onto the key it holds and compared `monthOf` back
 * against it, the year-to-date axis opened on a literal '2024-01-01' and
 * compared `yearOf` against a second copy of that year. Before either, both
 * counted their own length off instead — the month row from
 * `new Date(y, mo, 0).getDate()`, the one piece of calendar arithmetic here
 * done in local time, and the axis from a bare 366, which re-derives that a
 * leap year is that long.
 */
function datesIn(key: string): string[] {
  const days: string[] = [];
  for (let day = `${key}-01-01`.slice(0, 10); day.startsWith(key); day = nextDay(day)) {
    days.push(day);
  }
  return days;
}

/** "2026-04-07" → that day as a local Date (the pickers all work in local time). */
function localDate(iso: string): Date {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(y, m - 1, d);
}

/**
 * createElement + property assignment + children, in one expression — the one
 * place this page builds a DOM node.
 *
 * The PDF export hand-rolled the same three steps four times over, each as a
 * `createElement` bound to a name only so the next two or three statements
 * could assign to it: the CDN `<script>` tag, the per-page canvas slice, and
 * the caption and note it adds under the charts. A node's tag and what is on
 * it then read as a short block to follow rather than as the one thing it is.
 */
function mkEl<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props: Partial<HTMLElementTagNameMap[K]> = {},
  children: (Node | string)[] = [],
): HTMLElementTagNameMap[K] {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
}

/**
 * A <select> built from value/label pairs, pre-selected where there is a value
 * to select.
 *
 * Both of the trailing arguments used to be optional, and all four call sites
 * pass both — so the `?` on each described a caller that doesn't exist, and the
 * one on `onChange` bought a branch with it. Every picker on this page is read
 * back when it changes (that is what a picker here is for), so the listener is
 * not an extra. `selected` stays nullable in its type rather than in its
 * arity: `poolSelect` below defaults it to the newest of the pool, which is
 * undefined for an empty one.
 */
function mkSelect(
  options: { value: string; label: string }[],
  selected: string | undefined,
  onChange: () => void,
): HTMLSelectElement {
  const sel = mkEl(
    'select',
    {},
    options.map(o => mkEl('option', { value: o.value, textContent: o.label })),
  );
  if (selected !== undefined) sel.value = selected;
  sel.addEventListener('change', onChange);
  return sel;
}

/**
 * A picker over a pool of plain strings, defaulting to the newest — every date
 * the data holds, or every year it spans. Both pickers below spelled the same
 * value-is-its-own-label mapping and the same newest-of-the-pool default out,
 * and one of them then restated its empty-pool fallback a second time as the
 * default it had just put in the list.
 */
const poolSelect = (pool: string[], onChange: () => void, selected = pool.at(-1)) =>
  mkSelect(pool.map(v => ({ value: v, label: v })), selected, onChange);

const MONTH_NAMES = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];

/**
 * "Mar" for 3. Four places named a month and each indexed MONTH_NAMES itself,
 * every one of them re-deriving that the list is 0-based and the month is not.
 */
const monthName = (month: number): string => MONTH_NAMES[month - 1];

/**
 * The month behind an `MM-DD` key: "09-27" → "Sep". The year-to-date chart
 * labels both its points and its month ticks from that key, and each parsed the
 * two-digit month out and shifted it for the list on its own.
 */
const mdMonth = (md: string): string => monthName(mdMonthNo(md));

/** Whether an `MM-DD` key is the first of its month — where the year-to-date
    axis puts a tick, and the only place it draws a grid line. */
const isMonthStart = (md: string | undefined): boolean => !!md?.endsWith('-01');

/**
 * A `YYYY-MM` month key as the calendar heatmap's row label: "2026-04" → "Apr 26".
 *
 * That row was the last place on the page still taking a date key apart where
 * it is used: it split the key on its dash, converted both halves to numbers,
 * named the month off one and then re-stringified the other to take its last
 * two digits — four steps and two bindings whose only use was this label. It is
 * the same move `mdMonth` above makes for the within-year key, which is why it
 * sits beside it.
 */
const monthKeyLabel = (ym: string): string => {
  const [year, month] = ym.split('-');
  return `${monthName(Number(month))} ${year.slice(2)}`;
};

/**
 * The days of a week, Monday first — the labels on the Across-Years week axis,
 * and, through their count, its slot numbers (which that unit's `pos` numbers
 * Mon=1..Sun=7 to match). The two halves were a seven-item literal beside a
 * separate `oneTo(7)`, so a week was seven days twice over with nothing
 * holding the parallel lists the same length. MONTH_DAYS below is the same
 * list for a month, which the month axis already labels from.
 */
const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

/**
 * Every day number a month can have, 1..31.
 *
 * Three places said 31 for themselves — the day picker below, the calendar
 * heatmap's columns and the Across-Years month axis — each re-deciding that the
 * longest month is the one a day-of-month slot list has to cover. They are the
 * same list: a row of the heatmap IS a month, and the month axis plots a row
 * per year on the same slots.
 */
const MONTH_DAYS = oneTo(31);

/**
 * Build one of the numbered pickers the dashboard and the year-over-year view
 * share: one option per slot in `slots`, labelled by `label`, pre-selected to
 * the reference date's own value for that unit (so a fresh load lands on
 * populated data — see `refDate`).
 *
 * The option list is built here, once — the calendar doesn't change — rather
 * than on every render. Each picker used to declare its list and its default
 * separately, so the two halves of one picker sat apart and a default could end
 * up naming a value its own list didn't offer.
 */
function numberedSelect(slots: number[], label: (n: number) => string, of: (d: Date) => number) {
  const options = slots.map(n => ({ value: String(n), label: label(n) }));
  return (onChange: () => void) => mkSelect(options, String(of(refDate())), onChange);
}

const weekSelect = numberedSelect(oneTo(53), n => `Week ${n}`, isoWeek);
const monthSelect = numberedSelect(oneTo(12), monthName, d => d.getMonth() + 1);
const daySelect = numberedSelect(MONTH_DAYS, String, d => d.getDate());

/** A small dimmed caption sitting next to a picker. */
const mutedLabel = (text: string) =>
  mkEl('span', { className: 'text-muted small', textContent: text });

/**
 * Fill a box with one button per item and keep their pressed state in step with
 * whatever `active` reads. All three button groups on the page — the period
 * tabs, the chart toggles and the navbar's overlay buttons — built their
 * buttons the same way and then re-stated the active class in their own way:
 * the tabs by re-rendering the whole group on every click, the toggles through
 * a per-button `sync` closure, and the overlays by having `showView` reach for
 * each button by id and toggle the class itself. Re-reading `active` for every
 * button after a click covers all three, so a group can't be left showing a
 * stale selection.
 *
 * It hands `sync` back, because the overlays are the one group whose selection
 * also changes from outside it — a period tab or a calendar day returns to the
 * dashboard — so clicking a button of the group is not the only moment its
 * state can go stale. That is what kept them out of here, and what a returned
 * `sync` is: the same re-read, asked for by the one other place that changes
 * the answer.
 */
function renderButtonGroup<T>(
  id: string,
  items: readonly T[],
  o: {
    label: (item: T) => string;
    active: (item: T) => boolean;
    onClick: (item: T) => void;
    /** This button's own classes, where they differ from the group default. */
    className?: (item: T) => string;
    /** Extra per-button setup, e.g. the `data-period` the harness clicks. */
    each?: (item: T, btn: HTMLButtonElement) => void;
  },
): () => void {
  const box = emptyEl(id);
  const buttons = items.map(item => {
    const btn = mkEl('button', {
      type: 'button',
      className: o.className?.(item) ?? 'btn btn-outline-secondary',
      textContent: o.label(item),
    });
    o.each?.(item, btn);
    btn.addEventListener('click', () => { o.onClick(item); sync(); });
    box.append(btn);
    return { item, btn };
  });

  function sync(): void {
    for (const { item, btn } of buttons) {
      const on = o.active(item);
      btn.classList.toggle('active', on);
      btn.setAttribute('aria-pressed', String(on));
    }
  }
  sync();
  return sync;
}

/**
 * One entry of a dispatch table keyed by what it selects — a dashboard period,
 * or a year-over-year comparison unit. `controls` populates a strip with that
 * entry's pickers; `params` turns whatever those pickers now hold into its
 * query. Keeping them together means the key is dispatched once rather than in
 * two `if/else` chains that had to stay in step — a new entry is one line, not
 * two branches in two places.
 *
 * Both tables below carry exactly this, and each used to spell the three
 * members out with the same explanation attached.
 */
interface ControlStrip {
  /** Text on the tab or option that picks this entry. */
  label: string;
  controls: (el: HTMLElement) => void;
  /** Those pickers' values → this entry's query params. */
  params: (vals: string[]) => Params;
}

/**
 * A control a strip is built from: it rebuilds itself around `onChange`. A
 * picker may contribute more than one node — the Range period's two date
 * pickers each sit behind a caption saying which end of the window it is.
 */
type Picker = (onChange: () => void) => HTMLElement | HTMLElement[];

/**
 * A dispatch table bound to the element its strip lives in: `render` fills that
 * element with the named entry's pickers, and `params` reads whatever those
 * pickers now hold back into that entry's query.
 *
 * Each of the two tables below is driven from two places — one that writes the
 * strip and one that reads it — and all four named the container themselves, so
 * the element a strip was rendered into and the one it was read back from were
 * separate literals that had to agree. That is the same pair `view()` already
 * stopped spelling out for a view's chart and table containers.
 */
function stripsIn<K extends string>(id: string, table: Record<K, ControlStrip>) {
  /**
   * This strip's pickers, in document order — what `params` below reads back,
   * and what a caller that has to SET one needs. The calendar's day click is
   * that caller: it opens the clicked date in the Day period, and reached for
   * `selectsIn(el('controls'))` itself to do it — naming, as a second literal,
   * the very element this table was handed. That is the pair that has to agree
   * which the comment above says this function exists to remove, so the one
   * place still spelling it out was the one place reaching around it.
   */
  const selects = () => selectsIn(el(id));
  return {
    selects,
    /**
     * The table's entries as `{ value, label }` pairs — the shape a picker over
     * them takes, and the one a tab strip that selects one reads. Both call
     * sites rebuilt this themselves from `Object.keys(table)`, each restating
     * the cast that a bare `Object.keys` loses the key type to, and each then
     * reaching back into the table a second time for the entry's own label.
     */
    options: (Object.keys(table) as K[]).map(value => ({ value, label: table[value].label })),
    render: (key: K): void => table[key].controls(emptyEl(id)),
    params: (key: K): Params => table[key].params(selects().map(s => s.value)),
  };
}

/**
 * A control strip whose pickers ARE its query params: one ordered list of
 * `[param name, picker]` pairs drives both halves — rendering the strip, and
 * reading it back into the call.
 *
 * Every period/unit entry below spelled those halves out separately: `controls`
 * appended the pickers in one order and `params` read them back at hand-written
 * `v[0]` / `v[1]` positions, so the two had to agree with nothing checking that
 * they did. Adding a picker meant editing both, and inserting one anywhere but
 * the end silently re-labelled every param after it.
 */
function paramPickers(
  onChange: () => void,
  named: [string, Picker][],
): Omit<ControlStrip, 'label'> {
  return {
    controls: (el: HTMLElement) => el.append(...named.flatMap(([, picker]) => picker(onChange))),
    params: (vals: string[]): Params =>
      Object.fromEntries(named.map(([name], i) => [name, vals[i]])),
  };
}

/**
 * A picker with a dimmed caption in front of it. A strip is read back in
 * document order (see `stripsIn`), so a caption rides along with the picker it
 * names instead of being appended beside it.
 */
const captioned =
  (text: string, picker: (onChange: () => void) => HTMLElement): Picker =>
  onChange => [mutedLabel(text), picker(onChange)];

/**
 * A picker over every date the data holds, defaulting to the newest — the Day
 * period's one selector, and the Range period's "To". Range's "From" is the
 * same picker with an earlier default, so all three now say `dateSelect` rather
 * than restating the option list and the newest-date default per site (which is
 * exactly why `weekSelect`/`monthSelect`/`daySelect` above exist).
 *
 * The "newest" default is `poolSelect`'s own: an omitted `selected` arrives as
 * undefined, which is what a default parameter is for. Restating it here as
 * `= allDates.at(-1)` was the same fallback written a second time one line above
 * the one that already applies it.
 *
 * It reads `allDates` itself, the way `yearSelect` and the Range period's own
 * `url` already do. Handing the pool to `controls` instead meant a parameter
 * that was only ever the very global those two read directly, so the same list
 * reached the pickers by two routes.
 */
const dateSelect = (onChange: () => void, selected?: string) =>
  poolSelect(allDates, onChange, selected);

/** Where the Range period opens: the last ~30 available days, a sensible window. */
const rangeStart = () => allDates[Math.max(0, allDates.length - 30)];

/**
 * The Range period's window: two date pickers populated ONLY from dates that
 * exist in the data, so the user can never select a window outside the recorded
 * range.
 *
 * Named out here so the entry below — the one strip that also carries a control
 * which is not a param — can still say its two params once, in the order the
 * pickers appear, rather than appending them itself and reading them back at
 * hand-written `v[0]` / `v[1]` positions.
 */
const RANGE_PICKERS = paramPickers(load, [
  ['from', captioned('From', onChange => dateSelect(onChange, rangeStart()))],
  ['to', captioned('To', dateSelect)],
]);

/**
 * A period picked within a year: the year selector, then the period's own
 * numbered one. Week and Month are both exactly that, and each spelled the
 * pair out — so the year picker that has to come first appeared twice, in a
 * list whose order silently names the params.
 */
const yearScoped = (name: string, picker: Picker) =>
  paramPickers(load, [
    ['year', yearSelect],
    [name, picker],
  ]);

/**
 * One entry per period selector. Each key is also the `/api/<key>` route that
 * period loads — day, week, month, year and range are named the same on both
 * sides — so the endpoint comes from the entry's own key rather than a `path`
 * field restating it, the way `YOY_UNITS` below already takes its `unit` param.
 */
const PERIODS = {
  day: { label: 'Day', ...paramPickers(load, [['date', dateSelect]]) },

  week: { label: 'Week', ...yearScoped('week', weekSelect) },

  month: { label: 'Month', ...yearScoped('month', monthSelect) },

  year: { label: 'Year', ...paramPickers(load, [['year', yearSelect]]) },

  range: {
    label: 'Range',
    controls: el => {
      // "All" checkbox — when checked, span the entire dataset and disable the
      // window's pickers, since it is no longer user-controlled. The strip is
      // rebuilt from scratch here, so the flag starts off with it.
      rangeAll = false;
      const allChk = mkEl('input', { type: 'checkbox', className: 'form-check-input mt-0' });
      allChk.addEventListener('change', () => {
        rangeAll = allChk.checked;
        for (const sel of selectsIn(el)) sel.disabled = rangeAll;
        load();
      });
      el.append(
        mkEl(
          'label',
          { className: 'text-muted small d-flex align-items-center gap-1 mb-0' },
          [allChk, 'All'],
        ),
      );
      RANGE_PICKERS.controls(el);
    },
    params: v => {
      const picked = RANGE_PICKERS.params(v) as { from?: string; to?: string };
      let [from, to] = rangeAll && allDates.length
        ? [allDates[0], allDates.at(-1)]                 // whole dataset
        : [picked.from, picked.to];
      if (from && to && from > to) [from, to] = [to, from]; // tolerate reversed picks
      return { from, to };
    },
  },
} satisfies Record<string, ControlStrip>;

type Period = keyof typeof PERIODS;

/** The dashboard's own control strip — the navbar row beside the period tabs. */
const PERIOD_STRIP = stripsIn('controls', PERIODS);

// --- State ---
let period: Period = 'week';
/** Every date the data holds, ascending — the pool every picker draws from. */
let allDates: string[] = [];
let lastRows: WeatherRow[] = [];   // rows from the most recent dashboard load (drives Compare range)
/**
 * Whether the Range period's "All" box is ticked. Held here because the box is
 * the one control that isn't a picker a strip can read back: its handler
 * used to leave the answer in the DOM under an id, which `url` then dug out
 * again with `document.getElementById` and a cast — the only place left that
 * reached for an element the page owns by any route other than `el`.
 */
let rangeAll = false;

// --- Nav tabs ---
// Built from PERIODS, like every other list on the page. The tabs used to be
// hand-written in index.html — a fifth copy of the period names that could
// offer a period the dashboard didn't implement, which the click handler had
// to guard against.
function renderPeriodTabs(): void {
  renderButtonGroup('period-tabs', PERIOD_STRIP.options, {
    label: o => o.label,
    active: o => o.value === period,
    each: (o, btn) => { btn.dataset.period = o.value; },   // the harness clicks these
    onClick: o => {
      period = o.value;
      showView('dashboard');    // period tabs belong to the dashboard
      renderControls();
      load();
    },
  });
}

// --- Controls ---
function renderControls(): void {
  PERIOD_STRIP.render(period);
}

function yearSelect(onChange: () => void): HTMLSelectElement {
  const thisYear = String(new Date().getFullYear());
  const years = [...new Set(allDates.map(yearOf))];
  return poolSelect(years.length ? years : [thisYear], onChange);
}

// Reference date = latest date that actually has data (falls back to today
// when no data is loaded). Selectors default to this period so a fresh load
// lands on populated data rather than the empty calendar-current period.
function refDate(): Date {
  const latest = allDates.at(-1);
  return latest ? localDate(latest) : new Date();
}

function isoWeek(d: Date): number {
  const jan4 = new Date(d.getFullYear(), 0, 4);
  const diff = d.getTime() - jan4.getTime();
  return Math.ceil((diff / MS_PER_DAY + (jan4.getDay() || 7)) / 7);
}

/**
 * Re-read the available dates, then rebuild the controls and everything they
 * drive. The startup path and the Import button both need exactly this, and
 * both used to spell it out — so a step added to one could go missing in the
 * other.
 */
async function reloadDates(): Promise<void> {
  allDates = await fetchJson<string[]>('/api/dates');
  renderControls();
  await load();
  await refreshStatus();
}

// --- Load data ---

async function load(): Promise<void> {
  // The same fetch-or-null the two overlays' `loadInto` already does, so the
  // happy path reads straight down rather than out of a `try` that assigns to
  // a variable declared above it.
  const data = await fetchJson<PeriodReply>(api(period, PERIOD_STRIP.params(period)))
    .catch(() => null);
  if (!data) {
    // A period the server has no data for (the day route 404s) — blank the
    // dashboard rather than leaving the previous period's rows on screen.
    lastRows = [];
    clearView(DASHBOARD_VIEW);
    renderCalendar([], []);
    renderCoverage(null);
    return;
  }

  lastRows = data.rows;
  renderStats(data.stats);
  renderCoverage(data.coverage);
  renderCalendar(data.rows, data.coverage.missing);
  renderCharts(data.rows);
  renderTable(data.rows);
}

// --- Data freshness (last import time) ---
async function refreshStatus(): Promise<void> {
  // The same fetch-or-null `load` above and `loadInto` below already make, so
  // the happy path reads straight down. Written as a `try` around the whole
  // body, the catch stood between this indicator and every render below it and
  // swallowed their faults too — a freshness line is non-critical, the page
  // under it is not.
  const data = await fetchJson<StatusReply>('/api/status')
    .catch(() => null);
  if (!data) return;
  const stamp = el('last-import');
  if (!data.last_import) {
    stamp.textContent = 'Not yet imported';
    return;
  }
  const when = new Date(data.last_import);
  stamp.textContent = `Imported ${when.toLocaleString()} · ${data.records} records`;
  stamp.title = `Last import: ${when.toString()}`;
}

// --- Stats cards ---
// One entry per card, driving both its markup and its values. The six cards
// used to be hand-written in index.html, each repeating the same ten lines of
// Bootstrap and naming ids that a second list here had to match — so a card
// added in one place was invisible (or blank) until the other agreed.
interface StatCard {
  /** Values render into `s-<prefix>-<key>`, matching this card's stats group. */
  prefix: string;
  title: string;
  /** The group of `stats` this card reads. */
  pick: (s: Stats) => Record<string, number>;
  /** Appended to every value except those listed in `bare`. */
  unit: string;
  /** The key shown as the card's big number. */
  headline: string;
  /** The small line under it: value keys with any literal text around them. */
  sub: { key: string; before?: string; after?: string }[];
  /** Keys that are counts, not measurements, so they carry no unit. */
  bare?: string[];
  /** Hover text for the whole card — a definition, or detail that doesn't fit. */
  hint?: (s: Stats) => string;
}

const HIGH_LOW: StatCard['sub'] = [{ key: 'low', after: ' / ' }, { key: 'high' }];

const STAT_CARDS: StatCard[] = [
  { prefix: 'temp', title: 'Temperature', pick: s => s.temp, unit: '°C',
    headline: 'avg', sub: HIGH_LOW },
  { prefix: 'dew', title: 'Dew Point', pick: s => s.dew, unit: '°C',
    headline: 'avg', sub: HIGH_LOW },
  { prefix: 'hum', title: 'Humidity', pick: s => s.humidity, unit: '%',
    headline: 'avg', sub: HIGH_LOW },
  { prefix: 'wind', title: 'Wind (max)', pick: s => s.wind, unit: 'km/h',
    headline: 'high', sub: [{ key: 'avg', before: 'avg ' }] },
  { prefix: 'pres', title: 'Pressure', pick: s => s.pressure, unit: 'hPa',
    headline: 'avg', sub: HIGH_LOW },
  { prefix: 'precip', title: 'Precipitation', pick: s => s.precip, unit: 'mm',
    headline: 'total', sub: [{ key: 'max', before: 'wettest day ' }] },
  // Rain days: a day with any precipitation. `pct` is of the days with data.
  { prefix: 'rain', title: 'Rain Days', pick: s => s.rain, unit: '%',
    headline: 'days', sub: [{ key: 'pct', after: ' of days · ' }, { key: 'dry', after: ' dry' }],
    bare: ['days', 'dry'] },
  // Spells are consecutive calendar days; a day missing from the record ends one.
  { prefix: 'spell', title: 'Longest Wet Spell', unit: 'days',
    pick: s => ({ wet: s.spells.wet.days, dry: s.spells.dry.days }),
    headline: 'wet', sub: [{ key: 'dry', before: 'longest dry ' }],
    hint: s => `Wet: ${spellText(s.spells.wet)}\nDry: ${spellText(s.spells.dry)}` },
  // The MeteoSwiss climate-day definitions, on the card's hover text.
  { prefix: 'frost', title: 'Frost Days', unit: 'days',
    pick: s => ({ frost: s.climate.frost, ice: s.climate.ice }),
    headline: 'frost', sub: [{ key: 'ice', after: ' ice days' }], bare: ['frost', 'ice'],
    hint: () => 'Frost day: low below 0 °C\nIce day: high below 0 °C' },
  // The hot spell is the longest run of consecutive hot days, measured like the
  // wet and dry spells; its dates go on the hover text.
  { prefix: 'summer', title: 'Summer Days', unit: 'days',
    pick: s => ({ summer: s.climate.summer, hot: s.climate.hot, hot_spell: s.spells.hot.days }),
    headline: 'summer',
    sub: [{ key: 'hot', after: ' hot days · ' }, { key: 'hot_spell', before: 'longest run ' }],
    bare: ['summer', 'hot'],
    hint: s => 'Summer day: high of 25 °C or more\nHot day: high of 30 °C or more\n' +
      `Longest hot spell: ${spellText(s.spells.hot)}` },
];

/** "6 days, 2026-03-02 → 2026-03-07" — or "none" when no day qualified. */
const spellText = (sp: Spell): string =>
  sp.from ? `${plural(sp.days, 'day')}, ${sp.from} → ${sp.to}` : 'none';

/** The card a stats group belongs to, by prefix — how a metric finds its unit. */
const CARD_BY_PREFIX: Record<string, StatCard> = Object.fromEntries(
  STAT_CARDS.map(c => [c.prefix, c]),
);

/**
 * The unit a measure is reported in, named once — on the stat card that already
 * shows it. The three chart lists below each put that unit in their own
 * headings and each wrote the string out again, so '°C' appeared five times
 * across the file and 'km/h' four: recording a measure in different units
 * meant finding every heading that happened to mention it.
 *
 * A list says which card it reads, the way YOY_SUMMARY already does — by
 * `prefix` for the ones whose entries are derived measures, and by the entry's
 * own key where that key IS the prefix.
 */
const unitOf = (prefix: string): string => CARD_BY_PREFIX[prefix].unit;

/**
 * A heading with its measure's unit in parentheses — "Temp High (°C)". All
 * three views title their chart cards this way and the Compare view labels its
 * summary rows the same, and each wrote the parenthesised unit out itself. The
 * shape now sits beside `unitOf`, which the same comment above already explains
 * exists so a unit is named once rather than per heading.
 */
const withUnit = (text: string, prefix: string): string => `${text} (${unitOf(prefix)})`;

/**
 * A measure's value with its unit appended — a count (see `bare`) carries none.
 *
 * Named by the same prefix `unitOf` takes, rather than by a card handed in: the
 * two answer questions about the same card, and the caller that needed both
 * ended up reaching into CARD_BY_PREFIX itself to supply one of them.
 */
const statText = (prefix: string, key: string, value: number | string): string => {
  if (CARD_BY_PREFIX[prefix].bare?.includes(key)) return String(value);
  const unit = unitOf(prefix);
  // A count of days reads "1 day", not "1 days".
  return unit === 'days' ? plural(Number(value), 'day') : `${value} ${unit}`;
};

/**
 * One stat's value out of a stats group, named by the same prefix/key pair
 * `statText` above takes — the two halves of reporting a figure, asked the
 * same way.
 *
 * The year-over-year summary reads a figure and then formats it, and reached
 * into CARD_BY_PREFIX itself for the first half: the one place on the page
 * outside these helpers that did, and exactly the reach-around the note on
 * `statText` describes. So a row could have read one card's group and labelled
 * it with another card's unit, and nothing would have said so.
 */
const statValue = (prefix: string, key: string, s: Stats): number =>
  CARD_BY_PREFIX[prefix].pick(s)[key];

/** The stat-card prefix behind a stored measure: `temp_high` → `temp`. */
const prefixOf = (field: string): string => field.split('_')[0];

/**
 * A measure's name as an id fragment: `temp_high` → `temp-high`. Both views
 * that name a canvas after the measure it plots made the same swap, and each
 * spelled it out — one as this replace, the other by writing the dashed form
 * out per entry as a literal.
 */
const dashed = (field: string): string => field.replace(/_/g, '-');

/**
 * Where one stat's value is written. `renderStatCards` puts this id on the
 * element and `renderStats` finds it again by the same name, so the template
 * has to agree across the two — it was spelled out three times (the headline,
 * the sub-line spans, and the lookup) with nothing tying them together.
 */
const statId = (prefix: string, key: string) => `s-${prefix}-${key}`;

/** A stat card's own column — where its `hint` hover text goes. Kept off the
    `s-` prefix, which the harness reads as "a value that must fill in". */
const statCardId = (prefix: string) => `card-${prefix}`;

const statSpan = (prefix: string, key: string) => `<span id="${statId(prefix, key)}">—</span>`;

function renderStatCards(): void {
  renderList('stat-cards', STAT_CARDS, c => `
    <div class="col" id="${statCardId(c.prefix)}">
      ${cardWell({
        cls: 'h-100',
        bodyCls: 'p-3',
        body: `<div class="text-muted small">${c.title}</div>
          <div class="fs-4 fw-bold text-nowrap" id="${statId(c.prefix, c.headline)}">—</div>
          <div class="small text-muted">${markup(
            c.sub,
            p => `${p.before ?? ''}${statSpan(c.prefix, p.key)}${p.after ?? ''}`,
          )}</div>`,
      })}
    </div>`);
}

// Every key a card's group carries has a span on the card — the headline's, or
// one of the sub-line's — so each id below is one `renderStatCards` just wrote.
function renderStats(s: Stats | null): void {
  if (!s) return;
  for (const c of STAT_CARDS) {
    for (const [key, value] of Object.entries(c.pick(s))) {
      el(statId(c.prefix, key)).textContent = statText(c.prefix, key, value);
    }
    if (c.hint) el(statCardId(c.prefix)).title = c.hint(s);
  }
}

/**
 * The plot palette, named once. The three chart lists below — the dashboard's
 * series, the two Compare sides and the year-over-year year colours — drew from
 * the same ten hues and each wrote its own hex out, so seven of the ten
 * appeared two or three times over and the page had no one place saying what
 * the palette is. Recolouring a hue meant finding every list that used it and
 * hoping none was missed.
 *
 * Named by hue rather than by role, because the same hue means different things
 * in different views: `orange` is the wind series on the dashboard and Baar on
 * the Compare view.
 */
const HUE = {
  red: '#f87272',
  orange: '#fb923c',
  peach: '#fdba74',
  amber: '#facc15',
  green: '#4ade80',
  blue: '#60a5fa',
  sky: '#38bdf8',
  indigo: '#818cf8',
  violet: '#a78bfa',
  pink: '#f472b6',
  gray: '#9ca3af',
} as const;

// --- The dashboard charts ---
// One entry per chart: its canvas (`chart-<key>`), its toggle-button label, its
// grid cell, and how to turn a period's rows into datasets. The card markup,
// the toggles and the rendering all walk this list, so a chart can't end up
// drawn but untoggleable, or toggleable with no card to hide (both were
// possible while the cards lived in index.html). Each can be toggled off, which
// removes its whole grid column so the rest reflow to fill the row; the choice
// persists in localStorage.
interface ChartSpec extends ChartSpecBase {
  /** Also the stat-card prefix this chart's unit comes from. */
  key: string;
  label: string;
  /** One entry per plotted series: which measure it reads, and how it looks.
      `col`/`height` come from ChartSpecBase: only the two charts that break the
      grid's default cell size give their own. */
  series: { label: string; field: Field; color: string; extra?: any }[];
}

const CHART_META: ChartSpec[] = [
  {
    key: 'temp', label: 'Temperature', col: 'col-12 col-xl-8', height: 110,
    series: [
      { label: 'High', field: 'temp_high', color: HUE.red },
      { label: 'Avg',  field: 'temp_avg',  color: HUE.amber },
      { label: 'Low',  field: 'temp_low',  color: HUE.blue },
      { label: 'Dew',  field: 'dew_avg',   color: HUE.green, extra: { borderDash: [4, 3] } },
    ],
  },
  {
    key: 'precip', label: 'Precipitation', type: 'bar', col: 'col-12 col-xl-4', height: 110,
    series: [{ label: 'Precip', field: 'precip', color: HUE.blue }],
  },
  {
    key: 'hum', label: 'Humidity',
    series: [
      { label: 'High', field: 'hum_high', color: HUE.red, extra: { fill: true } },
      { label: 'Avg',  field: 'hum_avg',  color: HUE.amber },
      { label: 'Low',  field: 'hum_low',  color: HUE.blue, extra: { fill: true } },
    ],
    // Humidity is a percentage, so pin the axis rather than letting it autoscale.
    opts: { scales: { y: { min: 0, max: 100 } } },
  },
  {
    key: 'pres', label: 'Pressure',
    series: [
      { label: 'High', field: 'pres_high', color: HUE.violet },
      { label: 'Low',  field: 'pres_low',  color: HUE.indigo, extra: { fill: true } },
    ],
  },
  {
    key: 'wind', label: 'Wind',
    series: [
      { label: 'High', field: 'wind_high', color: HUE.orange, extra: { fill: true } },
      { label: 'Avg',  field: 'wind_avg',  color: HUE.peach },
    ],
  },
];

// localStorage is unavailable (or full) in private/locked-down browsers, so
// both sides of the round-trip have to tolerate throwing.
function readStore<T>(key: string, fallback: T): T {
  try { return JSON.parse(localStorage.getItem(key) ?? '') as T; } catch { return fallback; }
}
function writeStore(key: string, value: unknown): void {
  try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* ignore */ }
}

function loadChartVisibility(): Record<string, boolean> {
  const saved = readStore<Record<string, boolean>>('chartVisibility', {});
  // Default visible: only an explicit `false` hides a chart.
  return Object.fromEntries(CHART_META.map(c => [c.key, saved[c.key] !== false]));
}

const chartVisibility: Record<string, boolean> = loadChartVisibility();

/**
 * A dashboard chart's canvas id. Only YOY_METRICS names its canvases outright —
 * its series are derived measures with no stored field to name them after.
 */
const chartId = (key: string) => `chart-${key}`;

/** The dashboard: the only view whose chart cards can be toggled off. */
const DASHBOARD_VIEW = view<ChartSpec>('dashboard', {
  specs: CHART_META,
  id: c => chartId(c.key),
  title: c => withUnit(c.label, c.key),
  ...THIRDS,
  tableHover: true,
  toggleKey: c => c.key,
});

function applyChartVisibility(): void {
  CHART_META.forEach(c => {
    const visible = chartVisibility[c.key];
    document.querySelector<HTMLElement>(`[data-chart="${c.key}"]`)?.classList.toggle('d-none', !visible);
    // A chart that just became visible was sized to a hidden (0-width) canvas;
    // nudge Chart.js to re-measure now that the column has real dimensions.
    if (visible) charts[chartId(c.key)]?.resize();
  });
}

function renderChartToggles(): void {
  renderButtonGroup('chart-toggles', CHART_META, {
    label: c => c.label,
    active: c => chartVisibility[c.key],
    onClick: c => {
      chartVisibility[c.key] = !chartVisibility[c.key];
      writeStore('chartVisibility', chartVisibility);
      applyChartVisibility();
    },
  });
}

/**
 * One chart card: a Bootstrap column wrapping a titled canvas. The dashboard
 * and the Compare view both used to spell this out per chart in index.html —
 * nine near-identical ten-line blocks whose canvas ids had to match the two
 * metadata lists here by hand.
 *
 * `chartKey` tags the column with the `data-chart` attribute
 * `applyChartVisibility()` hides it by; only the dashboard's cards carry one.
 */
function chartCard(o: {
  id: string; title: string; col: string; height: number; chartKey?: string;
}): string {
  return `
    <div class="${o.col}"${o.chartKey ? ` data-chart="${o.chartKey}"` : ''}>
      ${cardWell({
        body: `${cardTitle(o.title)}
          <canvas id="${o.id}" height="${o.height}"></canvas>`,
      })}
    </div>`;
}

// --- Charts ---
function labels(rows: WeatherRow[]): string[] {
  return rows.map(r => mdOf(r.date));
}

function renderCharts(rows: WeatherRow[]): void {
  drawCharts(DASHBOARD_VIEW, labels(rows), (c, type) =>
    c.series.map(s => series(type, s.label, rows.map(r => r[s.field]), s.color, s.extra)));
  applyChartVisibility();
}

// --- Table ---
// One entry per column, driving both the header and every body cell. The
// header used to be hand-written in index.html, so a column added here had to
// be added there too, in the same position, or the table silently skewed.
interface TableColumn {
  label: string;
  cell: (r: WeatherRow) => string | number;
  /** Bootstrap class for the cell — a string, or per-row for conditional colour. */
  cls?: string | ((r: WeatherRow) => string);
}

/**
 * A humidity reading as this table prints it — the one measure here that carries
 * its unit, the rest being bare numbers under a labelled column. The unit comes
 * from the stat card that already names it (see `unitOf`), rather than being
 * written out again per column: '%' was the last unit left as a literal outside
 * STAT_CARDS, in the three cells below.
 */
const humCell = (v: number) => `${v}${unitOf('hum')}`;

const TABLE_COLUMNS: TableColumn[] = [
  { label: 'Date',      cell: r => r.date },
  { label: 'T High',    cell: r => r.temp_high, cls: 'text-danger' },
  { label: 'T Avg',     cell: r => r.temp_avg },
  { label: 'T Low',     cell: r => r.temp_low,  cls: 'text-info' },
  { label: 'Hum High',  cell: r => humCell(r.hum_high), cls: 'text-danger' },
  { label: 'Hum Avg',   cell: r => humCell(r.hum_avg) },
  { label: 'Hum Low',   cell: r => humCell(r.hum_low),  cls: 'text-info' },
  { label: 'Wind High', cell: r => r.wind_high, cls: 'text-warning' },
  { label: 'Wind Avg',  cell: r => r.wind_avg },
  { label: 'Pres High', cell: r => r.pres_high },
  { label: 'Pres Low',  cell: r => r.pres_low },
  { label: 'Precip',    cell: r => r.precip, cls: r => (r.precip > 0 ? 'text-primary' : '') },
];

function renderTable(rows: WeatherRow[]): void {
  fillTable(DASHBOARD_VIEW.table, TABLE_COLUMNS.map(c => c.label), rows, r =>
    tr(TABLE_COLUMNS.map(c => td(c.cell(r), typeof c.cls === 'function' ? c.cls(r) : c.cls))),
  );
}

// --- Missing-day indicator ---
// How completely the period is recorded, beside the chart toggles. The server
// clips the period to the span the station has records for, so only a real gap
// counts: days before the first recording, or not yet imported, don't.

/**
 * Consecutive dates folded into runs: "2026-08-03 → 2026-08-06, 2026-09-01".
 * The open run's own last day is what the next date has to follow, so asking
 * that directly replaces a pair of intermediate bindings whose `&&` chains were
 * there only to keep the day arithmetic off an empty run.
 *
 * A run is its two ends, which is all anything here wants to know: whether the
 * next date continues it, and how to write it out. Collecting every day of it
 * into an array meant building a list in order to read two elements off it —
 * one of them through a non-null assertion that only held because the run was
 * created non-empty a line above — and then asking `length > 1` whether the two
 * ends differ. That is the shape `longestSpell` on the server already keeps a
 * run in, for the same reason.
 */
function dateRuns(dates: string[]): string {
  const runs: [from: string, to: string][] = [];
  for (const d of dates) {
    const run = runs.at(-1);
    if (run && nextDay(run[1]) === d) run[1] = d;
    else runs.push([d, d]);
  }
  return runs.map(([from, to]) => (from === to ? from : `${from} → ${to}`)).join(', ');
}

/**
 * What the indicator says about a period: nothing loaded, a window the station
 * has no records for at all, a window with gaps, or a complete one. Four
 * outcomes, written as three nested ternaries whose conditions read inside-out
 * — a guard per outcome says the same thing in the order they are ruled out.
 *
 * The gap count comes off the coverage itself. It used to arrive as a second
 * parameter, which only ever held `c.missing.length` — the same number named
 * twice, and the `!c` guard above is already what made reading it here safe.
 */
function coverageText(c: Coverage | null): string {
  if (!c) return 'No data for this period';
  if (!c.expected) return 'Outside the recorded span';
  const missing = c.missing.length;
  if (missing) return `Missing ${plural(missing, 'day')} · ${c.recorded} of ${c.expected} recorded`;
  return `All ${plural(c.expected, 'day')} recorded`;
}

/**
 * Fill the indicator: its text, the colour that says whether there is a gap,
 * and the gap's own dates on the hover text.
 *
 * The base classes are this function's — a `className` is assigned whole, so
 * the colour below can only be set alongside them. index.html carried the same
 * `small ms-auto` on the span as its starting state, which no change here could
 * reach and which the first load overwrote anyway; the span holds no text until
 * then, so there was nothing for it to lay out.
 *
 * Whether there is a gap is asked once. It drove the colour, the hover text and
 * (through `coverageText`) the wording, and the first two each re-read
 * `missing.length` to decide.
 */
function renderCoverage(c: Coverage | null): void {
  const badge = el('coverage');
  const missing = c?.missing ?? [];
  const gaps = missing.length > 0;
  badge.className = cx('small ms-auto', gaps ? 'text-warning' : 'text-muted');
  badge.title = gaps ? `Missing: ${dateRuns(missing)}` : '';
  badge.textContent = coverageText(c);
}

// --- Calendar heatmap ---
// One row per month, one cell per day of the month, coloured by the chosen
// measure. Shown only when the period spans two months or more (the Year
// period, a long Range): for a day, a week or one month the charts above
// already say it better. Clicking a day opens it in the Day period.
interface CalMetric {
  field: Field;
  label: string;
  /** Diverging around the period's mean (temperatures), or sequential from zero. */
  scale: 'diverging' | 'sequential';
}

const CAL_METRICS: CalMetric[] = [
  { field: 'temp_avg',  label: 'Temp avg',  scale: 'diverging' },
  { field: 'temp_high', label: 'Temp high', scale: 'diverging' },
  { field: 'temp_low',  label: 'Temp low',  scale: 'diverging' },
  { field: 'precip',    label: 'Precip',    scale: 'sequential' },
];

/** The heatmap ramps, for a dark surface. Sequential runs dark → light (more
    reads brighter); diverging is blue ↔ red through a neutral gray, and a dry
    day sits at a neutral step of its own so "none" never reads as "a little".
    Both are stop lists for `ramp` below: the diverging one named its three
    stops separately and was blended by hand, which is the same walk along a
    ramp that the sequential one already asks for by name. */
const CAL_COLORS = {
  seq: ['#184f95', '#3987e5', '#86b6ef', '#cde2fb'],
  div: ['#3987e5', '#383835', '#e0524f'],
  none: '#2b2b33',
};

/**
 * The heatmap's own containers, named beside the grid they hold rather than
 * spelled out as literals at the points that touch them — `'calendar'` was
 * written at three of them (the empty render, the drawn one, and the delegated
 * click handler that opens a day) and the picker's at two. That is the same
 * move `YTD_CHART`/`YTD_NOTE` below already make for the year-to-date chart.
 */
const CAL_GRID = 'calendar';
const CAL_PICKER = 'cal-picker';

/**
 * A cell with nothing in it: the corner above the month labels, a day past the
 * end of a short month, and a day outside the recorded span (which is NOT a
 * gap — see `renderCalendar`) are all the same empty grid slot.
 */
const CAL_BLANK = '<div></div>';

/**
 * A day slot of the grid. Both kinds — a recorded day, coloured by its reading,
 * and a gap in the record — are the same `cal-day` div under the same
 * `date · …` hover text, and each spelled the whole element out, so the class
 * and the title's date prefix were stated twice over and the separator between
 * a date and what is said about it lived in two places.
 *
 * A `background` is what makes the slot a recorded day: it carries the reading's
 * colour, and with it the `data-date` the delegated click handler opens in the
 * Day period — a day with no row has neither a colour nor anything to open. The
 * caller used to hand both over as a ready-made run of attribute markup, which
 * is the one place on this page that built an attribute list outside the
 * element that carries it, and it named `date` a second time to do so (the
 * first argument is already that very day).
 *
 * Out here beside the ramps rather than inside `renderCalendar`, with
 * `CAL_BLANK` above it: neither reads anything from the draw they were declared
 * in, so both were rebuilt on every redraw of the grid — and switching the
 * measure redraws it. That is the same argument `numberedSelect` above already
 * makes for building its option list once.
 */
const calDayCell = (
  date: string,
  note: string,
  o: { cls?: string; background?: string } = {},
): string =>
  `<div class="${cx('cal-day', o.cls)}"` +
  (o.background ? ` data-date="${date}" style="background:${o.background}"` : '') +
  ` title="${date} · ${note}"></div>`;

let calMetric: Field = readStore<Field>('calMetric', 'temp_avg');

/** Blend two `#rrggbb` colours; t = 0 gives `a`, t = 1 gives `b`. */
function mix(a: string, b: string, t: number): string {
  const ch = (hex: string, i: number) => parseInt(hex.slice(1 + i * 2, 3 + i * 2), 16);
  return `#${[0, 1, 2]
    .map(i => Math.round(ch(a, i) + (ch(b, i) - ch(a, i)) * t).toString(16).padStart(2, '0'))
    .join('')}`;
}

/** A position along a multi-stop ramp, t in [0, 1]. */
function ramp(stops: string[], t: number): string {
  const x = Math.min(Math.max(t, 0), 1) * (stops.length - 1);
  const i = Math.min(Math.floor(x), stops.length - 2);
  return mix(stops[i], stops[i + 1], x - i);
}

/**
 * The colour scale for one measure over the shown values, plus the legend that
 * explains it. Temperatures diverge around the period's mean — "colder or
 * warmer than usual for this window" — since a fixed 0 °C pivot would paint a
 * whole summer one colour. Precipitation is sequential on a square-root scale:
 * a few storms would otherwise wash every ordinary wet day out to the floor.
 *
 * It reports the `unit` its legend is labelled in, because the grid it colours
 * puts the same unit on every day cell's hover text and was deriving it from the
 * metric a second time.
 */
function calScale(m: CalMetric, values: number[]) {
  const hi = Math.max(...values);
  const unit = unitOf(prefixOf(m.field));
  const fmt = (v: number) => `${round1(v)} ${unit}`;
  if (m.scale === 'sequential') {
    return {
      unit,
      color: (v: number) => (v > 0 && hi > 0 ? ramp(CAL_COLORS.seq, Math.sqrt(v / hi)) : CAL_COLORS.none),
      gradient: `${CAL_COLORS.none} 0 8%, ${CAL_COLORS.seq.join(', ')}`,
      ticks: ['dry', fmt(hi)],
    };
  }
  // The low extreme is the diverging scale's alone — a sequential one runs from
  // zero, and computing it above walked every shown value a third time to reach
  // a figure that branch never reads.
  const lo = Math.min(...values);
  const mid = mean(values);
  const span = Math.max(hi - mid, mid - lo) || 1;
  // Distance from the mean, in spans, as a position along the cold→mid→warm
  // ramp: -1 lands on the first stop, 0 on the middle one, +1 on the last.
  // Written as a sign test picking which pair of stops to blend, it asked
  // `ramp`'s own question a second time — and left `mid` reachable only by
  // naming the middle stop, which is why the legend bar below could not read
  // its own centre off the scale the way it reads its two ends.
  const color = (v: number) => ramp(CAL_COLORS.div, ((v - mid) / span + 1) / 2);
  return {
    unit,
    color,
    gradient: `${color(lo)}, ${color(mid)}, ${color(hi)}`,
    ticks: [fmt(lo), `mean ${fmt(mid)}`, fmt(hi)],
  };
}

/**
 * `missing` is the period's coverage gaps: those days are dashed. A day with no
 * row that isn't in it lies outside the recorded span (before the station
 * started, or not yet imported) and is left blank, so it doesn't read as a gap.
 */
function renderCalendar(rows: WeatherRow[], missing: string[]): void {
  const gaps = new Set(missing);
  const months = [...new Set(rows.map(r => monthOf(r.date)))];
  if (months.length < 2) {
    setHtml(CAL_GRID, '');
    return;
  }

  const m = CAL_METRICS.find(x => x.field === calMetric) ?? CAL_METRICS[0];
  const byDate = new Map(rows.map(r => [r.date, r]));
  const scale = calScale(m, rows.map(r => r[m.field]));

  const head =
    `${CAL_BLANK}${markup(MONTH_DAYS, d => `<div class="cal-head">${d}</div>`)}`;
  const body = markup(months, ym => {
    // A calendar row's slots: every stored day of the month it is (see `datesIn`).
    const dates = datesIn(ym);
    const cells = markup(MONTH_DAYS, d => {
      // A day past the end of a short month has no date to ask about.
      const date = dates[d - 1];
      if (!date) return CAL_BLANK;
      const r = byDate.get(date);
      // A day with no row is a gap only where the coverage says so; outside the
      // recorded span it is an empty slot, not a hole (see above).
      if (!r) {
        return gaps.has(date) ? calDayCell(date, 'missing', { cls: 'cal-missing' }) : CAL_BLANK;
      }
      const v = r[m.field];
      return calDayCell(date, `${v} ${scale.unit}`, { background: scale.color(v) });
    });
    return `<div class="cal-month">${monthKeyLabel(ym)}</div>${cells}`;
  });

  setHtml(CAL_GRID, cardWell({
    cls: 'mb-3',
    body: `<div class="d-flex align-items-center gap-3 mb-2 flex-wrap">
        ${cardTitle('Calendar', 'mb-0')}
        <span id="${CAL_PICKER}"></span>
        <div class="cal-legend ms-auto small text-muted">
          <div class="cal-legend-bar" style="background:linear-gradient(to right, ${scale.gradient})"></div>
          <div class="d-flex justify-content-between">${markup(scale.ticks, t => `<span>${t}</span>`)}</div>
        </div>
      </div>
      <!-- One column per day slot, from the same MONTH_DAYS the cells are
           built on, so the grid can't be laid out for a different number of
           days than it holds. -->
      <div class="cal-grid" style="--cal-days: ${MONTH_DAYS.length}">${head}${body}</div>`,
  }));

  // Switching the measure redraws the grid over the very rows it was handed,
  // which the handler closes over. They used to be copied into a pair of
  // module-level `calRows`/`calMissing` on the way in and read back out here —
  // two mutable globals, written on every draw (including the early return
  // above, which reads neither), whose only job was to hand this function its
  // own arguments back.
  el(CAL_PICKER).append(mkSelect(
    CAL_METRICS.map(x => ({ value: x.field, label: x.label })),
    m.field,
    function (this: HTMLSelectElement) {
      calMetric = this.value as Field;
      writeStore('calMetric', calMetric);
      renderCalendar(rows, missing);
    },
  ));
}

// A day cell opens that date in the Day period. Delegated, so the listener
// survives every redraw of the grid.
el(CAL_GRID).addEventListener('click', e => {
  const date = (e.target as HTMLElement).dataset?.date;
  if (!date) return;
  period = 'day';
  renderPeriodTabs();
  renderControls();
  const [picker] = PERIOD_STRIP.selects();
  picker.value = date;
  load();
  window.scrollTo({ top: 0 });
});

// --- Import button ---
const importBtn = el('btn-import') as HTMLButtonElement;
importBtn.addEventListener('click', async () => {
  importBtn.textContent = '…';
  importBtn.disabled = true;
  try {
    const j = await fetchJson<ImportReply>('/api/import', { method: 'POST' });
    // Report what actually changed, not just the row count in the file.
    importBtn.textContent = `✓ ${j.inserted} new · ${j.updated} upd`;
    importBtn.title = `${j.total} rows processed — ${j.inserted} new, ${j.updated} updated, ${j.unchanged} unchanged`;
    await reloadDates();
  } catch {
    importBtn.textContent = '✗ Error';
  } finally {
    setTimeout(() => { importBtn.textContent = '↻ Import'; importBtn.disabled = false; }, 2000);
  }
});

/**
 * How the i-th of Baar's normals is drawn, in the order the server sends them:
 * the standard 30 years finely dotted in the view's own colour, the recent 20
 * in indigo with a longer dash, so the two read as a pair of references and
 * apart from each other. Both are lines without point markers — Chart.js finds
 * a hovered value by its point, so a radius of 0 needs a hit area of its own or
 * the value never shows on hover the way a plotted series' does.
 *
 * Both comparison views draw them, and only the dash was named: each view
 * spelled out the same `i === 0 ? … : RECENT_NORMAL_COLOR` ternary and the same
 * `{ borderDash: normalDash(i), ...UNMARKED_HOVER }` pair beside it — so which
 * reference period is which, and that a normal is drawn unmarked, were stated
 * twice over, a thousand lines apart.
 */
const RECENT_NORMAL_COLOR = HUE.indigo;

/** The standard normal's own colour in each view: near-white over the
    Across-Years year lines, grey beside the two Compare sides. */
const NORMAL_COLOR = '#e5e7eb';

const normalStyle = (i: number, first: string) => ({
  color: i === 0 ? first : RECENT_NORMAL_COLOR,
  extra: {
    borderDash: i === 0 ? [2, 3] : [8, 3],
    pointRadius: 0,
    pointHitRadius: 8,
    pointHoverRadius: 3,
  },
});

// --- Compare vs public service (Baar) ---
// The four measures both sources carry. One entry drives that measure's chart
// card, the chart itself (`cmp-<id>`) *and* its summary-table row; they used to
// be three hand-kept lists — two here and one in index.html — naming the same
// four keys.
interface CompareSpec extends ChartSpecBase {
  /** Also names the stat card this measure's unit comes from (`prefixOf`). */
  key: SharedKey;
  /** Suffix on the chart's series names ("Me · High"); bar charts use none. */
  series?: string;
  /** Heading on the chart card; the unit is appended. */
  title: string;
  /** Label on the summary row; the unit is appended. */
  row: string;
}

/** A Compare chart's canvas id, named after the measure it plots — the four
    entries below each restated theirs as a literal alongside that measure. */
const cmpId = (key: SharedKey) => `cmp-${dashed(key)}`;

const COMPARE_META: CompareSpec[] = [
  { key: 'temp_high', series: 'High', title: 'Temperature High', row: 'Temp High' },
  { key: 'temp_low',  series: 'Low',  title: 'Temperature Low',  row: 'Temp Low' },
  { key: 'precip',    type: 'bar',    title: 'Precipitation',    row: 'Precip' },
  { key: 'wind_high', series: 'Wind', title: 'Wind Max',         row: 'Wind Max' },
];

/** A Compare heading, whose measure names its stat card by field rather than
    by prefix — its charts and its summary rows both read one. */
const cmpHeading = (text: string, key: SharedKey) => withUnit(text, prefixOf(key));

const COMPARE_VIEW = view<CompareSpec>('cmp', {
  specs: COMPARE_META,
  id: m => cmpId(m.key),
  title: m => cmpHeading(m.title, m.key),
  col: 'col-12 col-xl-6',
  height: 110,
  chartOpts: HOVER_BY_DAY,
});

/**
 * One side of the Compare view: my station, and the public service it is
 * measured against. Each side used to be spelled out at every point that draws
 * it — its chart series, its summary column and that column's heading — so the
 * pair, and the order the difference between them is taken in, lived in three
 * places rather than one, and the public side was named four times over.
 */
interface CompareSide {
  /** Series name on the charts; a line appends its measure ("Me · High"). */
  name: string;
  /** Set on a normal's side: its reference period, e.g. "1991–2020". */
  normal?: string;
  /** Heading over this side's summary column. */
  head: string;
  color: string;
  /** Extra Chart.js styling — only the public series is dashed. */
  extra?: any;
  /** This side's values for one measure, on my dates. */
  values: (key: SharedKey) => (number | null)[];
}

/**
 * A figure's table cell, or an em dash where there is no figure. Every number
 * in both comparison tables is missing-tolerant, and the em-dash rule was
 * written once for the compared columns and again inside the delta cell — so
 * "no figure" had two spellings a row apart.
 */
const numCell = (v: number | null, fmt: (n: number) => string, cls = ''): string =>
  td(v == null ? '—' : fmt(v), cls);

/**
 * A signed-difference table cell — warm when it rose, cool when it fell, "—"
 * when either side is missing. Both comparison tables (mine-vs-public and
 * year-over-year) render their delta column this way.
 */
const diffClass = (diff: number | null): string =>
  !diff ? '' : diff > 0 ? 'text-danger' : 'text-info';

const deltaCell = (diff: number | null, fmt: (n: number) => string): string =>
  numCell(diff, n => `${n > 0 ? '+' : ''}${fmt(n)}`, diffClass(diff));

/** A difference column: columns `pair[0]` and `pair[1]` (-1 = last), combined by `of`. */
interface Delta { head: string; pair: [number, number]; of: (a: number, b: number) => number }

/**
 * A difference column over two of the table's columns: column `a` less column
 * `b` (-1 for the last), rounded by `round` where the view rounds at all.
 *
 * Every difference on both comparison tables is that one subtraction, and each
 * view said so its own way: Compare kept a local builder that took the pair in
 * the order it subtracts them, while Across Years wrote two `Delta` literals
 * with their columns the other way round and the rounding spelled out inside
 * each `of` — so one subtraction read as three rules, one of them reversed,
 * and the two literals needed a cast to be read as deltas at all.
 */
const diffCol = (
  head: string,
  a: number,
  b: number,
  round: (d: number) => number = d => d,
): Delta => ({ head, pair: [a, b], of: (x, y) => round(x - y) });

/**
 * A comparison summary table: one row per metric, one column per thing being
 * compared, and trailing signed differences between pairs of those columns.
 * Both comparison views are exactly this — mine-vs-Baar over two columns,
 * year-over-year over one per year — and each spelled out the same header
 * assembly, the same row assembly, the same em dash for a missing figure and the
 * same "only when both ends are there" guard around its difference.
 *
 * Each delta names the two columns it compares by `Array.prototype.at` index
 * (-1 for the last) and combines them itself — `diffCol` above is the one
 * combination either view asks for; `of` is handed both ends already known to
 * be present.
 */
function renderDeltaTable<T>(
  id: string,
  o: {
    /** Heading over each compared column, in order. */
    columns: (string | number)[];
    metrics: readonly T[];
    label: (m: T) => string;
    /** This metric's value per column; null where a column has no figure. */
    values: (m: T) => (number | null)[];
    /** How this metric's numbers read — the unit differs per row in one view. */
    format: (m: T) => (n: number) => string;
    /** The difference columns; empty when there is nothing to compare against. */
    deltas: Delta[];
  },
): void {
  fillTable(
    id,
    ['Metric', ...o.columns, ...o.deltas.map(d => d.head)],
    o.metrics,
    m => {
      const values = o.values(m);
      const fmt = o.format(m);
      const at = (i: number) => values.at(i) ?? null;
      return tr([
        td(o.label(m)),
        ...values.map(v => numCell(v, fmt)),
        ...o.deltas.map(d => {
          const [a, b] = [at(d.pair[0]), at(d.pair[1])];
          return deltaCell(a != null && b != null ? d.of(a, b) : null, fmt);
        }),
      ]);
    },
  );
}

// The page has three mutually-exclusive views, each `<name>-view` in the markup:
// the dashboard, plus two overlays reached from their own navbar button. One
// entry per overlay drives its navbar button — the markup, the active state
// and the toggle handler — and what showing it loads. They used to be spelled
// out in four places (three `classList.toggle` lines, two button syncs, two
// `if (v === …)` loads and two click handlers) that all had to name the same
// view.
//
// The button's own label, colour and hover text sit here too. They were the
// last copy of this list left in index.html, where each overlay spelled out an
// id that had to match `overlayBtn`'s template, beside the label and the
// `btn-outline-*` class — so a third overlay meant a hand-written button whose
// id nothing checked, which is exactly what the period tabs, the chart cards
// and the stat cards all moved out of the markup to avoid.
const OVERLAYS = [
  {
    name: 'compare',
    label: '🌍 Compare vs Baar',
    hint: 'Compare my data against a public weather service',
    cls: 'btn-outline-warning',
    show: () => loadCompare(),
  },
  {
    name: 'yoy',
    label: '📅 Across Years',
    hint: 'Compare the same day, week or month across years',
    cls: 'btn-outline-success',
    show: () => { renderYoyControls(); loadYoy(); loadYtd(); },
  },
] as const;

type ViewName = 'dashboard' | (typeof OVERLAYS)[number]['name'];
let currentView: ViewName = 'dashboard';

/** Re-read the overlay buttons' pressed state; set by `renderOverlayButtons`. */
let syncOverlayButtons: () => void = () => {};

function showView(v: ViewName): void {
  currentView = v;
  el('dashboard-view').classList.toggle('d-none', v !== 'dashboard');
  // One pass per overlay: hide or show its view, and load it if it is the one
  // being shown. These were separate walks of OVERLAYS — one of them over a
  // throwaway array rebuilt on every switch.
  for (const o of OVERLAYS) {
    const on = o.name === v;
    el(`${o.name}-view`).classList.toggle('d-none', !on);
    if (on) o.show();
  }
  // The buttons are the one part of this a click on them does not settle: the
  // period tabs and a calendar day come here too.
  syncOverlayButtons();
}

/**
 * Build the navbar's overlay buttons. Each toggles its own view, falling back
 * to the dashboard — the handler used to be attached in a second walk of
 * OVERLAYS, to buttons the markup had already declared.
 *
 * They are a button group like the period tabs and the chart toggles, and now
 * say so: what kept them hand-built was that `showView` is reached from those
 * tabs and from a calendar day as well, so their pressed state had to be
 * settled from outside the group — which is what the `sync` it hands back is.
 */
function renderOverlayButtons(): void {
  syncOverlayButtons = renderButtonGroup('overlay-buttons', OVERLAYS, {
    label: o => o.label,
    active: o => o.name === currentView,
    className: o => `btn btn-sm ${o.cls}`,
    onClick: o => showView(currentView === o.name ? 'dashboard' : o.name),
    // The id is what the verification harness clicks; the hover text is the
    // button's own, and neither is anything the group itself knows about.
    each: (o, btn) => { btn.id = `btn-${o.name}`; btn.title = o.hint; },
  });
}

/**
 * Load an overlay view's data, reporting progress and failure on that view's
 * own status line rather than throwing. Both overlays spelled out the same
 * announce / fetch / catch-into-the-status-line sequence.
 *
 * It takes the status element rather than its id because both overlays write to
 * that line themselves as well — for a guard, or for the "only one year" remark
 * — so each named the same id twice and looked it up twice over.
 *
 * Both messages default to what two of the three callers were passing: the
 * across-years view and the year-to-date curve each spelled out the same
 * `'Loading…'` / `'Could not load'` pair, so the generic wording lived in two
 * places and only the Compare view — which names the public service it is
 * waiting on — had anything of its own to say. (The reverse of `mkSelect`
 * above, whose optional arguments described a caller that didn't exist: here
 * the defaults are what most callers actually want.)
 */
async function loadInto<T>(
  status: HTMLElement,
  url: string,
  loading = 'Loading…',
  failure = 'Could not load',
): Promise<T | null> {
  status.textContent = loading;
  try {
    const data = await fetchJson<T>(url);
    status.textContent = '';
    return data;
  } catch (e) {
    status.textContent = `${failure}: ${(e as Error).message}`;
    return null;
  }
}

async function loadCompare(): Promise<void> {
  const status = el('cmp-status');
  if (!lastRows.length) {
    status.textContent = 'No local data selected — pick a period on the dashboard first.';
    return;
  }
  const from = lastRows[0].date;
  const to = lastRows.at(-1)!.date;
  // Named once: the label is written before the fetch, so a failure still says
  // which window was being compared, and again after it with what the reply
  // could supply appended. The element is held too, rather than looked up again
  // for the second write.
  const rangeLabel = el('cmp-range');
  const range = `${from} → ${to}`;
  rangeLabel.textContent = range;

  const data = await loadInto<CompareReply>(
    status, api('compare', { from, to }),
    'Loading public data…', 'Could not fetch public data',
  );
  if (!data) return;

  // Both public series are read off MY dates, so every side shares one x-axis
  // and a date the service has no row for contributes a gap.
  const myDates = lastRows.map(r => r.date);
  const alignedTo = (rows: readonly PublicRow[]) => {
    const at = onAxis(rows, r => r.date);
    return (key: SharedKey) => at(myDates, r => r[key]);
  };

  // The long-term normal is a third side when the server could supply it — it
  // can't on a first use while offline, and the comparison stands without. It is
  // spread into the list rather than pushed onto it afterwards, so the sides,
  // their order and the condition for the third all read in one place. Asked
  // once: the caption under the heading reports the same answer, and the two
  // each read the reply's own list again to reach it.
  // The labels, read once: the caption under the heading lists them, the
  // summary's difference columns are headed by them, and whether there are any
  // is the same question. Each of the three walked `data.normals` again.
  const normalLabels = data.normals.map(s => s.label);
  const normalSides: CompareSide[] = data.normals.map((set, i) => ({
    name: `Normal ${set.label}`,
    normal: set.label,
    head: colHead('Normal', set.label),
    ...normalStyle(i, HUE.gray),
    values: alignedTo(set.rows),
  }));
  const sides: CompareSide[] = [
    { name: 'Me', head: 'My avg', color: HUE.sky, values: key => lastRows.map(r => r[key]) },
    {
      name: 'Baar', head: 'Baar avg', color: HUE.orange, extra: { borderDash: [5, 3] },
      values: alignedTo(data.public),
    },
    ...normalSides,
  ];

  rangeLabel.textContent =
    range +
    (normalLabels.length
      ? ` · Normals: Baar ${normalLabels.join(' and ')} (ERA5)`
      : ' · Long-term normals unavailable');

  // Lines name their measure ("Me · High"); the bar chart has only one.
  drawCharts(COMPARE_VIEW, labels(lastRows), (m, type) =>
    sides.map(s => ({
      ...series(type, `${s.name}${m.series ? ` · ${m.series}` : ''}`, s.values(m.key), s.color, s.extra),
      // What the exported PDF's caption reads off the chart (see pdfCaption).
      pdf: s.normal ? { normal: s.normal } : { subject: s.name },
    })));

  renderCompareSummary(sides);
}

/**
 * The summary table: one row per measure, one column per side, then the
 * differences between them.
 *
 * The normals' labels used to arrive as a second argument beside the sides,
 * which already carry them — each normal side IS its label (`normal`) — and the
 * column a difference was taken against was then named as `2 + k`, asserting
 * where in `sides` the normals begin. One list, read in its own order, answers
 * both: a side that is a normal, at the column it actually occupies.
 */
function renderCompareSummary(sides: CompareSide[]): void {
  // One decimal throughout — every measure compared here is a plain reading.
  const one = (n: number) => n.toFixed(1);

  renderDeltaTable(COMPARE_VIEW.table, {
    columns: sides.map(s => s.head),
    metrics: COMPARE_META,
    label: m => cmpHeading(m.row, m.key),
    values: m => sides.map(s => meanOf(s.values(m.key))),
    format: () => one,
    // Mine against Baar, then — when the normals loaded — each against the
    // long-term normal: the "warmer / wetter than usual" reading.
    deltas: [
      diffCol('Me − Baar', 0, 1),
      ...sides.flatMap((s, i) =>
        s.normal ? [diffCol(`Me vs ${s.normal}`, 0, i), diffCol(`Baar vs ${s.normal}`, 1, i)] : []),
    ],
  });
}

// --- Across years (year-over-year) ---
// Compare the SAME day, week or month across every year in the data. The server
// gathers each year's rows for the chosen period; here each year becomes one
// overlaid series (aligned on a shared within-period axis) plus one column in
// the averages table.
/**
 * A year that recorded only part of the period — started mid-month, still
 * under way, or with gaps. Its averages and totals cover fewer days than a
 * complete year's, so setting the two side by side needs saying so: a March
 * five days old next to a whole March otherwise reads as a like-for-like pair.
 */
const isPartial = (y: YearBlock): boolean => y.days.recorded < y.days.total;

/** A year's column head: the year, and how many of the period's days it holds. */
const yearHead = (y: YearBlock): string =>
  colHead(
    String(y.year),
    `${y.days.recorded}/${plural(y.days.total, 'day')}`,
    isPartial(y) ? 'text-warning' : 'text-muted',
  );

/**
 * One entry per comparison unit — its `ControlStrip` (label, value pickers and
 * the /api/across-years params they imply, with the `unit` param itself coming
 * from the entry's own key), plus where a row sits inside the period and the
 * shared x-axis. Like PERIODS above, the unit is dispatched once here rather
 * than in four if/else chains (controls, url, position, axis) that had to stay
 * in step.
 */
interface YoyUnitSpec extends ControlStrip {
  /** The row's slot inside its period, so the same slot lines up across years. */
  pos: (r: { date: string }) => number;
  /** The shared x-axis for this unit: slot positions and their labels. */
  axis: (label: string) => { positions: number[]; labels: string[] };
}

const YOY_UNITS = {
  day: {
    label: 'Day',
    ...paramPickers(loadYoy, [
      ['month', monthSelect],
      ['day', daySelect],
    ]),
    pos: () => 1,                                        // a single slot
    axis: label => ({ positions: [1], labels: [label] }),
  },

  week: {
    label: 'Week',
    ...paramPickers(loadYoy, [['week', weekSelect]]),
    pos: r => localDate(r.date).getDay() || 7,           // Mon=1..Sun=7
    axis: () => ({ positions: oneTo(WEEKDAYS.length), labels: WEEKDAYS }),
  },

  month: {
    label: 'Month',
    ...paramPickers(loadYoy, [['month', monthSelect]]),
    pos: r => dayOf(r.date),                             // day of month, 1..31
    axis: () => ({ positions: MONTH_DAYS, labels: MONTH_DAYS.map(String) }),
  },
} satisfies Record<YoyUnitKey, YoyUnitSpec>;

/** The Across-Years view's value pickers — the unit selector sits beside them. */
const YOY_STRIP = stripsIn('yoy-controls', YOY_UNITS);

// A distinct colour per year across all the charts. Keyed by the year itself,
// not its position in a reply: the unit charts omit a year with no data for the
// period, and indexing by position then repainted every later year.
const YEAR_COLORS = [HUE.sky, HUE.orange, HUE.green, HUE.pink, HUE.amber, HUE.violet];
const yearColor = (year: number) => YEAR_COLORS[year % YEAR_COLORS.length];

// One chart per metric; each draws one line (or bar) per year. `get` reads the
// plotted value from a row — a function, not a key, so derived measures like
// mid-pressure fit the same list.
interface YoyMetric extends ChartSpecBase {
  id: string;
  /** The stat card this metric's unit comes from. */
  prefix: string;
  /** Heading on the chart card; the unit is appended. */
  label: string;
  get: (r: WeatherRow) => number;
  /** The same measure read off Baar's long-term normal, where it has one. */
  normal?: (n: PublicRow) => number | null;
}
/**
 * A metric that plots a stored measure: its canvas, the stat card its unit
 * comes from and its accessor all follow from that measure's own name — the
 * same move COMPARE_META's entries already make, naming their measure once and
 * letting `cmpId` and `prefixOf` do the rest.
 *
 * Six of the seven entries below said the same field three times over: as a
 * literal inside the canvas id, as the `prefix` that had to agree with it, and
 * again in the accessor. A metric left plotting one measure under another's
 * unit was a typo away, and nothing would have said so.
 */
const yoyField = (field: Field, label: string, rest: Partial<YoyMetric> = {}): YoyMetric => ({
  id: `yoy-${dashed(field)}`, prefix: prefixOf(field), label, get: r => r[field], ...rest,
});

/**
 * The normal's daily mean temperature, taken as the midpoint of its high and
 * low: the archive the normals come from stores only those two, and the
 * midpoint reads a few tenths off a true 24-hour mean.
 *
 * The midpoint of two readings is their mean, and `min: 2` is "only with both"
 * — which is what the hand-written "either end missing" test said.
 */
const normalMid = (n: PublicRow): number | null => mean1([n.temp_high, n.temp_low], 2);

const YOY_METRICS: YoyMetric[] = [
  yoyField('temp_avg', 'Temp Avg', { normal: normalMid }),
  yoyField('temp_high', 'Temp High', { normal: n => n.temp_high }),
  yoyField('temp_low', 'Temp Low', { normal: n => n.temp_low }),
  yoyField('hum_avg', 'Humidity Avg'),
  yoyField('wind_high', 'Wind Max', { normal: n => n.wind_high }),
  // The one metric with no column behind it: the day's mid-pressure, which has
  // no stored field to name the canvas or find the unit from.
  { id: 'yoy-pres-avg', prefix: 'pres', label: 'Pressure Avg',
    get: r => (r.pres_high + r.pres_low) / 2 },
  yoyField('precip', 'Precipitation', { type: 'bar', normal: n => n.precip }),
];

// The averages table, one row per stat. A row names the stat card it reads —
// `prefix` picks the group out of the server's aggregated stats, `key` the value
// within it — so the accessor and the unit both come from STAT_CARDS. Spelling
// them out again here meant eight units and eight accessors that had to stay in
// step with the cards showing the very same numbers.
const YOY_SUMMARY: {
  label: string; prefix: string; key: string;
  /** The row's figure over Baar's normal for the period, where it has one. */
  normal?: (normals: PublicRow[]) => number | null;
}[] = [
  { label: 'Temp avg',     prefix: 'temp',   key: 'avg',
    normal: ns => mean1(ns.map(normalMid)) },
  { label: 'Temp high',    prefix: 'temp',   key: 'high' },
  { label: 'Temp low',     prefix: 'temp',   key: 'low' },
  { label: 'Humidity avg', prefix: 'hum',    key: 'avg' },
  { label: 'Wind max',     prefix: 'wind',   key: 'high' },
  { label: 'Pressure avg', prefix: 'pres',   key: 'avg' },
  { label: 'Precip total', prefix: 'precip', key: 'total',
    normal: ns => (ns.length ? round1(total(ns.map(n => n.precip ?? 0))) : null) },
  { label: 'Rain days',    prefix: 'rain',   key: 'days' },
  { label: 'Rain days %',  prefix: 'rain',   key: 'pct' },
  { label: 'Longest wet spell', prefix: 'spell', key: 'wet' },
  { label: 'Longest dry spell', prefix: 'spell', key: 'dry' },
  { label: 'Frost days',   prefix: 'frost',  key: 'frost' },
  { label: 'Summer days',  prefix: 'summer', key: 'summer' },
  { label: 'Hot days',     prefix: 'summer', key: 'hot' },
  { label: 'Longest hot spell', prefix: 'summer', key: 'hot_spell' },
];

// The current comparison unit; its value pickers are rebuilt when it changes.
let yoyUnit: YoyUnitKey = 'month';

const YOY_VIEW = view<YoyMetric>('yoy', {
  specs: YOY_METRICS,
  id: m => m.id,
  title: m => withUnit(m.label, m.prefix),
  ...THIRDS,
  chartOpts: HOVER_BY_DAY,
});

/** Rebuild the unit selector and the value pickers it implies. */
function renderYoyControls(): void {
  const unitSel = mkSelect(YOY_STRIP.options, yoyUnit, () => {
    yoyUnit = unitSel.value as YoyUnitKey;
    renderYoyControls();
    loadYoy();
  });
  // The unit selector picks WHICH strip to show, so it sits in its own box
  // beside the strip rather than at the head of it — leaving `yoy-controls`
  // holding exactly the unit's own value pickers, in the order it named them.
  emptyEl('yoy-unit').append(mutedLabel('Compare'), unitSel);
  YOY_STRIP.render(yoyUnit);
}

/** Turn the current value pickers into the /api/across-years call. */
function yoyUrl(): string {
  return api('across-years', { unit: yoyUnit, ...YOY_STRIP.params(yoyUnit) });
}

async function loadYoy(): Promise<void> {
  const status = el('yoy-status');
  const data = await loadInto<AcrossYearsReply>(status, yoyUrl());
  if (!data) return;

  el('yoy-heading').textContent = `${data.label} across years`;
  if (!data.years.length) {
    status.textContent = 'No data for this period.';
    clearView(YOY_VIEW);
    return;
  }
  const partial = data.years.filter(isPartial);
  status.textContent = [
    data.years.length < 2
      ? `Only ${data.years[0].year} has data for this period — add another year to compare.`
      : '',
    partial.length
      ? `Partial: ${partial.map(y => `${y.year} has ${y.days.recorded} of ${plural(y.days.total, 'day')}`)
          .join(', ')} — not directly comparable with a complete period.`
      : '',
  ].filter(Boolean).join(' ');

  const spec = YOY_UNITS[data.unit];
  const { positions, labels: xlabels } = spec.axis(data.label);
  // Each year read on the period's own slots, so the same slot lines up across
  // years and a year missing that day contributes a gap.
  const byYear = data.years.map(yb => onAxis(yb.rows, spec.pos));

  // Baar's long-term normal on the same slots — dated in one year, so each of
  // its days falls on the slot that day takes.
  const normalsAt = data.normals.map(set => ({ label: set.label, at: onAxis(set.rows, spec.pos) }));

  // The year the PDF captions measure against the normals — asked once, beside
  // the other things every chart reads, rather than inside the per-chart
  // callback below, which answered it again for each of the eight measures.
  const latestYear = data.years.at(-1)?.year;

  drawCharts(YOY_VIEW, xlabels, (metric, type) => {
    const plotted = byYear.map(at => at(positions, metric.get));
    const perYear = data.years.map((yb, i) => ({
      ...series(type, String(yb.year), plotted[i], yearColor(yb.year)),
      ...(yb.year === latestYear ? { pdf: { subject: String(yb.year) } } : {}),
    }));
    // Dotted and unmarked, so each reads as a climate reference rather than as
    // another year or the mean of the years.
    const read = metric.normal;
    const normal = read
      ? normalsAt.map(({ label, at }, i) => {
          const { color, extra } = normalStyle(i, NORMAL_COLOR);
          return {
            // Drawn under the years (`order: -2`), which is all this view adds
            // to how a normal looks.
            ...series('line', `Baar ${label}`, at(positions, read), color,
              { ...extra, order: -2 }),
            pdf: { normal: label },
          };
        })
      : [];
    if (data.years.length < 2) return [...perYear, ...normal];
    // The mean of every year that recorded the slot — the baseline a single
    // year reads as warm, wet or windy against. Taken over the very values
    // plotted above, so a partial year weighs in only on the days it has; and
    // only where at least two years did, since the "mean" of one year is just
    // that year's line again. Always a dashed line, even over the
    // precipitation bars, so it reads as a reference rather than another year.
    const meanLine = positions.map((_, slot) => mean1(plotted.map(values => values[slot]), 2));
    return [
      ...perYear,
      series('line', `Mean of ${data.years.length} years`, meanLine, HUE.gray, {
        borderDash: [5, 3], order: -1,
      }),
      ...normal,
    ];
  });

  renderYoySummary(data);
}

function renderYoySummary(data: AcrossYearsReply): void {
  // A trailing column for each of Baar's normals over the period, on the rows
  // it has a figure for — once that period's table has been downloaded.
  //
  // Taken over the days the latest year recorded, so its difference from that
  // year is like for like: a month still under way set against a whole month's
  // normal rainfall would read as a drought.
  //
  // `loadYoy` returns before calling this when the reply has no years at all, so
  // there is always a latest one. Reading it through `?.` and guarding
  // `isPartial` with `latest &&` described an empty table three more times over,
  // each of them unreachable — and the deltas below already index `last`
  // outright.
  const last = data.years.length - 1;
  const latest = data.years[last];
  const recorded = new Set(latest.rows.map(r => r.date));
  const normals = data.normals
    .map(set => ({ label: set.label, rows: set.rows.filter(n => recorded.has(n.date)) }))
    .filter(set => set.rows.length > 0);
  const normalHead = (set: { label: string; rows: PublicRow[] }) =>
    colHead(
      `<span title="Baar, Open-Meteo ERA5 reanalysis, daily normals ${set.label}, over the days ` +
        `${latest.year} recorded. Its mean temperature is the midpoint of the daily high and low.">` +
        `Baar ${set.label}</span>`,
      isPartial(latest) ? `${latest.year}'s ${plural(set.rows.length, 'day')}` : 'normal',
    );
  renderDeltaTable(YOY_VIEW.table, {
    // Each year's head says how many of the period's days its figures cover.
    columns: [...data.years.map(yearHead), ...normals.map(normalHead)],
    metrics: YOY_SUMMARY,
    label: m => m.label,
    // A row names the stat card it reads, so both the accessor and the unit come
    // from STAT_CARDS rather than being restated here.
    // A year with no rows for the period is left out of the reply, so these are
    // always there; the reply says `stats` is nullable all the same, and a blank
    // cell is what the table already shows for a figure it hasn't got.
    values: m => [
      ...data.years.map(y => (y.stats ? statValue(m.prefix, m.key, y.stats) : null)),
      ...normals.map(set => m.normal?.(set.rows) ?? null),
    ],
    format: m => v => statText(m.prefix, m.key, v),
    // With ≥2 years, a trailing column shows the change from the earliest to the
    // latest year — the headline "how did this period differ" number.
    deltas: [
      ...(data.years.length >= 2 ? [diffCol('Δ latest−earliest', last, 0, round1)] : []),
      // And the latest year against each normal: "warmer / wetter than usual".
      ...normals.map((set, k) => diffCol(`Δ latest−${set.label}`, last, last + 1 + k, round1)),
    ],
  });
}

// --- Year-to-date precipitation ---
// Each year's running rain total on one Jan–Dec axis, so "is this a wet year?"
// reads at a glance. Independent of the unit pickers above it: it always spans
// whole years. A year whose record starts mid-year accumulates from its first
// recorded day, and the note under the heading says so.
const YTD_CHART = 'ytd-chart';
/**
 * The line under the heading, which doubles as this chart's status line. Named
 * beside the canvas it sits over, rather than spelled out as a literal at the
 * four points that touch it — once in the shell that creates it and three times
 * in the loader that writes to it, which also looked it up three times over.
 */
const YTD_NOTE = 'ytd-note';

/** Every MM-DD of a leap year — the shared x-axis, so 29 Feb has a slot. */
const YTD_AXIS: string[] = datesIn('2024').map(mdOf);

/** "Sep 27" for "09-27". */
const mdLabel = (md: string) => `${mdMonth(md)} ${mdDayNo(md)}`;

/**
 * The axis above, labelled — built here once beside the axis it labels rather
 * than inside the loader, which rebuilt all 366 of them on every switch to the
 * Across-Years view. Neither list depends on the data: that is the same
 * argument `numberedSelect` and `calDayCell` above already make for building
 * once what a redraw can only rebuild identically.
 */
const YTD_LABELS: string[] = YTD_AXIS.map(mdLabel);

/**
 * The month label a slot on the shared axis carries — "Jan" where the slot
 * opens a month, and nothing anywhere else. The chart draws a tick exactly
 * where there is a label and a grid line exactly where there is a tick, so
 * that is one question about a slot; the two callbacks each indexed YTD_AXIS
 * and asked `isMonthStart` of it themselves, and the tick one indexed it twice
 * over to then label what it had just tested.
 */
const monthTickAt = (slot: number): string => {
  const md = YTD_AXIS[slot];
  return isMonthStart(md) ? mdMonth(md) : '';
};

function renderYtdShell(): void {
  setHtml('yoy-ytd', cardWell({
    cls: 'mb-3',
    body: `${cardTitle(withUnit('Year-to-date precipitation', 'precip'), 'mb-1')}
      <div id="${YTD_NOTE}" class="small text-muted mb-2"></div>
      <canvas id="${YTD_CHART}" height="60"></canvas>`,
  }));
}

async function loadYtd(): Promise<void> {
  // The note under the heading doubles as this chart's status line, the way
  // both overlays already report through one of their own.
  const note = el(YTD_NOTE);
  const data = await loadInto<PrecipYtdReply>(note, '/api/precip-ytd');
  if (!data) return;
  const { years } = data;
  if (!years.length) {
    note.textContent = 'No data yet.';
    destroyChart(YTD_CHART);
    return;
  }

  // The headline comparison: every year's total as of the newest recorded
  // day-of-year, e.g. "As of Sep 27: 2026 612 mm · 2025 98 mm (from Sep 1)".
  const asOf = years.at(-1)!.days.at(-1)!.md;
  const unit = unitOf('precip');
  note.textContent = `As of ${mdLabel(asOf)}: ${[...years].reverse().map(y => {
    // The year's running total as of that day — its last point up to it. The
    // filtered run was bound to a name only to read that one element off it.
    const total = y.days.filter(d => d.md <= asOf).at(-1)?.total;
    // The day its record opens on, named once: it was read twice on the one
    // line, to test whether the year starts at 1 January and then to say where
    // it starts instead.
    const opens = y.days[0].md;
    const partial = opens === '01-01' ? '' : ` (from ${mdLabel(opens)})`;
    return total === undefined ? `${y.year} —` : `${y.year} ${total} ${unit}${partial}`;
  }).join(' · ')}`;

  mkChart(YTD_CHART, 'line', {
    labels: YTD_LABELS,
    datasets: years.map(y => {
      const at = onAxis(y.days, d => d.md);
      return series('line', String(y.year), at(YTD_AXIS, d => d.total), yearColor(y.year),
        { pointRadius: 0, tension: 0, spanGaps: true, borderWidth: 2 });
    }),
  }, {
    // This chart overlays a line per year on one Jan–Dec axis, so a tooltip for
    // the point under the pointer would report one year where the question is
    // how the years compare on that day — the same reading the two comparison
    // views already ask for by name (see HOVER_BY_DAY), and which this spelled
    // out a third time as its own `interaction` block.
    ...HOVER_BY_DAY,
    scales: {
      // One tick per month, on its first day — and a grid line only there,
      // rather than one per day.
      x: {
        ticks: { autoSkip: false, maxRotation: 0, callback: (_v: unknown, i: number) => monthTickAt(i) },
        grid: { color: (c: { index: number }) => (monthTickAt(c.index) ? CHROME.grid : 'transparent') },
      },
      y: { min: 0 },
    },
  });
}

// --- Export to PDF ---
// Each comparison view saves what it shows as a PDF: the view is rendered to an
// image the way it looks on screen (charts, table, dark theme and all) and laid
// onto landscape A4 pages, breaking between cards rather than through one. The
// two libraries are fetched from the CDN on first use only, so the page itself
// loads nothing extra.
const PDF_LIBS = [
  'https://cdn.jsdelivr.net/npm/html2canvas@1.4.1/dist/html2canvas.min.js',
  'https://cdn.jsdelivr.net/npm/jspdf@2.5.1/dist/jspdf.umd.min.js',
];
let pdfLibs: Promise<void> | null = null;

function loadScript(src: string): Promise<void> {
  return new Promise((resolve, reject) => {
    // Nothing is fetched until the tag is in the document, so the handlers are
    // in place before the load can start.
    document.head.append(mkEl('script', {
      src,
      onload: () => resolve(),
      onerror: () => reject(new Error(`could not load ${src}`)),
    }));
  });
}

/** The libraries, loaded once; a failed load is retried on the next click. */
function loadPdfLibs(): Promise<void> {
  pdfLibs ??= Promise.all(PDF_LIBS.map(loadScript)).then(() => undefined, err => {
    pdfLibs = null;
    throw err;
  });
  return pdfLibs;
}

/** The part of each library's global this export uses. */
interface JsPdfDoc {
  internal: { pageSize: { getWidth(): number; getHeight(): number } };
  addPage(): void;
  setFillColor(r: number, g: number, b: number): void;
  rect(x: number, y: number, w: number, h: number, style: string): void;
  addImage(data: string, format: string, x: number, y: number, w: number, h: number): void;
  save(filename: string): void;
}
interface PdfGlobals {
  html2canvas: (el: HTMLElement, opts: object) => Promise<HTMLCanvasElement>;
  jspdf: { jsPDF: new (opts: object) => JsPdfDoc };
}

/** The page colour behind the view, painted on every PDF page around it. */
const PDF_BG: [number, number, number] = [33, 37, 41];   // Bootstrap's dark body

/**
 * Render `root` and save it as `filename`. Each page takes as much of the view
 * as fits its width-scaled height, ending at the last card that starts within
 * it, so a card is only ever cut when it is taller than a page on its own.
 */
async function exportPdf(root: HTMLElement, filename: string): Promise<void> {
  await loadPdfLibs();
  const w = window as unknown as PdfGlobals;
  const scale = 2;
  const canvas = await w.html2canvas(root, {
    scale,
    backgroundColor: `rgb(${PDF_BG.join(',')})`,
    windowWidth: document.documentElement.scrollWidth,
  });

  const pdf = new w.jspdf.jsPDF({ orientation: 'landscape', unit: 'pt', format: 'a4' });
  const pageW = pdf.internal.pageSize.getWidth();
  const pageH = pdf.internal.pageSize.getHeight();
  const margin = 20;
  const pxPerPt = canvas.width / (pageW - 2 * margin);
  const pagePx = (pageH - 2 * margin) * pxPerPt;

  // Where a page may end: just above each visible card, in canvas pixels.
  const top = root.getBoundingClientRect().top;
  const breaks = Array.from(root.querySelectorAll<HTMLElement>('.card'))
    .filter(c => c.offsetParent !== null)
    .map(c => Math.max(0, (c.getBoundingClientRect().top - top - 8) * scale))
    .sort((a, b) => a - b);

  for (let y = 0, page = 0; y < canvas.height - 1; page++) {
    let end = Math.min(y + pagePx, canvas.height);
    if (end < canvas.height) {
      // The last card start on this page — unless that would leave it mostly empty.
      const b = breaks.filter(v => v > y + pagePx * 0.3 && v <= end).at(-1);
      if (b !== undefined) end = b;
    }
    const slice = mkEl('canvas', { width: canvas.width, height: Math.ceil(end - y) });
    const ctx = slice.getContext('2d');
    if (!ctx) throw new Error('this browser cannot draw the page');
    ctx.drawImage(canvas, 0, -y);
    if (page > 0) pdf.addPage();
    pdf.setFillColor(...PDF_BG);
    pdf.rect(0, 0, pageW, pageH, 'F');
    pdf.addImage(slice.toDataURL('image/jpeg', 0.92), 'JPEG',
      margin, margin, pageW - 2 * margin, slice.height / pxPerPt);
    y = end;
  }
  pdf.save(filename);
}

/**
 * What a chart says about the normals, in a line for the exported PDF: each
 * subject series (my station and Baar in Compare, the latest year in Across
 * Years) against each normal, over the days both have — as totals on a bar
 * chart (precipitation), as averages otherwise. "Me: avg 20.6 °C — 2.5 °C
 * above 1991–2020, 1.7 °C above 2006–2025". Null when the chart has no normal.
 */
interface CaptionedChart {
  config: { type: string };
  data: { datasets: { data: (number | null)[]; pdf?: { subject?: string; normal?: string } }[] };
}

function pdfCaption(chart: CaptionedChart, unit: string): string | null {
  const sets = chart.data.datasets;
  const normals = sets.filter(d => d.pdf?.normal);
  const subjects = sets.filter(d => d.pdf?.subject);
  if (!normals.length || !subjects.length) return null;
  // A bar chart (precipitation) is summarised by its total, every other by its
  // average — which is the only thing the two readings differ in.
  const totals = chart.config.type === 'bar';
  const agg = (xs: number[]) => (totals ? total(xs) : mean(xs));
  const fmt = (n: number) => `${round1(n)}${unit ? ` ${unit}` : ''}`;
  const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
  return subjects.map(s => {
    const own = s.data.filter(isNum);
    if (!own.length) return null;
    const vs = normals.flatMap(n => {
      // The days both series have a figure for, as pairs. Collected as a list
      // of indexes into the two series, each day was then read back out of both
      // of them — twice over, under a cast asserting the very thing the pairing
      // test had just established.
      const both = s.data.flatMap((v, i) => {
        const against = n.data[i];
        return isNum(v) && isNum(against) ? [[v, against] as const] : [];
      });
      if (!both.length) return [];
      const d = agg(both.map(([mine]) => mine)) - agg(both.map(([, normal]) => normal));
      return [`${fmt(Math.abs(d))} ${d >= 0 ? 'above' : 'below'} ${n.pdf?.normal}`];
    });
    return `${s.pdf?.subject}: ${totals ? 'total' : 'avg'} ${fmt(agg(own))}${vs.length ? ` — ${vs.join(', ')}` : ''}`;
  }).filter(Boolean).join(' · ') || null;
}

/**
 * Add a caption under every chart in `root` that has normals, plus a line at
 * the top saying how the captions are measured, for the length of `body` —
 * they are for the PDF only and come out again whatever happens.
 */
async function withPdfCaptions<T>(root: HTMLElement, body: () => Promise<T>): Promise<T> {
  const added: HTMLElement[] = [];
  for (const canvas of Array.from(root.querySelectorAll('canvas'))) {
    const chart = Chart.getChart(canvas);
    if (!chart || canvas.offsetParent === null) continue;
    // A tooltip left open by the pointer would be printed over the chart.
    chart.tooltip?.setActiveElements([], { x: 0, y: 0 });
    chart.setActiveElements([]);
    chart.update('none');
    const title = canvas.closest('.card')?.querySelector('.card-title')?.textContent ?? '';
    const caption = pdfCaption(chart, /\(([^)]+)\)\s*$/.exec(title)?.[1] ?? '');
    if (!caption) continue;
    const div = mkEl('div', { className: 'small text-light mt-2', textContent: caption });
    canvas.after(div);
    added.push(div);
  }
  if (added.length) {
    const note = mkEl('div', {
      className: 'small text-muted mb-2',
      textContent:
        `Exported ${new Date().toLocaleString()}. Under each chart: how far it sits from Baar's long-term ` +
        'normals (ERA5), over the days both have — precipitation as totals, other measures as averages.',
    });
    root.firstElementChild?.after(note);
    added.push(note);
  }
  try {
    return await body();
  } finally {
    for (const el of added) el.remove();
  }
}

/** A file-name-safe slug: "March across years" → "march-across-years". */
const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

/** Wire a view's PDF button: busy while it works, and any failure on its status line. */
function pdfButton(btnId: string, viewId: string, status: string, filename: () => string): void {
  const btn = el(btnId) as HTMLButtonElement;
  btn.addEventListener('click', async () => {
    const label = btn.innerHTML;
    btn.disabled = true;
    btn.textContent = 'Exporting…';
    try {
      const root = el(viewId);
      await withPdfCaptions(root, () => exportPdf(root, filename()));
    } catch (e) {
      el(status).textContent = `Could not export the PDF: ${(e as Error).message}`;
    } finally {
      btn.disabled = false;
      btn.innerHTML = label;
    }
  });
}

// --- Init ---
(async () => {
  renderPeriodTabs();
  renderOverlayButtons();
  renderStatCards();
  // Each view builds its own shell: chart cards, then its table card. Each
  // table's header is filled alongside its rows, by whatever renders them.
  renderView(DASHBOARD_VIEW);
  renderView(COMPARE_VIEW);
  renderView(YOY_VIEW);
  renderYtdShell();
  pdfButton('cmp-pdf', 'compare-view', 'cmp-status', () =>
    `weather-vs-baar-${slug(lastRows.length ? `${lastRows[0].date}-to-${lastRows.at(-1)?.date}` : 'compare')}.pdf`);
  pdfButton('yoy-pdf', 'yoy-view', 'yoy-status', () =>
    `weather-${slug(el('yoy-heading').textContent ?? 'across-years')}.pdf`);
  renderChartToggles();
  applyChartVisibility();   // apply persisted hidden state immediately, even before charts render
  await reloadDates();
})();
