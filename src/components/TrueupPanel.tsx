import { useState, useEffect, useLayoutEffect, useRef, useCallback, useReducer } from 'react';
import { fetchTrueupEstimate, fetchTrueupSeries, type TrueupSeries } from '@/api/tou';
import type { EstimateResponse, PeriodDetail } from '@/api/types';
import { addDays } from '@/utils/trueupBuckets';
import type { EstimateTotals } from '@/utils/costTimeline';
import { formatNetCost, roundCents } from '@/utils/formatters';
import { getErrorMessage, TRUEUP_REFRESH_MS, type ErrorInfo } from '@/utils/trueupEstimate';
import { TrueupChart } from './TrueupChart';
import styles from './TrueupPanel.module.css';

function dateInputToEpoch(value: string): number {
  // value is "YYYY-MM-DD"
  return Math.floor(new Date(value + 'T00:00:00').getTime() / 1000);
}

function epochToDateInput(epoch: number): string {
  const d = new Date(epoch * 1000);
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
}

function todayDateInput(): string {
  return epochToDateInput(Math.floor(Date.now() / 1000));
}

function thirtyDaysAgoDateInput(): string {
  return epochToDateInput(Math.floor(Date.now() / 1000) - 30 * 86400);
}

const PINNED_START_KEY = 'trueup.pinnedStart';

// A corrupt stored value would feed NaN into the fetch range — treat it as unset.
function readPinnedStart(): string | null {
  const v = localStorage.getItem(PINNED_START_KEY);
  return v && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : null;
}

function formatUsd(amount: number): string {
  return amount.toFixed(2);
}

// --- Estimate reducer ---

const EMPTY_SERIES: TrueupSeries = { points: [], truncatedAt: null };

interface EstimateState {
  isLoading: boolean;
  estimate: EstimateResponse | null;
  series: TrueupSeries;
  estimateError: ErrorInfo | null;
}

type EstimateAction =
  | { type: 'fetch_start' }
  | { type: 'fetch_success'; estimate: EstimateResponse; series: TrueupSeries }
  | { type: 'fetch_error'; error: ErrorInfo };

function estimateReducer(state: EstimateState, action: EstimateAction): EstimateState {
  switch (action.type) {
    case 'fetch_start':
      return { ...state, isLoading: true, estimateError: null };
    case 'fetch_success':
      return {
        isLoading: false,
        estimate: action.estimate,
        series: action.series,
        estimateError: null,
      };
    case 'fetch_error':
      return {
        isLoading: false,
        estimate: null,
        series: EMPTY_SERIES,
        estimateError: action.error,
      };
  }
}

// --- Verdict block ---

// net_cost_usd is positive when the user owes, negative when they're in credit.
// The headline stays unsigned; period cards spell out Owed / Credit.
function sumBreakdown(
  breakdown: EstimateResponse['breakdown'],
  field: 'import_cost_usd' | 'export_credit_usd',
): number {
  return (
    breakdown.peak[field] + breakdown.off_peak[field] + breakdown.super_off_peak[field]
  );
}

interface VerdictBlockProps {
  /** Smaller amount, for a secondary verdict. */
  compact?: boolean;
  estimate: EstimateTotals;
  rateLabel?: string;
}

export function VerdictBlock({ estimate, rateLabel, compact = false }: VerdictBlockProps) {
  const net = roundCents(estimate.net_cost_usd);
  const totalCost = sumBreakdown(estimate.breakdown, 'import_cost_usd');
  const totalCredit = sumBreakdown(estimate.breakdown, 'export_credit_usd');

  const verdict = net === 0 ? 'BREAK EVEN' : net < 0 ? 'CREDIT' : 'OWED';
  const verdictColor =
    net === 0 ? 'var(--fg)' : net < 0 ? 'var(--green)' : 'var(--red)';

  // Bar segments are proportional to dollars; the longer segment is the verdict.
  const barTotal = totalCost + totalCredit;
  const costPct = barTotal > 0 ? (totalCost / barTotal) * 100 : 50;

  return (
    <div className={`${styles.verdictBlock} ${compact ? styles.verdictCompact : ''}`}>
      <span
        className={styles.verdictLabel}
        style={{ color: verdictColor }}
        data-testid="trueup-verdict"
      >
        {verdict}
      </span>
      <span
        className={styles.verdictValue}
        style={{ color: verdictColor }}
        data-testid="trueup-verdict-amount"
      >
        ${Math.abs(net).toFixed(2)}
      </span>
      <span className={styles.verdictSubline}>
        exports earned ${formatUsd(totalCredit)} · imports cost ${formatUsd(totalCost)}
      </span>

      <div
        className={styles.balanceBar}
        role="img"
        aria-label={`Imports cost $${formatUsd(totalCost)}, exports earned $${formatUsd(totalCredit)}`}
      >
        <div
          className={styles.balanceCost}
          style={{ width: `${costPct}%` }}
        />
        <div
          className={styles.balanceCredit}
          style={{ width: `${100 - costPct}%` }}
        />
      </div>

      {rateLabel && <span className={styles.scheduleLabel}>Rate plan: {rateLabel}</span>}
    </div>
  );
}

// --- Period card ---

interface PeriodCardProps {
  label: string;
  detail: PeriodDetail;
}

export function PeriodGrid({ breakdown }: { breakdown: EstimateResponse['breakdown'] }) {
  return (
    <div className={styles.periodGrid}>
      <PeriodCard label="Peak" detail={breakdown.peak} />
      <PeriodCard label="Off-Peak" detail={breakdown.off_peak} />
      <PeriodCard label="Super Off-Peak" detail={breakdown.super_off_peak} />
    </div>
  );
}

function PeriodCard({ label, detail }: PeriodCardProps) {
  // Positive backend net means money owed (see formatNetCost).
  const net = roundCents(detail.import_cost_usd - detail.export_credit_usd);
  const netEnergy = detail.import_kwh - detail.export_kwh;
  const netColor = net === 0 ? 'var(--fg)' : net < 0 ? 'var(--green)' : 'var(--red)';

  return (
    <div className={styles.periodCard}>
      <div className={styles.periodName}>{label}</div>
      <div className={styles.metricGrid}>
        <div className={styles.metricCell}>
          <span className={styles.metricLabel}>Import kWh</span>
          <span className={styles.metricValue}>{detail.import_kwh.toFixed(2)}</span>
        </div>
        <div className={styles.metricCell}>
          <span className={styles.metricLabel}>Import Cost</span>
          <span className={styles.metricValue}>${formatUsd(detail.import_cost_usd)}</span>
        </div>
        <div className={styles.metricCell}>
          <span className={styles.metricLabel}>Export kWh</span>
          <span className={styles.metricValue}>{detail.export_kwh.toFixed(2)}</span>
        </div>
        <div className={styles.metricCell}>
          <span className={styles.metricLabel}>Export Credit</span>
          <span className={styles.metricValue}>${formatUsd(detail.export_credit_usd)}</span>
        </div>
        <div className={`${styles.metricCell} ${styles.periodNet}`}>
          <span className={styles.metricLabel}>Net kWh</span>
          <span className={styles.metricValue}>{netEnergy.toFixed(2)}</span>
        </div>
        <div className={`${styles.metricCell} ${styles.periodNet}`}>
          <span className={styles.metricLabel}>Net cost</span>
          <span className={styles.metricValue} style={{ color: netColor }}>{formatNetCost(net)}</span>
        </div>
      </div>
    </div>
  );
}

// --- Help ---

export function BillingHelp() {
  return (
    <details className={styles.help}>
      <summary>What is this?</summary>
      <p>
        Your billing year ends with a true-up: the utility adds up what you bought from the grid
        and what you sent to it, and you pay or get credit for the difference. This shows where
        that is heading.
      </p>
      <p>
        Peak hours cost the most per kWh. Off-peak and super off-peak hours cost less.
      </p>
    </details>
  );
}

// --- Main component ---

/** `embedded` drops the card chrome and demotes the title when inside BillSection. */
export function TrueupPanel({ embedded = false }: { embedded?: boolean }) {
  const [startDate, setStartDate] = useState<string>(
    () => readPinnedStart() ?? thirtyDaysAgoDateInput(),
  );
  const [endDate, setEndDate] = useState<string>(todayDateInput);
  const [pinnedStart, setPinnedStart] = useState<string | null>(readPinnedStart);

  const isPinned = pinnedStart === startDate;
  const togglePin = () => {
    if (isPinned) {
      localStorage.removeItem(PINNED_START_KEY);
      setPinnedStart(null);
    } else {
      localStorage.setItem(PINNED_START_KEY, startDate);
      setPinnedStart(startDate);
    }
  };

  const [estimateState, dispatchEstimate] = useReducer(estimateReducer, {
    isLoading: false,
    estimate: null,
    series: EMPTY_SERIES,
    estimateError: null,
  });

  // Latest-ref pattern for dates — stable doFetch with empty deps
  const startDateRef = useRef(startDate);
  const endDateRef = useRef(endDate);
  useLayoutEffect(() => {
    startDateRef.current = startDate;
    endDateRef.current = endDate;
  });

  // Stable fetch — dispatch is stable, refs hold latest dates
  const doFetch = useCallback(async () => {
    dispatchEstimate({ type: 'fetch_start' });
    const start = dateInputToEpoch(startDateRef.current);
    const endInput = dateInputToEpoch(endDateRef.current);

    // The End date is inclusive (picking today should count today), but the
    // fetch range is half-open, and the API layer shifts `end` back a day to
    // match the bridge's inclusive-end semantics. So the actual request end is
    // midnight the day *after* the selected End date. addDays is DST-safe —
    // a plain +86400 drifts off midnight across a clock change.
    if (endInput < start) {
      dispatchEstimate({
        type: 'fetch_error',
        error: { type: 'generic', message: 'End date must not be before start date' },
      });
      return;
    }
    const end = addDays(endInput, 1);

    try {
      // Summary and series are fetched together so the panel never renders a
      // verdict that disagrees with the chart below it.
      const [result, series] = await Promise.all([
        fetchTrueupEstimate(start, end),
        fetchTrueupSeries(start, end),
      ]);
      dispatchEstimate({ type: 'fetch_success', estimate: result, series });
    } catch (err) {
      console.warn('Billing year estimate fetch failed; showing a plain-language error', err);
      dispatchEstimate({ type: 'fetch_error', error: getErrorMessage(err) });
    }
  }, []); // stable — no deps

  // Re-fetch on date changes (doFetch is stable; fetchTrigger forces re-run on date change)
  const fetchTrigger = `${startDate}|${endDate}`;
  useEffect(() => {
    void doFetch();
    // fetchTrigger is a derived string that changes when start/end change;
    // including it alongside stable doFetch is intentional to re-run on date changes.
  }, [doFetch, fetchTrigger]);

  // Auto-refresh while the range includes today — a past range never changes,
  // so a fixed End date before today stops the timer.
  useEffect(() => {
    if (endDate < todayDateInput()) return;
    const interval = setInterval(() => {
      if (document.visibilityState === 'hidden') return;
      void doFetch();
    }, TRUEUP_REFRESH_MS);
    return () => clearInterval(interval);
  }, [doFetch, endDate]);

  const { isLoading, estimate, series, estimateError } = estimateState;

  return (
    <div className={embedded ? styles.embedded : styles.panel}>
      {embedded
        ? <h3 className={styles.title}>Billing year estimate</h3>
        : <h2 className={styles.title}>Billing year estimate</h2>}
      <BillingHelp />

      <div className={styles.dateRow}>
        <label className={styles.dateLabel}>
          Start
          <input
            type="date"
            className={styles.dateInput}
            value={startDate}
            onChange={(e) => setStartDate(e.target.value)}
          />
        </label>
        <button
          type="button"
          className={`${styles.pinBtn} ${isPinned ? styles.pinBtnActive : ''}`}
          onClick={togglePin}
          aria-pressed={isPinned}
          aria-label="Pin start date so it loads on refresh"
          title="Pin start date so it loads on refresh"
        >
          📌
        </button>
        <label className={styles.dateLabel}>
          End
          <input
            type="date"
            className={styles.dateInput}
            value={endDate}
            onChange={(e) => setEndDate(e.target.value)}
          />
        </label>
        <button
          className={styles.fetchBtn}
          onClick={() => void doFetch()}
          disabled={isLoading}
        >
          {isLoading ? 'Loading…' : 'Fetch'}
        </button>
      </div>

      {/* A background refresh (isLoading with a prior estimate) keeps showing
          that estimate instead of flashing back to the loading state. */}
      {isLoading && !estimate && <div className={styles.loading}>Loading estimate…</div>}

      {!isLoading && estimateError && (
        <div
          className={`${styles.errorBox} ${
            estimateError.type === 'no_schedule'
              ? styles['errorBox--warn']
              : styles['errorBox--generic']
          }`}
        >
          {estimateError.message}
          {estimateError.type === 'generic' && (
            <button type="button" className={styles.fetchBtn} onClick={() => void doFetch()}>
              Try again
            </button>
          )}
        </div>
      )}

      {estimate && (
        <>
          <VerdictBlock
            compact={embedded}
            estimate={estimate}
            rateLabel={estimate.tou_schedule?.rate_label}
          />

          <PeriodGrid breakdown={estimate.breakdown} />

          <TrueupChart points={series.points} truncatedAt={series.truncatedAt} />
        </>
      )}
    </div>
  );
}
