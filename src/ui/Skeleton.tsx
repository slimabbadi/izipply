import type { CSSProperties } from 'react';

export interface SkeletonProps {
  width?: number | string;
  height?: number | string;
  style?: CSSProperties;
}

/** A decorative loading placeholder. Screen readers get the page's own `role="status"` line instead. */
export function Skeleton({ width, height, style }: SkeletonProps) {
  return (
    <span
      className="skeleton"
      aria-hidden="true"
      style={{ width, height, ...style }}
    />
  );
}
