import { useEffect, useId, useMemo, useState, type FocusEvent, type MouseEvent } from 'react';
import { useInverterHistory } from '@/hooks/useInverterHistory';
import {
  computeDailyTotals,
  computeMedian,
  formatKwh,
  formatRelativeTime,
  formatSignedPercent,
  isUnderperforming,
  underperformText,
  UNDERPERFORM_THRESHOLD,
  type DailyTotalRow,
} from '@/utils/inverterDailyTotals';
import { localMidnightUnix } from '@/hooks/useTimeRange';
import styles from './InverterDailyTotals.module.css';

// Soft tick — the "concerning" threshold, drawn as a marker on the track.
const DEVIATION_RANGE_SOFT = 0.10;
// Hard render range — values within this map to the visible track.
// Beyond this, the dot becomes an off-scale arrowhead at the edge.
const DEVIATION_RANGE_HARD = 0.25;

interface Props {
  start: number;
  end: number;
  periodLabel: string;
  live?: boolean;
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

interface RowDerived {
  row: DailyTotalRow;
  deviation: number;
  isOffscale: boolean;
  offscaleSide: 'left' | 'right' | null;
  dotLeft: number;
  underperforming: boolean;
}

function deriveRow(
  row: DailyTotalRow,
  median: number,
  live: boolean,
): RowDerived {
  const deviation = median > 0 ? (row.whTotal - median) / median : 0;
  const isOffscale = Math.abs(deviation) > DEVIATION_RANGE_HARD;
  const offscaleSide = !isOffscale ? null : deviation < 0 ? 'left' : 'right';
  const normalized = clamp(deviation / DEVIATION_RANGE_HARD, -1, 1);
  const dotLeft = 50 + normalized * 50;
  const underperforming = isUnderperforming(row.whTotal, median, live);
  return { row, deviation, isOffscale, offscaleSide, dotLeft, underperforming };
}

interface TooltipState {
  serial: string;
  x: number;
  y: number;
  nowSeconds: number;
}

export function InverterDailyTotals({ start, end, periodLabel, live = false }: Props) {
  const rangeStart = live ? localMidnightUnix() : start;
  const requestKey = `${rangeStart}:${live ? 'live' : end}`;
  const { data: history, error, refetch } = useInverterHistory(start, end, live);
  const data = history?.key === requestKey ? history.data : null;
  const [tooltip, setTooltip] = useState<TooltipState | null>(null);
  const tooltipId = useId();

  useEffect(() => {
    if (error) console.warn('Inverter performance: history fetch failed', error);
  }, [error]);

  const rows = useMemo(() => {
    if (!data) return [];
    return computeDailyTotals(data.snapshots);
  }, [data]);

  const totalWh = useMemo(
    () => rows.reduce((sum, r) => sum + r.whTotal, 0),
    [rows],
  );
  const median = useMemo(
    () => computeMedian(rows.map((r) => r.whTotal)),
    [rows],
  );
  const activeCount = rows.filter((r) => r.wasActive).length;
  const hasUnderperformer = rows.some((r) => isUnderperforming(r.whTotal, median, live));

  const derivedBySerial = useMemo(() => {
    const map = new Map<string, RowDerived>();
    for (const row of rows) {
      map.set(row.serial, deriveRow(row, median, live));
    }
    return map;
  }, [rows, median, live]);

  const tooltipDerived = tooltip ? derivedBySerial.get(tooltip.serial) : null;

  const isLoading = data === null;

  // Soft-tick positions along the hard-range track.
  const softPct = (DEVIATION_RANGE_SOFT / DEVIATION_RANGE_HARD) * 50;
  const softTickLeft = `${50 - softPct}%`;
  const softTickRight = `${50 + softPct}%`;

  const handleMouseMove = (e: MouseEvent<HTMLUListElement>) => {
    const target = e.target as HTMLElement;
    const li = target.closest<HTMLLIElement>('li[data-serial]');
    if (!li) {
      setTooltip(null);
      return;
    }
    const serial = li.dataset.serial;
    if (!serial) return;
    // Flip the tooltip to the left of the cursor when it would extend
    // past the right edge of the viewport.
    const TOOLTIP_W = 280;
    const PAD = 16;
    const wouldOverflow = e.clientX + TOOLTIP_W + PAD * 2 > window.innerWidth;
    const x = wouldOverflow ? Math.max(PAD, e.clientX - TOOLTIP_W - PAD) : e.clientX + PAD;
    setTooltip({
      serial,
      x,
      y: e.clientY + PAD,
      nowSeconds: Math.floor(Date.now() / 1000),
    });
  };

  const handleMouseLeave = () => setTooltip(null);

  // Keyboard focus shows the same detail, anchored under the row.
  const handleFocus = (e: FocusEvent<HTMLLIElement>) => {
    const serial = e.currentTarget.dataset.serial;
    if (!serial) return;
    const rect = e.currentTarget.getBoundingClientRect();
    setTooltip({
      serial,
      x: rect.left,
      y: rect.bottom,
      nowSeconds: Math.floor(Date.now() / 1000),
    });
  };

  // Tap on touch: mouse move never fires, so a click opens (or closes) the detail.
  const handleClick = (e: MouseEvent<HTMLLIElement>) => {
    const serial = e.currentTarget.dataset.serial;
    if (!serial) return;
    if (tooltip?.serial === serial) {
      setTooltip(null);
      return;
    }
    handleFocus(e as unknown as FocusEvent<HTMLLIElement>);
  };

  return (
    <section className={styles.section}>
      {error && (
        <p role="status">
          Couldn't load inverter readings. Check the bridge is running, then try again.{' '}
          <button type="button" onClick={refetch}>Try again</button>
        </p>
      )}
      {history?.key === requestKey && history.incomplete && <p role="status">Inverter energy history is incomplete. Totals are partial.</p>}
      <div className={styles.header}>
        <div className={styles.titleGroup}>
          <h2 className={styles.heading}>INVERTER PERFORMANCE</h2>
          <span className={styles.periodLabel}>{periodLabel}</span>
        </div>
        {!isLoading && rows.length > 0 && (
          <div className={styles.summary}>
            <span className={styles.summaryItem}>
              {activeCount} / {rows.length} active
            </span>
            <span className={styles.summaryDivider}>·</span>
            <span className={styles.summaryItem}>{formatKwh(totalWh)}</span>
            {hasUnderperformer && (
              <>
                <span className={styles.summaryDivider}>·</span>
                <span className={styles.summaryChip}>
                  <span aria-hidden="true">⚠</span> below {Math.round(UNDERPERFORM_THRESHOLD * 100)}% of median
                </span>
              </>
            )}
          </div>
        )}
      </div>

      {!isLoading && rows.length > 0 && (
        <p className={styles.subtitle}>
          Each dot compares one inverter to the selected-period median.
        </p>
      )}

      {isLoading ? (
        <div className={styles.stateBox}>
          <span className={styles.pulse} />
          Loading inverter totals…
        </div>
      ) : rows.length === 0 ? (
        <div className={styles.stateBox}>No inverter performance data for this range</div>
      ) : (
        <ul
          className={styles.list}
          onMouseMove={handleMouseMove}
          onMouseLeave={handleMouseLeave}
        >
          {rows.map((row) => {
            const d = derivedBySerial.get(row.serial)!;
            return (
              <li
                key={row.serial}
                className={styles.row}
                data-serial={row.serial}
                tabIndex={0}
                aria-describedby={tooltip?.serial === row.serial ? tooltipId : undefined}
                onFocus={handleFocus}
                onBlur={handleMouseLeave}
                onClick={handleClick}
                onKeyDown={(e) => { if (e.key === 'Escape') setTooltip(null); }}
              >
                <span className={styles.serial}>{row.serial}</span>
                <span className={styles.dotTrack} aria-hidden="true">
                  <span className={styles.trackLine} />
                  <span className={styles.tickSoft} style={{ left: softTickLeft }} />
                  <span className={styles.tickSoft} style={{ left: softTickRight }} />
                  <span className={styles.centerline} />
                  {d.isOffscale ? (
                    <span
                      className={[
                        styles.offscale,
                        d.offscaleSide === 'left' ? styles.offscaleLeft : styles.offscaleRight,
                        d.underperforming ? styles.offscaleAlert : '',
                      ].join(' ')}
                    />
                  ) : (
                    <span
                      className={
                        d.underperforming
                          ? `${styles.dot} ${styles.dotOutlier}`
                          : styles.dot
                      }
                      style={{ left: `${d.dotLeft}%` }}
                    />
                  )}
                </span>
                <span
                  className={
                    d.underperforming
                      ? `${styles.deviation} ${styles.deviationAlert}`
                      : styles.deviation
                  }
                >
                  {formatSignedPercent(d.deviation)}
                </span>
                <span className={styles.kwh}>{formatKwh(row.whTotal)}</span>
                <span
                  className={d.underperforming ? styles.warn : styles.warnHidden}
                  role={d.underperforming ? 'img' : undefined}
                  aria-label={d.underperforming ? underperformText(d.deviation) : undefined}
                >
                  {d.underperforming ? '⚠' : ''}
                </span>
              </li>
            );
          })}
        </ul>
      )}

      {tooltip && tooltipDerived && (
        <div
          className={styles.tooltip}
          role="tooltip"
          id={tooltipId}
          style={{
            left: tooltip.x + 16,
            top: tooltip.y + 16,
          }}
        >
          <div className={styles.tooltipSerial}>{tooltipDerived.row.serial}</div>
          <div className={styles.tooltipMetrics}>
            {formatSignedPercent(tooltipDerived.deviation)} vs median
          </div>
          {tooltipDerived.underperforming && (
            <div className={styles.tooltipMeta}>{underperformText(tooltipDerived.deviation)}</div>
          )}
          <div className={styles.tooltipMeta}>
            {tooltipDerived.row.isOnline ? 'Online' : 'Offline'}
            {' · '}
            last reported {formatRelativeTime(tooltipDerived.row.latestWindow, tooltip.nowSeconds)}
          </div>
        </div>
      )}
    </section>
  );
}
