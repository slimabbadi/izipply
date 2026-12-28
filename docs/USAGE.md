# Using izipply

Reference for the everyday details of the extension and its settings. The
[README](../README.md) has the short version and installation.

## Sync your jobs

Run your own izipply server using the [deployment guide](../web/DEPLOY.md). In the web app’s
Settings, choose **Connect a browser** to see the server address and a one-time code. A new
install of the extension opens a welcome page with **Agree and connect**; enter the address and
the code there, or later under **Settings**. The code works once and expires after 10 minutes. To
use a device token instead, create a **Browser extension** token under **Device tokens**, paste it
with the address in **Settings**, test the connection, and choose **Turn on sync**.

## On/off switch

Use the **Fill and track on all sites** switch in the corner menu of the popup or side panel to pause
autofill, the keyboard shortcut, automatic tracking, saved-answer learning, and the page's messages and
panel across all tabs. While paused, the view says so outside the menu. The setting persists across
browser restarts. Your dashboard and saved data remain available, and scheduled backups continue. Turn
it on again to resume without reloading.

## Using it

- **Already applied:** opening a posting you already applied to shows the job's title under a dated status, such as Applied 6 days ago or Interviewing for 4 days, with Open the job, Fix details and Change status.
- **Daily streak:** Home, the extension's corner menu and its Jobs header show consecutive local days with an application sent, counting up to yesterday when today has none yet and saying to send one today to keep it; nothing shows at zero, and no new data is stored or synced.
- **Fill:** on an application form, press `Alt+Shift+F`, click the main button (for example **Fill 11 fields**) in the popup or side panel, choose **Fill this form** in the menu, or open the on-page panel and use **Fill empty fields**. Filled fields get a green outline. Required fields it couldn't answer get an amber one. When a form has a single file field with a generic label, izipply asks **Attach** or **Skip** before putting your résumé there; a field labelled résumé or cover letter is filled directly. It never submits for you. After a fill, **Undo fill** puts back every field it changed, including choices, dates and files, and leaves edits you made since alone; it stays until the page navigates or another fill runs and names any custom picker it cannot safely reverse.
- **First run:** the extension's welcome page lists what izipply reads and saves, then offers **Agree and use locally** and **Agree and connect**. Until you choose one, izipply reads, fills and records nothing, and the popup and side panel only open the welcome page. Pages that are already open start working without a reload once you agree. Restoring a backup doesn't count as agreeing, and an install from before this question is not asked. Both choices lead to the Profile page. Until the three steps are done or **Dismiss** is chosen, a **Get started** checklist above the dashboard pages shows stored progress for profile details, résumé and the first job; dismissing it stays local in this browser and never syncs or exports. In the web app an empty Home and board show **Get started** actions to add a job, connect the extension or import a backup or spreadsheet.
- **German and English:** labels are matched in both languages (Vorname, PLZ, Ort, Gehaltsvorstellung, Kündigungsfrist, Deutschkenntnisse...), Ja/Nein answers, German date formats, and German ATSs (Personio, softgarden, JOIN, Recruitee, onlyfy, d.vinci, rexx, SuccessFactors and more), including ones running on a company's own domain.
- **Home:** the landing page puts live jobs first. **Answers to confirm** draws each reply as a line from the day you applied to the answer, with the days it took. One button confirms it, such as **Confirm rejection**; a guess says “probably”, and when an email contradicts itself you choose. Open the email to change the status, pick another job, read it in Gmail or ignore it. From four clear answers on, one button confirms them together. What you handle stays in place with **Undo** until you leave Home. **In conversation** shows interviews and offers with the next step. **Waiting to hear** lists every other open application with how long it has waited: **Still fresh** (under 14 days), **Worth a follow-up** (14 to 30 days) and **Probably no answer** (over 30 days), which is folded until you press **Review**. You can search and sort it. Beside it are **Due soon**, the applications you sent in the last 14 days and the **Latest answers**. **Found in your email** and **Agent suggestions** appear when there are any, and empty sections stay out. An application your agent sent and the employer's receipt for it are one row: **Add** creates the job and files the email, **Details** shows both. With four or more new applications, **Add all** adds them together, with Undo. When edits or deletions are among them, **Accept all** first lists every change and names each job that would go to Trash. **Customize** at the top lets you drag the sections into your own order and hide the ones you don’t use; **Answers to confirm** and **Due soon** always stay. If Gmail stops working, a line at the top says so; if it was never connected, that line is at the bottom.
- **Jobs on this page:** with the side panel open on a LinkedIn results page, it lists every job there in LinkedIn's order. Each row says where you stand and since when: New, Saved yesterday, Applied 6 days ago, Interviewing for 4 days, Rejected 12 days ago, or Applied to another role when you've tried the same company. **All**, **New** and **Known** filter the list. LinkedIn opens the first job by itself, so the panel stays on the list until you click a job, on LinkedIn or in the panel. The job then opens in its place in the list, with **Back to list** to close it. A job you click in the panel opens on LinkedIn as well, as if you had clicked its card there. If LinkedIn doesn't open it, **Open on LinkedIn** appears after a moment and opens it in a new tab. It works with the highlighter off and adds nothing to LinkedIn's page. LinkedIn loads results as you scroll, so the list grows with them.
- **Last fill:** **Review last fill** in the message after a fill opens the panel at a summary of that fill: what changed, what it left alone and why, what it couldn't fill, and what waits for your confirmation, each with its source (profile, saved answer, résumé or cover letter). It shows labels and sources, never the values, and is dropped when the panel closes.
- **Line up with LinkedIn's list:** this item in the corner menu draws your notes at the height of each job card, in color, so they scroll beside LinkedIn's own list. It needs Chrome 140 or newer with the side panel on the left: in Chrome's settings under Appearance → **Side panel position**, set **Chrome Panels** to **Left**. The panel then takes the page's light or dark background. Everything is drawn in the panel; nothing is added to LinkedIn's page. **Show as list** goes back.
- **LinkedIn:** **LinkedIn highlighter** is off by default, because the side panel shows the same without changing LinkedIn's page; turn it on under Tools in the dashboard or in the extension's corner menu. It marks LinkedIn jobs you've applied to, got an offer for or been rejected from, with dates, plus possible matches by title or other roles at the same company. With sync on, the badge can open the job in the web app.
- **Logging:** submitting an application form logs the job as applied. When nothing on the page says it is for a job (no applicant system, job posting, careers address, or wording such as "apply" or "résumé"), or the page offers a service to job seekers, izipply asks **Was this a job application?** once instead; **Mark as applied** logs it. A form you filled with izipply is always logged.
- **Menu:** the corner button opens Fill and track on all sites, LinkedIn highlighter, Open field panel on the page, Fill this form, Save for later and Mark as applied when they apply but are not on screen, Open the dashboard or board, Edit profile, What's new, Report a problem, sync state, the daily goal and streak line, and Open the side panel from the toolbar where Chrome allows it. A sync problem or the highlighter mismatch appears on its own line outside the menu.
- **Next step:** the popup and side panel show one headline (the job's title when it is known), its status or one short line, one main button and at most two quiet alternatives for the page: paused, unreachable, loading, applied or later, a fillable form (with field counts and an honest résumé line, or **Add your details** when none are ready; once the fields are filled, how many required ones still need you), LinkedIn Easy Apply, a saved posting, an untracked posting, LinkedIn results, waiting mail, or no job. Fill stays reachable from the menu even when the page also has a form under an applied job.
- **Panel:** **Open field panel on the page** in the menu, or **Review fields** in the popup, names the job and lists the page's fields. In the side panel there are no tabs: one scroll shows the next step, the jobs on a LinkedIn results page, the fields (open **Needs you** for confirmation, missing values and unanswered questions; closed **Ready** and **Already filled** with counts; the résumé variant picker at the top feeding the main Fill button), a closed **Resume fit** section for a posting, **Sent today** and **New** waiting mail. The line at the bottom shows the extension's version and sync state. With sync on, it also says when your server runs a newer release than the extension, which never updates itself when loaded from a folder. Edit values in place (profile values, saved answers, résumé and cover letter), use **Go to field** or **Show** to scroll to the field and focus it, or **Copy** a saved value exactly as fill would use it. Fields inside embedded frames aren't listed.
- **Posting text:** when you record a job (fill, mark as applied, save for later or submit) or choose **Read details** in the job drawer, izipply saves the visible posting description as plain text with the job, so it stays if the posting comes down. On an application form page without a description, the text read earlier is kept. Text you pasted, edited or cleared is never overwritten. Turn **Save the posting text** off under Settings to stop saving it. On the web it appears under Posting & contacts and feeds the fit score.
- **ProLife import:** if your server is connected to a private ProLife repository, open **Settings → Connection → ProLife → Review applications**, choose a batch, then add, link or dismiss each application. Nothing reaches your board until you choose it, and **Download the résumé that was sent** gives the exact file. See [setup](../web/DEPLOY.md#connect-a-private-prolife-repository).
- **Rejected without a date:** when bulk **Move to…** or **Mark rejected** picks Rejected, the selection bar asks **Today** or **No date** before the move runs. **No date** keeps the job Rejected with no date shown on the job timeline and leaves that status out of Calendar, time-in-stage and response-time figures; **Change date** on the job timeline sets a date. Single-job status changes still record today.
- **Resume fit:** add your resume on the Profile page (or paste its text there) to see, in the side panel's closed Resume fit section and on each job, which requirements and keywords it doesn't mention. It is keyword matching done in the browser; the text is never synced.
- **Résumé variants:** under Profile, save up to six résumé versions (8 MB each, 30 MB together), each with a name and optional note, and save your current résumé as one if you want. They stay in this browser and your local backups and are never synced. In the field panel, choose the résumé variant before filling; each recorded application links to the variant it used (or the last choice), and the job drawer's **Résumé used** field shows an assumed link and lets you correct it while keeping a change trail. Jobs folds out **Which résumé gets replies** for 4, 12, 26 weeks or all, showing counts before any rate and no rate below ten applications.
- **Saved answers:** when you submit, answers you typed to questions your profile doesn't cover ("How did you hear about us?") are saved and reused on the next form. Edit or delete them on the Saved answers page.
- **Scout review desk:** if your server is connected to the review desk on your computer, **Scout** in the menu shows each prepared application beside its résumé. Answer the employer’s questions, push back on a fit rating, then **Approve and apply**, **Skip** or **Request changes**; the next one opens by itself. **Done** shows finished applications as a list or a grid, with salary, language, fit, state and the date sent. When two or more résumés are ready, **Needs you** opens one list of them with fit, salary, changes and warnings: tick the ones you trust and approve them together. To send later, choose **Approve, submit later**: those wait under **Needs you** until you press **Submit approved**, which sends all that are complete. Your computer has to be on, and izipply keeps none of it. See [setup](../web/DEPLOY.md#connect-the-scout-review-desk).
- **Sent today:** the side panel lists the jobs in this browser applied to today, newest first, with company, role and time, and opens the job on your server or the dashboard. A row whose company or role looks wrong (empty, a gender marker such as `(m/w/d)`, a legal form at the end of the role that the company lacks, or a company equal to the posting URL's host) is flagged **Check name**; open it or **Fix details** in the next-step view for a small inline Company and Role form. Saving changes only those two fields, so a newer edit to other fields is kept.
- **Spreadsheet import:** open **Settings → Export & data → Import from a spreadsheet**, choose a CSV file up to 2 MB, match its columns, then press **Preview import** for a dry run. **Download a template** saves `izipply-import-template.csv` with every column already matched on import. Malformed rows are listed with their line and reason. Choose **Keep the status from the file** to import statuses and applied dates; otherwise every row lands as a saved job with no date sent. Nothing is written until **Import**, and **Cancel** discards the preview first. Jobs already on the board (by link or by company and role) are left untouched, and the first of two repeated rows wins.
- **Toolbar click:** in Chrome, clicking the toolbar icon opens the side panel by default. Turn **Open the side panel from the toolbar** off in the menu or under Settings → Filling forms to use the popup instead; Firefox always opens the popup. The earlier open-side-panel switch is ignored, including from old backups.
- **Tracking:** filling a form puts the job on your board as *Filled, not sent*. Clicking the form's Submit button, or reaching a "thank you for applying" page, moves it to *Applied*. Drag cards between columns as things move along, or add a job by its link. In the list view, tick several jobs (shift-click for a range) to move or delete them together, with undo.
- **Tracking fields:** in the web app, Add job and the job page record optional salary, work arrangement (on-site, hybrid or remote) and comma-separated tags, plus a favourite flag. They show on the job page, board cards and list rows; tags are searchable and filterable, and favourite has its own filter. Company names already on the board are suggested as you type. These fields stay in the web app, travel in the JSON export and import, and are erased with the job in Trash.
- **Undo, duplicates and ignored mail:** a status change on the web job page or in the extension offers **Undo** once for the latest change, saying which status it goes back to; a newer change replaces it. The extension works without sync; with sync on, both sides agree after sync. Adding a job on the web shows a similar job with the same company and role, with a link to it and **Add anyway**. Editing a job in the extension warns before saving a change that would duplicate another saved job. Under **Settings → Export & data → Ignored mail**, restoring an ignored application files it under the job already on the board or puts it back in Found; doing it twice changes nothing.
- **Work history:** on the Profile page, add your jobs under **Work experience** and your degrees or schools under **Education history**. Use the **Move up** and **Move down** buttons to reorder an entry, **Edit** to change it, and **Remove** to delete it, with **Undo** right after. When a section is empty and your flat profile has a current job or degree, **Start from your current job** / **Start from your degree** opens an entry prefilled from those fields; it never changes them. Everything stays in this browser and in your local backups, and is never synced. On Workday’s experience step, **Fill** fills the rows already on the page in order and never clicks Add, Next, Save or Submit; fields that already have a value are left alone. If you have more entries than rows, the panel says how many rows to add, then fill again.

## Install on your phone

In the web app, open **Settings → System → Install on your phone**. On Android, open the Chrome menu and
choose **Install app**. On iPhone, open Safari, tap **Share**, then **Add to Home Screen**. Where the browser
offers its install prompt, an **Install** button appears in that setting too. After installing, izipply opens
as its own app with the bottom tab bar and page breadcrumbs for moving back. It needs a connection to your
server and keeps nothing cached offline. Signing in and out works inside the app.

## No response

When an application never gets an answer, close it with **No response**: on the job page, under
**Probably no answer** on Home once it has waited over 30 days, or by picking jobs on the board and choosing **No
response** in the selection bar. It stays out of Waiting to hear, Quiet, the Home schedule and the
waiting counts, and on the board it folds below the columns as **No response**. Filters still find
it. **Reopen** or **Undo** makes it wait to hear again; Undo never overwrites a later change.

A closure clears itself when the status changes, when a reply is accepted or matched to that job,
or when an interview is scheduled; editing only its notes in the extension leaves it closed. In the
extension the job keeps showing Applied. Analytics counts it as its own not-answered outcome, never
as a rejection, and JSON export and import carry it.

## Replies and Gmail health

An application with no answer for 14 days, no reply waiting and nothing planned appears under **No
answer yet** on Home. Its **Follow up** button works like this: it opens the schedule form prefilled for that
job and today, and nothing is scheduled until you choose **Schedule**. The job's status is unchanged.

Home and Settings show what the worker last recorded about your Gmail connection: connected and
watching, connected but not checking recently, needs reconnecting, or a last error, together with the
last successful check. When Google no longer accepts the connection, **Reconnect Gmail** starts the
same read-only sign-in again and the worker catches up on the job mail that arrived while it couldn't
check; replies still arrive as suggestions to confirm.

Mail is matched to a job by the company's own sender domain or display name, an applicant-system
company slug, or an employer named in an application phrase such as "your application was sent to"
or "Bewerbung bei". Applicant-system mail takes the employer from the sender's display name, never
the system's domain. A one-word company name is not matched from running text, automated mail with
no job wording is never sent to a model, and a receipt for a company whose applications were sent
more than 14 days earlier becomes a new application in **Found** instead of a reply to the old job.

Replies found after you last opened a job show **New reply** on the board and in job lists. Opening the job
clears the marker without changing its status or marking any mail as read; a saved history search
that hides a reply leaves it marked until you clear the search. Under **Answers to confirm**, a
reply the model was unsure about says “probably”, and the opened email gives its reason. A job’s applied date is its application date and its applied history entry follows it when the
job is recorded, imported or corrected; a new rejection email for a job already rejected adds its own
rejected event at the email’s time. Searches and filters on a list are remembered for the browser session,
so leaving a list and coming back restores them; clearing a search or using Back forgets that search.

## Calendar subscription

To see interviews, follow-ups, application deadlines and your own calendar entries in another calendar
app, open the web app’s **Settings** → **Connection** → **Calendar subscription** and choose
**Create link**. Copy the link while it is shown: afterwards Settings keeps only when it was created
and when a calendar last fetched it. Anyone with the link can see those dates, so keep it private.

The feed covers 90 days back and 365 days ahead. It sends each event’s title (the kind, company and
role, or your own entry’s title) and time or all-day date, never notes, email text, posting text,
contacts or a meeting link. A removed item disappears from the feed.

- **Google Calendar (web):** in **Other calendars**, open the plus button, choose **From URL**, paste
  the link and click **Add calendar**. Google may take up to a day to show changes.
- **Apple Calendar:** on Mac, choose **File** → **New Calendar Subscription**; on iPhone or iPad, open
  **Settings** → **Calendar** → **Accounts** → **Add Account** → **Other** → **Add Subscribed
  Calendar**. Paste the link and choose how often it refreshes.
- **Outlook:** choose **Add calendar** → **Subscribe from web**, paste the link and save.

Choose **Replace link** if a link leaked or you need a new address; the old link stops working right
away. Choose **Turn off** to stop the subscription completely.

## Backups

Uninstalling the extension deletes its data. izipply saves a backup file every week to
`Downloads/jobfill-backups/`, and **Settings** has export, restore and CSV. Extension backups use format
version 2, which includes résumé variants and their application links; a version 1 backup still restores
without inventing variants, and a newer version is refused. A résumé variant deleted or edited while a
restore is running stays: a backup that would bring a deleted variant back or overwrite the change is
refused with a message that nothing was changed, and a nonconflicting deletion or edit is kept. The web app's
**Settings** imports a backup or JSON export when its job list, templates and calendar entries are up to 25 MB.

The seen and notified mail-event lists that drive the extension's badge and desktop notifications stay in
this browser's extension storage, are bounded, and are never in a backup or synced.

## Notifications

With sync on, the extension checks your server for waiting mail when its 5-minute sync alarm runs, after
**Sync now**, and when it connects. A number on the toolbar icon counts events you haven't seen; opening the
popup or the side panel clears it, and new mail that arrives while either stays open is marked seen too. The
side panel's **New** section lists the newest three waiting events (company, role, kind and time) plus "and N
more"; clicking a row opens its job or Home in the web app. An older server without the notifications
endpoint simply shows nothing.

**Settings → Notifications → Desktop notifications** in the extension is off by default. Turning it on asks
your browser for the notifications permission; if you refuse, it stays off and says why. One notification
shows a kind and company with the role as text; several arriving together show one summary; clicking one
opens the job or Home and clears it. What is already waiting when you connect or turn the switch on is
treated as backlog, not news. If you remove the permission later, the switch reads off.

The web app has its own **Settings → System → Desktop notifications in this browser** switch, also off by
default. It works only while izipply is open in a tab and shows notifications only when that tab is hidden;
leave it off if the extension already notifies you in this browser. Refused permission keeps it off and
shows the reason, and a browser without notifications shows that instead.

## Proof of efforts (web app)

**Report** on Analytics opens **Proof of efforts**: a dated list of applications for a job centre or
agency (Agentur für Arbeit, Jobcenter, AMS, RAV) covering a month or a date range. It includes every
application with an applied date in that range, with its place, how you applied and a result from
its current status, plus records you add yourself for efforts outside izipply: calls, job fairs,
agency visits, unsolicited applications and others. Saved jobs stay out.

Add, edit or delete your own records on the page. They are kept only in the web app and are
included in the JSON export and import. The name line is for the printout only and is never saved.
Choose **Deutsch** or **English** for the sheet, **Print or save as PDF** for an A4 black-on-white
printout, or **Download CSV** for a spreadsheet. izipply never submits anything; ask your adviser
how many efforts and which form they need.

## Web app, MCP and self-hosting

The self-hosted web app holds your job list, Gmail replies and the MCP endpoint. See
[web/README.md](../web/README.md), the [deployment guide](../web/DEPLOY.md) and
[web/MCP.md](../web/MCP.md).
