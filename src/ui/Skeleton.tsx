import type { CSSProperties } from 'react';

export interface SkeletonProps {
  width?: number | string;
  height?: number | string;
  className?: string;
  style?: CSSProperties;
}

/** A decorative loading placeholder. Screen readers get the page's own `role="status"` line instead. */
export function Skeleton({ width, height, className, style }: SkeletonProps) {
  return (
    <span
      className={className ? `skeleton ${className}` : 'skeleton'}
      aria-hidden="true"
      style={{ width, height, ...style }}
    />
  );
}
