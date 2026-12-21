import { isDemoMode } from './demo/mode';
import { isLandingOnly } from './site';

/**
 * The operator of the public website, for the Impressum (§ 5 DDG, § 18 Abs. 2 MStV) and the
 * website's privacy notice. The owner fills this in; nothing here is guessed or read from elsewhere.
 * While a required field is empty, both legal pages say the details are still to come and stay
 * out of search indexes.
 */
export interface Operator {
  /** Full name of the person or company running the site. */
  name: string;
  /** Legal form and register entry, for a company (e.g. "UG (haftungsbeschränkt), HRB 12345, Amtsgericht Hamburg"). Optional. */
  register: string;
  street: string;
  postalCode: string;
  city: string;
  country: string;
  email: string;
  /** Optional. */
  phone: string;
  /** Umsatzsteuer-Identifikationsnummer under § 27a UStG. Optional. */
  vatId: string;
  /** The person responsible for the content under § 18 Abs. 2 MStV, with their address if it differs. */
  contentResponsible: string;
  /** Who hosts the server this site runs on (name and address), named in the privacy notice. */
  hostingProvider: string;
  /**
   * The error-tracking service the server reports failures to, if one is configured (SENTRY_DSN).
   * Empty means none, and the privacy notice says so.
   */
  errorReporting: string;
}

export const OPERATOR: Operator = {
  name: 'Slim Abbadi',
  register: '',
  street: '',
  postalCode: '85276',
  city: 'Pfaffenhofen',
  country: '',
  email: 'slim.abbadi@gmail.com',
  phone: '',
  vatId: '',
  contentResponsible: '',
  hostingProvider: isLandingOnly() || isDemoMode() ? 'Vercel Inc.' : '',
  errorReporting: '',
};

/** The fields each page cannot do without. */
const REQUIRED = {
  imprint: ['name', 'street', 'postalCode', 'city', 'country', 'email', 'contentResponsible'],
  privacy: ['name', 'street', 'postalCode', 'city', 'country', 'email', 'hostingProvider'],
} as const satisfies Record<string, readonly (keyof Operator)[]>;

export type LegalPage = keyof typeof REQUIRED;

/** The required fields still empty for `page`; an empty list means the page is complete. */
export function missingFields(page: LegalPage, operator: Operator = OPERATOR): (keyof Operator)[] {
  return REQUIRED[page].filter((field) => operator[field].trim() === '');
}

/** When the privacy notice was last changed. Update it with every change to its text. */
export const PRIVACY_UPDATED = '2026-12-21';
