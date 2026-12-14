import { JOB_LAYOUTS, JOB_LAYOUT_LABEL } from '@/lib/job-layout';
import type { JobLayout } from '@/lib/job-layout';

/** Board or List, for the jobs lists of the web app and the extension. */
export function LayoutToggle({ layout, onChange }: { layout: JobLayout; onChange: (layout: JobLayout) => void }) {
  return (
    <div className="segmented" role="group" aria-label="View">
      {JOB_LAYOUTS.map((value) => (
        <button key={value} type="button" aria-pressed={layout === value} onClick={() => onChange(value)}>
          {JOB_LAYOUT_LABEL[value]}
        </button>
      ))}
    </div>
  );
}
