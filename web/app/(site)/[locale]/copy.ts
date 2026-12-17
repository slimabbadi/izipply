import type { WaitlistLocale } from '@/lib/waitlist';

/** A heading in two tones: the statement, then a quieter sentence that explains it. */
export interface Head { title: string; rest: string }
/** A short point: a bold name, then one sentence. */
export interface Point { name: string; text: string }
/** Status keys used by the diagrams' chips and dots. */
export type DiagramStatus = 'filled' | 'applied' | 'interviewing' | 'offer' | 'rejected';
/** One step of a how-it-works diagram: a card with a name and one or two lines. */
export interface DiagramStep { name: string; text: string }

export interface Copy {
  meta: { title: string; description: string; ogAlt: string };
  /** The other language, shown in the header. `name` is written in that language. */
  other: { locale: WaitlistLocale; name: string; label: string };
  home: string;
  skip: string;
  nav: { label: string; how: string; selfHost: string; demo: string; github: string };
  cta: string;
  hero: { title: string; lede: string; secondary: string; demo: string; note: string; figure: string };
  demoPage: {
    meta: { title: string; description: string };
    heading: string;
    intro: string;
    back: string;
    figure: string;
  };
  howPage: {
    meta: { title: string; description: string };
    heading: string;
    intro: string;
    back: string;
  };
  /** Short lines that stay on the home page; the detailed copy lives on the How it works page. */
  homeCopy: {
    howText: string;
    howLink: string;
    formsText: string;
    boardText: string;
    privacyText: string;
    agentsText: string;
    selfHostText: string;
  };
  /** One high-level diagram on the home page: extension, your board, replies from Gmail. */
  overview: {
    title: string;
    subtitle: string;
    caption: string;
    steps: DiagramStep[];
    loop: string;
    loopBack: string;
  };
  /** Two small looping product moments on the home page. */
  loops: {
    autofill: { label: string; value: string; source: string; figure: string };
    board: { applied: string; interviewing: string; role: string; company: string; figure: string };
  };
  /** Said under every product picture: the data in it is made up. */
  exampleData: string;
  loop: { head: Head; text: string; points: Point[]; figure: string; replay: string };
  forms: { head: Head; text: string; never: string; tested: string; testedNote: string; report: string; figure: string };
  board: { head: Head; text: string; points: Point[]; boardFigure: string; analyticsFigure: string };
  privacy: {
    head: Head;
    text: string;
    table: { caption: string; synced: string; local: string; webOnly: string; syncedItems: string[]; localItems: string[]; webOnlyItems: string[] };
    source: string;
  };
  /** The three how-it-works diagrams, with all their visible copy. */
  diagrams: {
    fill: {
      title: string;
      subtitle: string;
      caption: string;
      steps: DiagramStep[];
      lastFill: { title: string; rows: { label: string; source: string; state: 'filled' | 'missing' }[] };
      sendPill: string;
      boardStatus: { label: string; key: DiagramStatus };
      edges: { german: string; source: string; send: string };
      trust: { title: string; text: string };
      loop: string;
      loopBack: string;
    };
    replies: {
      title: string;
      subtitle: string;
      caption: string;
      steps: DiagramStep[];
      sorts: { kind: string; status: string; key: DiagramStatus }[];
      gmailTag: string;
      actions: { accept: string; ignore: string };
      boardStatus: { label: string; key: DiagramStatus };
      edges: { readOnly: string; sorted: string; accept: string };
      trust: { title: string; text: string };
      loop: string;
      loopBack: string;
    };
    data: {
      title: string;
      subtitle: string;
      caption: string;
      steps: DiagramStep[];
      tags: { extension: string; server: string };
      localTitle: string;
      localItems: string[];
      serverTags: string[];
      webItems: string[];
      sideLabel: string;
      side: {
        gmail: { name: string; tag: string; text: string };
        model: { name: string; tag: string; text: string };
      };
      edges: { sync: string; list: string; readOnly: string; model: string };
    };
  };
  agents: { head: Head; text: string; figure: string };
  selfHost: {
    head: Head;
    text: string;
    terminal: string;
    comment: string;
    guide: string;
    source: string;
    /** Steps in order; text in backticks is shown as code. */
    install: { title: string; steps: string[]; note: string };
    cloud: { summary: string; text: string };
  };
  close: { title: string };
  footer: { label: string; licence: string; imprint: string; privacy: string; source: string };
  form: {
    heading: string;
    email: string;
    placeholder: string;
    consent: string;
    noticeTitle: string;
    notice: string;
    confirmation: string;
    submit: string;
    pending: string;
    honeypot: string;
    errors: { email: string; consent: string; rate: string; failed: string };
    doneTitle: string;
    done: string;
  };
  /** For structured data: what the page says izipply does, one item per section. */
  featureList: string[];
}

export const COPY: Record<WaitlistLocale, Copy> = {
  en: {
    meta: {
      title: 'izipply: open-source autofill and tracker for job applications',
      description:
        'izipply fills German and English application forms from details you save once, keeps every application on one board and suggests status changes from your Gmail replies. Nothing is sent or changed without you. Open source and self-hostable.',
      ogAlt: 'izipply: Fills the form. You press send.',
    },
    other: { locale: 'de', name: 'Deutsch', label: 'Diese Seite auf Deutsch' },
    home: 'izipply home',
    skip: 'Skip to content',
    nav: { label: 'Main', how: 'How it works', selfHost: 'Self-host', demo: 'Demo', github: 'GitHub' },
    cta: 'Get it on GitHub',
    hero: {
      title: 'Fills the form. You press send.',
      lede: 'izipply fills German and English application forms from details you save once, and keeps every application on one board. It never submits for you.',
      secondary: 'See how it works',
      demo: 'Try the demo',
      note: 'Free and open source. For now you build the extension yourself and load it unpacked in Chrome, Edge or Brave.',
      figure: 'The Home screen of the web app: two replies to check, each with a suggested status, the schedule with an overdue follow-up, and jobs waiting to hear back.',
    },
    demoPage: {
      meta: {
        title: 'izipply demo: try the app with example data',
        description: 'Try the izipply web app with made-up jobs and replies. Nothing is saved and nothing is sent anywhere.',
      },
      heading: 'Try the demo.',
      intro: 'This is the izipply web app with made-up jobs and replies. Nothing you do here is saved or sent anywhere.',
      back: 'Back to the overview',
      figure: 'The demo web app: switch between Home, Jobs, Analytics and Settings, accept or ignore replies, add a job and reset the demo.',
    },
    howPage: {
      meta: {
        title: 'How izipply works: forms, board and replies',
        description: 'Three diagrams: filling a form, replies from Gmail, and where your data lives.',
      },
      heading: 'How izipply works.',
      intro: 'Three diagrams: filling a form, replies from Gmail, and where your data lives.',
      back: 'Back to the overview',
    },
    homeCopy: {
      howText: 'Fill a form, track it on your board, and let Gmail replies suggest the next status.',
      howLink: 'See how it works',
      formsText: 'German and English labels, every field with its source. You press send.',
      boardText: 'Every application and its status, in one place.',
      privacyText: 'Local first. Sync only what you choose, to a server you run.',
      agentsText: 'Agent changes wait for your approval.',
      selfHostText: 'One Docker command on a VPS or a 64-bit Raspberry Pi. The extension needs no server.',
    },
    overview: {
      title: 'How izipply works',
      subtitle: 'Your details stay in the browser. Your board keeps every application. Gmail replies suggest what changed.',
      caption: 'Overview: the browser extension fills application forms and keeps your details in the browser; the board tracks every application; Gmail replies are read only and suggest status changes, which move a job only when you accept.',
      steps: [
        { name: 'Browser extension', text: 'Fills German and English forms from details you save once. Never submits.' },
        { name: 'Your board', text: 'Every application and its status, on your own server or on your device.' },
        { name: 'Replies from Gmail', text: 'Read-only. Suggests status changes; you accept or ignore each one.' },
      ],
      loopBack: 'You stay in control',
      loop: 'Replies only suggest, and nothing moves until you accept.',
    },
    loops: {
      autofill: {
        label: 'Gehaltsvorstellung',
        value: '75.000 € brutto/Jahr',
        source: 'Profile',
        figure: 'Autofill: a required salary field fills in and a Profile source chip appears beside it.',
      },
      board: {
        applied: 'Applied',
        interviewing: 'Interviewing',
        role: 'Frontend Developer',
        company: 'Nordlicht Software',
        figure: 'A job card moves from Applied to Interviewing on the board.',
      },
    },
    exampleData: 'Example data.',
    loop: {
      head: { title: 'Nothing changes until you say so.', rest: 'izipply suggests. You decide.' },
      text: 'izipply reads the replies in your Gmail and suggests a status for the job. The job moves only when you accept.',
      points: [
        { name: 'Word matching by default.', text: 'Replies are sorted on your own server, and nothing is sent out.' },
        { name: 'A model, if you want one.', text: 'If you choose a model, emails that name a company on your list are sent to its provider to be sorted. Other mail is never sent. Word matching, the default, sends nothing.' },
        { name: 'Read-only.', text: 'izipply asks Gmail for read access only. It never sends, changes or deletes mail.' },
      ],
      figure: 'A recruiter’s reply arrives, izipply suggests Interviewing, and the job moves only after Accept is pressed.',
      replay: 'Play again',
    },
    forms: {
      head: { title: 'Made for German forms.', rest: 'English ones too.' },
      text: 'Vorname, PLZ, Gehaltsvorstellung, Kündigungsfrist, Ja/Nein and German dates: izipply knows the labels in both languages. Filled fields get a green outline. Required fields it couldn’t answer get an orange one, and Last fill lists what it did, what it skipped and why.',
      never: 'Never submits. Never ticks a consent box for you.',
      tested: 'Tested against forms from',
      testedNote: 'and a plain German application form. Other systems may work too.',
      report: 'Tell us about a form that didn’t fill',
      figure: 'A German application form after a fill, with the Last fill list and the source of each field.',
    },
    board: {
      head: { title: 'Your board.', rest: 'Every application, one status each.' },
      text: 'Filling a form puts the job on your board as Filled, not sent. Submitting moves it to Applied. From there you drag it along, or accept what a reply suggests.',
      points: [
        { name: 'Home.', text: 'Replies to check, follow-ups that are due, deadlines and interviews, before anything else.' },
        { name: 'Found in your email.', text: 'Applications from the last 12 months of mail, added to the board when you confirm.' },
        { name: 'Your numbers.', text: 'Response and interview rates, and which job boards and application systems answer.' },
      ],
      boardFigure: 'The board: jobs in five columns, each with a status.',
      analyticsFigure: 'Analytics: applications per week, response and interview rates, and answers by source.',
    },
    privacy: {
      head: { title: 'Privacy you can check.', rest: 'Your profile stays in your browser.' },
      text: 'Your jobs go only where you send them: to your own server, when you turn on sync. Here is what goes where.',
      table: {
        caption: 'What sync carries',
        synced: 'Sent to your server',
        local: 'Never leaves your browser',
        webOnly: 'Stays on your server',
        syncedItems: ['Company, title, location and link', 'Status and its history', 'Notes', 'Posting text you pasted', 'Company details, requirements and tasks'],
        localItems: ['Profile', 'Resume and resume text', 'Saved answers', 'Settings', 'What was filled into a page'],
        webOnlyItems: ['Contacts', 'Schedule', 'Interview notes', 'Emails', 'Agent suggestions'],
      },
      source: 'Read the app’s privacy policy',
    },
    diagrams: {
      fill: {
        title: 'Filling a form',
        subtitle: 'Your details stay in the browser. Every field gets a source, and you press send.',
        caption: 'Filling a form: your profile, résumé and saved answers stay in the browser; izipply reads the form’s fields and labels in German and English; each field gets a value and Last fill names its source; you press send because izipply never submits; the job lands on your board as Filled, not sent; the board tracks what you send.',
        steps: [
          { name: 'Your details', text: 'Profile, résumé and saved answers stay in your browser.' },
          { name: 'The form', text: 'izipply reads the page’s fields and labels, in German and English.' },
          { name: 'The fill', text: 'Each field gets a value from your profile, saved answers or résumé.' },
          { name: 'You press send', text: 'izipply never submits for you. The send button stays yours.' },
          { name: 'On your board', text: 'Lands as Filled, not sent. Submitting moves it to Applied.' },
        ],
        lastFill: {
          title: 'Last fill',
          rows: [
            { label: 'Vorname, Nachname', source: 'Profile', state: 'filled' },
            { label: 'Gehaltsvorstellung', source: 'Profile', state: 'filled' },
            { label: 'Schon beworben?', source: 'Saved', state: 'filled' },
            { label: 'Was reizt dich …?', source: 'Not saved', state: 'missing' },
          ],
        },
        sendPill: 'Never submits',
        boardStatus: { label: 'Filled, not sent', key: 'filled' },
        edges: { german: 'German + English', source: 'with its source', send: 'when you send' },
        trust: {
          title: 'You stay in charge',
          text: 'Review what was filled before you send. Undo fill puts back every field it changed and leaves your own edits alone.',
        },
        loop: 'The board tracks what you send.',
        loopBack: 'Back to the start',
      },
      replies: {
        title: 'Replies',
        subtitle: 'Gmail is read-only. Your server sorts each reply, and you accept what moves.',
        caption: 'Replies: Gmail is read-only; the worker on your server matches each reply to a job and sorts it into a rejection, interview, offer or receipt; suggestions wait under Replies to check for you to accept or ignore; the accepted status and email join the job’s timeline on the board. Nothing changes without your accept, except mail that matches the status the job already has, such as a rejection for a job already rejected.',
        steps: [
          { name: 'Gmail', text: 'izipply reads your replies only to suggest status changes.' },
          { name: 'The worker on your server', text: 'Matches each reply to a job and sorts it: rejection, interview, offer or receipt. Word matching by default, or a model you choose.' },
          { name: 'Replies to check', text: 'You accept or ignore each suggestion. Nothing moves until you accept.' },
          { name: 'On your board', text: 'The status changes and the email joins the job’s timeline.' },
        ],
        sorts: [
          { kind: 'Rejection', status: 'Rejected', key: 'rejected' },
          { kind: 'Interview', status: 'Interviewing', key: 'interviewing' },
          { kind: 'Offer', status: 'Offer', key: 'offer' },
          { kind: 'Receipt', status: 'Applied', key: 'applied' },
        ],
        gmailTag: 'Read-only',
        actions: { accept: 'Accept', ignore: 'Ignore' },
        boardStatus: { label: 'Interviewing', key: 'interviewing' },
        edges: { readOnly: 'read-only', sorted: 'sorted', accept: 'when you accept' },
        trust: {
          title: 'You stay in charge',
          text: 'Nothing changes without your accept. Only mail that matches the status your job already has, such as a rejection for a job already rejected, is filed quietly.',
        },
        loop: 'The worker keeps watching Gmail.',
        loopBack: 'Back to the start',
      },
      data: {
        title: 'Where your data lives',
        subtitle: 'Local first. Sync only what you choose, to a server you run.',
        caption: 'Where data goes. The browser extension keeps the profile, résumé and saved answers in the browser. Turning on sync sends the job list and accent colour to your own server. Gmail is read there, read-only, to suggest changes. A model provider is involved only if you choose a model.',
        steps: [
          { name: 'Browser extension', text: 'Works on its own, with no account and no server.' },
          { name: 'Your server', text: 'Runs the web app and worker in Docker with Postgres, on a VPS or a Raspberry Pi.' },
          { name: 'Web app', text: 'The board, calendar and analytics, served by your server.' },
        ],
        tags: { extension: 'Local first', server: 'Optional' },
        localTitle: 'Never leaves your browser',
        localItems: ['Profile', 'Résumé', 'Saved answers'],
        serverTags: ['Docker', 'Postgres', 'VPS / Raspberry Pi'],
        webItems: ['Home', 'Jobs', 'Calendar', 'Analytics'],
        sideLabel: 'Beside the server',
        side: {
          gmail: { name: 'Gmail', tag: 'Optional', text: 'Read-only. Suggests status changes.' },
          model: { name: 'A model provider', tag: 'Only if you choose one', text: 'Gets emails that name a company on your list, to sort them.' },
        },
        edges: { sync: 'Sync, when you turn it on', list: 'Your job list', readOnly: 'read-only', model: 'only if chosen' },
      },
    },
    agents: {
      head: { title: 'Agents propose, you approve.', rest: 'Connect an AI client over MCP.' },
      text: 'Whatever a client connected to your server adds, edits or deletes waits on Home as a suggestion, and nothing reaches your board until you accept it. Run locally, the MCP server asks you in the client before each change.',
      figure: 'Two agent suggestions waiting on Home, each with Accept and Dismiss.',
    },
    selfHost: {
      head: { title: 'Open source. Run it yourself.', rest: 'The extension needs no server.' },
      text: 'Add one for the web board, Gmail suggestions and analytics. It runs with Docker on a VPS or a 64-bit Raspberry Pi. izipply is licensed under the AGPL-3.0. Gmail needs a Google Cloud project of your own, and the guide walks you through it.',
      terminal: 'Terminal',
      comment: '# add your address and Google credentials to .env',
      guide: 'Read the deployment guide',
      source: 'Browse the source',
      install: {
        title: 'Install the extension',
        steps: ['Clone the repository, run `pnpm install`, then `pnpm build`.', 'Open `chrome://extensions` and turn on Developer mode.', 'Click Load unpacked and pick `dist/chrome-mv3`.'],
        note: 'There is no store listing yet. Firefox loads it as a temporary add-on that unloads when Firefox closes.',
      },
      cloud: {
        summary: 'Rather not run a server?',
        text: 'izipply Cloud, the same web app hosted for you, is planned as a paid service. It isn’t available yet. Leave your email and we’ll tell you when it opens.',
      },
    },
    close: { title: 'Your job search stays yours.' },
    footer: { label: 'Footer', licence: 'AGPL-3.0', imprint: 'Imprint', privacy: 'Privacy', source: 'Source on GitHub' },
    form: {
      heading: 'Join the izipply Cloud waitlist',
      email: 'Email address',
      placeholder: 'you@example.com',
      consent: 'Email me about the izipply Cloud launch.',
      noticeTitle: 'What we do with your data',
      notice:
        'We store your email address, the language of this page and the time you signed up. We use them only to send you news about the izipply Cloud launch. We don’t share them, show ads or train AI on them. Your consent is the legal basis, and you can withdraw it at any time. To be deleted, just ask: reply to any email from us and we’ll remove your entry.',
      confirmation: 'We’ll email you once to confirm your address before we send anything else.',
      submit: 'Join the waitlist',
      pending: 'Joining…',
      honeypot: 'Leave this empty',
      errors: {
        email: 'Enter a valid email address, like name@example.com.',
        consent: 'Tick the box so we’re allowed to email you about the launch.',
        rate: 'Too many attempts from your network. Try again in a few minutes.',
        failed: 'That didn’t go through. Try again in a minute.',
      },
      doneTitle: 'Thanks, you’re on the waitlist.',
      done: 'Next we’ll email you once to confirm your address. We won’t send anything else before you do.',
    },
    featureList: [
      'Fills German and English application forms',
      'Never submits an application for you',
      'One board for every application',
      'Suggests status changes from Gmail replies, applied only when you accept',
      'Open source and self-hostable',
    ],
  },
  de: {
    meta: {
      title: 'izipply: Bewerbungsformulare ausfüllen, Bewerbungen im Blick',
      description:
        'izipply füllt deutsche und englische Bewerbungsformulare mit Angaben aus, die du einmal speicherst, führt jede Bewerbung auf einem Board und schlägt Statusänderungen aus deinen Gmail-Antworten vor. Ohne dich wird nichts abgeschickt oder geändert. Open Source und selbst hostbar.',
      ogAlt: 'izipply: Ausgefüllt wird automatisch. Abgeschickt von dir.',
    },
    other: { locale: 'en', name: 'English', label: 'This page in English' },
    home: 'izipply Startseite',
    skip: 'Zum Inhalt springen',
    nav: { label: 'Hauptmenü', how: 'So funktioniert’s', selfHost: 'Selbst hosten', demo: 'Demo', github: 'GitHub' },
    cta: 'Auf GitHub holen',
    hero: {
      title: 'Ausgefüllt wird automatisch. Abgeschickt von dir.',
      lede: 'izipply füllt deutsche und englische Bewerbungsformulare mit Angaben aus, die du einmal speicherst, und führt jede Bewerbung auf einem Board. Abgeschickt wird nichts ohne dich.',
      secondary: 'So funktioniert’s',
      demo: 'Demo ausprobieren',
      note: 'Kostenlos und Open Source. Die Erweiterung baust du vorerst selbst und lädst sie entpackt in Chrome, Edge oder Brave.',
      figure: 'Die Ansicht „Start“ der Web-App: zwei Antworten zum Prüfen, jede mit einem vorgeschlagenen Status, Termine mit einer überfälligen Nachfrage und Jobs, bei denen du auf Antwort wartest.',
    },
    demoPage: {
      meta: {
        title: 'izipply Demo: die App mit Beispieldaten ausprobieren',
        description: 'Probier die izipply Web-App mit erfundenen Jobs und Antworten aus. Nichts wird gespeichert und nichts gesendet.',
      },
      heading: 'Probier die Demo.',
      intro: 'Das ist die izipply Web-App mit erfundenen Jobs und Antworten. Was du hier machst, wird nicht gespeichert und nicht gesendet.',
      back: 'Zurück zur Übersicht',
      figure: 'Die Demo der Web-App: zwischen Start, Jobs, Auswertung und Einstellungen wechseln, Antworten übernehmen oder ignorieren, einen Job hinzufügen und die Demo zurücksetzen.',
    },
    howPage: {
      meta: {
        title: 'So funktioniert izipply: Formulare, Board und Antworten',
        description: 'Drei Diagramme: ein Formular ausfüllen, Antworten aus Gmail und wo deine Daten liegen.',
      },
      heading: 'So funktioniert izipply.',
      intro: 'Drei Diagramme: ein Formular ausfüllen, Antworten aus Gmail und wo deine Daten liegen.',
      back: 'Zurück zur Übersicht',
    },
    homeCopy: {
      howText: 'Formular ausfüllen, auf dem Board verfolgen, und Gmail-Antworten schlagen den nächsten Status vor.',
      howLink: 'So funktioniert’s',
      formsText: 'Deutsche und englische Beschriftungen, jedes Feld mit seiner Quelle. Abschicken tust du.',
      boardText: 'Jede Bewerbung und ihr Status, an einem Ort.',
      privacyText: 'Lokal zuerst. Synchronisiere nur, was du willst, zu einem Server, den du betreibst.',
      agentsText: 'Änderungen von Agenten warten auf deine Zustimmung.',
      selfHostText: 'Ein Docker-Befehl auf einem VPS oder einem 64-Bit-Raspberry-Pi. Die Erweiterung braucht keinen Server.',
    },
    overview: {
      title: 'So funktioniert izipply',
      subtitle: 'Deine Angaben bleiben im Browser. Dein Board behält jede Bewerbung. Gmail-Antworten schlagen vor, was sich ändert.',
      caption: 'Überblick: Die Browser-Erweiterung füllt Bewerbungsformulare aus und behält deine Angaben im Browser; das Board behält jede Bewerbung im Blick; Gmail-Antworten werden nur gelesen und schlagen Statusänderungen vor, die einen Job erst bewegen, wenn du zustimmst.',
      steps: [
        { name: 'Browser-Erweiterung', text: 'Füllt deutsche und englische Formulare mit Angaben aus, die du einmal speicherst. Schickt nie ab.' },
        { name: 'Dein Board', text: 'Jede Bewerbung und ihr Status, auf deinem Server oder auf deinem Gerät.' },
        { name: 'Antworten aus Gmail', text: 'Nur lesend. Schlägt Statusänderungen vor; du übernimmst oder ignorierst jede.' },
      ],
      loopBack: 'Du behältst die Kontrolle',
      loop: 'Antworten schlagen nur vor, und nichts bewegt sich, bevor du zustimmst.',
    },
    loops: {
      autofill: {
        label: 'Gehaltsvorstellung',
        value: '75.000 € brutto/Jahr',
        source: 'Profil',
        figure: 'Ausfüllen: Das Feld Gehaltsvorstellung wird ausgefüllt und daneben erscheint die Quelle „Profil“.',
      },
      board: {
        applied: 'Beworben',
        interviewing: 'Im Gespräch',
        role: 'Frontend-Entwicklerin',
        company: 'Nordlicht Software',
        figure: 'Eine Jobkarte wechselt auf dem Board von „Beworben“ zu „Im Gespräch“.',
      },
    },
    exampleData: 'Beispieldaten.',
    loop: {
      head: { title: 'Nichts ändert sich, bevor du zustimmst.', rest: 'izipply schlägt vor. Du entscheidest.' },
      text: 'izipply liest die Antworten in deinem Gmail und schlägt einen Status für den Job vor. Der Job wechselt erst, wenn du übernimmst.',
      points: [
        { name: 'Standardmäßig Wortabgleich.', text: 'Antworten werden auf deinem eigenen Server sortiert, und nichts geht nach draußen.' },
        { name: 'Ein Modell, wenn du willst.', text: 'Wählst du ein Modell, gehen E-Mails, die eine Firma von deiner Liste nennen, zum Sortieren an dessen Anbieter. Andere Mails nie. Der Wortabgleich, die Voreinstellung, sendet nichts.' },
        { name: 'Nur lesend.', text: 'izipply fragt bei Gmail nur Lesezugriff an. Es sendet, ändert und löscht keine Mails.' },
      ],
      figure: 'Eine Antwort kommt an, izipply schlägt „Im Gespräch“ vor, und der Job wechselt erst nach „Übernehmen“.',
      replay: 'Noch einmal abspielen',
    },
    forms: {
      head: { title: 'Gemacht für deutsche Formulare.', rest: 'Englische kann es auch.' },
      text: 'Vorname, PLZ, Gehaltsvorstellung, Kündigungsfrist, Ja/Nein und deutsche Datumsformate: izipply kennt die Bezeichnungen in beiden Sprachen. Ausgefüllte Felder bekommen einen grünen Rahmen. Pflichtfelder, die es nicht beantworten konnte, einen orangen, und „Letzte Füllung“ zeigt, was es eingetragen und was es ausgelassen hat, mit Grund.',
      never: 'Schickt nie ab. Setzt nie einen Einwilligungshaken für dich.',
      tested: 'Getestet mit Formularen von',
      testedNote: 'und mit einem schlichten deutschen Bewerbungsformular. Andere Systeme können auch klappen.',
      report: 'Melde ein Formular, das nicht geklappt hat',
      figure: 'Ein deutsches Bewerbungsformular nach dem Ausfüllen, mit „Letzte Füllung“ und der Quelle jedes Felds.',
    },
    board: {
      head: { title: 'Dein Board.', rest: 'Jede Bewerbung, ein Status.' },
      text: 'Wenn du ein Formular ausfüllst, landet der Job als „Ausgefüllt, nicht gesendet“ auf deinem Board. Schickst du es ab, wechselt er zu „Beworben“. Danach ziehst du ihn weiter oder übernimmst, was eine Antwort vorschlägt.',
      points: [
        { name: 'Start.', text: 'Antworten zum Prüfen, fällige Nachfragen, Fristen und Gespräche, vor allem anderen.' },
        { name: 'In deinen Mails gefunden.', text: 'Bewerbungen aus den Mails der letzten 12 Monate, aufs Board übernommen, wenn du bestätigst.' },
        { name: 'Deine Zahlen.', text: 'Antwort- und Gesprächsquote, und welche Jobbörsen und Bewerbungssysteme antworten.' },
      ],
      boardFigure: 'Das Board: Jobs in fünf Spalten, jeder mit einem Status.',
      analyticsFigure: 'Auswertung: Bewerbungen pro Woche, Antwort- und Gesprächsquote und Antworten nach Quelle.',
    },
    privacy: {
      head: { title: 'Datenschutz, den du prüfen kannst.', rest: 'Dein Profil bleibt in deinem Browser.' },
      text: 'Deine Jobs gehen nur dorthin, wohin du sie schickst: an deinen eigenen Server, wenn du Sync einschaltest. Hier steht, was wohin geht.',
      table: {
        caption: 'Was Sync überträgt',
        synced: 'Geht an deinen Server',
        local: 'Verlässt nie deinen Browser',
        webOnly: 'Bleibt auf deinem Server',
        syncedItems: ['Firma, Titel, Ort und Link', 'Status und Verlauf', 'Notizen', 'Eingefügter Stellentext', 'Firmendaten, Anforderungen und Aufgaben'],
        localItems: ['Profil', 'Lebenslauf und dessen Text', 'Gespeicherte Antworten', 'Einstellungen', 'Was in eine Seite eingetragen wurde'],
        webOnlyItems: ['Kontakte', 'Termine', 'Gesprächsnotizen', 'E-Mails', 'Vorschläge von Agenten'],
      },
      source: 'Zur Datenschutzerklärung der App',
    },
    diagrams: {
      fill: {
        title: 'Ein Formular ausfüllen',
        subtitle: 'Deine Angaben bleiben im Browser. Jedes Feld bekommt eine Quelle, und abschicken tust du.',
        caption: 'Ein Formular ausfüllen: Profil, Lebenslauf und gespeicherte Antworten bleiben in deinem Browser; izipply liest die Felder und Beschriftungen des Formulars auf Deutsch und Englisch; jedes Feld bekommt einen Wert und „Letzte Füllung“ nennt seine Quelle; du drückst auf Senden, weil izipply nie abschickt; der Job landet als „Ausgefüllt, nicht gesendet“ auf deinem Board; das Board behält im Blick, was du abschickst.',
        steps: [
          { name: 'Deine Angaben', text: 'Profil, Lebenslauf und gespeicherte Antworten bleiben in deinem Browser.' },
          { name: 'Das Formular', text: 'izipply liest die Felder und Beschriftungen der Seite, auf Deutsch und Englisch.' },
          { name: 'Das Ausfüllen', text: 'Jedes Feld bekommt einen Wert aus deinem Profil, gespeicherten Antworten oder Lebenslauf.' },
          { name: 'Du drückst auf Senden', text: 'izipply schickt nie für dich ab. Der Senden-Knopf bleibt deiner.' },
          { name: 'Auf deinem Board', text: 'Landet als „Ausgefüllt, nicht gesendet“. Beim Abschicken wechselt er zu „Beworben“.' },
        ],
        lastFill: {
          title: 'Letzte Füllung',
          rows: [
            { label: 'Vorname, Nachname', source: 'Profil', state: 'filled' },
            { label: 'Gehaltsvorstellung', source: 'Profil', state: 'filled' },
            { label: 'Schon beworben?', source: 'Gespeichert', state: 'filled' },
            { label: 'Motivation', source: 'Nicht gespeichert', state: 'missing' },
          ],
        },
        sendPill: 'Schickt nie ab',
        boardStatus: { label: 'Ausgefüllt, nicht gesendet', key: 'filled' },
        edges: { german: 'Deutsch + Englisch', source: 'mit Quelle', send: 'wenn du sendest' },
        trust: {
          title: 'Du behältst die Kontrolle',
          text: 'Prüfe, was ausgefüllt wurde, bevor du abschickst. „Füllung rückgängig“ setzt jedes geänderte Feld zurück und lässt deine eigenen Änderungen in Ruhe.',
        },
        loop: 'Das Board behält im Blick, was du abschickst.',
        loopBack: 'Zurück zum Anfang',
      },
      replies: {
        title: 'Antworten',
        subtitle: 'Gmail wird nur gelesen. Dein Server sortiert jede Antwort, und du übernimmst, was sich ändert.',
        caption: 'Antworten: Gmail wird nur gelesen; der Worker auf deinem Server ordnet jede Antwort einem Job zu und sortiert sie als Absage, Gespräch, Angebot oder Eingangsbestätigung; Vorschläge warten unter „Antworten prüfen“ darauf, dass du sie übernimmst oder ignorierst; der übernommene Status und die E-Mail landen in der Zeitleiste des Jobs auf dem Board. Ohne deine Zustimmung ändert sich nichts, außer Mails, die dem Status des Jobs schon entsprechen, etwa eine Absage für einen bereits abgelehnten Job.',
        steps: [
          { name: 'Gmail', text: 'izipply liest deine Antworten nur, um Statusänderungen vorzuschlagen.' },
          { name: 'Der Worker auf deinem Server', text: 'Ordnet jede Antwort einem Job zu und sortiert sie: Absage, Gespräch, Angebot oder Eingangsbestätigung. Standardmäßig Wortabgleich, oder ein Modell deiner Wahl.' },
          { name: 'Antworten prüfen', text: 'Du übernimmst oder ignorierst jeden Vorschlag. Erst mit deiner Zustimmung bewegt sich etwas.' },
          { name: 'Auf deinem Board', text: 'Der Status ändert sich und die E-Mail landet in der Zeitleiste des Jobs.' },
        ],
        sorts: [
          { kind: 'Ablehnung', status: 'Absage', key: 'rejected' },
          { kind: 'Gesprächseinladung', status: 'Im Gespräch', key: 'interviewing' },
          { kind: 'Stellenangebot', status: 'Angebot', key: 'offer' },
          { kind: 'Eingangsbestätigung', status: 'Beworben', key: 'applied' },
        ],
        gmailTag: 'Nur lesend',
        actions: { accept: 'Übernehmen', ignore: 'Ignorieren' },
        boardStatus: { label: 'Im Gespräch', key: 'interviewing' },
        edges: { readOnly: 'nur lesend', sorted: 'sortiert', accept: 'wenn du Ja sagst' },
        trust: {
          title: 'Du behältst die Kontrolle',
          text: 'Ohne deine Zustimmung ändert sich nichts. Stillschweigend abgelegt wird nur, was dem Status deines Jobs schon entspricht, etwa eine Absage für einen Job, der schon abgelehnt ist.',
        },
        loop: 'Der Worker beobachtet Gmail weiter.',
        loopBack: 'Zurück zum Anfang',
      },
      data: {
        title: 'Wo deine Daten liegen',
        subtitle: 'Lokal zuerst. Synchronisiere nur, was du willst, zu einem Server, den du betreibst.',
        caption: 'Wohin Daten gehen. Die Browser-Erweiterung behält Profil, Lebenslauf und gespeicherte Antworten im Browser. Mit Sync gehen Jobliste und Akzentfarbe an deinen eigenen Server. Dort wird Gmail nur lesend gelesen, um Änderungen vorzuschlagen. Ein Modellanbieter ist nur beteiligt, wenn du ein Modell wählst.',
        steps: [
          { name: 'Browser-Erweiterung', text: 'Funktioniert allein, ohne Konto und ohne Server.' },
          { name: 'Dein Server', text: 'Betreibt Web-App und Worker in Docker mit Postgres, auf einem VPS oder Raspberry Pi.' },
          { name: 'Web-App', text: 'Board, Kalender und Auswertung, bereitgestellt von deinem Server.' },
        ],
        tags: { extension: 'Lokal zuerst', server: 'Optional' },
        localTitle: 'Verlässt nie deinen Browser',
        localItems: ['Profil', 'Lebenslauf', 'Gespeicherte Antworten'],
        serverTags: ['Docker', 'Postgres', 'VPS / Raspberry Pi'],
        webItems: ['Start', 'Jobs', 'Kalender', 'Auswertung'],
        sideLabel: 'Neben dem Server',
        side: {
          gmail: { name: 'Gmail', tag: 'Optional', text: 'Nur lesend. Schlägt Statusänderungen vor.' },
          model: { name: 'Ein Modellanbieter', tag: 'Nur wenn du eins wählst', text: 'Bekommt E-Mails, die eine Firma von deiner Liste nennen, zum Sortieren.' },
        },
        edges: { sync: 'Sync, wenn du ihn einschaltest', list: 'Deine Jobliste', readOnly: 'nur lesend', model: 'nur wenn gewählt' },
      },
    },
    agents: {
      head: { title: 'Agenten schlagen vor, du entscheidest.', rest: 'Verbinde einen KI-Client über MCP.' },
      text: 'Was ein Client über deinen Server hinzufügt, ändert oder löscht, wartet auf „Start“ als Vorschlag, und auf dein Board kommt nichts, bevor du es übernimmst. Lokal fragt dich der MCP-Server vor jeder Änderung im Client.',
      figure: 'Zwei Vorschläge eines Agenten warten auf „Start“, jeder mit Übernehmen und Verwerfen.',
    },
    selfHost: {
      head: { title: 'Open Source. Selbst betrieben.', rest: 'Die Erweiterung braucht keinen Server.' },
      text: 'Mit einem bekommst du Web-Board, Gmail-Vorschläge und Auswertung. Er läuft mit Docker auf einem VPS oder einem 64-Bit-Raspberry-Pi. izipply steht unter der AGPL-3.0. Für Gmail brauchst du ein eigenes Google-Cloud-Projekt, die Anleitung führt dich durch.',
      terminal: 'Terminal',
      comment: '# Adresse und Google-Zugangsdaten in .env eintragen',
      guide: 'Zur Installationsanleitung',
      source: 'Quellcode ansehen',
      install: {
        title: 'Die Erweiterung installieren',
        steps: ['Klone das Repository und führe `pnpm install` und dann `pnpm build` aus.', 'Öffne `chrome://extensions` und schalte den Entwicklermodus ein.', 'Klicke auf „Entpackte Erweiterung laden“ und wähle `dist/chrome-mv3`.'],
        note: 'Im Store gibt es sie noch nicht. Firefox lädt sie als temporäres Add-on, das beim Schließen wieder verschwindet.',
      },
      cloud: {
        summary: 'Lieber keinen Server betreiben?',
        text: 'izipply Cloud, dieselbe Web-App von uns gehostet, ist als kostenpflichtiger Dienst geplant. Noch gibt es sie nicht. Hinterlass deine E-Mail-Adresse, dann sagen wir dir Bescheid, sobald sie startet.',
      },
    },
    close: { title: 'Deine Jobsuche gehört dir.' },
    footer: { label: 'Fußzeile', licence: 'AGPL-3.0', imprint: 'Impressum', privacy: 'Datenschutz', source: 'Quellcode auf GitHub' },
    form: {
      heading: 'Auf die Warteliste für izipply Cloud',
      email: 'E-Mail-Adresse',
      placeholder: 'du@example.com',
      consent: 'Ich möchte E-Mails zum Start von izipply Cloud bekommen.',
      noticeTitle: 'Was wir mit deinen Daten machen',
      notice:
        'Wir speichern deine E-Mail-Adresse, die Sprache dieser Seite und den Zeitpunkt deiner Anmeldung. Wir nutzen sie nur, um dir Neuigkeiten zum Start von izipply Cloud zu schicken. Wir geben sie nicht weiter, zeigen keine Werbung und trainieren keine KI damit. Rechtsgrundlage ist deine Einwilligung, die du jederzeit widerrufen kannst. Zum Löschen genügt eine Nachricht: Antworte auf eine beliebige E-Mail von uns, dann entfernen wir deinen Eintrag.',
      confirmation: 'Wir schicken dir einmal eine E-Mail, um deine Adresse zu bestätigen, bevor wir dir etwas anderes senden.',
      submit: 'Auf die Warteliste',
      pending: 'Einen Moment …',
      honeypot: 'Bitte leer lassen',
      errors: {
        email: 'Gib eine gültige E-Mail-Adresse ein, zum Beispiel name@example.com.',
        consent: 'Setz den Haken, damit wir dir E-Mails zum Start schicken dürfen.',
        rate: 'Von deinem Netzwerk kamen zu viele Versuche. Probier es in ein paar Minuten noch einmal.',
        failed: 'Das hat nicht geklappt. Probier es gleich noch einmal.',
      },
      doneTitle: 'Danke, du bist auf der Warteliste.',
      done: 'Als Nächstes schicken wir dir einmal eine E-Mail, um deine Adresse zu bestätigen. Vorher senden wir dir nichts anderes.',
    },
    featureList: [
      'Füllt deutsche und englische Bewerbungsformulare aus',
      'Schickt nie eine Bewerbung für dich ab',
      'Ein Board für jede Bewerbung',
      'Schlägt Statusänderungen aus Gmail-Antworten vor, übernommen erst nach deiner Zustimmung',
      'Open Source und selbst hostbar',
    ],
  },
};

/** The systems whose forms the committed fixtures fill (tests/fill.test.ts, tests/german.test.ts). */
export const TESTED_SYSTEMS = ['Greenhouse', 'Lever', 'Ashby', 'SmartRecruiters', 'Recruitee'];

export const isLocale = (value: string): value is WaitlistLocale => value === 'de' || value === 'en';
