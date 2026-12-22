# Chrome Web Store listing

Everything to paste into the Chrome Web Store dashboard, checked against the code and
[PRIVACY.md](../PRIVACY.md). Google's rules were read on its own pages on 22 December 2026. Nothing has been submitted.

Update this file in the same PR when the manifest, the data the extension handles or the listed features change.
`tests/store-listing.test.ts` fails when a permission here and in the manifest differ, or when an image has the wrong size.

## Package

Upload `izipply-chrome.zip` from the newest [GitHub release](https://github.com/slimabbadi/izipply/releases/latest). The
release workflow builds it, puts `manifest.json` at the zip's root and gives it the release's version. Use a release that
contains this file, because earlier ones still ask for a permission izipply doesn't need. Every later upload needs a higher
version, which every release has.

The code is minified, not obfuscated, and the source is public.

## Store listing

| Field | Value |
| --- | --- |
| Name | izipply (from the manifest) |
| Summary | From the manifest: "Fill job applications from your saved details and track where you applied. Local by default, with optional sync to your own server." (131 of 132 characters) |
| Category | Choose the closest to job search or workflow. Google's pages don't list the categories. |
| Language | English |
| Homepage URL | https://izipply.com |
| Support URL | https://github.com/slimabbadi/izipply/issues |
| Official URL | https://izipply.com, once it is verified in Google Search Console |
| Mature content | No |

### Description, English

```text
izipply fills job application forms from details you save once, and keeps a list of every job you applied to.

Open an application form and click the izipply icon. The side panel shows which fields it can fill and which ones need you. Click Fill, check the result and send the application yourself. izipply never submits a form for you.

What it does
• Fills names, contact details, your current job, your résumé and answers you have used before, on English and German forms
• Outlines what it filled, points to required fields it could not, and lets you undo a fill
• Adds each application to your job board, from Saved to Applied, Interviewing and Offer
• Warns you when you have already applied to a job
• Keeps several résumés for different kinds of jobs
• Lists the jobs of a LinkedIn search in the side panel and says which ones you already applied to
• Saves a backup every week, and exports your jobs as a spreadsheet file

Your data
Your profile, résumé and saved answers stay in your browser. There is no izipply account, no analytics and no advertising. If you run your own izipply server, you can connect it to sync your job list, and only the job list. Weekly backups go to your Downloads folder and are not encrypted.

Why it asks to read all websites
Employers put application forms on their own websites, so there is no fixed list of addresses. izipply checks whether a page is an application form or a job posting. It stores nothing about other pages.

izipply is free and open source under the AGPL-3.0 licence. It is not affiliated with LinkedIn or any other job site.
```

### Description, German

The dashboard offers a second language only when the extension contains a `_locales` folder for it. izipply doesn't, because
its interface is English only. Keep this text for the day that changes.

```text
izipply füllt Bewerbungsformulare mit Angaben aus, die du einmal speicherst, und führt eine Liste aller Stellen, auf die du dich beworben hast.

Öffne ein Bewerbungsformular und klicke auf das izipply-Symbol. Die Seitenleiste zeigt, welche Felder izipply ausfüllen kann und welche du selbst ausfüllen musst. Klicke auf „Fill“, prüfe das Ergebnis und schick die Bewerbung selbst ab. izipply sendet nie ein Formular für dich ab. Die Oberfläche ist auf Englisch.

Was izipply kann
• Füllt Namen, Kontaktdaten, deine aktuelle Stelle, deinen Lebenslauf und schon einmal gegebene Antworten aus, in deutschen und englischen Formularen
• Umrandet ausgefüllte Felder, zeigt offene Pflichtfelder und macht das Ausfüllen auf Wunsch rückgängig
• Trägt jede Bewerbung in deine Übersicht ein, von gespeichert über beworben bis zum Gespräch und Angebot
• Warnt dich, wenn du dich auf eine Stelle schon beworben hast
• Verwaltet mehrere Lebensläufe für verschiedene Arten von Stellen
• Listet die Stellen einer LinkedIn-Suche in der Seitenleiste und zeigt, wo du dich schon beworben hast
• Speichert jede Woche eine Sicherung und exportiert deine Stellen als Tabelle

Deine Daten
Profil, Lebenslauf und gespeicherte Antworten bleiben in deinem Browser. Es gibt kein izipply-Konto, keine Analyse und keine Werbung. Wenn du einen eigenen izipply-Server betreibst, kannst du ihn verbinden und deine Stellenliste abgleichen, aber nur diese. Die wöchentlichen Sicherungen landen unverschlüsselt in deinem Download-Ordner.

Warum izipply alle Websites lesen möchte
Arbeitgeber stellen Bewerbungsformulare auf ihre eigenen Websites. Eine feste Liste von Adressen gibt es daher nicht. izipply prüft, ob eine Seite ein Bewerbungsformular oder eine Stellenanzeige ist. Über andere Seiten speichert es nichts.

izipply ist kostenlos und Open Source unter der AGPL-3.0. Es steht in keiner Verbindung zu LinkedIn oder anderen Jobportalen.
```

### Images

All show invented people and companies. Regenerate them after a UI change with
`pnpm build && node scripts/store-images.mjs`, and look at them before uploading.

| Slot | File |
| --- | --- |
| Icon, 128 × 128 | `public/icon/128.png`, inside the zip. The artwork is 96 × 96 with 16 px of transparent space around it, as Google asks. |
| Screenshot 1 | [images/store/1-ready-to-fill.png](images/store/1-ready-to-fill.png) |
| Screenshot 2 | [images/store/2-filled.png](images/store/2-filled.png) |
| Screenshot 3 | [images/store/3-jobs.png](images/store/3-jobs.png) |
| Screenshot 4 | [images/store/4-profile.png](images/store/4-profile.png) |
| Screenshot 5 | [images/store/5-saved-answers.png](images/store/5-saved-answers.png) |
| Small promotional tile | [images/store/promo-small-440x280.png](images/store/promo-small-440x280.png) |
| Marquee promotional tile | [images/store/promo-marquee-1400x560.png](images/store/promo-marquee-1400x560.png) |

## Privacy tab

### Single purpose

> izipply helps one person apply for jobs. It fills job application forms from details they saved, and keeps a list of the
> jobs they applied to.

### Permissions

| Permission | Justification |
| --- | --- |
| `storage` | Keeps the user's profile, saved answers, settings and job list in the browser. |
| `unlimitedStorage` | The user can save several résumés and cover letters as files. Together they can exceed the normal storage limit. |
| `alarms` | Starts the weekly backup and, if the user connected their own server, checks it for changes every five minutes. |
| `downloads` | Saves the weekly backup to the Downloads folder, and lets the user download a file they saved in izipply. |
| `scripting` | Adds izipply's field panel to a page when the user opens the panel, and the job reader to a LinkedIn jobs page while the side panel is open there, so other pages never load them. It runs only code from the package. |
| `sidePanel` | Shows the current application form's fields and the next step beside the page. |
| `notifications` (optional) | Tells the user about new replies on their own server. Asked for only when the user turns notifications on. |
| `<all_urls>` (host permission) | Employers put application forms on their own websites, often inside frames from another site, so there is no fixed list of addresses. izipply detects a form or a job posting, fills it when the user asks and records the job when they apply. It also reads a posting whose link the user pastes, and connects to the server address the user enters. |

### Remote code

No. All code is in the package. Requests to the user's own server return data, which is checked before use and never run.

### Data

Google wants data disclosed even when it stays on the device. The types below are the examples on its
pages plus location. The dashboard's own list may be worded differently, so compare before ticking.

| Type | Tick | Why |
| --- | --- | --- |
| Personally identifiable information | Yes | Name, address, email, phone, date of birth and résumé, as typed by the user |
| Health information | Yes | The profile has an optional disability status for US and German forms |
| Financial and payment information | No | No payment data. The optional salary expectation is not a transaction. |
| Authentication information | Yes | The device token for the user's own server. Passwords are never read. |
| Personal communications | No | The extension gets the kind of reply, company and job title from the user's server, never the message |
| Location | No | A postal address the user types is personal information, not a position |
| Web browsing activity | Yes | The links of jobs the user saves, fills or applies to. No other page is recorded. |
| Website content and form data | Yes | Job postings, and form fields and answers |

The dashboard then asks you to certify the
[Limited Use](https://developer.chrome.com/docs/webstore/program-policies/limited-use) rules: no selling or advertising use,
no use outside the single purpose, none for credit decisions. The code meets them: the extension connects only to the server
the user enters and to a posting link the user pastes.

Privacy policy URL: https://github.com/slimabbadi/izipply/blob/master/PRIVACY.md

It contains the Limited Use statement Google requires, and the homepage links to it directly.

## Distribution and test instructions

Free, public, all regions. For the first submission, turn off automatic publishing, so the listing goes live when you decide.
After approval there are 30 days to publish.

Test instructions for the reviewer:

```text
<<<<<<< HEAD
No account is needed. After installing, izipply opens a page that lists what it reads and saves, and does nothing until you agree. Choose "Agree and use locally", fill in a name and email under Profile, then open any job application form, for example on a company's careers page. Click the izipply icon to open the side panel, then click "Fill". The optional server connection is only for people who host izipply themselves and is not needed to review the extension.
=======
No account is needed. After installing, choose "Use locally", fill in a name and email under Profile, then open any job application form, for example on a company's careers page. Click the izipply icon to open the side panel, then click "Fill". The optional server connection is only for people who host izipply themselves and is not needed to review the extension.
>>>>>>> origin/master
```

## Before submitting

<<<<<<< HEAD
- **Consent on first run** is built. Google's
  [disclosure rule](https://developer.chrome.com/docs/webstore/program-policies/disclosure-requirements) and its
  [FAQ](https://developer.chrome.com/docs/webstore/program-policies/user-data-faq) (question 10), read on 22 December 2026,
  ask for a prominent disclosure and a clear yes inside the product before any data is handled. The welcome page does this.
  If izipply starts to handle a new kind of data, the rule asks it to say so prominently again: change the text in
  `src/entrypoints/dashboard/Welcome.tsx` and ask existing installs too.
=======
- **Consent on first run is missing.** Google's
  [disclosure rule](https://developer.chrome.com/docs/webstore/program-policies/disclosure-requirements) asks an extension
  that handles user data to show what it collects and get a clear yes. Its
  [FAQ](https://developer.chrome.com/docs/webstore/program-policies/user-data-faq) says this must happen inside the product,
  before any data is collected. The listing and the privacy policy don't count. The welcome page doesn't do this yet:
  [#259](https://github.com/slimabbadi/izipply/issues/259).
>>>>>>> origin/master
- **Data at rest.** The same FAQ says user data should be "stored at rest using a strong encryption method". izipply keeps it
  in Chrome's extension storage, which is not encrypted. Whether reviewers apply this to data that never leaves the device
  is not stated.
- **Legal work.** [roadmap.md](roadmap.md) says nothing public goes live before the company, terms and privacy policy
  are done. Decide whether a free listing counts.

## After publishing

- The store version has a different extension ID from one loaded from a folder, so it starts empty. Export a backup from the
  old one, restore it in the new one, then remove the old one. With both installed, both act on every form.
- Point `DOWNLOAD_URL` in `web/lib/site.ts` and the install steps in the
  README to the listing.
- Google reviews every update. Permission additions also ask every user again.
