# Using izipply

Reference for the everyday details of the extension and its settings. The
[README](../README.md) has the short version and installation.

## Sync your jobs

Run your own izipply server using the [deployment guide](../web/DEPLOY.md). In the web app’s
Settings, choose **Connect a browser** to see the server address and a one-time code. A new
install of the extension opens a welcome page with **Connect your server**; enter the address and
the code there, or later under **Settings**. The code works once and expires after 10 minutes. To
use a device token instead, create a **Browser extension** token under **Device tokens**, paste it
with the address in **Settings**, test the connection, and choose **Turn on sync**.

## On/off switch

Use the **Fill and track on all sites** switch in the toolbar popup to pause autofill, the
keyboard shortcut, automatic tracking, saved-answer learning, and the page's messages and panel
across all tabs. The setting persists across browser restarts. Your dashboard and saved data
remain available, and scheduled backups continue. Turn it on again to resume without reloading.

## Using it

- **Fill:** on an application form, press `Alt+Shift+F`, click **Fill this form** in the toolbar
  popup, or open the panel and use **Fill empty fields**. Filled fields get a green outline.
  Required fields it couldn't answer get an amber one. When a form has a single file field with a
  generic label, izipply asks **Attach** or **Skip** before putting your résumé there; a field
  labelled résumé or cover letter is filled directly. It never submits for you.
- **Panel:** **Open field panel** in the toolbar popup names the job and lists the page's fields:
  needs your confirmation, missing from your profile, no saved answer, ready to fill, and already
  filled on the page. Edit values in place (profile values, saved answers, résumé and cover
  letter), use **Go to field** or **Show** to scroll to the field and focus it, or **Copy** a saved
  value exactly as fill would use it. **Fill empty fields** fills the rest, and **Dashboard** opens
  your job list (the web app's board when sync is on). Fields inside embedded frames aren't
  listed.
- **Last fill:** **Review last fill** in the message after a fill opens the panel at a summary of
  that fill: what changed, what it left alone and why, what it couldn't fill, and what waits for
  your confirmation, each with its source (profile, saved answer, résumé or cover letter). It shows
  labels and sources, never the values, and is dropped when the panel closes.
- **Resume fit:** add your resume on the Profile page (or paste its text there) to see, in the popup
  and on each job, which requirements and keywords it doesn't mention. It is keyword matching done
  in the browser; the text is never synced.
- **LinkedIn:** turn on **LinkedIn job highlighter** under Tools in the dashboard to mark LinkedIn
  jobs you've applied to or been rejected from, plus possible matches by title or company. With
  sync on, the badge can open the job in the web app.
- **German and English:** labels are matched in both languages (Vorname, PLZ, Ort,
  Gehaltsvorstellung, Kündigungsfrist, Deutschkenntnisse...), Ja/Nein answers, German date formats,
  and German ATSs (Personio, softgarden, JOIN, Recruitee, onlyfy, d.vinci, rexx, SuccessFactors and
  more), including ones running on a company's own domain.
- **Tracking:** filling a form puts the job on your board as *Filled, not sent*. Clicking the
  form's Submit button, or reaching a "thank you for applying" page, moves it to *Applied*. Drag
  cards between columns as things move along, or add a job by its link. In the list view, tick
  several jobs (shift-click for a range) to move or delete them together, with undo.
- **Saved answers:** when you submit, answers you typed to questions your profile doesn't cover
  ("How did you hear about us?") are saved and reused on the next form. Edit or delete them on the
  Saved answers page.
- **Already applied:** opening a posting you already applied to shows a notice.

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
`Downloads/jobfill-backups/`, and **Settings** has export, restore and CSV.

## Web app, MCP and self-hosting

The self-hosted web app holds your job list, Gmail replies and the MCP endpoint. See
[web/README.md](../web/README.md), the [deployment guide](../web/DEPLOY.md) and
[web/MCP.md](../web/MCP.md).
