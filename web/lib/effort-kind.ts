/** What one of the owner's own effort records is: a kind of contact, safe to import anywhere. */
export const EFFORT_KINDS = ['application', 'call', 'fair', 'agency', 'unsolicited', 'other'] as const;
export type EffortKind = (typeof EFFORT_KINDS)[number];

/** The kind's name in the app's own English dialogs and rows. */
export const EFFORT_KIND_LABEL: Record<EffortKind, string> = {
  application: 'Application',
  call: 'Call',
  fair: 'Job fair',
  agency: 'Agency',
  unsolicited: 'Unsolicited application',
  other: 'Other',
};
