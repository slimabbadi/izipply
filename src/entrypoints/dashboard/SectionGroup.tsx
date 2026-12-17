import type { ReactNode } from 'react';

/** A titled group of related extension dashboard panels, with an optional responsive card grid. */
export function SectionGroup({ title, description, grid = false, children }: {
  title: string;
  description: string;
  grid?: boolean;
  children: ReactNode;
}) {
  return (
    <section className={grid ? 'section-group section-grid' : 'section-group'} aria-label={title}>
      <h2>{title}</h2>
      <p className="muted small">{description}</p>
      {children}
    </section>
  );
}
