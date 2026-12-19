import {
  ComposedChart, Bar, Line, ReferenceLine,
  XAxis, YAxis, Tooltip, Legend, ResponsiveContainer,
} from 'recharts';
import type { TrueupBucketPoint } from '@/utils/trueupBuckets';
import { CHART_FONT, CHART_FONT_UI, roundCents } from '@/utils/formatters';
import styles from './TrueupChart.module.css';

// Hue encodes direction (import vs export), opacity encodes TOU period. Keeps
// six stacked series legible with only the two colors the dashboard already
// uses for grid import/export.
const IMPORT_COLOR = 'var(--signal-grid-import)';
const EXPORT_COLOR = 'var(--signal-grid-export)';

const SERIES = [
  { key: 'peak_cost', period: 'Peak', color: IMPORT_COLOR, opacity: 1 },
  { key: 'off_peak_cost', period: 'Off-peak', color: IMPORT_COLOR, opacity: 0.65 },
  { key: 'super_off_peak_cost', period: 'Super off-peak', color: IMPORT_COLOR, opacity: 0.4 },
  { key: 'peak_credit', period: 'Peak', color: EXPORT_COLOR, opacity: 1 },
  { key: 'off_peak_credit', period: 'Off-peak', color: EXPORT_COLOR, opacity: 0.65 },
  { key: 'super_off_peak_credit', period: 'Super off-peak', color: EXPORT_COLOR, opacity: 0.4 },
] as const;

function formatBucketLabel(epoch: number): string {
  return new Date(epoch * 1000).toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
  });
}

// The cost/credit axis is mirrored, so its labels carry magnitude only —
// direction is encoded by which side of zero the bar sits on.
function formatMagnitudeTick(value: number): string {
  return `$${Math.abs(value).toFixed(0)}`;
}

// The cumulative axis is signed: negative means credit. Stripping the sign here
// would make being $50 ahead look identical to owing $50.
function formatSignedTick(value: number): string {
  return value < 0 ? `-$${Math.abs(value).toFixed(0)}` : `$${value.toFixed(0)}`;
}

// Symmetric ticks on a nice step, so zero is always a labelled gridline rather
// than falling between ticks.
function niceSymmetricTicks(maxMagnitude: number): { domain: [number, number]; ticks: number[] } {
  const rawStep = maxMagnitude / 2;
  const magnitude = Math.pow(10, Math.floor(Math.log10(rawStep)));
  const step = [1, 2, 2.5, 5, 10]
    .map((m) => m * magnitude)
    .find((candidate) => candidate >= rawStep) ?? 10 * magnitude;
  const bound = step * 2;
  return { domain: [-bound, bound], ticks: [-bound, -step, 0, step, bound] };
}

// Three legend entries; the period split lives in the tooltip, where opacity alone
// would otherwise be the only clue.
const LEGEND = [
  { label: 'Cost', color: IMPORT_COLOR, line: false },
  { label: 'Credit', color: EXPORT_COLOR, line: false },
  { label: 'Running balance', color: 'var(--purple)', line: true },
] as const;

function ChartLegend() {
  return (
    <ul className={styles.legend}>
      {LEGEND.map((l) => (
        <li key={l.label} className={styles.legendItem}>
          <span
            className={l.line ? styles.legendLine : styles.legendSwatch}
            style={{ background: l.color }}
          />
          {l.label}
        </li>
      ))}
    </ul>
  );
}

const money = (n: number) => `$${Math.abs(n).toFixed(2)}`;

interface BucketTooltipProps {
  active?: boolean;
  label?: unknown;
  payload?: ReadonlyArray<{ payload?: TrueupBucketPoint }>;
  formatLabel: (epoch: number) => string;
}

function BucketTooltip({ active, label, payload, formatLabel }: BucketTooltipProps) {
  const point = payload?.[0]?.payload;
  if (!active || !point) return null;
  const balance = roundCents(point.cumulative_net);
  return (
    <div className={styles.tooltip}>
      <div>{typeof label === 'number' ? formatLabel(label) : ''}</div>
      {(['cost', 'credit'] as const).map((kind) => (
        <div key={kind}>
          <strong>{kind === 'cost' ? 'Cost' : 'Credit'}</strong>
          {SERIES.filter((s) => s.key.endsWith(kind)).map((s) => (
            <div key={s.key}>{s.period}: {money(point[s.key])}</div>
          ))}
        </div>
      ))}
      <div>
        <strong>Running balance</strong>: {balance === 0 ? '$0.00' : `${money(balance)} ${balance < 0 ? 'credit' : 'owed'}`}
      </div>
    </div>
  );
}

// Cents matter for hour-sized buckets; whole dollars are enough for days and months.
function formatCentsTick(value: number): string {
  const amount = Math.abs(value);
  return `$${amount % 1 === 0 ? amount.toFixed(0) : amount.toFixed(2)}`;
}

function formatSignedCentsTick(value: number): string {
  return value < 0 ? `-${formatCentsTick(value)}` : formatCentsTick(value);
}

const DOLLAR_FLOOR = 1;
// Ten cents, not one: below this the symmetric ticks round to duplicate labels.
const CENT_FLOOR = 0.1;

interface TrueupChartProps {
  points: readonly TrueupBucketPoint[];
  /** Epoch the series stops at when the range exceeded the bucket cap. */
  truncatedAt?: number | null;
  title?: string;
  /** Labels a bucket start on the x-axis and in the tooltip. */
  formatLabel?: (epoch: number) => string;
  /** Size the axes to cents instead of whole dollars, for small buckets. */
  centsScale?: boolean;
}

export function TrueupChart({
  points,
  truncatedAt = null,
  title = 'Cost vs credit over time',
  formatLabel = formatBucketLabel,
  centsScale = false,
}: TrueupChartProps) {
  if (points.length === 0) return null;

  const floor = centsScale ? CENT_FLOOR : DOLLAR_FLOOR;
  const magnitudeTick = centsScale ? formatCentsTick : formatMagnitudeTick;
  const signedTick = centsScale ? formatSignedCentsTick : formatSignedTick;

  const maxMagnitude = Math.max(
    ...points.flatMap((p) => [
      p.peak_cost + p.off_peak_cost + p.super_off_peak_cost,
      Math.abs(p.peak_credit + p.off_peak_credit + p.super_off_peak_credit),
    ]),
    floor,
  );
  const { domain, ticks } = niceSymmetricTicks(maxMagnitude);

  const cumulativeMagnitude = Math.max(
    ...points.map((p) => Math.abs(p.cumulative_net)),
    floor,
  );
  const { domain: cumulativeDomain, ticks: cumulativeTicks } =
    niceSymmetricTicks(cumulativeMagnitude);

  return (
    <div className={styles.chartBlock}>
      <h3 className={styles.chartTitle}>{title}</h3>
      <ResponsiveContainer width="100%" height={280}>
        <ComposedChart
          data={points as TrueupBucketPoint[]}
          stackOffset="sign"
          margin={{ top: 8, right: 48, bottom: 8, left: 8 }}
        >
          <XAxis
            dataKey="start"
            tickFormatter={formatLabel}
            tick={{ fill: 'var(--fg-muted)', fontSize: 11, fontFamily: CHART_FONT_UI }}
            stroke="var(--border)"
          />
          <YAxis
            yAxisId="dollars"
            domain={domain}
            ticks={ticks}
            tickFormatter={magnitudeTick}
            tick={{ fill: 'var(--fg-muted)', fontSize: 11, fontFamily: CHART_FONT }}
            stroke="var(--border)"
          />
          {/* Symmetric like the dollars axis so both share a zero line — the
              caption promises the net line crossing below zero means credit,
              which only reads true if the two zeros coincide. */}
          <YAxis
            yAxisId="cumulative"
            orientation="right"
            domain={cumulativeDomain}
            ticks={cumulativeTicks}
            tickFormatter={signedTick}
            tick={{ fill: 'var(--purple)', fontSize: 11, fontFamily: CHART_FONT }}
            stroke="var(--border)"
          />
          <ReferenceLine yAxisId="dollars" y={0} stroke="var(--border)" />
          <Tooltip content={<BucketTooltip formatLabel={formatLabel} />} />
          <Legend content={<ChartLegend />} />
          {SERIES.map((s) => (
            <Bar
              key={s.key}
              yAxisId="dollars"
              dataKey={s.key}
              stackId="usd"
              name={`${s.period} ${s.key.endsWith('cost') ? 'cost' : 'credit'}`}
              fill={s.color}
              fillOpacity={s.opacity}
            />
          ))}
          <Line
            yAxisId="cumulative"
            type="monotone"
            dataKey="cumulative_net"
            name="Running balance"
            stroke="var(--purple)"
            strokeWidth={2}
            dot={{ r: 2 }}
          />
        </ComposedChart>
      </ResponsiveContainer>
      {truncatedAt !== null && (
        <p className={styles.chartWarning} role="status">
          Range too long to chart in full — showing through{' '}
          {/* truncatedAt is an exclusive end; the last charted day is the one before it. */}
          {new Date((truncatedAt - 86400) * 1000).toLocaleDateString()}. The totals
          above still cover the whole period.
        </p>
      )}
      <p className={styles.chartHint}>
        Bars: cost above the line, credit below. Line: running balance — below zero means
        you're ahead.
      </p>
    </div>
  );
}
