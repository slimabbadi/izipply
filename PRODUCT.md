# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

One person: the owner, running their own job search. They apply to many jobs, often German and
English postings side by side, and need to know at a glance what needs them today.

## Product Purpose

izipply has two parts. The browser extension fills application forms from details saved once and
tracks every job applied to. It keeps data in the browser by default and can sync jobs to the
owner’s server. The private web app is the home for the job list: what needs attention today, a board of every job, and one page per job. Success is
never losing track of an application or missing a reply.

## Positioning

Local-first and private: the extension works without a server or an account. When sync is on,
the web app’s PostgreSQL database holds the shared job list. The web app is single-owner and reads Gmail only to suggest status changes; a job's status changes only when the owner confirms.
A remote MCP client never writes to the job list by itself: its additions, edits and soft deletes wait as suggestions until the owner accepts them in the web app. The owner can make one exception per client in Settings: applications it reports as sent are added without a click, at once or when the employer's receipt arrives.

## Operating Context

- Extension: one next-step view shared by the toolbar popup and Chrome's side panel, the side panel
  as the default toolbar click (a setting and menu item switch the popup; Firefox keeps the popup).
  The view shows one headline, one short line, one main button and up to two quiet alternatives for
  the page (paused, unreachable, loading, already sent, fillable form, LinkedIn Easy Apply, saved
  posting, untracked posting, LinkedIn results, waiting mail, no job). A corner menu holds the
  on/off switch, LinkedIn highlighter, field panel, Fill this form, Save for later and Mark as
  applied when not shown, lining up with LinkedIn's list, the board or dashboard, Edit profile,
  What's new, Report a problem, sync state, goal and streak, and
  the toolbar switch where Chrome allows it; a sync problem or paused state stays visible outside
  it. The side panel has no tabs: one scroll holds the view, every job on a LinkedIn results page
  with what the owner knows about it, the page's fields when it has a form
  (Needs you open, Ready and Already filled closed with counts, résumé variant picker at their top
  feeding the main Fill button), a closed Resume fit section for a posting, Sent today and New
  waiting mail. Sent today lists the browser's jobs applied to today newest first and flags a
  missing or wrong company or role (Check name), opening a small inline Company and Role form
  whose save patches only those two fields. A field-by-field panel is injected into the job page
  on request, and a dashboard page holds Jobs, Profile, Saved answers, Tools and Settings (which
  includes backup). Profile holds the flat profile fields, local work experience and education
  history, resume text and documents. Jobs is a board with the web app's five columns (To send, Applied, Interviewing,
  Offer, Rejected) and a collapsible Withdrawn section, or a table. With sync on and the server
  answering, the web board owns the list: Jobs shows a short list of company, role, stage and applied
  date with an "Open in izipply" link for each job. Offline, unreachable or with sync off, the full
  board stays. Both halves use the same names, defined once in `src/lib/vocab.ts`.
- First run of the extension: the welcome page lists what izipply reads and saves, above the choice to use it
  locally or connect a server. Choosing either one is the agreement. Until then no page is read, nothing is filled or
  recorded, every dashboard address shows the welcome page, and the popup and side panel only lead there. The answer
  is `consent` in extension storage ([src/lib/consent.ts](src/lib/consent.ts)); anything but `true` counts as no. An
  install from before izipply asked keeps working after an update without being asked.
- Web app: Home (the landing page: live jobs first, in the order below unless the owner customizes it, with whatever is empty left out and each job
  in one list only: answers to confirm (each reply drawn from the applied date to the answer, with the days between);
  in conversation (interviewing and offer jobs with their next interview or what is missing);
  Found in your email (past applications discovered in the last 12 months of mail, added to the board when the
  owner confirms); Agent suggestions (changes a remote MCP client asked for, a new application together with the employer's receipt for it in one row,
  each accepted or dismissed by the owner, or all
  accepted at once: new applications with Undo, anything else after a dialog lists every change);
  Added for you, above them (applications an agent added because the owner lets it, until the owner has seen them, each with Undo);
  waiting to hear (applied jobs with nothing to confirm and nothing due soon, counted since they were sent or since the
  last follow-up marked done, searchable and sortable: still fresh under 14 days, worth a follow-up from 14 to 30, and
  probably no answer after 30 with nothing planned, folded until the owner reviews it and closed only by the owner);
  due soon (follow-ups, application deadlines and interviews that are overdue, due today or in the next seven days, and
  interview offers from replies the owner confirmed but has not added or dismissed); the applications sent on each of
  the last 14 days; and the latest rejections from the last 30 days). Four or more clear items of one kind can be
  confirmed together, never an uncertain or contradictory one. Accepting all agent suggestions is the only way to delete
  several jobs at once there: its dialog names each job that goes to Trash before anything happens. A row handled on Home stays in place
  with Undo until the owner leaves the page. When nothing needs the owner, Home says so.
  The badge on the Home link counts the rows that need the owner, without dates still to come, fresh applications or the
  folded ones. A suggestion that can't be accepted any more folds to one line saying why, with its changes behind Details,
  and is not counted. Marking an item done there offers Undo.
  A Gmail connection that stopped working is named first; one never made is mentioned last), Jobs board
  (To send, Applied, Interviewing, Offer, Rejected, and a collapsible Withdrawn section),
  Calendar (applied dates, status changes, interview emails on the day they arrived, every scheduled follow-up,
  deadline and interview, Suggested interview invitations from mail, and your own entries, in month, week or list view
  with type filters and add, edit and delete), job page (status, schedule, timeline of status changes and emails with time spent in each
  stage, editable details including optional salary, work arrangement, tags and favourite, company details,
  requirements and tasks, resume fit, posting text and contacts, interview preparation with notes and questions over time, and a local `.ics` download for
  a scheduled interview), Analytics
  (applications per week, clickable weeks that open the jobs counted in them, what came back,
  which sources answered and how many reached interview, and average time in stage from the
  status history, for a chosen range), Proof of efforts
  (reached from Analytics: a printable dated list of applications and of the owner's own records of efforts
  outside izipply, in German or English, for a chosen month or date range, with CSV download), Add job, Settings
  (connect a browser with a one-time code, browser device tokens, calendar subscription, import extension backup, spreadsheet import with column mapping and a dry run, Gmail state, follow-up templates in German and
  English, sign out), Google sign-in limited to the owner. The sidebar links to Trash and shows the signed-in owner's
  Google picture (initials when it cannot load), name and email, with Settings and Sign out in its menu; the avatar
  moves to the phone brand bar with Trash in its menu. The web app can be installed on a phone's home screen as
  izipply and then opens in standalone: Settings → System shows Android (Chrome menu → Install app) and iPhone
  (Safari → Share → Add to Home Screen) steps, with an Install button when the browser offers its prompt, hidden
  once already standalone. Sign-in and sign-out stay inside the app's scope.
- The worker watches Gmail, receives notifications over a Pub/Sub streaming connection and
  reads Gmail history to catch up. Replies are sorted by word matching or, if chosen in Settings,
  by Jev (TypeSafe’s decision model) or another model, with word matching checking its answers. The
  owner may turn that check off and let the model sort alone; one of the two is always on. The owner
  can add watch phrases, excluded phrases and ignored senders or domains. Automated mail recognised by
  sender and subject (job alerts, unfinished-application reminders, codes, consent requests, surveys
  and job-board nudges), and mail from an ignored sender, is never filed or sent to a model. Mail is
  matched to a job by the company's registrable sender domain, its display name or an applicant
  system's company slug, or by an employer named in an application phrase; a one-word company name
  never matches running text, automated senders without job wording never reach a model, and
  applicant-system mail takes the employer from the sender's display name, never the system's own
  domain. Rejections found in mail appear in the Rejected column.
- The web app and worker can run on a VPS or a 64-bit Raspberry Pi. The browser uses the server’s
  HTTPS address to sync. Setup and releases (Docker Compose, Cloudflare Tunnel, tag-driven
  images on GHCR) are in [web/DEPLOY.md](web/DEPLOY.md). Optional post-production monitoring
  (Settings → System health, worker dead-man’s-switch via `JOBFILL_WORKER_PING_URL`, and optional
  Sentry error reporting via `SENTRY_DSN`, off unless set) is documented in [docs/MONITORING.md](docs/MONITORING.md).

## Capabilities and Constraints

- Each half shows whether the other is connected, in the same words (`src/lib/connection-copy.ts`). The extension's
  dashboard sidebar and its popup and side panel menu carry a sync pill: Connected, N waiting, Can’t reach server, Sync problem or Off. A sync problem stays on its own line outside the menu.
  The web app's sidebar footer and Settings header show a Browser extension row from the newest time a `sync` device
  token was used: "Last sync 2 min ago", turning stale after a day, or "No browser connected yet" with a link to
  Settings. It reads the existing `last_used_at` column; nothing new is stored or synced.
- A job page offers Fill this application when the job has a web address and hasn't been sent yet. It opens the
  posting in a new tab; the extension fills the form from there, and the web app sends it nothing.
- Phone app: the web app's manifest and icons are public brand files, served for the private app only and not the
  public site (landing-only mode serves neither). No service worker is registered and nothing is cached offline,
  because the pages hold private data. In standalone, the bottom tab bar, header, dialogs, toasts and bulk bar keep
  clear of screen cutouts and home indicators (`viewport-fit=cover`), and every app page keeps a visible way back:
  the tab bar or sidebar on top-level pages, and the breadcrumb on job, add-job and Trash pages.
- Sorting settings are web-only and are not exported. With word matching off, a reply the model can't
  be reached for waits unsorted.
- Only mail that names a company on the list is ever sent to a model. Past applications to companies
  not on the board are found by word matching on the server, with the owner's phrases and exceptions,
  whichever model is chosen and even with word matching switched off. A stated employer in an
  application phrase claims the mail for its own jobs only; a receipt for a company whose matching
  jobs were all applied to more than 14 days before it arrived is a new application in Found, not a
  reply to the old job. Adding a Found application can create a second job at the same company and
  role when the application already on the board is more than 14 days older.
- Trash: deleting a job in the web app moves it to Trash, off the board, Home and Analytics. The owner can
  restore it for 90 days. After that, or at once with Delete forever or Empty Trash, the job is erased: its
  details, notes, status history, posting text, contacts, schedule, preparation, emails and agent suggestions go. A
  tombstone stays (id, delete date, Trash clock, update time, erase time) so no sync push, restore or import can bring the job
  back. Trash shows the days each job has left. The 90 days count on a server-set clock (`trashedAt`, which stops on
  restore), never a device's; jobs already in Trash when it was added started counting at its migration, so none
  was erased on the first run. The worker erases due jobs on each check, with or without Gmail.
- Statuses: saved, filled (form filled, not sent), applied, interviewing, offer, rejected, withdrawn. A job's
  applied date is its application date and the applied history entry follows it when the job is recorded,
  imported or corrected; a new rejection email for a job already rejected adds its own rejected event at the
  email's time. Status events at the same instant order by lifecycle (saved, filled, applied, interviewing,
  offer, then rejected or withdrawn), never by id.
- Status undo and duplicates: changing a job's status on the web job page or in the extension offers Undo for
  the latest change once, stating the status it goes back to; a later change replaces it, and on the web job page
  the offer ends when the owner leaves the page. The extension works from
  local storage without sync; with sync on, an extension undo sends one optional `undid` marker naming the exact
  timeline entry, so the server removes it and both sides agree after sync. Adding a job on the web shows a similar
  job with the same company and role, with a link and Add anyway; editing in the extension warns before saving a
  change that would duplicate another saved job. Ignored applications from Found in your email can be restored from
  Settings: one matching a live job's company and role is filed under it, otherwise it returns to Found, and a
  repeat restore changes nothing.
- No response: the owner can close an application that never got an answer, from the job page, under Probably no answer on Home once it has waited over 30 days, or in bulk selection on the board. Only an applied job can be closed; it is kept as a web-only `noResponseAt` timestamp while its status stays applied, so the extension keeps showing Applied and nothing new is synced. The owner always decides, with at most a hint for quiet waits. It clears itself when anything real happens: any status change (web, bulk, sync push, accepted email, MCP edit), a reply accepted or matched to the job, or an interview scheduled; a sync push that only edits notes leaves it. Undo restores only the closure the action made. It stays out of Waiting to hear, Quiet, the Home schedule and every waiting count; on the board it leaves the Applied column and folds below as No response, still found by filters, with a neutral No response chip and a timeline entry saying when it was closed. Analytics shows it as its own outcome, counted as not answered and never as a rejection. Export and import round-trip it, and Trash erases it.
- Scheduling is web-only: a follow-up, an application deadline or an interview belongs to one job
  and appears on Home from its overdue day through the next seven days, leaving once it is done or
  the job is rejected or withdrawn. Completing, reopening, rescheduling or deleting one is the
  owner's own act; it never changes the job's status, never sends a reminder outside the app, and is
  not synced to the extension. A row under Worth a follow-up on Home opens the owner's follow-up message for
  that job with a reminder a week ahead; nothing is sent from izipply, and nothing is scheduled until the owner confirms. Calendar entries of your own (a career fair, a networking call) are
  web-only too: they are kept in the web app's `calendar_entries` table, included in the JSON export
  and import, never synced to the extension and never sent to a model or an MCP client. The Calendar
  page shows them alongside the job schedule and the derived history; nothing scheduled there changes
  a job's status.
- Gmail health and reply markers: Home and Settings show what the worker recorded about the Gmail
  connection — never connected, connected, stale, needs re-authentication or a last error — with the
  last successful history read. A refused or revoked connection offers Reconnect and says the worker
  catches up on job mail that arrived while it couldn't check, still only as suggestions. Replies found
  after the owner last opened a job show **New reply** on the board and in job lists, and mail that arrived since the last visit is marked **New** on its row on Home; opening the job clears
  the marker without changing status or marking mail as read, and a saved search that hides a reply
  keeps it marked until shown. Replies whose classification is uncertain filter on their own and say
  why. Each list keeps its search and filters in the browser session, per list instance. None of
  these read or send anything new, sync to the extension, or enter an export.
- Calendar subscription: Settings → Connection → Calendar subscription creates a private `.ics` feed at
  `/api/calendar/<token>.ics` that brings the owner's interviews, follow-ups, application deadlines and own calendar
  entries into Google, Apple or Outlook calendar. The path works without a session because the 256-bit token is the
  credential; only its SHA-256 hash is stored, the raw link is shown only when it is created, and afterwards Settings
  shows only its creation date and last fetch time. Anyone with the link can see those dates, so the owner keeps it
  private; Google may take up to a day to update. The feed carries only the event title (the kind, company and role,
  or the own entry's title), start and end or all-day day, a stable UID, SEQUENCE, LAST-MODIFIED and confirmed status.
  It never carries schedule or own-entry notes, email text, posting text, contacts, job location or URL, or a meeting
  link. It covers 90 days back to 365 days ahead, capped at 500 events; finished items and items of deleted jobs are
  left out, and a removed item disappears from the feed. Replacing the link or turning it off stops the old link;
  the link is never synced to the extension, sent to a model or an MCP client, and its token hash is never in an export.
- Interview invitations: when a job email carries real iCalendar data (an inline text/calendar part or
  a `.ics` attachment), izipply reads a timed, non-recurring event and offers Add to calendar on the reply
  card on Home, under Due soon once that reply is confirmed and until the owner decides or the job closes, on that email in the job page timeline and as a Suggested entry on its day in Calendar.
  Only the owner's click adds, updates or removes the interview on the job's schedule; it never changes the
  job's status or settles the reply. Only named time zones are supported: UTC forms, valid IANA names (including
  vendor-prefixed names such as `/mozilla.org/20070129_1/Europe/Berlin`), the complete CLDR Windows zone
  mapping and the Outlook display names already handled; a message's VTIMEZONE definitions are never
  evaluated, so no rule from the message is expanded. All-day, recurring, unknown-zone, malformed and
  oversized invitations make no offer, and a failed or slow attachment fetch is ignored while the email is
  still filed. An offer appears only for an email linked to a live job and a start in the future, including
  when an email is linked later. The current invitation for a job and UID is the newest message linked to
  that job in pending or accepted state by SEQUENCE, arrival time and message id; unlinked, found, ignored
  or other-job mail has no influence, and the offer shows only on that message. Updates and cancellations
  follow UID and SEQUENCE, and an older message never overrides a newer one. Refiling an email to another
  job moves its offer and leaves an already added interview on the old job as the owner's own entry. An
  interview already added shows Update the time or Remove from calendar when the newest invitation differs
  from the interview's present day and time, not from the time applied earlier; an owner's hand edit is not
  offered back from the same invitation they already accepted, only from a newer one. One the owner deleted
  is not offered again unless a newer invitation arrives; one the owner edited shows both times and is
  changed only on click. When Add links an identical interview the owner had already made, a later
  cancellation says it was their own entry and shows its notes before removal. The owner can also dismiss an
  offer; dismissal holds until a newer invitation. Only message facts (message id, UID, sequence, method,
  start, title, organizer or sender) and per-job decisions (linked interview, start applied, dismissed
  message and sequence, whether the linked interview was the owner's own) are kept; no attendees,
  description or raw calendar file are stored. Invitations are web-only: never synced to the extension,
  sent to a model, exposed to an MCP client or exported (the added interview is exported with the job). They
  are hidden while a job is in Trash and removed with the mail on disconnect, 12-month retention or erasing a
  job. Mail cached before this existed is not backfilled because it did not keep invitations.
- When the text and the invitation disagree: an email that carries a calendar invitation (anything but a
  cancellation or an answer to one, whether or not izipply can offer to add it) never suggests Rejected or
  Applied. When its text reads as a rejection or a receipt, the reply card and the found application say that
  the two disagree, suggest no status and leave it out of bulk accept, and the email always waits for the
  owner, even when the job's status already covers it. Lists and notifications call it New email. Adding,
  dismissing or missing the interview does not change this, because the email still said both. One yes or no
  per email is kept with the mail and goes with it; it is web-only, never synced, exported or sent to a model.
- Mail notifications: when new job mail waits to be reviewed (a reply to check, or an application found in
  email), the owner can see it in the extension's toolbar badge and side panel "New" section, and, if they turn on
  the switch, through desktop notifications; the web app has its own per-browser desktop notifications switch
  for while a tab is open and hidden. Opening the popup or the side panel clears the badge, and new mail that
  arrives while either stays open is marked seen too. The owner approved sending these events from their own server to their
  own extension: `GET /api/notifications` uses the same sync device token or owner session as `/api/sync`,
  is read-only and answers the waiting events newest first, capped at 50 with a total. Each event carries
  only: `id` (a one-way hash of the email id, never the Gmail id), `type` (`reply` or `found`), `kind` (the
  email meaning shown to the owner, such as rejection, or a new email when its text and its calendar invitation
  disagree), `unsure` (only when a model gave that meaning below 75% confidence, shown as "probably"), `company` and `title` (the linked live job's, or
  the found application's; absent for a reply with no known job), `jobId` when linked to a job, and `at`
  (epoch milliseconds). No subject, sender, excerpt or body is sent. Found applications are grouped the way
  Home groups them, replies for jobs in Trash are left out, and the set matches what Home shows as waiting.
  The response schema lives in `src/lib/notifications-protocol.ts` and the extension validates it. The
  extension's seen and notified event hashes stay in its own storage, bounded, and are in no backup or sync.
  Desktop notifications use the browser's optional `notifications` permission, requested only when the owner
  turns the switch on, and are off by default; the first fetch after connecting or turning the switch on
  treats waiting mail as backlog. Nothing here changes the sync protocol or `/api/sync`.
- Analytics counts the applications sent inside a range the owner picks (the last 12 weeks by
  default) and how far those jobs got, from the status changes the owner confirmed, not from email.
  Weeks follow the owner's time zone; jobs never sent and deleted jobs stay out. Quick ranges cover
  4 weeks to 1 year. It shows response and interview rates, where those jobs stand now, the days to a
  first response, each source's applications and the share that reached interviewing or later, and
  the average time in each completed stage from the status timeline (never stored, so a corrected
  date moves it), and compares sources by known job board or applicant tracking system, with every
  other address under Direct / Other. Weeks are clickable and open the jobs counted in that week
  inside the range. Weekly activity draws as stacked bars, lines, overlaid areas or an open table,
  and where those jobs stand now as a bar or a donut; both choices stay in that browser's storage
  and are never synced, exported or sent to the server.
- Web-only job fields: on the web app, Add job and the job page record optional salary, work
  arrangement (on-site, hybrid or remote), free-form tags and a favourite flag. They show on the job
  page, board cards and list rows; tags are searchable and filterable, and favourite has its own
  filter. They stay in the web app, travel in the JSON export and import, and are erased with the
  job in Trash. Company input on Add job and the job page suggests companies already on the board.
- Daily streak: Home, the extension's corner menu and its Jobs header show the number of consecutive local
  calendar days, ending today or yesterday until today has an application, with at least one sent
  application on a live job; it shows nothing at zero, reads existing applied dates, and stores or
  syncs nothing new.
- Spreadsheet import in Settings → Export & data reads a CSV file after the owner matches its
  columns, shows a dry run with rejected rows and reasons, and writes nothing until Import. It is
  cancellable before that write, accepts up to 5,000 rows and 2 MB, checks every row again on the
  server and commits in one transaction. The Download a template link produces `izipply-import-template.csv`
  from the columns the importer recognizes, so it maps every column unchanged. Rows land as saved
  jobs with no applied date unless the owner keeps the file's status; a live job matched by link or
  company and role is left untouched, and the first of repeated rows in the file wins.
- Proof of efforts (Eigenbemühungen), reached from Analytics by Report, lists applications and the
  owner's own records of efforts for a chosen month or date range, to print for an Agentur für Arbeit,
  Jobcenter, AMS or RAV. Applications count when they have an applied date inside the range and are
  not deleted; saved-only jobs never count. Each row shows the date, employer, position, place, how
  it was made and the result from the current status (applied without a reply is Offen / Open). The
  owner can add, edit and delete their own records (application, call, job fair, agency, unsolicited
  application or other, with day, employer, position and result), kept in the web app's
  `effort_entries` table with soft delete. These records are web-only like the schedule: included in
  the JSON export and import, never synced to the extension, sent to a model or an MCP client. The
  sheet prints in German by default or English on A4, black on white, with a repeated header and no
  row split across pages, and downloads as CSV. A name line typed on the page appears on the printout
  only and is never stored on the server. The page only lists records and never submits anything.
- When the owner records a job in the extension (filling the form, marking it applied, saving it for
  later or submitting it), izipply reads the visible posting description and company details (website,
  industry, size, description, employment type, salary, work mode), requirements and tasks from the open
  page and keeps them with the job. The posting description is stored as plain text when the job has no
  posting text yet, so it survives the posting being taken down; the Save the posting text setting, on by
  default, turns that off. Nothing extra is fetched, browsing alone stores nothing, and recording the job
  again only adds details and posting text it doesn't have yet, never overwriting text the owner pasted,
  edited or cleared. On an application form page without a description, the text read earlier from the
  posting is kept. Details are matched from the page's own wording, so they can be incomplete or wrong.
  The owner can correct them on the job page, or parse requirements and tasks from the saved posting
  text there. The extension’s job drawer does the same, and its Read details button also fills missing
  details and an absent posting text from the linked posting. The extension reads the current page to choose
  the next step; that alone stores nothing.
- Resume fit (on the web job page, and in the extension’s side panel and job drawer) is keyword matching done in
  the browser. The web app and the extension each keep their own copy of the resume text in their own
  browser storage; neither sends it to the server.
- Résumé variants: the extension Profile keeps up to six local résumé files (8 MB each, 30 MB together), each
  with a name and optional note and a running total. The field panel picks a variant before filling; each
  recorded application links to the variant it used (chosen, or assumed from the last choice) and a later
  correction in the job drawer moves the link and keeps a change trail without touching status history or
  the synced job. The Jobs page folds out outcomes per variant for 4, 12, 26 weeks or all, always showing
  the count behind each rate and no rate below ten applications. Variant names, notes, files and links stay
  in this browser and in local backups; they never sync, go to a model or reach an MCP client.
- Work experience and education history: the extension Profile page holds several jobs and degrees, newest
  first, with add, edit, remove with undo and reorder buttons. Each list holds at most 20 entries, whose text
  is trimmed and limited in length on every save, restore and read. When a list is empty the editor can start
  an entry from the flat current job or degree fields without changing them. The history stays only in this
  browser, is included in local backups and restores, and is never synced or sent to the web app. The flat
  profile fields (current employer, job title, school, degree, field of study) keep filling forms exactly as
  before. On Workday’s experience step the filler fills the rows already on the page, in order, with title,
  company, location, “I currently work here”, start and end month and year, description, school, degree
  (including its prompt list), field of study and grade; it never clicks Add, Next, Save or Submit, never
  overwrites a field that already has a value, and when the profile holds more entries than rows the panel
  says to add more rows and fill again.
- Extension backups (format 2) include the profile, work experience and education history, resume, resume text,
  cover letter, saved answers, every résumé variant with its file and the variant link on each application
  with its corrections. A version 1 backup still restores without inventing a variant; a newer version is
  refused. A résumé variant deleted or edited while a restore is running stays: a backup that would bring a
  deleted variant back or overwrite the change is refused with a message that nothing was changed, and a
  nonconflicting deletion or edit is kept. Sync and web imports send only the job list.
- ProLife import (optional, off by default): when the server names one private GitHub repository and a read-only
  token, Settings offers to compare its finished batches with the board. izipply reads GitHub only while the signed-in
  owner reviews, never writes to it and never polls. The owner adds, links, marks as applied or dismisses each
  application; nothing is matched, merged or changed automatically, and only a submission ProLife confirmed can be
  added as applied, dated when it was sent. An answer accepted from Gmail, a corrected date or an undone status is
  never overwritten. A job in Trash or erased is not offered again; after an erase only two opaque GitHub numbers
  remain. The résumé that was sent is read at its recorded commit, checked against its SHA-256 and passed to the owner
  without being stored. The import is off in the demo and with development sign-in.
- Scout review desk (optional, off by default): when the server holds an address and token for the desk on the owner's
  computer, the Scout page shows its applications and sends the owner's decisions to it. The desk is the only store and
  keeps every rule about states and versions. A decision needs the signed-in owner's own click, names the version on
  screen and is sent once. Several ready applications can be approved together: nothing is ticked at first, a tick
  belongs to one version, and a confirmation names each job with its salary. An application can also be approved for
  later: the desk sends nothing until the owner presses Submit approved and confirms the list. One whose form is still
  incomplete is left out. When the desk doesn't confirm a decision, the page says so and reloads instead of sending it again.
  No MCP tool, background job or bulk action on the job board can reach it. While the computer is off the page says that, never an
  empty queue. Answers and résumés pass through the izipply server in transit, which the owner must approve before
  connecting real data. It is off in the demo, on the landing-only site and with development sign-in.
- Writes through `/api/mcp` are queued (at most 200 waiting) and applied only from the signed-in web app, with
  the job's revision checked again then; a job changed since the suggestion keeps the owner's version. The local
  stdio MCP server instead confirms each write in the client. See [web/MCP.md](web/MCP.md).
- One application often arrives twice, as a suggestion and as the employer's receipt. Home shows them as one row only when
  they can't be two applications: the only suggestion and the only mail at that company, roles that agree, and a plain
  receipt from the day it was sent or up to 14 days later. Accepting it files the receipt under the job. The owner can keep the two
  apart, and izipply remembers that. When the owner added the mail first, accepting the suggestion fills in what that job is
  missing instead of adding a second one. A receipt found earlier is filed by itself once its job is on the board as sent,
  as a new one already was; rejections, interviews, offers and mail that names another role always wait for the owner.
- Each MCP token has a setting for the applications it reports as sent: ask every time (the default), add when the receipt
  arrives, or add at once. It never covers saved jobs, future dates, edits, deletions, a job already on the board, or
  anything the owner dismissed, undid or deleted before, and it stops at 50 a day per token. Revoking the token ends it. Undo moves the
  job to Trash and leaves one that changed since alone.
- Posting text is pasted or edited by the owner, or saved as plain text from the visible posting when a
  job is recorded or its link is read in the extension, and nothing overwrites text already saved.
  Recruiter contacts are typed or pasted by the owner on the web job page and never read from a page; no
  contact is ever messaged automatically. Posting text may also be pasted in the extension with a job and
  carried by sync. Interview preparation adds notes and questions over time; a scheduled interview
  downloads as a local `.ics` file, with no calendar account connected.
- The accent colour (teal by default, picked under Appearance in either app's settings) is one owner setting. The server
  keeps it and the latest pick wins, so picking Rose in one app turns the other Rose once sync has run. With sync off the
  extension keeps its own choice. Each browser also keeps a copy for pages that load without the server's answer, such as
  the sign-in page. It is in no export or backup: the jobs export, the extension backup and a restore never carry it. A colour picked before
  this was one setting stays in that browser until a colour is picked again in either app.
- Connecting a browser: Settings → Connect a browser shows the server address and a one-time code (8 symbols,
  used once, valid 10 minutes, ended by 5 wrong tries). The extension, on its welcome page after install or in
  Settings, trades the address and code at `POST /api/pair` for a `sync` device token, and Settings
  shows when the browser connected. Only a keyed hash of the code is stored, and expired codes are deleted.
  Pasting a device token stays a way in, for older extensions and as a fallback. Nothing about a job crosses
  this route: no job data, only the code in and the token out.
- Job lists, on the web and in the extension, open on the newest application; a sort the owner picks still wins. The web Jobs page shows as a board or as a list, kept in that browser's own storage and not synced, exported or sent to the server. Mail lists (replies, found applications) keep their own newest-first order.
- Next step and Sent today: the popup and side panel decide from page state, in a pure function in
  `src/lib/next-step.ts`, one sentence and one main action with at most two quiet alternatives. The side panel
  lists applications applied to today from local storage newest first, flags a name that looks wrong with a pure
  check in `src/lib/name-check.ts` (empty company or role, a gender marker such as `(m/w/d)`, a legal form at the
  end of the role that the company lacks, or a company equal to the posting URL's host name), and opens an
  inline Company and Role form from a flagged row or Fix details. Saving patches only those two fields through
  `updateApplication`, so a newer edit to other fields is kept. Nothing here adds synced fields or sends new data
  to the server. The toolbar click setting stays local, defaults to the side panel, ignores the removed
  `openSidePanelOnClick` key from old storage and restored backups, and leaves Firefox on the popup.
- The panel covers the page's own form: its field list, value copy, jump to field and Last fill
  summary leave embedded frames alone. Last fill holds labels and sources in memory for the page
  and drops them when the panel closes; it never holds values and is not stored or synced.
- The LinkedIn job highlighter is off by default, and the owner can turn it on in Tools or the extension's corner menu.
  It marks jobs on linkedin.com/jobs that were applied to, received an offer for, or were rejected from, with
  dates, or possibly so by title or another role at the same company, and can open the job in the web app when sync is on.
- On a LinkedIn results page the Chrome side panel lists the page's jobs in page order, each with its status and
  how long ago, another role at the same company, or New. A picked job opens in its place in the list. It uses the highlighter's matching and words, and also names jobs that were saved, filled or
  withdrawn. It works with the highlighter off. `content-scripts/jobs.js` is injected only while the panel is open beside
  LinkedIn jobs, reads titles, companies and posting ids, and adds nothing to the page. The list lives in memory; nothing is
  stored, synced or sent.
- The owner can line that list up with LinkedIn's when Chrome's side panel is on the left: each job's notes sit in the panel at
  its card's height and follow the scroll. The script reports only the visible cards' positions and whether the page is light or
  dark, only while lined up. The panel matches the page's light or dark ground and the system font, never LinkedIn's logo, colors
  or layout, because LinkedIn's terms bar both changing its pages and imitating them. The choice stays in this browser.
- LinkedIn opens the first result by itself, so the panel shows the list until the owner picks a job: a click on LinkedIn or
  in the panel shows that posting with a way back to the list. A click in the panel also opens the job on LinkedIn: the page
  script scrolls to its card and clicks it once. That is the only thing it does to the page, always for one click by the owner,
  never by itself or for several jobs. If the job hasn't opened after 3 seconds, the panel offers Open on LinkedIn. The panel
  reads the posting again when LinkedIn finishes drawing it, so it never describes the job picked before.
- When LinkedIn's layout stops exposing job cards on a jobs page, the highlighter shows one dismissible on-page notice, the extension shows the mismatch sentence and a problem line outside the menu, and a working search list says how many jobs are highlighted; nothing is stored or sent.
- Web app: Next.js, Postgres via Drizzle. Extension: WXT, React. Shared types and UI live in `src/`.

## What syncs

- **Accent colour** — Sync also carries this one owner setting: one of teal, yellow, indigo, orchid or rose, and when it was chosen. The server puts it in every pull; the extension sends its own choice, once, only to a server whose pull included it, and only when its choice is the later one. The latest choice wins on both sides, a choice dated in the future counts as now, and any other value is refused on the server, in the extension and in the database. A server from before this setting leaves it out and an extension from before it never sends it, so each leaves the other's choice alone. It is the only setting that syncs.
- **Agent suggestions** — Stay web-only, like the setting that lets an MCP client add sent applications.
- `appliedAt` — Sync carries it per job.
- `arrangement` — Optional work arrangement (on-site, hybrid or remote). Web-only: collected in the web app, exported and imported only in the JSON file; a sync pull leaves it out and a push never clears it.
- **Automatic sync failure** — A failure to start an automatic sync after saving a job is logged in the extension. The saved job stays in the queue.
- **Brand rename** — The brand rename changed only visible copy; no synced key, value or protocol field changed.
- **Bulk status undo** — A bulk status change undone on the web takes its timeline entry back. A browser that hasn't synced since can still push that entry; the server then keeps the status and date sent it went back to and accepts the rest of the change.
- **Calendar entries of your own** — Stay web-only.
- `company` — Sync carries it per job.
- **Company details** — Sync carries them per job.
- **Consent on first run** — Stays local: the owner's agreement lives in extension storage only and is never synced, exported or imported, so restoring a backup never agrees for anyone.
- **Contacts** — Saved on the web job page; stay web-only.
- `createdAt` — Sync carries it per job.
- **Deletes** — Sync carries them per job. A job erased from Trash reaches the extension as an ordinary delete, and the server answers any later change to it, however new, with that delete and stores nothing.
- **Demo deployment** — A server started with `JOBFILL_DEMO=1` has no sync: `/api/sync`, pairing and notifications answer 404 before any database work, so no extension can push to or pull from the demo.
- **Effort entries of your own** — Stay web-only.
- **Email** — Stays web-only.
- **Failed sync copy** — A failed sync or sync setting shows fixed, short copy in Settings for what went wrong, never the browser’s raw error text. The raw error is logged in the extension without the device token or pairing code.
- `favourite` — Optional favourite flag. Web-only: collected in the web app, exported and imported only in the JSON file; a sync pull leaves it out and a push never clears it.
- **Gmail health and reply markers** — Stay web-only: recorded connection state and reply markers are display-only and never sync or export.
- **Home layout** — The order of Home's sections and which of them show. Stays in `app_settings`, web-only: never synced to the extension and never part of an export. Answers to confirm and Due soon always show.
- `id` — Sync carries it per job.
- `location` — Sync carries it per job.
- **No response** — A job closed as no response stays Applied on the extension: `noResponseAt` is web-only and is not a sync field, and the extension keeps reading its unchanged status.
- `notes` — Sync carries them per job.
- **Older devices** — A device or server from before these fields and data kinds existed sends none, which leaves the other side's saved values in place.
- **Onboarding checklist** — Stays local: the dismissed flag for the extension's Get started checklist lives in extension storage only, is never synced, exported or imported, and the checklist's progress is derived from the stored profile, résumé and jobs.
- **Owner acceptance** — A change reaches the extension only once the owner accepts it.
- **Pending change** — A change that can't be sent stays in this browser, and sync settings name its job until a later change to it gets through.
- **Posting text** — Sync carries it per job when saved with the job (pasted, edited, or read from the posting); posting text saved on the web job page stays web-only.
- **Preparation notes** — Stay web-only.
- **Profile** — Never syncs.
- **ProLife records** — Which private GitHub record a job came from, and the ones set aside, stay web-only: never synced, exported, sent to a model or shown to an MCP client. A job the owner adds from one syncs like any other job.
- `requirements` — Sync carries them per job, as read from the posting when the job was recorded or edited on the job page.
- **Resume** — Never syncs. The résumé and cover letter keep their files in their own extension storage keys (`resumeFile`, `coverLetterFile`), apart from their name and size, so ordinary reads never load the bytes. Local backups still carry each file inline, and a restore splits it back out.
- **Resume text** — Never syncs.
- **Résumé variants** — Stay local: variant names, notes, files and per-application links are never sent to the server, and the sync job keys are unchanged. Transient restore staging and baseline keys also stay in extension storage and never enter the sync queue.
- **Review desk** — Applications, answers, salary range, résumés and decisions on the Scout page pass through the izipply server to the signed-in owner’s browser and are never stored there, logged, synced, exported, backed up, sent to a model or shown to an MCP client. The owner’s computer is their only store.
- `salary` — Optional salary text. Web-only: collected in the web app, exported and imported only in the JSON file; a sync pull leaves it out and a push never clears it.
- **Saved answers** — Never sync.
- **Schedule** — Stays web-only.
- **Scope** — Per job, sync carries only the job fields and data kinds that say they sync, plus deletes; everything else about the job never syncs or stays web-only.
- **Settings** — Never sync, except the accent colour. Restoring a local backup takes its settings but keeps when this browser last saved a backup; settings the extension no longer has are dropped, and a backup without the toolbar choice opens the side panel.
- `source` — Sync carries it per job.
- `status` — Sync carries it per job.
- **Status history** — Sync carries the status history per job: status, time and, for interviewing, offer or rejected, an optional `undated: true` when the date is unknown (left out when dated). The applied entry follows `appliedAt`: a push that records or corrects a job with an older date sent has its applied entry moved to that date, and the moved moment is remembered so an older device cannot push it back. A corrected reply timestamp is remembered the same way, an undo blocks only the exact event it took back, and an older edit still keeps the reverted status while merging its distinct history. Two events at the same instant are ordered by status lifecycle (applied before rejected), never by id, on both sides.
- **Sync contract** — [src/lib/sync-contract.ts](src/lib/sync-contract.ts) pins these keys: widening them needs this section updated in the same PR.
- **Sync now** — Sync now in sync settings makes one attempt and respects the wait between retries. After five failed attempts in a row it sends nothing and says so, while automatic sync keeps retrying.
- `tags` — Optional free-form tags. Web-only: collected in the web app, exported and imported only in the JSON file; a sync pull leaves them out and a push never clears them.
- `tasks` — Sync carries them per job, as read from the posting when the job was recorded or edited on the job page.
- `title` — Sync carries it per job.
- **Undated statuses** — A response event whose date is unknown carries `undated: true` in a sync pull, backup export and backup import; the key is omitted when the event is dated, and an older payload without it stays valid. The server is the authority: a pushed `undated` value never changes a stored row, a pushed event that equals a stored one by status and time is not added again whatever its flag, and a new pushed event is dated. Undated events are never shown or counted as dates.
- `undid` — Set only on an extension undo push: names the exact status event it takes back; the server removes it while it is still the newest event, and a server that does not know it ignores the field.
- `updatedAt` — Sync carries it per job.
- `url` — Sync carries it per job.
- `urlKey` — Sync carries it per job.
- **Validation** — The extension and the server check every sync and notification message with [src/lib/schema.ts](src/lib/schema.ts), which accepts and rejects exactly what the earlier zod schemas did ([tests/schema-parity.test.ts](tests/schema-parity.test.ts)); the wire format is unchanged.
- **Values filled into a job page** — Never sync.
- **Visit counts** — Only the hosted demo at demo.izipply.com counts visits, with the owner's counter, which sends page paths to PostHog without cookies. Job IDs, anything after `?` or `#` and links a visitor entered are left out. Self-hosted installs and the extension load no counter, and these events do not enter sync.
- **Waiting-mail notification events** — Go only through their own read-only endpoint.
- **Work experience and education history** — Never syncs, though local backups include it.

## Brand Commitments

- Name: izipply. Plain, direct, second-person copy ("Your jobs couldn't be loaded").
- Both the web app and the extension are dark only, in a SaaS product register whose polish
  matches Linear and the Vercel dashboard (confirmed by the owner, 2026-12-11).

## Evidence on Hand

No testimonials, metrics or customers exist; none should be invented.

## Product Principles

- Show what needs the owner now before anything else.
- Never change data on the owner's behalf without confirmation, except where the owner switched it on for one MCP client.
- Keep personal data local unless the owner chooses to move it.
