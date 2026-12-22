import type { WaitlistLocale } from '@/lib/waitlist';

/** A job status the landing page's sample data can show. */
export type SampleStatus = 'applied' | 'interviewing' | 'rejected' | 'offer';

/** One row in the sample inbox: a reply and the status it suggests. */
export interface SampleReply {
  company: string;
  role: string;
  when: string;
  subject: string;
  body: string;
  /** The status a confirmed reply moves the job to. */
  to: SampleStatus;
  /** The confirming button, named for what it does. */
  mark: string;
  /** Said after the job moved. */
  moved: string;
  /** The compact version in the hero picture. */
  short: { subject: string; meta: string };
}

/** One form of the sample application: the same four questions in one language. */
export interface SampleForm {
  labels: [string, string, string, string];
  values: [string, string, string, string];
  /** Where each value came from: the profile for the first three, a saved answer for the last. */
  sources: { profile: string; saved: string };
  question: string;
  choose: string;
  options: { hybrid: string; remote: string };
  ready: string;
  missing: string;
}

/**
 * Everything the landing page says, in one language. Text in backticks is code, text in ** is bold.
 * The page hands each client widget its own language's slice, so the other language stays off the client.
 */
export interface LandingCopy {
  hero: { title: [string, string]; lede: string; demo: string; note: string; build: string; browsers: string; open: string };
  /** Shown on touch devices, where the extension can't be installed. `open` is followed by the page's address. */
  send: { label: string; copied: string; open: string };
  statuses: Record<SampleStatus, string>;
  preview: {
    nav: [string, string, string, string, string];
    extension: string;
    gmail: string;
    connected: string;
    title: string;
    date: string;
    stats: [string, string, string, string];
    newest: string;
    /** A reply the visitor ignored, in the hero's compact list. */
    ignored: string;
    overdue: string;
    thursday: string;
  };
  tour: {
    title: string;
    text: string;
    full: string;
    tabsLabel: string;
    tabs: [string, string, string, string];
    pause: string;
    play: string;
    replies: string;
    reset: string;
    ignore: string;
    undo: string;
    ignored: string;
    rows: [SampleReply, SampleReply];
    comingUp: string;
    agenda: { what: string; who: string; when: string; urgent?: boolean }[];
    waiting: string;
    waits: { company: string; short: string; days: string; share: number; late?: boolean }[];
    note: string;
    columns: Record<'applied' | 'interviewing' | 'rejected', string>;
    boardNote: string;
    week: string;
    days: { day: string; what: string; who: string; tone: 'attention' | 'applied' | 'filled' | 'interviewing' | 'saved'; offset: number }[];
    /** When each board job was saved, in the board's order: Nordlicht, Kranich, Fjord, Kestrel, Solstice. */
    dates: [string, string, string, string, string];
  };
  panel: {
    label: string;
    /** The list's headline. It counts the sample jobs below without a status. */
    headline: string;
    pick: string;
    back: string;
    title: [string, string];
    lede: string;
    similar: string;
    compare: string;
    try: string;
    open: string;
    /** `headline` and `detail` are what the panel says once the job is picked. */
    listings: { role: string; place: string; mark: string; tone: 'applied' | 'other' | 'new' | 'rejected'; headline: string; detail: string }[];
  };
  story: {
    title: string;
    text: string;
    stepsLabel: string;
    steps: [string, string, string, string, string, string];
    cues: [string, string][];
    actions: string[];
    hints: string[];
    restart: string;
    role: string;
    company: string;
    formLabel: string;
    forms: { de: SampleForm; en: SampleForm };
    followDue: string;
    followText: string;
    reply: { title: string; body: string };
    interview: { title: string; meta: string; when: string; notes: string; notesBody: string };
    calendar: { when: string; what: string; note: string };
    offer: { meta: string; title: string; body: string };
  };
  data: {
    title: string;
    nodes: [{ name: string; text: string }, { name: string; text: string }, { name: string; text: string }];
    sync: string;
    readOnly: string;
    note: string;
    policy: string;
  };
  hosting: {
    title: string;
    plans: { title: string; text: string; items: string[]; link: string }[];
  };
  agents: {
    title: [string, string];
    text: string;
    panel: string;
    reset: string;
    dismiss: string;
    accept: string;
    undo: string;
    dismissed: string;
    items: { action: string; detail: string; done: string }[];
  };
  install: {
    title: string;
    text: string;
    tabsLabel: string;
    tabs: [string, string, string];
    copied: string;
    selected: string;
    download: { intro: string; button: string; steps: string[]; update: string; updateText: string };
    manual: { intro: string; copy: string; steps: string[]; firefox: string; firefoxText: string };
    agent: { intro: string; prompt: string; copy: string; steps: string[]; link: string };
  };
}

export const LANDING: Record<WaitlistLocale, LandingCopy> = {
  en: {
    hero: {
      title: ['Job hunting', 'is hard enough.'],
      lede: 'Autofill German and English job forms, spot past applications on LinkedIn and track replies. You always press send.',
      demo: 'Try the demo',
      note: 'Free and open source. No account required.',
      build: 'Download the extension',
      browsers: 'for Chrome, Edge or Brave.',
      open: 'Open the izipply dashboard demo in a new tab',
    },
    send: { label: 'Send to computer', copied: 'Link copied. Send it to yourself.', open: 'On your computer, open' },
    statuses: { applied: 'Applied', interviewing: 'Interviewing', rejected: 'Rejected', offer: 'Offer' },
    preview: {
      nav: ['Home', 'Jobs', 'Calendar', 'Analytics', 'Settings'],
      extension: 'Browser extension',
      gmail: 'Gmail',
      connected: 'Connected',
      title: 'Home',
      date: 'Monday, 5 January',
      stats: ['Waiting to hear', 'Interviewing', 'Offers', 'Sent this week'],
      newest: 'Newest first',
      ignored: 'Ignored',
      overdue: 'Overdue',
      thursday: 'Thu 10:00',
    },
    tour: {
      title: 'What needs me today?',
      text: 'Try the self-hosted dashboard with sample replies. Changes stay on this page.',
      full: 'Open the full demo',
      tabsLabel: 'Dashboard views',
      tabs: ['Overview', 'Replies', 'Applications', 'Calendar'],
      pause: 'Pause tour',
      play: 'Play tour',
      replies: 'Replies to check',
      reset: 'Reset',
      ignore: 'Ignore',
      undo: 'Undo',
      ignored: 'Reply ignored',
      rows: [
        {
          company: 'Nordlicht Software',
          role: 'Frontend Developer',
          when: '2 h ago',
          subject: 'Invitation to a first interview',
          body: 'Thanks for your application. We’d like to meet you for a first conversation next week.',
          to: 'interviewing',
          mark: 'Mark as interviewing',
          moved: 'Moved to Interviewing',
          short: { subject: 'Invitation to a first interview', meta: 'Nordlicht Software · 2h ago' },
        },
        {
          company: 'Kranich Logistik',
          role: 'Product Designer',
          when: '1 day ago',
          subject: 'Your application as Product Designer',
          body: 'Thank you for your interest. We have decided to move ahead with other candidates.',
          to: 'rejected',
          mark: 'Mark as rejected',
          moved: 'Moved to Rejected',
          short: { subject: 'Your application as Product Designer', meta: 'Kranich Logistik · 1d ago' },
        },
      ],
      comingUp: 'Coming up',
      agenda: [
        { what: 'Follow up', who: 'Hafenwerk Studio', when: '2 days overdue', urgent: true },
        { what: 'Interview', who: 'Kestrel Health', when: 'Thu 10:00' },
      ],
      waiting: 'Waiting to hear back',
      waits: [
        { company: 'Northwind Systems', short: 'Northwind', days: '16 days', share: 80, late: true },
        { company: 'Harbor Analytics', short: 'Harbor Analytics', days: '9 days', share: 45 },
        { company: 'Fjord Studio', short: 'Fjord Studio', days: '5 days', share: 25 },
      ],
      note: 'Reply suggestions use Gmail in the optional self-hosted web app. Confirming a status updates the job without sending an email.',
      columns: { applied: 'Applied', interviewing: 'Interviewing', rejected: 'Rejected' },
      boardNote: 'Confirm a suggestion in Replies to move its job here.',
      dates: ['2 Jan', '28 Dec', '31 Dec', '22 Dec', '20 Dec'],
      week: '5–9 January',
      days: [
        { day: 'Mon 5', what: 'Follow up', who: 'Hafenwerk Studio', tone: 'attention', offset: 24 },
        { day: 'Tue 6', what: 'Follow up', who: 'Fjord Studio', tone: 'applied', offset: 76 },
        { day: 'Wed 7', what: 'Deadline', who: 'Orbit Retail', tone: 'filled', offset: 15 },
        { day: 'Thu 8', what: 'Interview · 10:00', who: 'Kestrel Health', tone: 'interviewing', offset: 34 },
        { day: 'Fri 9', what: 'Follow up', who: 'Harbor Analytics', tone: 'saved', offset: 98 },
      ],
    },
    panel: {
      label: 'Example of the side panel beside a LinkedIn job search',
      headline: '2 new jobs',
      pick: 'Pick one to see its details.',
      back: 'All jobs on this page',
      title: ['Did I already', 'apply to this one?'],
      lede: 'Open the side panel next to a LinkedIn search. It shows where you applied, who turned you down and what’s new.',
      similar: 'The panel adds nothing to LinkedIn’s page. With sync on, Open in izipply takes you to the job on your server.',
      compare: 'Pick a job in the example to see its details.',
      try: 'Try Alex’s application',
      open: 'Open in izipply',
      listings: [
        { role: 'Founding Engineer', place: 'Nordwind Labs', mark: 'New to you', tone: 'new', headline: 'Not on your board yet', detail: 'Founding Engineer at Nordwind Labs. Save it or mark it as applied from the panel.' },
        { role: 'UI Engineer', place: 'Fjord Studio', mark: 'Applied 5 days ago', tone: 'applied', headline: 'You’ve applied here', detail: 'UI Engineer at Fjord Studio.' },
        { role: 'Frontend Developer', place: 'Fjord Studio', mark: 'Applied to another role', tone: 'other', headline: 'Not on your board yet', detail: 'Frontend Developer at Fjord Studio. Save it or mark it as applied from the panel.' },
        { role: 'Product Engineer', place: 'Birkenhof Energy', mark: 'New to you', tone: 'new', headline: 'Not on your board yet', detail: 'Product Engineer at Birkenhof Energy. Save it or mark it as applied from the panel.' },
        { role: 'Design Engineer', place: 'Solstice Labs', mark: 'Rejected 2 days ago · Applied 12 days ago', tone: 'rejected', headline: 'This application was rejected', detail: 'Design Engineer at Solstice Labs.' },
      ],
    },
    story: {
      title: 'One application, all the way to an offer.',
      text: 'Try applying to Fjord Studio as Alex. Nothing is sent.',
      stepsLabel: 'Steps of the application',
      steps: ['Autofill', 'Submit', 'Follow up', 'Reply', 'Interview', 'Offer'],
      cues: [
        ['Still retyping your details?', 'Save a profile once. Alt + Shift + F fills German and English fields and reuses answers you’ve saved before.'],
        ['You press send.', 'Check the filled details. izipply flags unanswered required fields and leaves submission to you.'],
        ['Who’s gone quiet?', 'Your board shows when you applied. With the web app, give yourself a reminder to follow up.'],
        ['A reply just landed.', 'Connect Gmail to your self-hosted dashboard to see suggested changes. You confirm each one.'],
        ['What should I bring?', 'Keep interview notes with the job. Review the invitation before adding it to your calendar.'],
        ['It’s on the calendar.', 'Find the time, the contact and your preparation notes without digging through your inbox.'],
        ['The whole story, in one place.', 'From the original listing to the offer, every step belongs to the same job.'],
      ],
      actions: ['Fill with izipply', 'Submit sample application', 'Check for replies', 'Mark as interviewing', 'Add to calendar', 'View decision', 'Replay the story'],
      hints: ['Sample profile', 'Filled, not sent', 'Day 15', 'Suggested change', 'Calendar invite', 'Confirmed', 'Offer received'],
      restart: 'Start over',
      role: 'Frontend Developer',
      company: 'Fjord Studio · Hamburg',
      formLabel: 'Application form',
      forms: {
        de: {
          labels: ['Gehaltsvorstellung', 'Frühester Eintritt', 'Kündigungsfrist', 'Arbeitserlaubnis'],
          values: ['75.000 € / Jahr', '01.03.2027', '3 Monate', 'Ja'],
          sources: { profile: 'Profil', saved: 'Gespeicherte Antwort' },
          question: 'Bevorzugter Arbeitsort · Pflichtfeld',
          choose: 'Arbeitsort auswählen',
          options: { hybrid: 'Hybrid', remote: 'Remote' },
          ready: 'Bereit zur Prüfung',
          missing: '1 Pflichtfeld',
        },
        en: {
          labels: ['Expected salary', 'Earliest start date', 'Notice period', 'Work permit'],
          values: ['€75,000 / year', '1 Mar 2027', '3 months', 'Yes'],
          sources: { profile: 'Profile', saved: 'Saved answer' },
          question: 'Preferred work setting · Required',
          choose: 'Choose a work setting',
          options: { hybrid: 'Hybrid', remote: 'Remote' },
          ready: 'Ready for review',
          missing: '1 required field',
        },
      },
      followDue: 'Follow-up due today',
      followText: 'It’s been 15 days since Alex applied. The job page keeps the posting, contact and notes together.',
      reply: { title: 'Can we meet on Thursday?', body: 'Hi Alex, we’d love to hear about your portfolio. Are you free at 10 am?' },
      interview: {
        title: 'Interview with Maya Chen',
        meta: 'Portfolio review · 45 minutes',
        when: 'Thursday · 10:00',
        notes: 'Alex’s preparation notes',
        notesBody: 'Walk through the checkout redesign. Ask how the team tests accessibility.',
      },
      calendar: {
        when: 'Thu · 10:00–10:45',
        what: 'Portfolio review with Maya Chen',
        note: 'Interview added. Alex’s notes and the original posting stay with the job.',
      },
      offer: {
        meta: 'Fjord Studio · Today',
        title: 'We’d love you to join us.',
        body: 'Alex recorded the offer. All the dates, notes and replies are still here.',
      },
    },
    data: {
      title: 'Where does my data go?',
      nodes: [
        { name: 'Your browser', text: 'Your profile, résumé and saved answers stay here. Jobs stay here by default.' },
        { name: 'Your server', text: 'Enable sync to share jobs, notes and status history with a server you run.' },
        { name: 'Gmail', text: 'Connect read-only access for reply suggestions. You confirm each change.' },
      ],
      sync: 'Optional sync',
      readOnly: 'Read only',
      note: 'Gmail access lets your server read mail. izipply can’t send, edit or delete it.',
      policy: 'Read the app privacy policy',
    },
    hosting: {
      title: 'Start in your browser. Add sync when you need it.',
      plans: [
        {
          title: 'Free browser extension',
          text: 'No account or server required.',
          items: ['German and English autofill', 'Side panel for LinkedIn job searches', 'Job board, saved answers and résumé fit'],
          link: 'See installation options',
        },
        {
          title: 'Optional self-hosted web app',
          text: 'Run it on your own VPS or 64-bit Raspberry Pi.',
          items: ['Synced board and daily dashboard', 'Calendar, reminders and interview prep', 'Optional Gmail and AI agent connections'],
          link: 'Read the deployment guide',
        },
      ],
    },
    agents: {
      title: ['Your agent suggests.', 'You decide.'],
      text: 'Connect an AI client over MCP. Review each proposed edit before it reaches your board. Try these two examples.',
      panel: 'Agent suggestions',
      reset: 'Reset',
      dismiss: 'Dismiss',
      accept: 'Accept',
      undo: 'Undo',
      dismissed: 'Dismissed',
      items: [
        { action: 'Add a job', detail: 'Data Engineer · Seeblick Health', done: 'Data Engineer added to Saved' },
        { action: 'Change a deadline', detail: 'Lindenberg Bank · Friday', done: 'Deadline changed to Friday' },
      ],
    },
    install: {
      title: 'Install the extension.',
      text: 'For Chrome, Edge or Brave on a computer. It’s not in browser stores yet.',
      tabsLabel: 'Ways to install',
      tabs: ['Download', 'Build from source', 'Coding agent'],
      copied: 'Copied',
      selected: 'Selected · Press Ctrl+C or Cmd+C',
      download: {
        intro: 'The latest release, as a zip file from GitHub.',
        button: 'Download the extension',
        steps: [
          'Unzip the file and keep the folder. Your browser runs izipply from it.',
          'Open the Extensions page in Chrome, Edge or Brave and enable **Developer mode**.',
          'Click **Load unpacked** and select the unzipped folder.',
          'Choose **Agree and use locally**, then add your profile and résumé.',
        ],
        update: 'How do I update?',
        updateText:
          'Download the new version, replace the files in the same folder and click the reload icon on izipply’s card on the Extensions page. Don’t remove the extension: that deletes the data saved in it.',
      },
      manual: {
        intro: 'Run in a terminal with Git, Node 24 or 26 and pnpm 11.11.0.',
        copy: 'Copy commands',
        steps: [
          'Open the Extensions page in Chrome, Edge or Brave and enable **Developer mode**.',
          'Click **Load unpacked** and select `dist/chrome-mv3`.',
          'Choose **Agree and use locally**, then add your profile and résumé.',
        ],
        firefox: 'Using Firefox?',
        firefoxText:
          'Run `pnpm build:firefox`. At `about:debugging#/runtime/this-firefox`, choose Load Temporary Add-on and select `dist/firefox-mv2/manifest.json`. Firefox unloads it when you close the browser.',
      },
      agent: {
        intro: 'Copy this prompt into your coding agent.',
        prompt:
          'Set up izipply for me from https://github.com/slimabbadi/izipply. Read SETUP-AGENT.md in the repository and follow it, explaining each step before you do it.',
        copy: 'Copy prompt',
        steps: ['Review the setup steps with your agent.', 'Choose the extension-only setup to start locally.', 'Open the dashboard and save your profile.'],
        link: 'Read agent instructions',
      },
    },
  },
  de: {
    hero: {
      title: ['Jobsuche ist', 'schwer genug.'],
      lede: 'Fülle deutsche und englische Formulare aus, erkenne frühere Bewerbungen auf LinkedIn und behalte Antworten im Blick. Du entscheidest, wann du abschickst.',
      demo: 'Demo testen',
      note: 'Kostenlos und quelloffen. Kein Konto nötig.',
      build: 'Erweiterung herunterladen',
      browsers: 'für Chrome, Edge oder Brave.',
      open: 'Demo in neuem Tab öffnen',
    },
    send: { label: 'An Computer senden', copied: 'Link kopiert. Schick ihn dir selbst.', open: 'Öffne am Computer' },
    statuses: { applied: 'Beworben', interviewing: 'Im Gespräch', rejected: 'Absage', offer: 'Angebot' },
    preview: {
      nav: ['Start', 'Jobs', 'Kalender', 'Statistik', 'Einstellungen'],
      extension: 'Erweiterung',
      gmail: 'Gmail',
      connected: 'Verbunden',
      title: 'Start',
      date: 'Montag, 5. Januar',
      stats: ['Offen', 'Im Gespräch', 'Angebote', 'Diese Woche'],
      newest: 'Neueste zuerst',
      ignored: 'Ignoriert',
      overdue: 'Überfällig',
      thursday: 'Do 10:00',
    },
    tour: {
      title: 'Was steht heute an?',
      text: 'Teste die selbst gehostete Web-App mit Beispieldaten. Deine Änderungen bleiben auf dieser Seite.',
      full: 'Ganze Demo öffnen',
      tabsLabel: 'Ansichten der Web-App',
      tabs: ['Übersicht', 'Antworten', 'Bewerbungen', 'Kalender'],
      pause: 'Tour pausieren',
      play: 'Tour starten',
      replies: 'Antworten prüfen',
      reset: 'Zurücksetzen',
      ignore: 'Ignorieren',
      undo: 'Rückgängig',
      ignored: 'Ignoriert',
      rows: [
        {
          company: 'Nordlicht Software',
          role: 'Frontend Developer',
          when: 'vor 2 Std.',
          subject: 'Einladung zum Erstgespräch',
          body: 'Danke für deine Bewerbung. Wir würden dich gerne nächste Woche kennenlernen.',
          to: 'interviewing',
          mark: 'Im Gespräch',
          moved: 'Im Gespräch',
          short: { subject: 'Einladung zum Erstgespräch', meta: 'Nordlicht Software · vor 2 Std.' },
        },
        {
          company: 'Kranich Logistik',
          role: 'Product Designer',
          when: 'vor 1 Tag',
          subject: 'Deine Bewerbung im Produktdesign',
          body: 'Danke für dein Interesse. Wir haben uns für andere Bewerber entschieden.',
          to: 'rejected',
          mark: 'Absage',
          moved: 'Absage erfasst',
          short: { subject: 'Deine Bewerbung im Produktdesign', meta: 'Kranich Logistik · vor 1 Tag' },
        },
      ],
      comingUp: 'Nächste Termine',
      agenda: [
        { what: 'Nachfassen', who: 'Hafenwerk Studio', when: '2 Tage überfällig', urgent: true },
        { what: 'Gespräch', who: 'Kestrel Health', when: 'Do 10:00' },
      ],
      waiting: 'Ausstehende Antworten',
      waits: [
        { company: 'Northwind Systems', short: 'Northwind', days: '16 Tage', share: 80, late: true },
        { company: 'Harbor Analytics', short: 'Harbor Analytics', days: '9 Tage', share: 45 },
        { company: 'Fjord Studio', short: 'Fjord Studio', days: '5 Tage', share: 25 },
      ],
      note: 'Die Web-App schlägt anhand deiner Gmail-Nachrichten einen Status vor. Deine Bestätigung ändert den Status, ohne eine E-Mail zu senden.',
      columns: { applied: 'Beworben', interviewing: 'Im Gespräch', rejected: 'Absage' },
      boardNote: 'Bestätige einen Vorschlag unter „Antworten“, um die Bewerbung hier zu verschieben.',
      dates: ['2. Jan.', '28. Dez.', '31. Dez.', '22. Dez.', '20. Dez.'],
      week: '5.–9. Januar',
      days: [
        { day: 'Mo 5', what: 'Nachfassen', who: 'Hafenwerk Studio', tone: 'attention', offset: 24 },
        { day: 'Di 6', what: 'Nachfassen', who: 'Fjord Studio', tone: 'applied', offset: 76 },
        { day: 'Mi 7', what: 'Frist', who: 'Orbit Retail', tone: 'filled', offset: 15 },
        { day: 'Do 8', what: 'Gespräch · 10:00', who: 'Kestrel Health', tone: 'interviewing', offset: 34 },
        { day: 'Fr 9', what: 'Nachfassen', who: 'Harbor Analytics', tone: 'saved', offset: 98 },
      ],
    },
    panel: {
      label: 'Beispiel der Seitenleiste neben einer LinkedIn-Jobsuche',
      headline: '2 neue Stellen',
      pick: 'Wähle eine aus, um mehr zu sehen.',
      back: 'Alle Stellen auf dieser Seite',
      title: ['Habe ich mich hier', 'schon beworben?'],
      lede: 'Öffne die Seitenleiste neben deiner LinkedIn-Suche. Sie listet die Stellen auf der Seite und zeigt, wo du dich beworben hast, wer abgesagt hat und was neu für dich ist.',
      similar: 'Die Seitenleiste fügt auf LinkedIn nichts ein. Mit Sync öffnest du den Eintrag direkt auf deinem Server.',
      compare: 'Wähle im Beispiel eine Stelle, um mehr zu sehen.',
      try: 'Alex’ Bewerbung ausprobieren',
      open: 'In izipply öffnen',
      listings: [
        { role: 'Founding Engineer', place: 'Nordwind Labs', mark: 'Neu für dich', tone: 'new', headline: 'Noch nicht auf deinem Board', detail: 'Founding Engineer bei Nordwind Labs. Speichere die Stelle in der Seitenleiste oder markiere sie als beworben.' },
        { role: 'UI Engineer', place: 'Fjord Studio', mark: 'Vor 5 Tagen beworben', tone: 'applied', headline: 'Hier hast du dich beworben', detail: 'UI Engineer bei Fjord Studio.' },
        { role: 'Frontend Developer', place: 'Fjord Studio', mark: 'Auf andere Stelle beworben', tone: 'other', headline: 'Noch nicht auf deinem Board', detail: 'Frontend Developer bei Fjord Studio. Speichere die Stelle in der Seitenleiste oder markiere sie als beworben.' },
        { role: 'Product Engineer', place: 'Birkenhof Energy', mark: 'Neu für dich', tone: 'new', headline: 'Noch nicht auf deinem Board', detail: 'Product Engineer bei Birkenhof Energy. Speichere die Stelle in der Seitenleiste oder markiere sie als beworben.' },
        { role: 'Design Engineer', place: 'Solstice Labs', mark: 'Absage vor 2 Tagen · Vor 12 Tagen beworben', tone: 'rejected', headline: 'Hier hast du eine Absage bekommen', detail: 'Design Engineer bei Solstice Labs.' },
      ],
    },
    story: {
      title: 'Von der Bewerbung bis zum Angebot.',
      text: 'Bewirb dich als Alex bei Fjord Studio. Die Simulation sendet nichts ab.',
      stepsLabel: 'Schritte der Bewerbung',
      steps: ['Ausfüllen', 'Absenden', 'Nachfassen', 'Antwort', 'Gespräch', 'Angebot'],
      cues: [
        ['Immer wieder dieselben Angaben?', 'Speichere dein Profil einmal. Alt + Umschalt + F füllt deutsche und englische Formulare aus und verwendet gespeicherte Antworten.'],
        ['Du schickst ab.', 'Prüfe die Angaben. Offene Pflichtfelder sind markiert. Du entscheidest, wann du absendest.'],
        ['Wer hat noch nicht geantwortet?', 'Auf dem Board siehst du das Bewerbungsdatum. Die Web-App erinnert dich ans Nachfassen.'],
        ['Eine neue Antwort.', 'Verbinde Gmail mit deiner Web-App. Du entscheidest über jeden Statusvorschlag.'],
        ['Was muss ich vorbereiten?', 'Speichere Notizen beim Job und prüfe die Einladung vor dem Kalendereintrag.'],
        ['Termin eingetragen.', 'Uhrzeit, Kontakt und Notizen findest du beim Job.'],
        ['Alles an einem Ort.', 'Von der Stellenanzeige bis zum Angebot bleibt alles bei deiner Bewerbung.'],
      ],
      actions: ['Mit izipply ausfüllen', 'Beispiel absenden', 'Antworten prüfen', 'Im Gespräch', 'Zum Kalender hinzufügen', 'Entscheidung ansehen', 'Erneut versuchen'],
      hints: ['Beispielprofil', 'Noch nicht gesendet', 'Tag 15', 'Vorschlag', 'Einladung', 'Bestätigt', 'Angebot'],
      restart: 'Neu starten',
      role: 'Frontend Developer',
      company: 'Fjord Studio · Hamburg',
      formLabel: 'Bewerbungsformular',
      forms: {
        de: {
          labels: ['Gehaltsvorstellung', 'Frühester Eintritt', 'Kündigungsfrist', 'Arbeitserlaubnis'],
          values: ['75.000 € / Jahr', '01.03.2027', '3 Monate', 'Ja'],
          sources: { profile: 'Profil', saved: 'Gespeicherte Antwort' },
          question: 'Bevorzugter Arbeitsort · Pflichtfeld',
          choose: 'Arbeitsort auswählen',
          options: { hybrid: 'Hybrid', remote: 'Remote' },
          ready: 'Bereit zur Prüfung',
          missing: '1 Pflichtfeld',
        },
        en: {
          labels: ['Expected salary', 'Earliest start date', 'Notice period', 'Work permit'],
          values: ['€75,000 / year', '1 Mar 2027', '3 months', 'Yes'],
          sources: { profile: 'Profile', saved: 'Saved answer' },
          question: 'Preferred work setting · Required',
          choose: 'Choose a work setting',
          options: { hybrid: 'Hybrid', remote: 'Remote' },
          ready: 'Ready for review',
          missing: '1 required field',
        },
      },
      followDue: 'Heute nachfassen',
      followText: 'Alex hat sich vor 15 Tagen beworben. Anzeige, Kontakt und Notizen stehen zusammen auf der Jobseite.',
      reply: { title: 'Passt es dir am Donnerstag?', body: 'Hallo Alex, wir würden gerne dein Portfolio sehen. Hast du um 10 Uhr Zeit?' },
      interview: {
        title: 'Gespräch mit Maya Chen',
        meta: 'Portfolio · 45 Minuten',
        when: 'Donnerstag · 10:00',
        notes: 'Alex’ Gesprächsnotizen',
        notesBody: 'Den neuen Checkout vorstellen. Fragen, wie das Team Barrierefreiheit testet.',
      },
      calendar: {
        when: 'Do · 10:00–10:45',
        what: 'Portfolio mit Maya Chen',
        note: 'Gespräch eingetragen. Notizen und Stellenanzeige bleiben bei der Bewerbung.',
      },
      offer: {
        meta: 'Fjord Studio · Heute',
        title: 'Wir möchten dich im Team haben.',
        body: 'Alex hat das Angebot eingetragen. Alle Termine, Notizen und Antworten bleiben erhalten.',
      },
    },
    data: {
      title: 'Wo bleiben meine Daten?',
      nodes: [
        { name: 'Dein Browser', text: 'Dein Profil, dein Lebenslauf und deine Antworten bleiben hier. Standardmäßig auch deine Bewerbungen.' },
        { name: 'Dein Server', text: 'Mit Sync landen Jobs, Notizen und Statusverlauf auf deinem eigenen Server.' },
        { name: 'Gmail', text: 'Verbinde Gmail für Statusvorschläge. Du bestätigst jede Änderung.' },
      ],
      sync: 'Optionaler Sync',
      readOnly: 'Nur lesen',
      note: 'Dein Server darf E-Mails lesen. izipply kann sie weder senden noch ändern oder löschen.',
      policy: 'Datenschutz der App',
    },
    hosting: {
      title: 'Im Browser starten. Bei Bedarf synchronisieren.',
      plans: [
        {
          title: 'Kostenlose Erweiterung',
          text: 'Ohne Konto oder Server.',
          items: ['Formulare auf Deutsch und Englisch ausfüllen', 'Seitenleiste für die LinkedIn-Jobsuche', 'Jobboard, gespeicherte Antworten und Lebenslaufabgleich'],
          link: 'Zur Installation',
        },
        {
          title: 'Optionale Web-App',
          text: 'Auf deinem VPS oder einem 64-Bit-Raspberry Pi.',
          items: ['Synchronisiertes Board und Tagesübersicht', 'Kalender, Erinnerungen und Gesprächsvorbereitung', 'Optional Gmail und KI-Agenten verbinden'],
          link: 'Anleitung zum Selbsthosten',
        },
      ],
    },
    agents: {
      title: ['Dein Agent schlägt vor.', 'Du entscheidest.'],
      text: 'Verbinde einen KI-Client über MCP. Prüfe jede Änderung, bevor sie auf deinem Board landet. Probiere es hier aus.',
      panel: 'Agentenvorschläge',
      reset: 'Zurücksetzen',
      dismiss: 'Ablehnen',
      accept: 'Annehmen',
      undo: 'Rückgängig',
      dismissed: 'Abgelehnt',
      items: [
        { action: 'Job hinzufügen', detail: 'Data Engineer · Seeblick Health', done: 'Data Engineer gespeichert' },
        { action: 'Frist ändern', detail: 'Lindenberg Bank · Freitag', done: 'Frist auf Freitag geändert' },
      ],
    },
    install: {
      title: 'Erweiterung installieren.',
      text: 'Für Chrome, Edge oder Brave am Computer. Sie ist noch nicht im Browser-Store verfügbar.',
      tabsLabel: 'Installationswege',
      tabs: ['Herunterladen', 'Selbst bauen', 'Coding-Agent'],
      copied: 'Kopiert',
      selected: 'Markiert · Strg+C oder Cmd+C',
      download: {
        intro: 'Die neueste Version als ZIP-Datei von GitHub.',
        button: 'Erweiterung herunterladen',
        steps: [
          'Entpacke die Datei und behalte den Ordner. Dein Browser startet izipply daraus.',
          'Öffne in Chrome, Edge oder Brave die Erweiterungen und aktiviere den **Entwicklermodus**.',
          'Klicke auf **Entpackte Erweiterung laden** und wähle den entpackten Ordner.',
          'Wähle **Agree and use locally** (zustimmen und lokal verwenden) und ergänze dein Profil und deinen Lebenslauf.',
        ],
        update: 'Wie aktualisiere ich?',
        updateText:
          'Lade die neue Version herunter, ersetze die Dateien im selben Ordner und klicke bei den Erweiterungen auf der Karte von izipply auf das Symbol zum Neuladen. Entferne die Erweiterung nicht: Das löscht die darin gespeicherten Daten.',
      },
      manual: {
        intro: 'Im Terminal ausführen. Du brauchst Git, Node 24 oder 26 und pnpm 11.11.0.',
        copy: 'Befehle kopieren',
        steps: [
          'Öffne in Chrome, Edge oder Brave die Erweiterungen und aktiviere den **Entwicklermodus**.',
          'Klicke auf **Entpackte Erweiterung laden** und wähle `dist/chrome-mv3`.',
          'Wähle **Agree and use locally** (zustimmen und lokal verwenden) und ergänze dein Profil und deinen Lebenslauf.',
        ],
        firefox: 'Du nutzt Firefox?',
        firefoxText:
          'Starte `pnpm build:firefox`. Öffne `about:debugging#/runtime/this-firefox`, klicke auf „Temporäres Add-on laden“ und wähle `dist/firefox-mv2/manifest.json`. Beim Beenden entfernt Firefox das Add-on.',
      },
      agent: {
        intro: 'Kopiere diese Anweisung in deinen Coding-Agenten.',
        prompt:
          'Richte izipply von https://github.com/slimabbadi/izipply für mich ein. Lies SETUP-AGENT.md im Repository, folge der Anleitung und erkläre mir jeden Schritt vor der Ausführung.',
        copy: 'Anweisung kopieren',
        steps: ['Gehe die Einrichtung mit deinem Agenten durch.', 'Starte lokal mit der Erweiterung allein.', 'Öffne das Dashboard und speichere dein Profil.'],
        link: 'Agentenanleitung lesen',
      },
    },
  },
};
