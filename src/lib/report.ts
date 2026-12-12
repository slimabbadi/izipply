/**
 * An unsupported-form report: the site's domain, the page language and how many form controls
 * the page has, hidden ones included. It never carries field values, labels, page text or
 * anything typed. Reports are opt-in (Settings, off by default).
 *
 * No reporting endpoint exists in this build (roadmap Phase 3 specifies one), so the panel only
 * previews this object and offers no way to send it.
 */
export interface UnsupportedFormReport {
  kind: 'unsupported-form';
  /** Host only: no path, query or page title */
  domain: string;
  /** Two-letter page language, or "unknown" */
  language: string;
  /** Form controls on the page, including hidden ones, excluding Jobfill's own UI */
  formControls: number;
  extensionVersion: string;
}

export function buildFormReport(doc: Document, extensionVersion: string): UnsupportedFormReport {
  const controls = Array.from(doc.querySelectorAll('input, select, textarea, [role="combobox"]'))
    .filter((el) => !el.closest('[data-jobfill-ui]'));
  return {
    kind: 'unsupported-form',
    domain: doc.location?.hostname ?? '',
    language: doc.documentElement.lang.toLowerCase().slice(0, 2) || 'unknown',
    formControls: controls.length,
    extensionVersion,
  };
}
