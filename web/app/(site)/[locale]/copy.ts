import type { WaitlistLocale } from '@/lib/waitlist';

/** A heading in two tones: the statement, then a quieter sentence that explains it. */
export interface Head { title: string; rest: string }
/** A short point: a bold name, then one sentence. */
export interface Point { name: string; text: string }

export interface Copy {
  meta: { title: string; description: string; ogAlt: string };
  /** The other language, shown in the header. `name` is written in that language. */
  other: { locale: WaitlistLocale; name: string; label: string };
  home: string;
  skip: string;
  nav: { label: string; how: string; selfHost: string; demo: string; github: string };
  cta: string;
  hero: { title: string; lede: string; secondary: string; demo: string; note: string; figure: string; phoneFigure: string };
  demoPage: {
    meta: { title: string; description: string };
    heading: string;
    intro: string;
    back: string;
    figure: string;
  };
  /** Said under every product picture: the data in it is made up. */
  exampleData: string;
  loop: { head: Head; text: string; points: Point[]; figure: string; replay: string };
  forms: { head: Head; text: string; never: string; tested: string; testedNote: string; report: string; figure: string };
  board: { head: Head; text: string; points: Point[]; boardFigure: string; analyticsFigure: string };
  privacy: {
    head: Head;
    text: string;
    figure: string;
    flow: {
      browser: { name: string; text: string; items: string[] };
      server: { name: string; tag: string; text: string; items: string[] };
      gmail: { name: string; tag: string; text: string };
      model: { name: string; tag: string; text: string };
      sync: string;
    };
    table: { caption: string; synced: string; local: string; webOnly: string; syncedItems: string[]; localItems: string[]; webOnlyItems: string[] };
    source: string;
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
      figure: 'The Home screen of the web app: two replies to check, each with a suggested status, the schedule with one overdue follow-up, and jobs waiting to hear back.',
      phoneFigure: 'Replies to check on the Home screen: two emails, each with a suggested status to accept or ignore.',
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
    exampleData: 'Example data.',
    loop: {
      head: { title: 'Nothing changes until you say so.', rest: 'izipply suggests. You decide.' },
      text: 'izipply reads the replies in your Gmail and suggests a status for the job. The job moves only when you accept.',
      points: [
        { name: 'Word matching by default.', text: 'Replies are sorted on your own server, and nothing is sent out.' },
        { name: 'A model, if you want one.', text: 'If you choose a model, emails that name a company on your list are sent to its provider to be sorted. Other mail is never sent. Word matching, the default, sends nothing.' },
        { name: 'Read-only.', text: 'izipply asks Gmail for read access only. It never sends, changes or deletes mail.' },
      ],
      figure: 'A recruiter’s reply arrives, izipply suggests moving the job to Interviewing, and the job moves only after Accept is pressed.',
      replay: 'Play again',
    },
    forms: {
      head: { title: 'Made for German forms.', rest: 'English ones too.' },
      text: 'Vorname, PLZ, Gehaltsvorstellung, Kündigungsfrist, Ja/Nein and German dates: izipply knows the labels in both languages. Filled fields get a green outline. Required fields it couldn’t answer get an orange one, and Last fill lists what it did, what it skipped and why.',
      never: 'Never submits. Never ticks a consent box for you.',
      tested: 'Tested against forms from',
      testedNote: 'and a plain German application form. Other systems may work too.',
      report: 'Tell us about a form that didn’t fill',
      figure: 'A German application form after a fill: name, postcode, salary expectation and notice period are filled, one required question is marked as unanswered, and the consent box is left alone. Beside it, the Last fill list names the source of each field.',
    },
    board: {
      head: { title: 'Your board.', rest: 'Every application, one status each.' },
      text: 'Filling a form puts the job on your board as Filled, not sent. Submitting moves it to Applied. From there you drag it along, or accept what a reply suggests.',
      points: [
        { name: 'Today.', text: 'Replies to check, follow-ups that are due, deadlines and interviews, before anything else.' },
        { name: 'Found in your email.', text: 'Applications from the last 12 months of mail, added to the board when you confirm.' },
        { name: 'Your numbers.', text: 'Response and interview rates, and which job boards and application systems answer.' },
      ],
      boardFigure: 'The board: jobs in the columns To send, Applied, Interviewing, Offer and Rejected, each with a status label.',
      analyticsFigure: 'Analytics: applications per week, response and interview rates, and replies by source.',
    },
    privacy: {
      head: { title: 'Privacy you can check.', rest: 'Your profile stays in your browser.' },
      text: 'Your jobs go only where you send them: to your own server, when you turn on sync. Here is what goes where.',
      figure: 'Where data goes. The browser keeps the profile, resume and saved answers. Turning on sync sends the job list to your own server. Gmail is read there, read-only, to suggest changes. A model provider is involved only if you choose a model.',
      flow: {
        browser: { name: 'Your browser', text: 'Works on its own, with no account and no server.', items: ['Profile', 'Resume and cover letter', 'Saved answers', 'Settings'] },
        server: { name: 'Your server', tag: 'Optional', text: 'The web board, run by you on a VPS or a Raspberry Pi.', items: ['Jobs and notes', 'Status history', 'Schedule', 'Job-related email'] },
        gmail: { name: 'Gmail', tag: 'Optional', text: 'Read-only, to suggest status changes.' },
        model: { name: 'A model provider', tag: 'Only if you choose one', text: 'Gets emails that name a company on your list, to sort them.' },
        sync: 'Sync, when you turn it on',
      },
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
    agents: {
      head: { title: 'Agents propose, you approve.', rest: 'Connect an AI client over MCP.' },
      text: 'Whatever a client connected to your server adds, edits or deletes waits on Today as a suggestion, and nothing reaches your board until you accept it. Run locally, the MCP server asks you in the client before each change.',
      figure: 'Two agent suggestions waiting on Today, each with Accept and Dismiss.',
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
      phoneFigure: 'Antworten zum Prüfen in der Ansicht „Start“: zwei E-Mails, jede mit einem Statusvorschlag zum Übernehmen oder Ignorieren.',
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
    exampleData: 'Beispieldaten.',
    loop: {
      head: { title: 'Nichts ändert sich, bevor du zustimmst.', rest: 'izipply schlägt vor. Du entscheidest.' },
      text: 'izipply liest die Antworten in deinem Gmail und schlägt einen Status für den Job vor. Der Job wechselt erst, wenn du übernimmst.',
      points: [
        { name: 'Standardmäßig Wortabgleich.', text: 'Antworten werden auf deinem eigenen Server sortiert, und nichts geht nach draußen.' },
        { name: 'Ein Modell, wenn du willst.', text: 'Wählst du ein Modell, gehen E-Mails, die eine Firma von deiner Liste nennen, zum Sortieren an dessen Anbieter. Andere Mails nie. Der Wortabgleich, die Voreinstellung, sendet nichts.' },
        { name: 'Nur lesend.', text: 'izipply fragt bei Gmail nur Lesezugriff an. Es sendet, ändert und löscht keine Mails.' },
      ],
      figure: 'Eine Antwort aus der Personalabteilung kommt an, izipply schlägt „Im Gespräch“ vor, und der Job wechselt erst, nachdem „Übernehmen“ gedrückt wurde.',
      replay: 'Noch einmal abspielen',
    },
    forms: {
      head: { title: 'Gemacht für deutsche Formulare.', rest: 'Englische kann es auch.' },
      text: 'Vorname, PLZ, Gehaltsvorstellung, Kündigungsfrist, Ja/Nein und deutsche Datumsformate: izipply kennt die Bezeichnungen in beiden Sprachen. Ausgefüllte Felder bekommen einen grünen Rahmen. Pflichtfelder, die es nicht beantworten konnte, einen orangen, und „Letzte Füllung“ zeigt, was es eingetragen und was es ausgelassen hat, mit Grund.',
      never: 'Schickt nie ab. Setzt nie einen Einwilligungshaken für dich.',
      tested: 'Getestet mit Formularen von',
      testedNote: 'und mit einem schlichten deutschen Bewerbungsformular. Andere Systeme können auch klappen.',
      report: 'Melde ein Formular, das nicht geklappt hat',
      figure: 'Ein deutsches Bewerbungsformular nach dem Ausfüllen: Name, PLZ, Gehaltsvorstellung und Kündigungsfrist sind eingetragen, eine Pflichtfrage ist als unbeantwortet markiert, und der Einwilligungshaken bleibt leer. Daneben nennt „Letzte Füllung“ die Quelle jedes Felds.',
    },
    board: {
      head: { title: 'Dein Board.', rest: 'Jede Bewerbung, ein Status.' },
      text: 'Wenn du ein Formular ausfüllst, landet der Job als „Ausgefüllt, nicht gesendet“ auf deinem Board. Schickst du es ab, wechselt er zu „Beworben“. Danach ziehst du ihn weiter oder übernimmst, was eine Antwort vorschlägt.',
      points: [
        { name: 'Heute.', text: 'Antworten zum Prüfen, fällige Nachfragen, Fristen und Gespräche, vor allem anderen.' },
        { name: 'In deinen Mails gefunden.', text: 'Bewerbungen aus den Mails der letzten 12 Monate, aufs Board übernommen, wenn du bestätigst.' },
        { name: 'Deine Zahlen.', text: 'Antwort- und Gesprächsquote, und welche Jobbörsen und Bewerbungssysteme antworten.' },
      ],
      boardFigure: 'Das Board: Jobs in den Spalten Zu senden, Beworben, Im Gespräch, Angebot und Absage, jeder mit einem Status.',
      analyticsFigure: 'Auswertung: Bewerbungen pro Woche, Antwort- und Gesprächsquote und Antworten nach Quelle.',
    },
    privacy: {
      head: { title: 'Datenschutz, den du prüfen kannst.', rest: 'Dein Profil bleibt in deinem Browser.' },
      text: 'Deine Jobs gehen nur dorthin, wohin du sie schickst: an deinen eigenen Server, wenn du Sync einschaltest. Hier steht, was wohin geht.',
      figure: 'Wohin Daten gehen. Der Browser behält Profil, Lebenslauf und gespeicherte Antworten. Mit Sync geht die Jobliste an deinen eigenen Server. Dort wird Gmail nur lesend gelesen, um Änderungen vorzuschlagen. Ein Modellanbieter ist nur beteiligt, wenn du ein Modell wählst.',
      flow: {
        browser: { name: 'Dein Browser', text: 'Funktioniert allein, ohne Konto und ohne Server.', items: ['Profil', 'Lebenslauf und Anschreiben', 'Gespeicherte Antworten', 'Einstellungen'] },
        server: { name: 'Dein Server', tag: 'Optional', text: 'Das Web-Board, von dir betrieben, auf einem VPS oder Raspberry Pi.', items: ['Jobs und Notizen', 'Statusverlauf', 'Termine', 'Job-Mails'] },
        gmail: { name: 'Gmail', tag: 'Optional', text: 'Nur lesend, um Statusänderungen vorzuschlagen.' },
        model: { name: 'Ein Modellanbieter', tag: 'Nur wenn du eins wählst', text: 'Bekommt E-Mails, die eine Firma von deiner Liste nennen, zum Sortieren.' },
        sync: 'Sync, wenn du ihn einschaltest',
      },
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
    agents: {
      head: { title: 'Agenten schlagen vor, du entscheidest.', rest: 'Verbinde einen KI-Client über MCP.' },
      text: 'Was ein Client über deinen Server hinzufügt, ändert oder löscht, wartet auf „Heute“ als Vorschlag, und auf dein Board kommt nichts, bevor du es übernimmst. Lokal fragt dich der MCP-Server vor jeder Änderung im Client.',
      figure: 'Zwei Vorschläge eines Agenten warten auf „Heute“, jeder mit Übernehmen und Verwerfen.',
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
