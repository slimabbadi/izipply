/** Remembers in this browser whether the sidebar shows labels or only icons. The layout reads it before drawing. */
export const SIDEBAR_COOKIE = 'izipply-sidebar';

/** What the sidebar knows about reading Gmail, worded on the server in the owner's time zone. */
export interface GmailCheck {
  /** When the last finished check started. A new value is the only proof that a requested check ended. */
  ranAt: number | null;
  /** The same moment in words: "14:32" today, else "Yesterday" or a date. Empty before the first check. */
  ran: string;
  /** Gmail asked izipply to wait; a check before then reads nothing. */
  paused: { until: number; at: string } | null;
  reconnect: boolean;
  problem: string;
}
