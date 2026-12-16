import type { WaitlistLocale } from '@/lib/waitlist';

/**
 * Made-up data for the product pictures on the landing page. The companies and people do not
 * exist; the labels follow the web app's own wording, translated for the German page.
 */
export type Status = 'saved' | 'filled' | 'applied' | 'interviewing' | 'offer' | 'rejected' | 'attention';
export type JobStatus = Exclude<Status, 'attention'>;

export interface Demo {
  status: Record<JobStatus, string>;
  app: {
    today: string;
    jobs: string;
    analytics: string;
    settings: string;
    addJob: string;
    synced: string;
    nav: string;
    reset: string;
  };
  today: {
    title: string;
    metaNone: string;
    metaOne: string;
    metaMany: string;
    replies: string;
    allClear: string;
    schedule: string;
    waiting: string;
    suggested: string;
    accept: string;
    ignore: string;
    dismiss: string;
    replyRows: { company: string; subject: string; status: JobStatus }[];
    scheduleRows: { kind: string; company: string; when: string; due?: boolean }[];
    waitingRows: { company: string; role: string; when: string }[];
  };
  jobsView: { meta: string; addedMeta: string };
  settingsView: { meta: string; rows: { label: string; value: string }[] };
  addJobForm: { heading: string; company: string; title: string; submit: string; cancel: string };
  messages: { accepted: string; ignored: string; added: string; reset: string };
  loop: {
    from: string;
    time: string;
    subject: string;
    quote: string;
    company: string;
    role: string;
    other: { company: string; role: string }[];
    accepted: string;
  };
  form: {
    page: string;
    company: string;
    fields: { label: string; value: string; state: 'filled' | 'missing' | 'kept'; wide?: boolean; kind?: 'text' | 'yesno' | 'area' }[];
    consent: string;
    submit: string;
    panel: { title: string; summary: string; rows: { label: string; source: string; state: 'filled' | 'missing' | 'kept' }[] };
  };
  board: { columns: { status: JobStatus; name: string; cards: { company: string; role: string; meta: string }[] }[] };
  analytics: {
    title: string;
    range: string;
    perWeek: string;
    weeks: { label: string; value: number }[];
    kpis: { label: string; value: string; sub: string }[];
    sources: string;
    sourceRows: { name: string; sent: number; answered: number }[];
  };
  agents: { title: string; rows: { action: string; detail: string }[] };
}

const WEEKS_EN = ['Oct 19', 'Oct 26', 'Nov 2', 'Nov 9', 'Nov 16', 'Nov 23', 'Nov 30', 'Dec 7'];
const WEEKS_DE = ['19.10.', '26.10.', '2.11.', '9.11.', '16.11.', '23.11.', '30.11.', '7.12.'];
const PER_WEEK = [3, 5, 4, 7, 6, 8, 5, 6];

export const DEMO: Record<WaitlistLocale, Demo> = {
  en: {
    status: { saved: 'Saved', filled: 'Filled, not sent', applied: 'Applied', interviewing: 'Interviewing', offer: 'Offer', rejected: 'Rejected' },
    app: { today: 'Home', jobs: 'Jobs', analytics: 'Analytics', settings: 'Settings', addJob: 'Add job', synced: 'Synced', nav: 'Views', reset: 'Reset demo' },
    today: {
      title: 'Home',
      metaNone: 'Nothing needs you',
      metaOne: '1 thing needs you',
      metaMany: '{n} things need you',
      replies: 'Replies to check',
      allClear: 'All caught up.',
      schedule: 'Schedule',
      waiting: 'Waiting to hear',
      suggested: 'Suggested',
      accept: 'Accept',
      ignore: 'Ignore',
      dismiss: 'Dismiss',
      replyRows: [
        { company: 'Nordlicht Software', subject: 'Invitation to a first interview', status: 'interviewing' },
        { company: 'Kranich Logistik', subject: 'Your application as Product Designer', status: 'rejected' },
      ],
      scheduleRows: [
        { kind: 'Follow up', company: 'Hafenwerk Studio', when: '2 days overdue', due: true },
        { kind: 'Interview', company: 'Nordlicht Software', when: 'Thu 10:00' },
        { kind: 'Deadline', company: 'Lindenberg Bank', when: 'Fri' },
      ],
      waitingRows: [
        { company: 'Brightwater Labs', role: 'Data Analyst', when: '16 days' },
        { company: 'Elbtal Energie', role: 'UX Researcher', when: '9 days' },
      ],
    },
    jobsView: { meta: 'Every application on one board.', addedMeta: 'Just added' },
    settingsView: {
      meta: 'Example settings. Nothing is saved.',
      rows: [
        { label: 'Gmail', value: 'Connected' },
        { label: 'Suggestions', value: 'Word matching' },
        { label: 'Sync', value: 'Off in this demo' },
      ],
    },
    addJobForm: { heading: 'New job', company: 'Company', title: 'Title', submit: 'Add job', cancel: 'Cancel' },
    messages: {
      accepted: 'Filed under {company}',
      ignored: 'Ignored {company}',
      added: 'Added {title} at {company}',
      reset: 'Demo reset',
    },
    loop: {
      from: 'Nordlicht Software',
      time: '09:41',
      subject: 'Invitation to a first interview',
      quote: 'Thanks for your application. We’d like to meet you for a first conversation next week.',
      company: 'Nordlicht Software',
      role: 'Frontend Developer',
      other: [
        { company: 'Elbtal Energie', role: 'UX Researcher' },
        { company: 'Brightwater Labs', role: 'Data Analyst' },
      ],
      accepted: 'Moved to Interviewing',
    },
    form: {
      page: 'Application',
      company: 'Nordlicht Software GmbH',
      fields: [
        { label: 'Vorname', value: 'Lena', state: 'filled' },
        { label: 'Nachname', value: 'Schröder', state: 'filled' },
        { label: 'PLZ', value: '22767', state: 'filled' },
        { label: 'Ort', value: 'Hamburg', state: 'filled' },
        { label: 'Gehaltsvorstellung', value: '75.000 € brutto/Jahr', state: 'filled' },
        { label: 'Kündigungsfrist', value: '3 Monate zum Monatsende', state: 'filled' },
        { label: 'Hast du dich schon einmal bei uns beworben?', value: 'Nein', state: 'filled', wide: true, kind: 'yesno' },
        { label: 'Was reizt dich an der Stelle? *', value: '', state: 'missing', wide: true, kind: 'area' },
      ],
      consent: 'Ich stimme der Datenschutzerklärung zu.',
      submit: 'Bewerbung absenden',
      panel: {
        title: 'Last fill',
        summary: '7 filled, 1 to answer, 1 left alone',
        rows: [
          { label: 'Vorname, Nachname', source: 'Profile', state: 'filled' },
          { label: 'PLZ, Ort', source: 'Profile', state: 'filled' },
          { label: 'Gehaltsvorstellung', source: 'Profile', state: 'filled' },
          { label: 'Kündigungsfrist', source: 'Profile', state: 'filled' },
          { label: 'Schon beworben?', source: 'Saved answer', state: 'filled' },
          { label: 'Was reizt dich …?', source: 'No saved answer', state: 'missing' },
          { label: 'Datenschutz', source: 'Consent is yours', state: 'kept' },
        ],
      },
    },
    board: {
      columns: [
        { status: 'filled', name: 'To send', cards: [{ company: 'Lindenberg Bank', role: 'Business Analyst', meta: 'Deadline Fri' }] },
        {
          status: 'applied',
          name: 'Applied',
          cards: [
            { company: 'Brightwater Labs', role: 'Data Analyst', meta: '16 days ago' },
            { company: 'Elbtal Energie', role: 'UX Researcher', meta: '9 days ago' },
            { company: 'Hafenwerk Studio', role: 'Frontend Developer', meta: 'Follow-up due' },
            { company: 'Nordlicht Software', role: 'Frontend Developer', meta: 'Reply to check' },
            { company: 'Kranich Logistik', role: 'Product Designer', meta: 'Reply to check' },
          ],
        },
        { status: 'interviewing', name: 'Interviewing', cards: [{ company: 'Küstenlicht Energie', role: 'Frontend Developer', meta: 'Interview Mon 14:00' }] },
        { status: 'offer', name: 'Offer', cards: [{ company: 'Seeblick Health', role: 'Product Engineer', meta: 'Answer by Dec 18' }] },
        { status: 'rejected', name: 'Rejected', cards: [{ company: 'Feldmark Verlag', role: 'Product Designer', meta: 'From email' }] },
      ],
    },
    analytics: {
      title: 'Analytics',
      range: 'Last 8 weeks',
      perWeek: 'Applications per week',
      weeks: WEEKS_EN.map((label, i) => ({ label, value: PER_WEEK[i]! })),
      kpis: [
        { label: 'Response rate', value: '41%', sub: '18 of 44 answered' },
        { label: 'Interview rate', value: '16%', sub: '7 interviews' },
        { label: 'First response', value: '9 days', sub: 'median' },
      ],
      sources: 'Answered by source',
      sourceRows: [
        { name: 'Recruitee', sent: 12, answered: 6 },
        { name: 'Greenhouse', sent: 9, answered: 4 },
        { name: 'LinkedIn', sent: 14, answered: 5 },
        { name: 'Direct / Other', sent: 9, answered: 3 },
      ],
    },
    agents: {
      title: 'Agent suggestions',
      rows: [
        { action: 'Add job', detail: 'Data Engineer at Seeblick Health' },
        { action: 'Edit', detail: 'Lindenberg Bank: deadline to Friday' },
      ],
    },
  },
  de: {
    status: { saved: 'Gespeichert', filled: 'Ausgefüllt, nicht gesendet', applied: 'Beworben', interviewing: 'Im Gespräch', offer: 'Angebot', rejected: 'Absage' },
    app: { today: 'Start', jobs: 'Jobs', analytics: 'Auswertung', settings: 'Einstellungen', addJob: 'Job hinzufügen', synced: 'Synchron', nav: 'Ansichten', reset: 'Demo zurücksetzen' },
    today: {
      title: 'Start',
      metaNone: 'Nichts wartet auf dich',
      metaOne: '1 Sache wartet auf dich',
      metaMany: '{n} Dinge warten auf dich',
      replies: 'Antworten prüfen',
      allClear: 'Alles erledigt.',
      schedule: 'Termine',
      waiting: 'Warten auf Antwort',
      suggested: 'Vorschlag',
      accept: 'Übernehmen',
      ignore: 'Ignorieren',
      dismiss: 'Verwerfen',
      replyRows: [
        { company: 'Nordlicht Software', subject: 'Einladung zum Kennenlernen', status: 'interviewing' },
        { company: 'Kranich Logistik', subject: 'Deine Bewerbung als Product Designer', status: 'rejected' },
      ],
      scheduleRows: [
        { kind: 'Nachfassen', company: 'Hafenwerk Studio', when: 'seit 2 Tagen fällig', due: true },
        { kind: 'Gespräch', company: 'Nordlicht Software', when: 'Do. 10:00' },
        { kind: 'Frist', company: 'Lindenberg Bank', when: 'Fr.' },
      ],
      waitingRows: [
        { company: 'Brightwater Labs', role: 'Data Analyst', when: '16 Tage' },
        { company: 'Elbtal Energie', role: 'UX Researcher', when: '9 Tage' },
      ],
    },
    jobsView: { meta: 'Alle Bewerbungen auf einem Board.', addedMeta: 'Gerade hinzugefügt' },
    settingsView: {
      meta: 'Beispiel-Einstellungen. Nichts wird gespeichert.',
      rows: [
        { label: 'Gmail', value: 'Verbunden' },
        { label: 'Vorschläge', value: 'Wortabgleich' },
        { label: 'Sync', value: 'In dieser Demo aus' },
      ],
    },
    addJobForm: { heading: 'Neuer Job', company: 'Unternehmen', title: 'Stelle', submit: 'Job hinzufügen', cancel: 'Abbrechen' },
    messages: {
      accepted: 'Abgelegt unter {company}',
      ignored: '{company} ignoriert',
      added: '{title} bei {company} hinzugefügt',
      reset: 'Demo zurückgesetzt',
    },
    loop: {
      from: 'Nordlicht Software',
      time: '09:41',
      subject: 'Einladung zum Kennenlernen',
      quote: 'Danke für deine Bewerbung. Wir würden dich gern nächste Woche zu einem ersten Gespräch treffen.',
      company: 'Nordlicht Software',
      role: 'Frontend-Entwicklerin',
      other: [
        { company: 'Elbtal Energie', role: 'UX Researcher' },
        { company: 'Brightwater Labs', role: 'Data Analyst' },
      ],
      accepted: 'Zu „Im Gespräch“ verschoben',
    },
    form: {
      page: 'Bewerbung',
      company: 'Nordlicht Software GmbH',
      fields: [
        { label: 'Vorname', value: 'Lena', state: 'filled' },
        { label: 'Nachname', value: 'Schröder', state: 'filled' },
        { label: 'PLZ', value: '22767', state: 'filled' },
        { label: 'Ort', value: 'Hamburg', state: 'filled' },
        { label: 'Gehaltsvorstellung', value: '75.000 € brutto/Jahr', state: 'filled' },
        { label: 'Kündigungsfrist', value: '3 Monate zum Monatsende', state: 'filled' },
        { label: 'Hast du dich schon einmal bei uns beworben?', value: 'Nein', state: 'filled', wide: true, kind: 'yesno' },
        { label: 'Was reizt dich an der Stelle? *', value: '', state: 'missing', wide: true, kind: 'area' },
      ],
      consent: 'Ich stimme der Datenschutzerklärung zu.',
      submit: 'Bewerbung absenden',
      panel: {
        title: 'Letzte Füllung',
        summary: '7 ausgefüllt, 1 offen, 1 ausgelassen',
        rows: [
          { label: 'Vorname, Nachname', source: 'Profil', state: 'filled' },
          { label: 'PLZ, Ort', source: 'Profil', state: 'filled' },
          { label: 'Gehaltsvorstellung', source: 'Profil', state: 'filled' },
          { label: 'Kündigungsfrist', source: 'Profil', state: 'filled' },
          { label: 'Schon beworben?', source: 'Gespeicherte Antwort', state: 'filled' },
          { label: 'Was reizt dich …?', source: 'Keine gespeicherte Antwort', state: 'missing' },
          { label: 'Datenschutz', source: 'Einwilligung gibst du', state: 'kept' },
        ],
      },
    },
    board: {
      columns: [
        { status: 'filled', name: 'Zu senden', cards: [{ company: 'Lindenberg Bank', role: 'Business Analyst', meta: 'Frist Fr.' }] },
        {
          status: 'applied',
          name: 'Beworben',
          cards: [
            { company: 'Brightwater Labs', role: 'Data Analyst', meta: 'vor 16 Tagen' },
            { company: 'Elbtal Energie', role: 'UX Researcher', meta: 'vor 9 Tagen' },
            { company: 'Hafenwerk Studio', role: 'Frontend-Entwicklerin', meta: 'Nachfassen fällig' },
            { company: 'Nordlicht Software', role: 'Frontend-Entwicklerin', meta: 'Antwort prüfen' },
            { company: 'Kranich Logistik', role: 'Product Designer', meta: 'Antwort prüfen' },
          ],
        },
        { status: 'interviewing', name: 'Im Gespräch', cards: [{ company: 'Küstenlicht Energie', role: 'Frontend-Entwicklerin', meta: 'Gespräch Mo. 14:00' }] },
        { status: 'offer', name: 'Angebot', cards: [{ company: 'Seeblick Health', role: 'Product Engineer', meta: 'Antwort bis 18.12.' }] },
        { status: 'rejected', name: 'Absage', cards: [{ company: 'Feldmark Verlag', role: 'Product Designer', meta: 'Aus E-Mail' }] },
      ],
    },
    analytics: {
      title: 'Auswertung',
      range: 'Letzte 8 Wochen',
      perWeek: 'Bewerbungen pro Woche',
      weeks: WEEKS_DE.map((label, i) => ({ label, value: PER_WEEK[i]! })),
      kpis: [
        { label: 'Antwortquote', value: '41 %', sub: '18 von 44 beantwortet' },
        { label: 'Gesprächsquote', value: '16 %', sub: '7 Gespräche' },
        { label: 'Erste Antwort', value: '9 Tage', sub: 'Median' },
      ],
      sources: 'Antworten nach Quelle',
      sourceRows: [
        { name: 'Recruitee', sent: 12, answered: 6 },
        { name: 'Greenhouse', sent: 9, answered: 4 },
        { name: 'LinkedIn', sent: 14, answered: 5 },
        { name: 'Direkt / Sonstige', sent: 9, answered: 3 },
      ],
    },
    agents: {
      title: 'Vorschläge von Agenten',
      rows: [
        { action: 'Job hinzufügen', detail: 'Data Engineer bei Seeblick Health' },
        { action: 'Ändern', detail: 'Lindenberg Bank: Frist auf Freitag' },
      ],
    },
  },
};
