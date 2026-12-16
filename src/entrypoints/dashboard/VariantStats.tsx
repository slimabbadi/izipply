import { useMemo, useState } from 'react';
import { readVariantStatsOpen, writeVariantStatsOpen } from '@/lib/fold';
import { Icon } from '@/ui/icons';
import {
  belowFloorText, DEFAULT_VARIANT_RANGE, tooFewText, VARIANT_RANGES, VARIANT_SAMPLE_FLOOR, variantRate, variantStats,
} from '@/lib/variant-stats';
import type { VariantRange } from '@/lib/variant-stats';
import type { Application, ResumeVariant, VariantLink } from '@/lib/types';

const METRICS = [
  ['Heard back', 'heard'],
  ['Interviewed', 'interviewed'],
  ['Offers', 'offers'],
] as const;

/** The outcomes-per-résumé fold at the top of Jobs. Its open state stays in this browser. */
export function VariantStats({ applications, variants, links }: {
  applications: Application[];
  variants: ResumeVariant[];
  links: Record<string, VariantLink>;
}) {
  const [open, setOpen] = useState(readVariantStatsOpen);
  const [range, setRange] = useState<VariantRange>(DEFAULT_VARIANT_RANGE);
  const stats = useMemo(
    () => variantStats({ applications, links, variants, range }),
    [applications, links, variants, range],
  );
  const toggle = () => {
    const next = !open;
    setOpen(next);
    writeVariantStatsOpen(next);
  };

  return (
    <section className="variant-stats-section" aria-label="Which résumé gets replies">
      <button type="button" className="fold-toggle" aria-expanded={open} onClick={toggle}>
        <Icon name="chevron" />
        Which résumé gets replies
      </button>
      {open && (
        <div className="variant-stats">
          <div className="segmented" role="group" aria-label="Range">
            {VARIANT_RANGES.map((option) => (
              <button key={option.id} type="button" aria-pressed={range === option.id} onClick={() => setRange(option.id)}>
                {option.label}
              </button>
            ))}
          </div>
          {stats.rows.length === 0 ? (
            <p className="hint">No applications sent in this range.</p>
          ) : (
            <>
              {!stats.hasEnough && stats.tooFew > 0 && (
                <p className="hint">{belowFloorText(stats.tooFew)}</p>
              )}
              <ul className="answers">
                {stats.rows.map((item) => (
                  <li key={item.key} className="answer">
                    <div className="answer-foot">
                      <strong>{item.label}</strong>
                      <span className="small muted">{item.sent} sent</span>
                    </div>
                    {!item.recorded ? (
                      <p className="small muted">
                        Heard back {item.heard} · Interviewed {item.interviewed} · Offers {item.offers}. Not compared.
                      </p>
                    ) : item.sent < VARIANT_SAMPLE_FLOOR ? (
                      <>
                        <p className="small muted">{tooFewText(item.sent)}</p>
                        <p className="small muted">
                          Heard back {item.heard} · Interviewed {item.interviewed} · Offers {item.offers}
                        </p>
                      </>
                    ) : (
                      METRICS.map(([label, key]) => {
                        const count = item[key];
                        return (
                          <div key={key}>
                            <p className="small muted">
                              {label} {variantRate(count, item.sent)}
                            </p>
                            <div className="variant-meter" aria-hidden="true">
                              <span style={{ width: `${Math.round((100 * count) / item.sent)}%` }} />
                            </div>
                          </div>
                        );
                      })
                    )}
                  </li>
                ))}
              </ul>
            </>
          )}
          <p className="hint">
            Uses this browser’s time zone. The web app uses its own, so an application sent near midnight can fall in a
            different week.
          </p>
        </div>
      )}
    </section>
  );
}
