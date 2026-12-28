'use client';

import { useOptimistic } from 'react';
import { plural, useBulkTask } from '@/components/use-bulk';
import { setAutoAddAction } from '@/lib/actions';
import type { AutoAdd } from '@/lib/db/schema';

const CHOICES: Record<AutoAdd, string> = {
  ask: 'Ask me every time',
  receipt: 'Add when the employer’s receipt arrives',
  sent: 'Add right away',
};

/** Whether the sent applications one MCP client reports wait for the owner. Saves on change. */
export function AgentTrust({ id, name, value }: { id: string; name: string; value: AutoAdd }) {
  const { busy, run, show } = useBulkTask();
  const [chosen, choose] = useOptimistic(value);
  const change = (next: AutoAdd) => run(async () => {
    choose(next);
    const { added } = await setAutoAddAction(id, next);
    show(`Saved.${added ? ` ${plural(added, 'waiting application')} added to the board.` : ''}`);
  });
  return (
    <label className="field mt-3">
      <span>Applications it sent</span>
      <select value={chosen} disabled={busy} aria-label={`Applications sent by ${name}`} onChange={(event) => change(event.target.value as AutoAdd)}>
        {Object.entries(CHOICES).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
      </select>
      <small className="hint">{chosen === 'ask' ? 'Each one waits on Home.' : 'Home lists what was added, with Undo.'} Changes and deletions always wait for you.</small>
    </label>
  );
}
