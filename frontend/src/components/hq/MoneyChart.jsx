import { useEffect, useRef, useState } from 'react';
import { rupees, rupeesShort } from '../../lib/money';

/**
 * Money in and out per period: income and paid expenses as grouped columns on one rupee axis.
 *
 * Colours are --series-1 (blue) and --series-2 (orange) from index.css. That pair was checked with the data-viz
 * palette validator on Arcella's card colour in both themes: it is told apart under every colour-blindness type
 * (ΔE ≥ 26). The light orange sits just under 3:1 against the card, so the legend names both series, the tooltip
 * carries every value, and the table view shows all the numbers without colour.
 */
const SERIES = [
  { key: 'income', label: 'Income', color: 'var(--series-1)' },
  { key: 'expenses', label: 'Expenses paid', color: 'var(--series-2)' },
];
const PLOT = 200;
const TOP = 24;
const AXIS = 30;
const LEFT = 56;
const BAR_MAX = 24;
const GAP = 2;

/** Round steps for about four gridlines: 1, 2, 2.5 or 5 times a power of ten. */
function ticksFor(max) {
  if (max <= 0) return [0];
  const raw = max / 4;
  const power = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((factor) => factor * power).find((candidate) => candidate >= raw);
  return Array.from({ length: Math.ceil(max / step) + 1 }, (_, index) => index * step);
}

/** A column with a 4px rounded top and a square foot on the baseline. */
function column(x, y, width, height) {
  if (height <= 0) return '';
  const r = Math.min(4, height, width / 2);
  return `M${x},${y + height}V${y + r}Q${x},${y} ${x + r},${y}H${x + width - r}Q${x + width},${y} ${x + width},${y + r}V${y + height}Z`;
}

function useWidth(ref) {
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const element = ref.current;
    if (!element) return undefined;
    const observer = new ResizeObserver(([entry]) => setWidth(entry.contentRect.width));
    observer.observe(element);
    return () => observer.disconnect();
  }, [ref]);
  return width;
}

/** "Nov 2026" → "Nov"; the first label and each January also show the year ("Jan '27"). */
function tickLabel(period, index, granularity) {
  if (granularity === 'year') return period.label.replace('FY ', '');
  const [month, year] = period.label.split(' ');
  return index === 0 || month === 'Jan' ? `${month} '${year.slice(-2)}` : month;
}

function Legend() {
  return (
    <ul className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted">
      {SERIES.map((series) => (
        <li key={series.key} className="flex items-center gap-1.5">
          <span aria-hidden className="size-2.5 rounded-[3px]" style={{ background: series.color }} />
          {series.label}
        </li>
      ))}
    </ul>
  );
}

function Table({ periods, granularity }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm tabular-nums">
        <thead className="text-left text-xs text-muted">
          <tr>
            <th className="py-2 pr-3 font-medium">{granularity === 'year' ? 'Financial year' : 'Month'}</th>
            <th className="py-2 pr-3 text-right font-medium">Income</th>
            <th className="py-2 pr-3 text-right font-medium">Expenses paid</th>
            <th className="py-2 text-right font-medium">Net</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-line">
          {periods.map((period) => (
            <tr key={period.key}>
              <td className="py-1.5 pr-3">{period.label}</td>
              <td className="py-1.5 pr-3 text-right">{rupees(period.income)}</td>
              <td className="py-1.5 pr-3 text-right">{rupees(period.expenses)}</td>
              <td className="py-1.5 text-right">{rupees(period.income - period.expenses)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export default function MoneyChart({ periods, granularity }) {
  const box = useRef(null);
  const width = useWidth(box);
  const [active, setActive] = useState(null);
  const [asTable, setAsTable] = useState(false);

  const largest = Math.max(0, ...periods.flatMap((item) => [item.income, item.expenses]));
  const ticks = ticksFor(largest);
  const top = ticks.at(-1) || 1;
  // Each period gets an equal band; its two columns sit side by side in the middle, at most 24px wide each.
  const band = periods.length ? Math.max(0, width - LEFT - 8) / periods.length : 0;
  const bar = Math.max(2, Math.min(BAR_MAX, (band - 10) / 2 - GAP / 2));
  const y = (value) => TOP + PLOT - (value / top) * PLOT;
  // Label every period, or every second or third one when the bands get narrow.
  const labelEvery = Math.max(1, Math.ceil(48 / Math.max(band, 1)));
  // Only the period with the most income gets its figure printed; the rest are in the tooltip and table.
  const bestIncome = periods.reduce((best, item, index) => (item.income > (periods[best]?.income ?? 0) ? index : best), -1);
  const period = active === null ? null : periods[active];
  const what = granularity === 'year' ? 'financial year' : 'month';

  return (
    <div>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <Legend />
        <button type="button" onClick={() => setAsTable((value) => !value)} className="text-xs font-medium text-brand hover:underline">
          {asTable ? 'Show as chart' : 'Show as table'}
        </button>
      </div>
      {asTable ? (
        <Table periods={periods} granularity={granularity} />
      ) : (
        <div ref={box} className="relative" onPointerLeave={() => setActive(null)}>
          {width > 0 && (
            <svg width={width} height={TOP + PLOT + AXIS} role="group" aria-label={`Income and expenses paid by ${what}. Each ${what} can be focused to read its figures; the table view lists them all.`} className="block overflow-visible">
              {ticks.map((tick) => (
                <g key={tick}>
                  <line x1={LEFT} x2={width - 8} y1={y(tick)} y2={y(tick)} stroke={tick === 0 ? 'var(--axis)' : 'var(--line)'} strokeWidth="1" shapeRendering="crispEdges" />
                  <text x={LEFT - 8} y={y(tick)} dy="0.32em" textAnchor="end" className="fill-muted text-[11px] tabular-nums">
                    {rupeesShort(tick)}
                  </text>
                </g>
              ))}
              {periods.map((item, index) => {
                const center = LEFT + band * index + band / 2;
                return (
                  <g key={item.key}>
                    {active === index && <rect x={LEFT + band * index} y={TOP} width={band} height={PLOT} className="fill-ink/5" />}
                    {SERIES.map((series, which) => {
                      const x = center - bar - GAP / 2 + which * (bar + GAP);
                      const height = y(0) - y(item[series.key]);
                      return <path key={series.key} d={column(x, y(item[series.key]), bar, height)} fill={series.color} />;
                    })}
                    {index === bestIncome && item.income > 0 && (
                      <text x={center - bar / 2 - GAP / 2} y={y(item.income) - 6} textAnchor="middle" className="fill-ink text-[11px] font-medium">
                        {rupeesShort(item.income)}
                      </text>
                    )}
                    {index % labelEvery === 0 && (
                      <text x={center} y={TOP + PLOT + 18} textAnchor="middle" className="fill-muted text-[11px]">
                        {tickLabel(item, index, granularity)}
                      </text>
                    )}
                    {/* The whole column of the period is the hover and focus target. */}
                    <rect
                      x={LEFT + band * index}
                      y={TOP}
                      width={band}
                      height={PLOT}
                      fill="transparent"
                      tabIndex={0}
                      role="img"
                      aria-label={`${item.label}: income ${rupees(item.income)}, expenses paid ${rupees(item.expenses)}`}
                      onPointerEnter={() => setActive(index)}
                      onPointerMove={() => setActive(index)}
                      onFocus={() => setActive(index)}
                      onBlur={() => setActive(null)}
                      className="cursor-default outline-none"
                    />
                  </g>
                );
              })}
            </svg>
          )}
          {period && (
            <div
              role="status"
              className="pointer-events-none absolute z-10 min-w-44 -translate-x-1/2 rounded-xl border border-line bg-card px-3 py-2 text-xs shadow-lg"
              style={{ left: Math.min(Math.max(LEFT + band * active + band / 2, 96), width - 96), top: 0 }}
            >
              <p className="mb-1 text-muted">{period.label}</p>
              {SERIES.map((series) => (
                <p key={series.key} className="flex items-center justify-between gap-4">
                  <span className="flex items-center gap-1.5 text-muted">
                    <span aria-hidden className="h-0.5 w-3 rounded-full" style={{ background: series.color }} />
                    {series.label}
                  </span>
                  <strong className="font-semibold tabular-nums text-ink">{rupees(period[series.key])}</strong>
                </p>
              ))}
              <p className="mt-1 flex justify-between gap-4 border-t border-line pt-1">
                <span className="text-muted">Net</span>
                <strong className="font-semibold tabular-nums text-ink">{rupees(period.income - period.expenses)}</strong>
              </p>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
