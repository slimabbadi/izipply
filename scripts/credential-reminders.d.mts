export const LEAD_DAYS: number;
export const ISSUE_TITLE: string;
export const REMINDER_MARKER: string;
export const REMINDER_AUTHOR: string;
export const DEFAULT_INVENTORY_FILE: string;

export interface Credential {
  id: string;
  name: string;
  holder: string;
  provider: string;
  scope: string;
  status: string;
  expiresOn: string | null;
  evidence: string;
  action?: string;
}

export interface DueReminder extends Credential {
  expiresOn: string;
  daysUntil: number;
}

export interface ReminderAuthor {
  login: string;
  is_bot?: boolean;
}

export interface ReminderIssue {
  number: number;
  title: string;
  state: string;
  body?: string;
  author?: ReminderAuthor;
}

export type ReminderAction =
  | { type: 'create'; title: string; body: string }
  | { type: 'update'; number: number; body: string }
  | { type: 'reopen'; number: number }
  | { type: 'comment'; number: number; body: string }
  | { type: 'close'; number: number };

export interface RunCredentialRemindersOptions {
  credentials?: Credential[];
  now?: Date | string;
  runner?: (args: string[]) => Promise<string>;
  runUrl?: string | null;
  log?: (line: string) => void;
}

export function parseIsoDate(value: string): number;
export function startOfUtcDay(value: Date | string): number;
export function daysUntilExpiry(expiresOn: string, now?: Date | string): number;
export function validateCredentials(credentials: Credential[]): Credential[];
export function loadInventory(file?: string): Credential[];
export function dueReminders(credentials: Credential[], now?: Date | string): DueReminder[];
export function formatExpiryStatus(daysUntil: number): string;
export function formatReminderBody(reminders: DueReminder[], runUrl?: string | null): string;
export function formatResolvedComment(runUrl?: string | null): string;
export function planReminderActions(input: {
  reminders: DueReminder[];
  existingIssues: ReminderIssue[];
  runUrl?: string | null;
}): ReminderAction[];
export function runCredentialReminders(options?: RunCredentialRemindersOptions): Promise<{
  reminders: DueReminder[];
  actions: ReminderAction[];
}>;
