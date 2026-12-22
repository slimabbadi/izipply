export type Profile = Record<string, string>;

export interface Resume {
  name: string;
  type: string;
  size: number;
  /** base64 data URL, so the file survives in extension storage and in backups */
  dataUrl: string;
}

/**
 * Metadata for the single saved résumé or cover letter. The bytes live under their own key, so reading
 * `Shape` or `getAll()` never copies a multi-MB data URL.
 */
export interface ResumeMeta {
  name: string;
  type: string;
  size: number;
  /** When this document was last saved or migrated, ms since epoch. */
  updatedAt?: number;
}

export type ResumeSlot = 'resume' | 'coverLetter';

/**
 * One résumé the owner keeps for different kinds of application. The metadata is stored with the rest of
 * the store; the bytes live under their own `variant:<id>` key, so renaming one never rewrites a PDF.
 */
export interface ResumeVariant {
  /** `crypto.randomUUID()`, created once and never reused; a rename or a replacement keeps it */
  id: string;
  /** "Backend, English" */
  name: string;
  /** Optional, local only */
  note?: string;
  /** From the file the owner picked */
  fileName: string;
  type: string;
  size: number;
  createdAt: number;
  updatedAt: number;
  /** A tombstone: the bytes are gone, the name stays so a past link still reads */
  deletedAt?: number;
}

/** Which résumé variant an application was sent with, and how that record was made or corrected. */
export interface VariantLink {
  variantId: string;
  /** When this application was linked */
  at: number;
  /** Picked at fill time, or assumed as the last choice */
  source: 'chosen' | 'default';
  /** Owner corrections, oldest first. Never part of the job's `history`, which Analytics counts. */
  corrections: { from?: string; to: string; at: number }[];
}

/** One job in the local work history. Months are "YYYY-MM" or empty. */
export interface ExperienceEntry {
  title: string;
  company: string;
  location: string;
  startMonth: string;
  endMonth: string;
  current: boolean;
  description: string;
}

/** One degree or school in the local education history. Months are "YYYY-MM" or empty. */
export interface EducationEntry {
  school: string;
  degree: string;
  field: string;
  startMonth: string;
  endMonth: string;
  /** Free text for forms that ask only for years, e.g. "2015 – 2019". */
  years: string;
  grade: string;
}

export interface SavedAnswer {
  id: string;
  question: string;
  answer: string;
  /** Company of the application the answer was learned from, if any */
  learnedFrom?: string;
  updatedAt: number;
}

export const STATUSES = ['saved', 'filled', 'applied', 'interviewing', 'offer', 'rejected', 'withdrawn'] as const;
export type Status = (typeof STATUSES)[number];

/** One status change in a job's history. `at` keeps its stored instant even when `undated` is set. */
export interface StatusEvent {
  status: Status;
  at: number;
  /** The date is unknown: never shown or counted as a date. Only on interviewing, offer or rejected; omitted when false. */
  undated?: true;
}

/**
 * Lifecycle rank for two status events at the same instant. Rejected and withdrawn both close a
 * job, so they share the last rank and fall back to the event id; the table order is shared by
 * the extension, the server's comparators and the generated SQL CASE expression.
 */
export const STATUS_EVENT_RANK: Record<Status, number> = {
  saved: 0, filled: 1, applied: 2, interviewing: 3, offer: 4, rejected: 5, withdrawn: 5,
};

/** Sorts status events oldest first: instant, then lifecycle rank, then id. Shared by both sides. */
export function compareStatusEvents(
  a: { status: Status; at: number | Date; id?: string },
  b: { status: Status; at: number | Date; id?: string },
): number {
  const time = (event: { at: number | Date }) => typeof event.at === 'number' ? event.at : event.at.getTime();
  return time(a) - time(b)
    || STATUS_EVENT_RANK[a.status] - STATUS_EVENT_RANK[b.status]
    || ((a.id ?? '') < (b.id ?? '') ? -1 : (a.id ?? '') > (b.id ?? '') ? 1 : 0);
}

/** How the work is done. Optional on a job; unset is different from "on-site". */
export const ARRANGEMENTS = ['on-site', 'hybrid', 'remote'] as const;
export type Arrangement = (typeof ARRANGEMENTS)[number];

export const ARRANGEMENT_LABEL: Record<Arrangement, string> = {
  'on-site': 'On-site',
  hybrid: 'Hybrid',
  remote: 'Remote',
};

/** True once the application left the owner's hands: saved and filled are not sent yet. */
export const isSent = (status: Status) => status !== 'saved' && status !== 'filled';

export const STATUS_LABEL: Record<Status, string> = {
  saved: 'Saved',
  filled: 'Filled, not sent',
  applied: 'Applied',
  interviewing: 'Interviewing',
  offer: 'Offer',
  rejected: 'Rejected',
  withdrawn: 'Withdrawn',
};

/** What a posting says about the company and the terms. Every value is text read from the page. */
export interface CompanyMeta {
  website?: string;
  industry?: string;
  size?: string;
  description?: string;
  employmentType?: string;
  salary?: string;
  workMode?: string;
}

/**
 * Posting details read from the page when the owner records a job. Absent means nothing was read,
 * which is not the same as empty: sync leaves what the other side has when a field is absent.
 */
export interface PostingDetails {
  companyMeta?: CompanyMeta;
  /** Qualifications and must-haves, one per item. */
  requirements?: string[];
  /** Responsibilities and day-to-day duties, one per item. */
  tasks?: string[];
}

export interface Application extends PostingDetails {
  id: string;
  company: string;
  title: string;
  location: string;
  url: string;
  /** Normalised posting URL used to spot duplicates */
  urlKey: string;
  /** Detected applicant tracking system, e.g. "Greenhouse" */
  source: string;
  status: Status;
  appliedAt?: number;
  createdAt: number;
  updatedAt: number;
  notes: string;
  /**
   * The posting's text: pasted or edited by the owner, or read from the visible posting when a job
   * is recorded or its link is read. It syncs with the job so the web app shows it without opening
   * the posting again; nothing ever overwrites text that is already there.
   */
  postingText?: string;
  history: StatusEvent[];
  /** Only on a pushed upsert: the status event this push takes back. Never stored. */
  undid?: { status: Status; at: number };
  /** Local only: when the change last undone was taken back, so a second undo is refused. Never synced. */
  undoneAt?: number;
}

export interface Settings {
  enabled: boolean;
  dailyGoal: number;
  /** @deprecated The floating button is being removed; stored settings keep the key. */
  showFloatingButton?: boolean;
  overwriteFilled: boolean;
  learnAnswers: boolean;
  autoBackup: boolean;
  lastBackupAt?: number;
  /** Offer to report a form izipply can't fill. Off by default: reporting is opt-in. */
  reportUnsupportedForms: boolean;
  /** Show desktop notifications for new job mail while sync is on. Off by default; needs the browser permission. */
  desktopNotifications: boolean;
  /** Keep the visible posting text when a job is recorded or its link is read. On by default. */
  savePostingText: boolean;
  /** What clicking the toolbar icon does in Chrome. Local only; the side panel opens by default. */
  toolbarOpens: ToolbarOpens;
}

export type ToolbarOpens = 'sidepanel' | 'popup';

export const DEFAULT_SETTINGS: Settings = {
  enabled: true,
  dailyGoal: 5,
  showFloatingButton: true,
  overwriteFilled: false,
  learnAnswers: true,
  autoBackup: true,
  reportUnsupportedForms: false,
  desktopNotifications: false,
  savePostingText: true,
  toolbarOpens: 'sidepanel',
};

/**
 * Settings as the extension reads them. Old local stores and restored backups may still carry keys that
 * were removed: `openSidePanelOnClick` shipped for two days and is ignored, so every existing install moves
 * to the side-panel default, and the once-a-day goal keys went with the banner. Unknown toolbar values
 * fall back to the side panel.
 */
export function cleanSettings(value: unknown): Settings {
  const kept = { ...(value && typeof value === 'object' ? value : {}) } as Record<string, unknown>;
  delete kept.openSidePanelOnClick;
  delete kept.dailyGoalPrompt;
  delete kept.lastGoalSeen;
  const toolbarOpens: ToolbarOpens = kept.toolbarOpens === 'popup' ? 'popup' : 'sidepanel';
  return { ...DEFAULT_SETTINGS, ...kept, toolbarOpens } as Settings;
}

export interface JobInfo extends PostingDetails {
  company: string;
  title: string;
  location: string;
  url: string;
  urlKey: string;
  source: string;
  /** The visible posting text read from the page, absent when the page had no clear description. */
  postingText?: string;
}

/** Everything the fill engine needs, loaded once per fill. */
export interface FillData {
  profile: Profile;
  answers: SavedAnswer[];
  /** Local work history for Workday's experience step; never synced. */
  experience?: ExperienceEntry[];
  education?: EducationEntry[];
  resume?: ResumeMeta;
  coverLetter?: ResumeMeta;
  overwrite: boolean;
}

export type Message =
  | { type: 'fill'; variantId?: string | null }
  | { type: 'page-info' }
  /** Popup to every frame: only one holding an application form answers, with a `FormInfo`. */
  | { type: 'form-info' }
  | { type: 'mark-applied' }
  | { type: 'save-job' }
  | { type: 'open-panel' }
  /** Content script to background: inject the on-demand panel script into this tab's top frame. */
  | { type: 'panel-script' };

/** Where a filled value came from. Labels only: the fill report never carries the value itself. */
export type FillSource =
  | { kind: 'profile'; key: string }
  | { kind: 'answer'; learnedFrom?: string }
  | { kind: 'history'; section: 'experience' | 'education' }
  | { kind: 'resume' }
  | { kind: 'coverLetter' };

export type FillOutcome = 'filled' | 'leftAlone' | 'failed' | 'awaitingConfirmation';

/** One field's part in a fill, for the panel's transient "Last fill" summary. */
export interface FillFieldResult {
  /** The field's label as the page showed it */
  label: string;
  source: FillSource;
  outcome: FillOutcome;
  /** Plain-language explanation for a field izipply left or couldn't fill */
  reason?: string;
}

export interface FillReport {
  filled: number;
  needsYou: number;
  /** A short note for the panel, such as asking the owner to add more Workday rows. */
  note?: string;
  /** One entry per field izipply had a value for, in page order. fillPage always sets it. */
  fields?: FillFieldResult[];
}

/** Fields on the page's form, and how many of them izipply has something to fill with. */
export interface FormInfo {
  fields: number;
  /** Empty fields izipply has a value for. */
  ready: number;
  /** Fields that already have a value on the page. */
  answered?: number;
  /** Required fields that are empty and that izipply has nothing for. */
  needed?: number;
}

export interface PageInfo {
  job: JobInfo;
  hasForm: boolean;
  existing?: Application;
  /** True while the LinkedIn highlighter on this tab can't find LinkedIn's job cards. */
  highlighterMismatch?: boolean;
  /** LinkedIn job cards the highlighter marked on this page. */
  highlighterCount?: number;
  /** A LinkedIn posting the owner applies to through LinkedIn's own Easy Apply dialog. */
  easyApply?: boolean;
}
