import type { ComponentProps } from 'react';
import { CostTimelinePanel } from './CostTimelinePanel';
import { TrueupPanel } from './TrueupPanel';
import styles from './BillSection.module.css';

interface BillSectionProps {
  showTrueup: boolean;
  showCost: boolean;
  cost: Omit<ComponentProps<typeof CostTimelinePanel>, 'embedded'>;
}

/** One "Your bill" card: selected-range cost leads, billing-year estimate follows. */
export function BillSection({ showTrueup, showCost, cost }: BillSectionProps) {
  if (!showTrueup && !showCost) return null;
  return (
    <section className={styles.section} aria-labelledby="your-bill-title">
      <h2 id="your-bill-title" className={styles.title}>Your bill</h2>
      {showCost && <CostTimelinePanel {...cost} embedded />}
      {showTrueup && (
        <div className={showCost ? styles.secondary : undefined}>
          <TrueupPanel embedded />
        </div>
      )}
    </section>
  );
}
