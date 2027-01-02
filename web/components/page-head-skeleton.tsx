import type { ReactNode } from 'react';
import { Skeleton } from '@shared-ui/Skeleton';

/**
 * The page header while a page loads. It uses the header's own classes and line heights, so nothing moves when the
 * page arrives. `meta` holds one width for each piece that can wrap onto a line of its own on a phone.
 */
export function PageHeadSkeleton({ title, meta = [], className = '', titleClass, children }: {
  title: number;
  meta?: number[];
  className?: string;
  titleClass?: string;
  /** Placeholders for what sits on the right. */
  children?: ReactNode;
}) {
  return (
    <div className={`topbar page-head ${className}`} aria-hidden="true">
      <div className={titleClass}>
        <div className="flex h-6 items-center"><Skeleton width={title} height={17} /></div>
        {meta.map((width) => (
          <div key={width} className="flex h-5 items-center"><Skeleton width={width} height={13} /></div>
        ))}
      </div>
      {children}
    </div>
  );
}
