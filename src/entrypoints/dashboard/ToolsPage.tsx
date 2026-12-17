import { launch } from '@/lib/tasks';
import { useEffect, useState } from 'react';
import { setToolEnabled, TOOLS, watchToolEnabled } from '@/lib/tools';
import type { Tool } from '@/lib/tools';
import { SectionGroup } from './SectionGroup';

function ToolSetting({ tool }: { tool: Tool }) {
  const [enabled, setEnabled] = useState<boolean>();
  const [pending, setPending] = useState<boolean>();
  const [error, setError] = useState('');
  const nameId = `${tool.id}-name`;
  const descriptionId = `${tool.id}-description`;

  useEffect(() => watchToolEnabled(tool, (value) => {
    setEnabled(value);
    setError('');
  }, () => setError('Couldn’t load this setting. Reopen Tools to try again.')), [tool]);

  async function change(value: boolean) {
    setPending(value);
    setError('');
    try {
      await setToolEnabled(tool, value);
    } catch {
      setError('Couldn’t update this setting. Try again.');
    } finally {
      setPending(undefined);
    }
  }

  return (
    <section className="panel" aria-labelledby={nameId}>
      <h3 id={nameId}>{tool.name}</h3>
      <label className="check">
        <input
          type="checkbox"
          checked={pending ?? enabled ?? false}
          disabled={enabled === undefined}
          aria-disabled={pending !== undefined}
          aria-labelledby={nameId}
          aria-describedby={descriptionId}
          onChange={(event) => {
            if (pending === undefined) launch('changing a tool setting', () => change(event.target.checked));
          }}
        />
        <span className="muted small" id={descriptionId}>{tool.description}</span>
      </label>
      {error && <p className="form-message" role="alert">{error}</p>}
    </section>
  );
}

export function ToolsPage() {
  return (
    <>
      <header className="page-head"><h1>Tools</h1></header>
      <SectionGroup title="Browser tools" description="On or off, kept in this browser." grid>
        {Object.values(TOOLS).map((tool) => <ToolSetting key={tool.id} tool={tool} />)}
      </SectionGroup>
    </>
  );
}
