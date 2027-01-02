# Privacy policy

izipply is a personal tool. You run the extension and the web app for your own job search.
If you publish the web app through a service such as Cloudflare Tunnel, that service handles
HTTPS requests to your server.

## The browser extension

The extension has no server of its own. Nothing it reads or stores goes to izipply's developer, and it contains no
analytics or advertising.

**Your agreement.** After a new install, the extension shows what it reads and saves. Until you choose Agree and use
locally or Agree and connect, it reads, fills and saves nothing.

**What it reads.** It runs on the pages you open, because application forms sit on employers' own websites. It checks
whether a page is an application form or a job posting. It reads form fields so it can fill them, and the company, title,
location and text of the posting so it can record the job. On LinkedIn it reads the job cards to mark jobs already on your
list. If you paste a posting's link into Add job, it loads that page without your cookies.

**What it stores.** Your profile, resume, cover letter, résumé variants, saved answers, settings and job list are stored in
your browser. The profile holds only what you type, which can include your date of birth, nationality, gender, race, veteran
status and disability status. When you fill or send an application, izipply adds the job with its link. When you send one, it
also saves your answers to questions your profile doesn't cover. It skips questions it recognises, in English or German, as
asking for a password, bank details, a date of birth, or a tax, social security, ID card or passport number. You can turn off
saving answers and posting text in Settings. It stores nothing about other pages you visit.

**What leaves the browser.** Your profile, resume, cover letter, résumé variants and saved answers never sync. The job list
stays in the browser by default. If you turn on sync, the extension sends job details with the posting text, notes, status
history and your accent colour to the izipply server you set up, over HTTPS (plain HTTP works only for a server on the same
computer). It also reads from that server which replies wait for you: the kind of reply, company and job title. The
extension keeps its device token in browser storage, and the server stores only its hash.

**Backups.** The extension saves a backup to your Downloads folder every week, unless you turn that off. The file is not
encrypted and contains your profile, documents, answers and jobs, but not the device token.

**Deleting it.** You can delete answers, documents and jobs in the extension. Removing the extension deletes everything it
stored in the browser. Backup files, and jobs already synced to your server, stay until you delete them.

To connect a browser, the web app's Settings shows a one-time code. The extension sends that code to
the server address you typed and gets a device token back. The server keeps only a keyed hash of the
code, which works once, expires after 10 minutes and is deleted within about two hours after that; the code is never written
to logs or sent anywhere else.

On LinkedIn's jobs pages, izipply reads the job titles, companies and posting ids on the page to show which
ones you already know. The comparison happens in your browser, and the list is not stored or sent.

When you fill a form, izipply writes into that page, and the page’s owner receives what you
submit, as with any form.

The use of information received from Google APIs will adhere to the
[Chrome Web Store User Data Policy](https://developer.chrome.com/docs/webstore/program-policies/limited-use),
including the Limited Use requirements.

## The web app and Gmail

If you connect Gmail to your own copy of the web app:

- It asks Google only for read access (`gmail.readonly`). It never sends, changes or deletes mail.
- It reads new messages to find replies about jobs on your list: receipts, interview invitations,
  offers and rejections. When a job email carries a real iCalendar invitation (an inline
  text/calendar part or a `.ics` attachment), izipply reads it on your own server to offer adding
  the interview to the job's schedule. For each message it keeps only the message id, UID,
  sequence, method, start, title, organizer or sender, and per job and UID your decisions: the
  linked interview, the invitation start applied, the message and sequence you dismissed, and
  whether the linked interview was already your own. With each email it also keeps whether it carried
  an invitation, so it never suggests a rejection for one that did. It does not keep attendees, the description
  or the calendar file; only named time zones are read, and it never evaluates a
  VTIMEZONE definition from a message. Invitations
  are not sent to a model, synced to the browser extension or exported. Message facts are deleted
  with the downloaded copy of the mail, when you disconnect Gmail, after 12 months, or when the
  job is erased from Trash. Your per-job decisions are deleted when you disconnect Gmail, when the
  job is erased from Trash, and with the 12-month cleanup once their UID has no invitation facts
  left.
- Job-related emails are kept in your own database. An email that isn't filed under a job (a reply
  waiting for you, an application found in your mail, or one you ignored) is deleted 12 months after
  you received it. The downloaded copy of each email is deleted then too, filed or not. For other
  mail it keeps only the message id, so it doesn't download the same message twice.
- It looks for applications in replies you received in the last 12 months, such as receipts and
  rejections, and suggests adding them to your board. Nothing is added until you confirm.
- The Google refresh token is stored encrypted. Disconnecting Gmail in Settings revokes it and
  deletes the downloaded mail and every email that isn't filed under a job. Connecting a different
  mailbox does the same for the old one.
- An email is filed under a job when you file it there, or by izipply when it only confirms what the
  job already says, such as a receipt for a job marked applied. Filed emails stay with that job, past
  12 months and after disconnecting. Deleting a job moves it to Trash, with its emails, and you can restore it
  for 90 days, counted by the server. Jobs already in Trash when this began get 90 days from then. Then the job
  and the emails filed under it are erased from your database, or sooner if you
  choose Delete forever. Only the job's id and delete date stay, so a synced browser or an old backup can't
  bring it back, and the ids of its emails stay with nothing else, until the cache clears after 12 months, so the
  mail isn't read again.
- If you choose a model to sort replies in Settings, emails that name a company on your list are
  sent to that model's provider (for example TypeSafe or OpenCode) to be classified. An email that
  names no company on your list is never sent to a model: izipply looks for applications in it with
  word matching on your own server, even if you switched word matching off. Word matching, the
  default, sends nothing.
- If you create a calendar subscription in Settings, a calendar app can fetch your interviews,
  follow-ups, application deadlines and own calendar entries from your server using the link shown
  there. Anyone with the link can read those dates and titles, so keep it private. izipply stores
  only a hash of the link token; the feed leaves out notes, email text, posting text, contacts, job
  location and links, is never synced to the extension or sent to a model, is not exported, and
  stops working when you replace the link or turn it off.
- When you press Check for updates, your server asks GitHub's public API for izipply's newest release number.
  The request holds nothing about you or your jobs. izipply doesn't make it on its own.
- Nothing is sold, used for advertising, or used by izipply to train AI models.

izipply's use and transfer of information received from Google APIs adheres to the
[Google API Services User Data Policy](https://developers.google.com/terms/api-services-user-data-policy),
including the Limited Use requirements.

## Questions

Open an issue at [github.com/slimabbadi/izipply](https://github.com/slimabbadi/izipply/issues).
