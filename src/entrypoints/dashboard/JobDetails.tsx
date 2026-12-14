/** The drawer's posting details: the company card and the requirement and task lists. */
import { useRef, useState } from 'react';
import { DETAIL_LIMITS } from '@/lib/job-details';
import type { CompanyMeta } from '@/lib/types';

const META_FIELDS: [key: keyof CompanyMeta, label: string][] = [
  ['website', 'Website'],
  ['industry', 'Industry'],
  ['size', 'Size'],
  ['workMode', 'Work mode'],
  ['employmentType', 'Employment type'],
  ['salary', 'Salary'],
];

export function CompanyCard({ meta, onChange }: { meta: CompanyMeta; onChange: (key: keyof CompanyMeta, value: string) => void }) {
  return (
    <div className="company-card">
      <h3>Company details</h3>
      <div className="company-grid">
        {META_FIELDS.map(([key, label]) => (
          <label className="field" key={key}>
            <span>{label}</span>
            <input type={key === 'website' ? 'url' : 'text'} value={meta[key] ?? ''} maxLength={DETAIL_LIMITS.companyMeta[key]}
              pattern={key === 'website' ? 'https?://.*' : undefined} onChange={(e) => onChange(key, e.target.value)} />
          </label>
        ))}
      </div>
      <label className="field">
        <span>About the employer</span>
        <textarea rows={3} value={meta.description ?? ''} maxLength={DETAIL_LIMITS.companyMeta.description}
          onChange={(e) => onChange('description', e.target.value)} />
      </label>
    </div>
  );
}

export function ItemList({ title, noun, items, onChange }: {
  title: string;
  /** One item, lowercase: "requirement" */
  noun: string;
  items: string[];
  onChange: (items: string[]) => void;
}) {
  const [added, setAdded] = useState(false);
  const add = useRef<HTMLButtonElement>(null);
  return (
    <section className="items">
      <h3>
        {title} <span className="count">{items.length}</span>
      </h3>
      {items.length > 0 && (
        <ul>
          {items.map((item, i) => (
            <li key={i}>
              <textarea rows={1} value={item} maxLength={DETAIL_LIMITS.item} aria-label={`${title.slice(0, -1)} ${i + 1}`}
                autoFocus={added && i === items.length - 1}
                onChange={(e) => onChange(items.map((old, at) => (at === i ? e.target.value.replace(/\n/g, ' ') : old)))} />
              <button type="button" className="btn quiet" aria-label={`Remove ${noun} ${i + 1}`}
                onClick={() => {
                  setAdded(false);
                  onChange(items.filter((_, at) => at !== i));
                  // The removed button had focus; keep it inside the drawer.
                  add.current?.focus();
                }}>
                ×
              </button>
            </li>
          ))}
        </ul>
      )}
      <button ref={add} type="button" className="btn quiet" disabled={items.length >= DETAIL_LIMITS.items}
        onClick={() => {
          setAdded(true);
          onChange([...items, '']);
        }}>
        Add {noun}
      </button>
    </section>
  );
}
