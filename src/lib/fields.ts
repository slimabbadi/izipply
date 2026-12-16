import type { Profile } from './types';
import { ENUMS } from './field-rules';
import type { EnumOption } from './field-rules';

export { classify, displayValue, ENUMS, enumMatcher, formatDate, profileValue } from './field-rules';
export type { EnumOption, FieldSignals } from './field-rules';

export interface ProfileField {
  key: string;
  label: string;
  group: string;
  kind?: 'text' | 'textarea' | 'email' | 'tel' | 'url' | 'date';
  options?: EnumOption[];
  hint?: string;
}

/** What the profile form shows, in display order. */
export const PROFILE_FIELDS: ProfileField[] = [
  { group: 'About you', key: 'salutation', label: 'Salutation (Anrede)', options: ENUMS.salutation },
  { group: 'About you', key: 'academicTitle', label: 'Academic title (Titel)', hint: 'e.g. Dr. Leave blank if none.' },
  { group: 'About you', key: 'firstName', label: 'First name (Vorname)' },
  { group: 'About you', key: 'lastName', label: 'Last name (Nachname)' },
  { group: 'About you', key: 'preferredName', label: 'Preferred name' },
  { group: 'About you', key: 'pronouns', label: 'Pronouns' },
  { group: 'About you', key: 'birthDate', label: 'Date of birth (Geburtsdatum)', kind: 'date', hint: 'Many German forms ask. Leave blank to answer by hand.' },
  { group: 'About you', key: 'nationality', label: 'Nationality (Staatsangehörigkeit)' },

  { group: 'Contact', key: 'email', label: 'Email', kind: 'email' },
  { group: 'Contact', key: 'phone', label: 'Phone (Telefon)', kind: 'tel', hint: 'With country code, e.g. +49 151 2345678' },
  { group: 'Contact', key: 'location', label: 'Location', hint: 'How you want it written, e.g. Hamburg, Deutschland' },
  { group: 'Contact', key: 'address1', label: 'Street and number (Straße und Hausnummer)' },
  { group: 'Contact', key: 'postalCode', label: 'Postal code (PLZ)' },
  { group: 'Contact', key: 'city', label: 'City (Ort)' },
  { group: 'Contact', key: 'state', label: 'State (Bundesland)' },
  { group: 'Contact', key: 'country', label: 'Country (Land)' },

  { group: 'Links', key: 'linkedin', label: 'LinkedIn', kind: 'url' },
  { group: 'Links', key: 'xing', label: 'XING', kind: 'url' },
  { group: 'Links', key: 'github', label: 'GitHub or GitLab', kind: 'url' },
  { group: 'Links', key: 'portfolio', label: 'Website or portfolio', kind: 'url' },

  { group: 'Languages', key: 'germanLevel', label: 'German (Deutschkenntnisse)', options: ENUMS.languageLevel },
  { group: 'Languages', key: 'englishLevel', label: 'English (Englischkenntnisse)', options: ENUMS.languageLevel },

  { group: 'Work eligibility', key: 'workAuthorized', label: 'Allowed to work where you’re applying?', options: ENUMS.yesNo, hint: 'Arbeitserlaubnis' },
  { group: 'Work eligibility', key: 'needsSponsorship', label: 'Will you need a visa or sponsorship?', options: ENUMS.yesNo },
  { group: 'Work eligibility', key: 'willingToRelocate', label: 'Willing to relocate?', options: ENUMS.yesNo, hint: 'Umzugsbereitschaft' },
  { group: 'Work eligibility', key: 'salary', label: 'Salary expectation (Gehaltsvorstellung)', hint: 'As you want it written, e.g. 75.000 € brutto/Jahr' },
  { group: 'Work eligibility', key: 'noticePeriod', label: 'Notice period (Kündigungsfrist)', hint: 'e.g. 3 Monate zum Monatsende' },
  { group: 'Work eligibility', key: 'startDate', label: 'Earliest start date (Eintrittstermin)', hint: 'e.g. 01.02.2027 or Sofort' },

  { group: 'Experience', key: 'currentCompany', label: 'Current or last employer (Arbeitgeber)' },
  { group: 'Experience', key: 'currentTitle', label: 'Current or last job title (Position)' },
  { group: 'Experience', key: 'yearsExperience', label: 'Years of experience (Berufserfahrung)' },

  { group: 'Education', key: 'school', label: 'University or school (Hochschule)' },
  { group: 'Education', key: 'degree', label: 'Degree (Abschluss)', hint: 'e.g. Master of Science' },
  { group: 'Education', key: 'major', label: 'Field of study (Studiengang)' },
  { group: 'Education', key: 'gradYear', label: 'Graduation year' },

  { group: 'Voluntary self-identification', key: 'gender', label: 'Gender (Geschlecht)', options: ENUMS.gender },
  { group: 'Voluntary self-identification', key: 'hispanic', label: 'Hispanic or Latino? (US forms)', options: ENUMS.hispanic },
  { group: 'Voluntary self-identification', key: 'race', label: 'Race (US forms)', options: ENUMS.race },
  { group: 'Voluntary self-identification', key: 'veteran', label: 'Veteran status (US forms)', options: ENUMS.veteran },
  { group: 'Voluntary self-identification', key: 'disability', label: 'Disability status', options: ENUMS.disability },
];

export const FIELD_BY_KEY = new Map(PROFILE_FIELDS.map((f) => [f.key, f]));

/**
 * Fields profile completeness never counts and never names as gaps. Salutation encodes gender, age
 * (date of birth), pronouns, nationality, and the voluntary self-identification answers are the
 * applicant's to share case by case; a photo is excluded by the same rule even though the profile
 * has no field for one.
 */
export const SENSITIVE_PROFILE_KEYS: ReadonlySet<string> = new Set([
  'salutation',
  'birthDate',
  'nationality',
  'gender',
  'pronouns',
  'hispanic',
  'race',
  'veteran',
  'disability',
  'photo',
]);

/** Fields that are blank by design on many profiles, so they never read as gaps. */
export const OPTIONAL_PROFILE_KEYS: ReadonlySet<string> = new Set(['academicTitle', 'preferredName', 'xing']);

export const isSensitiveProfileKey = (key: string) => SENSITIVE_PROFILE_KEYS.has(key);

/** The profile form's fields minus everything sensitive or optional. */
export const COUNTED_PROFILE_FIELDS = PROFILE_FIELDS.filter(
  (field) => !isSensitiveProfileKey(field.key) && !OPTIONAL_PROFILE_KEYS.has(field.key),
);

export interface ProfileCompleteness {
  /** Non-sensitive fields the profile form offers */
  total: number;
  filled: number;
  /** Non-sensitive fields still blank, in profile order */
  missing: ProfileField[];
}

/**
 * How complete the profile is for filling forms. Sensitive fields are left out of both the count
 * and the gaps, so the dashboard never nags the owner for information they chose not to save.
 */
export function profileCompleteness(profile: Profile): ProfileCompleteness {
  const missing = COUNTED_PROFILE_FIELDS.filter((field) => !(profile[field.key] ?? '').trim());
  return { total: COUNTED_PROFILE_FIELDS.length, filled: COUNTED_PROFILE_FIELDS.length - missing.length, missing };
}
