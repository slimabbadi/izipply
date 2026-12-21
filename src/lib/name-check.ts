import type { Application } from './types';

/** Gender markers German postings put in a company field by mistake, such as "(m/w/d)" or "(w/m/x)". */
const GENDER_MARKER = /\(\s*[mwfdhx](?:\s*\/\s*[mwfdhx]){1,3}\s*\)|\b[mwfdhx](?:\/[mwfdhx]){1,3}\b/i;

const LEGAL = ['GmbH', 'mbH', 'AG', 'KGaA', 'KG', 'OHG', 'GbR', 'UG', 'SE', 'e\\.V\\.?', 'Inc\\.?', 'Ltd\\.?', 'LLC', 'PLC', 'Corp\\.?', 'Co\\.'];
const LEGAL_END = new RegExp(`(?:^|[\\s,(])(?:${LEGAL.join('|')})\\.?$`, 'i');
const HAS_LEGAL = new RegExp(`(?:^|[\\s,(])(?:${LEGAL.join('|')})(?=$|[\\s.,;:)])`, 'i');

/**
 * Whether a recorded application's company and role look wrong enough to check during a round of
 * applications: either is empty, the company carries a gender marker, the role ends in a legal form the
 * company lacks, or the company field holds the posting URL's host name. Pure, so the side panel can
 * flag rows without storing anything new.
 */
export function needsNameCheck(job: Pick<Application, 'company' | 'title' | 'url'>): boolean {
  const company = job.company.trim();
  const role = job.title.trim();
  if (!company || !role || GENDER_MARKER.test(company)) return true;
  if (LEGAL_END.test(role) && !HAS_LEGAL.test(company)) return true;
  const host = URL.parse(job.url)?.hostname.toLowerCase().replace(/^www\./, '');
  return !!host && company.toLowerCase().replace(/^www\./, '') === host;
}
