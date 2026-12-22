import { useState } from 'react';
import { Icon } from '@shared-ui/icons';

const PREVIEW_LENGTH = 8;

/** `preview` is how many rows a list shows before Show more; pass the same number to ShowMore. */
export function useListExpansion(preview = PREVIEW_LENGTH) {
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(() => new Set());

  return {
    limit: (id: string) => expanded.has(id) ? Infinity : preview,
    isExpanded: (id: string) => expanded.has(id),
    toggle: (id: string) => setExpanded((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    }),
  };
}

export function ShowMore({ listId, total, preview = PREVIEW_LENGTH, expanded, onToggle }: {
  listId: string;
  total: number;
  preview?: number;
  expanded: boolean;
  onToggle: () => void;
}) {
  if (total <= preview) return null;

  return (
    <button type="button" className="btn quiet list-more" aria-controls={listId} aria-expanded={expanded} onClick={onToggle}>
      <Icon name="chevron" />
      {expanded ? 'Show fewer' : `Show ${total - preview} more`}
    </button>
  );
}
