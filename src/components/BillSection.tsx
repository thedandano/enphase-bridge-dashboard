import type { ComponentProps } from 'react';
import { CostTimelinePanel } from './CostTimelinePanel';
import { TrueupPanel } from './TrueupPanel';
import styles from './BillSection.module.css';

interface BillSectionProps {
  showTrueup: boolean;
  showCost: boolean;
  cost: Omit<ComponentProps<typeof CostTimelinePanel>, 'embedded'>;
}

/** One "Your bill" card: billing-year estimate leads, selected-range cost follows. */
export function BillSection({ showTrueup, showCost, cost }: BillSectionProps) {
  if (!showTrueup && !showCost) return null;
  return (
    <section className={styles.section} aria-labelledby="your-bill-title">
      <h2 id="your-bill-title" className={styles.title}>Your bill</h2>
      {showTrueup && <TrueupPanel embedded />}
      {showCost && (
        <div className={showTrueup ? styles.secondary : undefined}>
          <CostTimelinePanel {...cost} embedded />
        </div>
      )}
    </section>
  );
}
